const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

// Use the popup and real content scripts. Count distinct viewport positions
// between click and verified arrival so a slow search cannot pass by ending
// at the right bubble.
async function jump(page, id) {
  const selector = '.timeline-dot[data-target-turn-id="' + id + '"]';
  await page.locator(selector).waitFor({state:'attached'});
  await page.evaluate(selector => {
    const scroll = document.querySelector('#scroll-root');
    window.travel = { start:performance.now(), positions:[scroll.scrollTop], alignedFrames:0, initialLoads:fixture.historyLoads || 0 };
    scroll.onscroll = () => travel.positions.push(scroll.scrollTop);
    document.querySelector(selector).click();
  }, selector);
  await page.waitForFunction(id => {
    const bar = document.querySelector('.chatgpt-timeline-bar');
    const row = document.querySelector('[data-turn-key="' + id + '"] [data-user-message-bubble]');
    const aligned = row && Math.abs(row.getBoundingClientRect().top - 14) <= 2 && !bar.hasAttribute('aria-busy')
      && bar.querySelector('.timeline-dot.active')?.dataset.targetTurnId === id;
    travel.alignedFrames = aligned ? travel.alignedFrames + 1 : 0;
    return travel.alignedFrames >= 4;
  }, id, { timeout:15000 }).catch(async error => {
    console.error('Jump did not settle', await page.evaluate(id => ({
      id, top:document.querySelector('#scroll-root').scrollTop, active:document.querySelector('.timeline-dot.active')?.dataset.targetTurnId,
      target:document.querySelector('[data-turn-key="' + id + '"] [data-user-message-bubble]')?.getBoundingClientRect().top,
      locations:travel.positions.slice(-12), calls:fixture.calls, loads:fixture.historyLoads,
      status:document.querySelector('.timeline-navigation-status')?.textContent
    }), id));
    throw error;
  });
  return page.evaluate(() => ({
    ms:Math.round(performance.now() - travel.start),
    positions:new Set([...travel.positions,document.querySelector('#scroll-root').scrollTop].map(Math.round)).size,
    loads:(fixture.historyLoads || 0) - travel.initialLoads, calls:fixture.calls
  }));
}

