const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');
const root = path.resolve(__dirname, '..');

function mapping() {
  const nodes = {root:{id:'root',parent:null,message:null}};
  let parent = 'root';
  for (let index=1;index<=5;index++) {
    for (const role of ['user','assistant']) {
      const id = `${role==='user'?'u':'a'}${index}`;
      nodes[id]={id,parent,message:{id,author:{role},content:{parts:[role==='user'?`Question ${index}`:'Answer']}}};
      parent=id;
    }
  }
  return {conversation_id:'modern-fixture',current_node:parent,mapping:nodes};
}

async function main() {
  let completeRequests=0;
  const server=http.createServer((request,response)=>{
    if(request.url==='/c/modern-fixture'||request.url==='/g/g-p-project-fixture/c/modern-fixture') {
      response.writeHead(200,{'content-type':'text/html'});
      response.end(fs.readFileSync(path.join(__dirname,'fixtures/chatgpt-modern-list.html')));return;
    }
    if(request.url.startsWith('/backend-api/conversations/modern-fixture')) {
      response.writeHead(200,{'content-type':'application/json'});
      response.end(JSON.stringify({conversation_id:'modern-fixture',current_node:'a5',messages:[mapping().mapping.u4.message,mapping().mapping.u5.message],page_info:{has_previous_page:true,has_next_page:false}}));return;
    }
    if(request.url==='/backend-api/conversation/modern-fixture') {
      completeRequests++;
      assert.equal(request.headers['x-fixture-session'],'existing-page-request', 'complete indexing reuses the original request context');
      response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify(mapping()));return;
    }
    response.writeHead(404);response.end('not found');
  });
  await listenForBrowser(server);
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  try {
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/g/g-p-project-fixture/c/modern-fixture`);
    await page.addStyleTag({path:path.join(root,'extension/styles-chatgpt.css')});
    for(const script of ['chatgpt-conversation-utils.js','fiber-bridge-chatgpt.js','chatgpt-initial-jump-utils.js','chatgpt-navigation-controller.js','chatgpt-page-adapter.js','chatgpt-diagnostics.js','content-chatgpt.js']) {
      await page.addScriptTag({path:path.join(root,'extension',script)});
    }
    await page.waitForFunction(()=>ChatGPTTimelineAPI?.getState().markerCount===2);
    assert.equal(await page.locator('.chatgpt-timeline-bar').isVisible(),true,'already-mounted modern-only DOM starts the timeline');
    assert.equal(await page.locator('[data-turn-id]').count(),0,'compatibility must not rewrite ChatGPT attributes');
    await page.evaluate(()=>{
      const publish = ids => document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
        detail:{conversationId:'modern-fixture', complete:false, turns:ids.map(id=>({id,summary:id}))}
      }));
      publish(['u3','u4','u5']);
      publish(['u1','u2','u3']);
      window.mountedSamples=[];
      document.querySelector('#scroll-root').addEventListener('scroll',()=>mountedSamples.push(document.querySelector('#scroll-root').scrollTop));
      document.querySelector('.timeline-dot[data-target-turn-id="u4"]').click();
      publish(['u4','u5']);
    });
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getDiagnostics().some(e=>e.state==='completed'&&e.targetId==='u4'));
    assert.equal(await page.locator('.timeline-dot').count(),5,'the clicked marker and its neighbours survive virtual window recycling');
    assert.ok(await page.evaluate(()=>new Set(mountedSamples.map(Math.round)).size>=5),'mounted targets retain the shared animation');
    // A highlighted marker still covers the interval below its message.
    // Clicking that same dot must return to the message after manual scrolling.
    await page.waitForTimeout(250); // allow post-animation alignment to settle
    const alignedTop=await page.locator('#scroll-root').evaluate(scroll=>scroll.scrollTop);
    await page.evaluate(()=>{
      document.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:160}));
      document.querySelector('#scroll-root').scrollTop+=160;
    });
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(()=>ChatGPTTimelineAPI.getState().activeTurnId),'u4','scrolling within the interval keeps the current marker active');
    assert.ok(await page.locator('#scroll-root').evaluate((scroll,top)=>scroll.scrollTop>top+100,alignedTop),'the page moved below the message');
    const completedBefore=await page.evaluate(()=>ChatGPTTimelineAPI.getDiagnostics().filter(e=>e.state==='completed'&&e.targetId==='u4').length);
    await page.locator('.timeline-dot[data-target-turn-id="u4"]').click();
    await page.waitForFunction(count=>ChatGPTTimelineAPI.getDiagnostics().filter(e=>e.state==='completed'&&e.targetId==='u4').length>count,completedBefore);
    assert.ok(await page.locator('#scroll-root').evaluate((scroll,top)=>Math.abs(scroll.scrollTop-top)<3,alignedTop),'clicking the active dot returns to the message position');
    await page.evaluate(()=>ChatGPTTimelineAPI.jumpToTurn('u5'));
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getDiagnostics().some(e=>e.state==='completed'&&e.targetId==='u5'));
    const response=await page.evaluate(async()=>{
      const result=await fetch('/backend-api/conversations/modern-fixture?num_turns=10',{headers:{'x-fixture-session':'existing-page-request'}});
      return result.json();
    });
    assert.equal(response.messages.length,2,'the host still receives its unmodified paged response');
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getDiagnostics().some(e=>e.event==='conversation-index'));
    await page.waitForTimeout(150);
    assert.equal(completeRequests,1,'a separate full-branch read completes the index once');
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getState().markerCount===5);

    await page.evaluate(()=>{ChatGPTTimelineAPI.jumpToTurn('u1');document.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:20}));});
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getDiagnostics().some(e=>e.reason==='manual-input'));
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(()=>fixture.entries.length),2,'cancelled history reads cannot hydrate or reveal a stale target');
    assert.equal(await page.evaluate(()=>fixture.calls),0);

    await page.evaluate(()=>{
      window.samples=[];
      const scroll=document.querySelector('#scroll-root');
      scroll.style.setProperty('scroll-behavior','smooth','important');
      scroll.addEventListener('scroll',()=>window.samples.push(scroll.scrollTop));
      window.origin=scroll.scrollTop;
      ChatGPTTimelineAPI.jumpToTurn('u2');
    });
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getDiagnostics().some(e=>e.state==='completed'&&e.targetId==='u2'),null,{timeout:6000});
    const jumped=await page.evaluate(()=>({state:ChatGPTTimelineAPI.getState(),samples:window.samples,calls:fixture.calls,historyReads:fixture.historyReads,nativeScrolls:fixture.nativeScrolls,pending:fixture.pending(),top:document.querySelector('#scroll-root').scrollTop,questionTop:document.querySelector('[data-turn-key="u2"] [data-user-message-bubble]').getBoundingClientRect().top,diagnostics:ChatGPTTimelineAPI.getDiagnostics()}));
    assert.equal(jumped.state.activeTurnId,'u2');
    assert.equal(jumped.state.markerCount,5,'virtual mounting cannot shrink the complete index');
    assert.ok(jumped.top<0,'new column-reverse scrollers retain their negative coordinate system');
    assert.ok(Math.abs(jumped.questionTop)<60,'the correct user bubble reaches the viewport focus line');
    assert.ok(new Set(jumped.samples.map(Math.round)).size>=5,'virtual targets use a real animation');
    assert.equal(jumped.nativeScrolls,0,'holding a virtual key must not expose a native scroll snap');
    assert.equal(jumped.historyReads,2,'a target absent from the native list loads history before virtual reveal');
    assert.equal(jumped.pending,null,'the native key request is released after completion');
    assert.ok(jumped.diagnostics.some(e=>e.strategy==='virtual-list-key'));
    const scroller = page.locator('#scroll-root');
    assert.deepEqual(await scroller.evaluate(el => [el.style.scrollBehavior, el.style.getPropertyPriority('scroll-behavior')]),
      ['smooth','important'], 'navigation releases the page scroll policy and its priority');
    await page.mouse.move(500, 300);
    await page.mouse.wheel(0, 240);
    await page.waitForFunction(top => Math.abs(document.querySelector('#scroll-root').scrollTop - top - 240) < 2, jumped.top,
      { timeout: 2000 });
    await scroller.evaluate(el => el.style.removeProperty('scroll-behavior'));

    await page.evaluate(()=>{ChatGPTTimelineAPI.jumpToTurn('u1');setTimeout(()=>ChatGPTTimelineAPI.jumpToTurn('u3'),10);});
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getState().activeTurnId==='u3'&&ChatGPTTimelineAPI.getDiagnostics().some(e=>e.state==='completed'&&e.targetId==='u3'));
    assert.equal(await page.evaluate(()=>fixture.pending()),null,'superseded reveals cannot retain a request');
    await page.evaluate(()=>{ChatGPTTimelineAPI.jumpToTurn('u1');document.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:20}));});
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getDiagnostics().some(e=>e.reason==='manual-input'));
    assert.equal(await page.evaluate(()=>fixture.pending()),null,'manual input releases virtual-key ownership');
    const cancelledState = await page.evaluate(() => ({active:ChatGPTTimelineAPI.getState().activeTurnId,
      top:timelineManagerInstance.scrollContainer.scrollTop,
      positions:timelineManagerInstance.markerScrollPositions,
      cached:timelineManagerInstance.markers.map(m=>[m.id,!!m.element?.isConnected]),
      events:ChatGPTTimelineAPI.getDiagnostics().slice(-15)}));
    assert.equal(cancelledState.active,'u3',JSON.stringify(cancelledState));

    await page.evaluate(()=>{fixture.failNextReveal();ChatGPTTimelineAPI.jumpToTurn('u1');});
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getDiagnostics().some(e=>e.event==='progressive-reveal-start'));
    assert.equal(await page.evaluate(()=>fixture.pending()),null);
    assert.equal(await page.evaluate(()=>ChatGPTTimelineAPI.getState().activeTurnId),'u1',
      'native reveal failures retain the requested target while the fallback searches');
    await page.evaluate(()=>document.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:20})));
    assert.equal(await page.evaluate(()=>timelineManagerInstance.navigationController.getCurrent()),null,
      'manual input cancels the fallback after a native exception');

    await page.evaluate(()=>{
      fixture.entries.push({turnKey:'u6',turn:{items:[{type:'user-message',message:'Question 6'}]}});
      document.querySelector('[data-user-message-bubble]').append(' changed');
    });
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getState().markerCount===6);
    await page.evaluate(()=>{
      fixture.entries.pop();
      document.dispatchEvent(new CustomEvent('timeline-request-conversation-index'));
    });
    assert.equal(await page.locator('.timeline-dot').count(),6,'recycling a new turn cannot revert to the older server index');

    // New chat must clear the previous complete index before React commits.
    await page.evaluate(()=>history.pushState({},'', '/'));
    assert.equal(await page.locator('.chatgpt-timeline-bar').count(),0,'New chat removes old markers synchronously');
    await page.evaluate(()=>{
      document.querySelector('#conversation').replaceChildren();
      history.pushState({},'', '/c/pending-chat');
    });
    await page.waitForTimeout(400); // pending init is waiting for its first turn
    await page.evaluate(()=>history.replaceState({},'', '/'));
    await page.evaluate(()=>{
      fixture.entries.splice(0,fixture.entries.length,{turnKey:'u1',turn:{items:[{type:'user-message',message:'New question'}]}});
      fixture.listFiber.memoizedProps.conversationId='new-chat';
      history.pushState({},'', '/c/new-chat');
      fixture.mount(['u1']);
    });
    await page.waitForFunction(()=>globalThis.ChatGPTTimelineAPI?.getState().conversationId==='new-chat'&&ChatGPTTimelineAPI.getState().markerCount===1);
    await page.waitForTimeout(900);
    assert.equal(await page.locator('.chatgpt-timeline-bar').count(),1,'cancelled initialization cannot resurrect a second manager');
    assert.deepEqual(await page.locator('.timeline-dot').evaluateAll(dots=>dots.map(dot=>dot.dataset.targetTurnId)),['u1'],'new conversation contains only its own marker');
    await page.evaluate(()=>{
      fixture.entries.push(...['u2','u3'].map(turnKey=>({turnKey,turn:{items:[{type:'user-message',message:'New question'}]}})));
      fixture.mount(['u1','u2','u3']);
    });
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getState().markerCount===3);
    const dotTops=await page.locator('.timeline-dot').evaluateAll(dots=>dots.map(dot=>dot.getBoundingClientRect().top));
    assert.ok(Math.max(...dotTops)-Math.min(...dotTops)>200,'fresh conversation markers use the timeline height');
    await page.evaluate(()=>history.pushState({},'', '/c/delayed-chat'));
    await page.waitForTimeout(450);
    assert.equal(await page.locator('.timeline-dot').count(),0,'old React DOM cannot seed a new conversation after the init delay');
    await page.evaluate(()=>fixture.mount(['u5']));
    await page.waitForFunction(()=>ChatGPTTimelineAPI.getState().conversationId==='delayed-chat'&&ChatGPTTimelineAPI.getState().markerCount===1);
    assert.deepEqual(await page.locator('.timeline-dot').evaluateAll(dots=>dots.map(dot=>dot.dataset.targetTurnId)),['u5']);

    // New chats may reuse a local turn key after the old DOM is unmounted.
    await page.evaluate(()=>{
      history.pushState({},'', '/');
      document.querySelector('#conversation').replaceChildren();
    });
    await page.evaluate(()=>{
      history.pushState({},'', '/c/reused-key-chat');
      fixture.mount(['u5']);
    });
    await page.waitForFunction(()=>globalThis.ChatGPTTimelineAPI?.getState().markerCount===1,null,{timeout:2000});
    assert.equal(await page.locator('.chatgpt-timeline-bar').isVisible(),true,'a new DOM turn with a reused key still starts the timeline');

    // First turn can commit before a provisional route receives its final id.
    await page.evaluate(()=>{
      history.pushState({},'', '/');
      document.querySelector('#conversation').replaceChildren();
      history.pushState({},'', '/c/provisional-chat');
    });
    await page.waitForTimeout(400);
    await page.evaluate(()=>{
      fixture.mount(['u2']);
      history.replaceState({},'', '/c/committed-chat');
    });
    await page.waitForFunction(()=>globalThis.ChatGPTTimelineAPI?.getState().conversationId==='committed-chat'&&ChatGPTTimelineAPI.getState().markerCount===1,null,{timeout:2000});

    // Waiting for a first message must not expire before the server commits it.
    await page.evaluate(()=>{
      history.pushState({},'', '/');
      document.querySelector('#conversation').replaceChildren();
      history.pushState({},'', '/c/slow-first-message');
    });
    await page.waitForTimeout(5700);
    await page.evaluate(()=>fixture.mount(['u3']));
    await page.waitForFunction(()=>globalThis.ChatGPTTimelineAPI?.getState().conversationId==='slow-first-message'&&ChatGPTTimelineAPI.getState().markerCount===1,null,{timeout:2000});
    assert.equal(await page.locator('.chatgpt-timeline-bar').count(),1,'first message creates exactly one timeline after a slow commit');

    // Real ChatGPT can keep the old conversation mounted in a retained view.
    // That old node must not block the first turn or widen the new scroll root.
    await page.evaluate(()=>{
      history.pushState({},'', '/');
      const previous=document.querySelector('#conversation');
      const retained=document.createElement('div');
      retained.id='retained-view';retained.style.display='none';
      retained.append(previous);document.body.append(retained);
      history.pushState({},'', '/c/retained-dom-chat');
      const current=document.createElement('main');
      current.id='active-conversation';
      current.setAttribute('data-thread-user-message-navigation-content','');
      current.style.cssText='height:4200px;flex-shrink:0;position:relative;width:100%';
      const turn=previous.querySelector('[data-turn-key]').cloneNode(true);
      turn.dataset.turnKey='u4';turn.style.top='920px';
      current.append(turn);document.querySelector('#scroll-root').append(current);
    });
    await page.waitForFunction(()=>globalThis.ChatGPTTimelineAPI?.getState().conversationId==='retained-dom-chat'&&ChatGPTTimelineAPI.getState().markerCount===1,null,{timeout:2000});
    assert.equal(await page.locator('#retained-view [data-turn-key]').count(),1,'the old turn stays mounted throughout the regression');
    assert.deepEqual(await page.locator('.timeline-dot').evaluateAll(dots=>dots.map(dot=>dot.dataset.targetTurnId)),['u4'],'only the new conversation supplies timeline markers');
    assert.equal(await page.evaluate(()=>timelineManagerInstance.conversationContainer.id),'active-conversation','the root excludes the retained old conversation');
    assert.equal(await page.evaluate(()=>ChatGPTTimelineAPI.getState().mountedCount),1);
    assert.deepEqual(errors,[],'no initialization or navigation exception is allowed');
    await page.close();
    console.log('ok - modern timeline boot, complete indexing, reversed scrolling, virtual reveal, cancellation, and streaming updates');
  } finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
