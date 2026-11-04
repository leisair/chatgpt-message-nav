const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');
const root = path.resolve(__dirname, '..');

async function main() {
  const server = await listenForBrowser(http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(fs.readFileSync(path.join(__dirname, 'fixtures/chatgpt-modern-list.html')));
  }));
  const browser = await chromium.launch({ headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/c/modern-fixture`);
    await page.evaluate(() => {
      const root = document.querySelector('#conversation');
      const template = root.querySelector('[data-turn-key]');
      const fiber = template[Object.keys(template).find(key => key.startsWith('__reactFiber'))];
      const allEntries = Array.from({ length: 22 }, (_, index) => ({ turnKey: `u${index + 1}`,
        turn: { items: [{ type: 'user-message', message: `Question ${index + 1}` }] } }));
      const lastSix = allEntries.slice(-6).map(entry => entry.turnKey);
      const mountedRequests = new Set();
      root.style.height = '18000px';
      fixture.replacements = 0;
      fixture.replacementMode = 'bubble';
      fixture.mount = ids => {
        root.replaceChildren(...ids.map(id => {
          const turn = template.cloneNode(true);
          turn.dataset.turnKey = id;
          turn.style.top = `${(Number(id.slice(1)) - 1) * 800 + 160}px`;
          turn.querySelector('[data-user-message-bubble]').textContent = `Question ${id}`;
          turn.__reactFiber$fixture = fiber;
          return turn;
        }));
      };
      fixture.entries.splice(0, fixture.entries.length, ...allEntries.slice(-6));
      fixture.mount(lastSix);
      const api = fixture.listFiber.memoizedState.memoizedState[0];
      api.scrollToKey = (id, _anchor, options = {}) => new Promise(resolve => {
        const timer = setTimeout(() => {
          if (!options.signal?.aborted) fixture.mount([...new Set([id, ...lastSix])]);
        }, 32);
        options.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      const search = fixture.listFiber.return.updateQueue.memoCache.data[0][0];
      search.search = async (_query, options = {}) => {
        fixture.historyReads++;
        await new Promise(resolve => setTimeout(resolve, 48));
        options.signal?.throwIfAborted();
        fixture.entries.splice(0, fixture.entries.length, ...allEntries);
        return [];
      };
      fixture.completeIndex = allEntries.map(entry => ({ id: entry.turnKey, summary: '' }));
      document.querySelector('#scroll-root').addEventListener('scroll', () => {
        const session = typeof timelineManagerInstance === 'undefined'
          ? null : timelineManagerInstance?.navigationController.getCurrent();
        if (session?.state !== 'animating' || mountedRequests.has(session.requestId)) return;
        mountedRequests.add(session.requestId);
        const turn = root.querySelector(`[data-turn-key="${session.targetId}"]`);
        if (!turn) return;
        if (fixture.replacementMode === 'bubble') {
          const bubble = turn.querySelector('[data-user-message-bubble]');
          bubble.replaceWith(bubble.cloneNode(true));
        } else {
          const replacement = turn.cloneNode(true);
          replacement.__reactFiber$fixture = fiber;
          if (fixture.replacementMode === 'rekey') {
            // A still-connected marker reference can now represent another row.
            turn.dataset.turnKey = 'recycled-row';
            turn.style.top = '100px';
            root.append(replacement);
          } else {
            turn.replaceWith(replacement);
          }
        }
        fixture.replacements++;
      });
    });
    await page.addStyleTag({ path: path.join(root, 'extension/styles-chatgpt.css') });
    for (const script of ['chatgpt-conversation-utils.js', 'fiber-bridge-chatgpt.js',
      'chatgpt-initial-jump-utils.js', 'chatgpt-navigation-controller.js',
      'chatgpt-page-adapter.js', 'chatgpt-diagnostics.js', 'content-chatgpt.js']) {
      await page.addScriptTag({ path: path.join(root, 'extension', script) });
    }
    await page.waitForFunction(() => globalThis.ChatGPTTimelineAPI?.getState().markerCount === 6
      && timelineManagerInstance.initialJumpReady);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
      detail: { conversationId: 'modern-fixture', complete: true, turns: fixture.completeIndex }
    })));
    assert.equal(await page.evaluate(() => ChatGPTTimelineAPI.getState().markerCount), 22);
    assert.equal(await page.locator('[data-turn-key]').count(), 6,
      'the conversation starts at the bottom with only the final six turns mounted');

    for (const [id, mode] of [['u1', 'bubble'], ['u12', 'turn'], ['u22', 'rekey']]) {
      await page.evaluate(({ id, mode }) => {
        fixture.replacementMode = mode;
        ChatGPTTimelineAPI.jumpToTurn(id);
      }, { id, mode });
      try {
        await page.waitForFunction(id => ChatGPTTimelineAPI.getDiagnostics().some(event =>
          event.targetId === id && ['completed', 'failed'].includes(event.state)), id, { timeout: 5000 });
      } catch (error) {
        console.error(await page.evaluate(() => ({ state: ChatGPTTimelineAPI.getState(),
          events: ChatGPTTimelineAPI.getDiagnostics(), replacements: fixture.replacements })));
        throw error;
      }
      const result = await page.evaluate(id => {
        const manager = timelineManagerInstance;
        const turn = document.querySelector(`[data-turn-key="${id}"]`);
        const bubble = turn?.querySelector('[data-user-message-bubble]');
        return { events: ChatGPTTimelineAPI.getDiagnostics().filter(event => event.targetId === id),
          active: manager.activeTurnId, actual: manager.scrollContainer.scrollTop,
          expected: bubble ? manager.getTargetScrollTop(bubble) : null,
          replacements: fixture.replacements, historyReads: fixture.historyReads };
      }, id);
      assert.ok(result.events.some(event => event.state === 'completed'),
        `replacing the ${mode} must not fail navigation: ${JSON.stringify(result)}`);
      assert.ok(!result.events.some(event => ['cancelled', 'failed'].includes(event.state)),
        'history hydration and summary refreshes must preserve the current navigation');
      assert.equal(result.active, id);
      assert.ok(Math.abs(result.actual - result.expected) <= 2,
        `navigation must align the current message, including recycled rows: ${JSON.stringify(result)}`);
    }
    assert.equal(await page.evaluate(() => fixture.replacements), 3);
    assert.equal(await page.evaluate(() => fixture.historyReads), 1,
      'the first target requires native history hydration; later targets reuse the loaded list');

    // An expanded index is compatible while the original branch order remains.
    await page.evaluate(() => ChatGPTTimelineAPI.jumpToTurn('u1'));
    await page.waitForFunction(() => timelineManagerInstance.virtualJumpSession?.state === 'animating');
    const expanded = await page.evaluate(() => {
      const manager = timelineManagerInstance;
      const session = manager.navigationController.getCurrent();
      const frame = manager.navigationController.animationFrameId;
      fixture.entries.unshift({ turnKey: 'older', turn: {
        items: [{ type: 'user-message', message: 'Earlier history' }] } });
      const turns = ChatGPTConversationUtils.extractUserTurnsFromEntries(fixture.entries);
      document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
        detail: { conversationId: 'modern-fixture', complete: true, turns }
      }));
      return { sameSession: manager.navigationController.getCurrent() === session,
        sameFrame: manager.navigationController.animationFrameId === frame,
        targetIndex: session.targetIndex, requestId: session.requestId };
    });
    assert.equal(expanded.sameSession, true, 'adding earlier history retains the navigation owner');
    assert.equal(expanded.sameFrame, true, 'a compatible index does not restart the animation');
    assert.equal(expanded.targetIndex, 1, 'the target order tracks newly loaded earlier history');
    await page.waitForFunction(requestId => ChatGPTTimelineAPI.getDiagnostics().some(event =>
      event.requestId === requestId && event.state === 'completed'), expanded.requestId);

    // Removing or reordering the branch still retires the old request.
    for (const mode of ['remove', 'reorder']) {
      const cancelled = await page.evaluate(mode => {
        const manager = timelineManagerInstance;
        ChatGPTTimelineAPI.jumpToTurn('u12');
        const requestId = manager.navigationController.getCurrent().requestId;
        let turns = ChatGPTConversationUtils.extractUserTurnsFromEntries(fixture.entries);
        if (mode === 'remove') turns = turns.filter(turn => turn.id !== 'u12');
        else turns = turns.reverse();
        document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
          detail: { conversationId: 'modern-fixture', complete: true, turns }
        }));
        return { requestId, navigation: manager.navigationController.getCurrent() };
      }, mode);
      assert.equal(cancelled.navigation, null, 'an incompatible branch index cancels immediately');
      await page.waitForTimeout(150);
      const events = await page.evaluate(requestId => ChatGPTTimelineAPI.getDiagnostics()
        .filter(event => event.requestId === requestId), cancelled.requestId);
      assert.ok(events.some(event => event.state === 'cancelled' && event.reason === 'conversation-index-changed'));
      assert.ok(!events.some(event => event.state === 'completed'), 'cancelled reveal callbacks cannot complete later');
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
        detail: { conversationId: 'modern-fixture', complete: true,
          turns: ChatGPTConversationUtils.extractUserTurnsFromEntries(fixture.entries) }
      })));
    }

    await page.evaluate(() => {
      ChatGPTTimelineAPI.jumpToTurn('u12');
      document.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 20 }));
    });
    assert.equal(await page.evaluate(() => timelineManagerInstance.navigationController.getCurrent()), null,
      'manual input still cancels a pending long-distance jump');
    assert.deepEqual(errors, []);
    console.log('ok - long-conversation navigation survives bubble replacement, turn replacement and connected row recycling');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