async function main() {
  const extension = path.resolve(__dirname, '../extension');
  const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', name + '.html'), 'utf8');
  const context = await chromium.launchPersistentContext('', { channel:'chromium', headless:true,
    args:['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const settings = await context.newPage();
    await settings.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html');
    const page = await context.newPage();
    await page.route('https://chatgpt.com/**', route => route.fulfill({contentType:'text/html',
      body:route.request().url().includes('/c/modern-fixture') ? fixture('chatgpt-modern-list') : fixture('chatgpt-paged-scroll')
    }));
    async function sampleMotion(mode) {
      await settings.locator('[data-pref=jumpMotion]').selectOption(mode);
      await page.goto('https://chatgpt.com/c/modern-fixture');
      await page.locator('.timeline-dot[data-target-turn-id=u4]').waitFor();
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
        detail:{conversationId:'modern-fixture',complete:true,turns:['u1','u2','u3','u4','u5'].map(id => ({id,summary:id}))}
      })));
      const keyed = await jump(page, 'u2');
      const mounted = await jump(page, 'u4');
      const paged = [];
      for (const reverse of [false,true]) {
        await page.goto('https://chatgpt.com/c/paged-fixture' + (reverse ? '?reverse' : ''));
        await page.locator('.timeline-dot').first().waitFor();
        await page.evaluate(() => document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
          detail:{conversationId:'paged-fixture',complete:true,turns:fixture.turns}
        })));
        paged.push(await jump(page, 'u1'));
        await page.evaluate(() => fixture.resetToTop());
        paged.push(await jump(page, 'u42'));
      }
      return {keyed,mounted,paged};
    }
    const smooth = await sampleMotion('smooth');
    for (const sample of [smooth.keyed, smooth.mounted, ...smooth.paged]) {
      assert.ok(sample.positions >= 5, 'smooth mode travels through multiple viewport positions');
    }
    assert.ok(smooth.mounted.ms < 550, 'a mounted target settles in a short glide');
    for (const sample of smooth.paged) {
      assert.equal(sample.loads, 6);
      assert.ok(sample.ms < 2500, 'speed scales with the physical distance to the loaded page edge');
    }
    console.log('Smooth navigation samples:', JSON.stringify(smooth));
    const {keyed,mounted,paged} = await sampleMotion('instant');
    await page.evaluate(() => {
      fixture.resetToTop();
      // Attach the retained row in the click turn itself so a pending reset
      // scroll cannot recycle it before the extension receives the click.
      document.addEventListener('click', () => fixture.retainLatestUntilScroll(), {capture:true, once:true});
    });
    const recycled = await jump(page, 'u42');
    assert.equal(recycled.loads, 6, 'recycling the destination must still load the real target');

    await page.evaluate(() => {
      fixture.resetToBottom();
      document.addEventListener('timeline-request-scroll-turn', event => {
        event.stopImmediatePropagation();
        document.dispatchEvent(new CustomEvent('timeline-scroll-turn-result', {
          detail:{...event.detail, handled:true, timeoutMs:10000, strategy:'virtual-list-key'}
        }));
      }, {capture:true, once:true});
    });
    const pendingKey = await jump(page, 'u1');
    assert.equal(pendingKey.loads, 6);
    assert.ok(pendingKey.ms < 4000, 'a pending page request must not block local seeking until its 10s timeout');

    await page.evaluate(() => { fixture.resetToBottom(); fixture.blockHistory = true; });
    await page.locator('.timeline-dot[data-target-turn-id=u1]').evaluate(dot => dot.click());
    const rail = page.locator('.chatgpt-timeline-bar');
    await page.waitForFunction(() => document.querySelector('.chatgpt-timeline-bar').hasAttribute('aria-busy'));
    await page.mouse.move(450,300);
    await page.mouse.wheel(0,240);
    await page.waitForFunction(() => !document.querySelector('.chatgpt-timeline-bar').hasAttribute('aria-busy'));
    await page.waitForTimeout(100);
    const stopped = await page.locator('#scroll-root').evaluate(el => el.scrollTop);
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#scroll-root').evaluate(el => el.scrollTop), stopped, 'cancelled seeks have no late writes');
    assert.equal(await rail.locator('[data-target-turn-id=u1].active').count(), 0);
    // A virtual list can render only the current row, with no keyed reveal
    // API and an answer much taller than the viewport. Changing the window
    // invalidates naive average-height projections in both directions.
    async function sampleUnevenWindows(mode) {
      await settings.locator('[data-pref=jumpMotion]').selectOption(mode);
      await page.goto('https://chatgpt.com/c/modern-fixture');
      await page.locator('.timeline-dot').first().waitFor();
      await page.evaluate(() => {
        const scroller = document.querySelector('#scroll-root');
        const root = document.querySelector('#conversation');
        const heights = [440,9600,270,180,180,9400,1100,750,220,230,160,230,500,620,400,800];
        const offsets = [];
        let total = 0;
        for (const h of heights) { offsets.push(total); total += h; }
        root.style.height = total + 800 + 'px';
        scroller.style.flexDirection = 'column';
        function mountWindow() {
          const i = Math.max(0, offsets.findLastIndex(y => y <= scroller.scrollTop + 15));
          const id = 'u' + (i + 1);
          if (root.children.length === 1 && root.firstElementChild.dataset.turnKey === id) return;
          fixture.mount([id]);
          const row = root.firstElementChild;
          delete row.__reactFiber$fixture;
          row.style.top = offsets[i] + 'px';
          row.style.height = heights[i] + 'px';
          if (i === 1) row.querySelector('[data-user-message-bubble]').remove();
        }
        scroller.scrollTop = 7000;
        scroller.addEventListener('scroll', mountWindow);
        mountWindow();
        document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
          detail:{conversationId:'modern-fixture',complete:true,turns:offsets.map((_,i)=>({id:'u'+(i+1),summary:'Question '+(i+1)}))}
        }));
      });
      const uneven = await jump(page, 'u4');
      await page.evaluate(() => fixture.mount([]));
      const emptyWindow = await jump(page, 'u10');
      return {uneven, emptyWindow};
    }
    const {uneven, emptyWindow} = await sampleUnevenWindows('instant');
    assert.ok(uneven.positions <= 16, 'nonuniform rows converge in discrete probes');
    assert.ok(emptyWindow.positions <= 16, 'a spacer-only window can restart seeking from the known index');
    const irregular = await sampleUnevenWindows('smooth');
    for (const sample of Object.values(irregular)) {
      assert.ok(sample.positions >= 5, 'smooth motion stays visible across uneven rows and spacers');
      assert.ok(sample.ms < 1400, 'a long answer does not force a viewport-by-viewport scan');
    }
    console.log('Smooth nonuniform navigation samples:', JSON.stringify(irregular));

    console.log('Instant navigation samples:', JSON.stringify({keyed,mounted,paged,recycled,pendingKey,uneven}));
    assert.equal(keyed.calls, 1);
    assert.ok(keyed.positions <= 2, 'keyed reveal should wait in place then jump directly');
    assert.ok(mounted.positions <= 2, 'mounted instant jump must not ease through intermediate positions');
    for (const sample of paged) {
      assert.equal(sample.loads, 6);
      assert.ok(sample.positions <= 18, 'paged history should seek directly per loaded window');
    }
  } finally { await context.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
