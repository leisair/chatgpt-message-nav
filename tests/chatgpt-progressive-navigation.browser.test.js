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
    response.end(fs.readFileSync(path.join(__dirname, 'fixtures/chatgpt-paged-scroll.html')));
  }));
  const browser = await chromium.launch({ headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  try {
    for (const reverse of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/c/paged-fixture${reverse ? '?reverse' : ''}`);
      await page.addStyleTag({ path: path.join(root, 'extension/styles-chatgpt.css') });
      for (const script of ['chatgpt-conversation-utils.js', 'fiber-bridge-chatgpt.js',
        'chatgpt-initial-jump-utils.js', 'chatgpt-navigation-controller.js',
        'chatgpt-page-adapter.js', 'chatgpt-diagnostics.js', 'content-chatgpt.js']) {
        await page.addScriptTag({ path: path.join(root, 'extension', script) });
      }
      await page.waitForFunction(() => globalThis.ChatGPTTimelineAPI?.getState().markerCount === 6
        && timelineManagerInstance.initialJumpReady);
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
        detail: { conversationId: 'paged-fixture', complete: true, turns: fixture.turns }
      })));
      assert.equal(await page.evaluate(() => ChatGPTTimelineAPI.getState().markerCount), 42);
      assert.equal(await page.locator('[data-turn-key]').count(), 6);

      const preview = page.locator('.timeline-tooltip.visible');
      if (!reverse) {
        await page.locator('#scroll-root').focus();
        await page.keyboard.press('Tab');
        const focusedMarker = page.locator('.timeline-dot:focus-visible');
        assert.equal(await preview.innerText({ timeout: 1500 }), await focusedMarker.getAttribute('aria-label'));
        await page.mouse.click(640, 300);
        await preview.waitFor({ state: 'hidden', timeout: 1500 });
      }

      async function jumpOnce(id, { clickMarker = false, leaveDuringReveal = false } = {}) {
        if (clickMarker) {
          const dot = page.locator(`.timeline-dot[data-target-turn-id="${id}"]`);
          await dot.hover();
          await dot.click();
        } else {
          await page.evaluate(id => ChatGPTTimelineAPI.jumpToTurn(id), id);
        }
        const requestId = await page.evaluate(() => timelineManagerInstance.navigationController.getCurrent()?.requestId);
        if (clickMarker) {
          const status = page.locator('.timeline-navigation-status');
          assert.equal(await status.isVisible(), false);
          assert.equal(await preview.innerText(), `Question ${id.slice(1)}`);
          if (leaveDuringReveal) {
            await page.mouse.move(640, 300);
            await preview.waitFor({ state: 'hidden', timeout: 1500 });
            assert.equal(await status.isVisible(), false, 'loading history stays quiet after leaving the marker');
          }
        }
        try {
          await page.waitForFunction(requestId => ChatGPTTimelineAPI.getDiagnostics().some(event =>
            event.requestId === requestId && ['completed', 'failed'].includes(event.state)), requestId,
          { timeout: 20000 });
        } catch (error) {
          console.error(await page.evaluate(() => ({state:ChatGPTTimelineAPI.getState(),
            events:ChatGPTTimelineAPI.getDiagnostics(),loads:fixture.historyLoads,
            top:document.querySelector('#scroll-root').scrollTop})));
          throw error;
        }
        const result = await page.evaluate(({ id, requestId }) => {
          const manager = timelineManagerInstance;
          const target = manager.resolvePendingJumpTarget({ targetId: id })?.targetElement;
          return { events: ChatGPTTimelineAPI.getDiagnostics().filter(event => event.requestId === requestId),
            actual: manager.scrollContainer.scrollTop,
            expected: target ? manager.getTargetScrollTop(target) : null,
            active: manager.activeTurnId, loads: fixture.historyLoads,
            timers: manager.virtualJumpTimers.size,
            statusHidden: manager.ui.navigationStatus?.hidden ?? true };
        }, { id, requestId });
        assert.ok(result.events.some(event => event.state === 'completed'), JSON.stringify(result));
        result.duration = result.events.find(event => event.state === 'completed').at - result.events[0].at;
        assert.ok(result.events.some(event => event.strategy === 'progressive-scroll'),
          'a page without discoverable private React APIs must still navigate');
        assert.equal(result.active, id);
        assert.ok(Math.abs(result.actual - result.expected) <= 2, JSON.stringify(result));
        assert.equal(result.timers, 0);
        assert.equal(result.statusHidden, true);
        if (clickMarker) {
          await page.mouse.move(640, 300);
          await preview.waitFor({ state: 'hidden', timeout: 1500 });
        }
        return result;
      }
      const first = await jumpOnce('u1', { clickMarker: true });
      assert.ok(first.loads >= 5, 'one click must load multiple older history pages');
      assert.ok(first.duration < 2500, `six older history pages took ${first.duration} ms`);
      // The site may retain its latest row while showing older content, then
      // recycle that row on the first downward scroll. This begins as mounted
      // navigation and must recover without a second user click.
      await page.evaluate(() => fixture.retainLatestUntilScroll());
      await page.waitForTimeout(400);
      const down = await jumpOnce('u42');
      assert.ok(down.events.some(event => event.state === 'animating' && event.strategy === 'mounted-dom'),
        'the retained bottom row first enters ordinary mounted navigation');
      assert.ok(!down.events.some(event => event.state === 'failed'),
        'recycling that bottom row must not terminate the user navigation');
      assert.equal(down.events.filter(event => event.state === 'revealing' && event.previousState === null).length, 1,
        'recovery retains the original user request');
      // Also cover the real-site failure path: native reveal mounts a distant
      // target briefly, but drops it once controlled animation begins.
      await page.evaluate(() => {
        window.transientBridge = event => {
          event.stopImmediatePropagation();
          document.dispatchEvent(new CustomEvent('timeline-scroll-turn-result', {
            detail:{...event.detail,handled:true,strategy:'virtual-list-key'}
          }));
          setTimeout(() => fixture.retainTurnUntilScroll(event.detail.targetId), 24);
        };
        document.addEventListener('timeline-request-scroll-turn', transientBridge, true);
      });
      const transient = await jumpOnce('u1');
      assert.ok(transient.events.some(event => event.state === 'animating' && event.strategy === 'virtual-list-key'));
      assert.ok(transient.events.some(event => event.event === 'progressive-reveal-start'
        && event.reason === 'animation-target-recycled'));
      assert.ok(!transient.events.some(event => event.state === 'failed'));
      assert.equal(await page.evaluate(() => timelineManagerInstance.scrollAnchoringLockCount), 0,
        'resumed navigation releases its transferred anchoring lock');
      await page.evaluate(() => document.removeEventListener('timeline-request-scroll-turn', transientBridge, true));
      if (!reverse) {
        // A bridge can accept a request and never materialize its target.
        // A late failure from that abandoned request must not kill fallback.
        await page.evaluate(() => {
          fixture.resetToBottom();
          window.stalledBridge = event => {
            event.stopImmediatePropagation();
            const reply = { ...event.detail, handled:true, strategy:'virtual-list-key', timeoutMs:2400 };
            document.dispatchEvent(new CustomEvent('timeline-scroll-turn-result', {detail:reply}));
            setTimeout(() => document.dispatchEvent(new CustomEvent('timeline-scroll-turn-result', {
              detail:{...reply,handled:false,reason:'late-native-failure'}
            })), 450);
          };
          document.addEventListener('timeline-request-scroll-turn', stalledBridge, true);
        });
        const pending = await jumpOnce('u1');
        const localStart = pending.events.find(event => event.event === 'progressive-reveal-start');
        assert.equal(localStart?.reason, 'key-pending');
        assert.ok(localStart.at - pending.events[0].at < 600, 'start moving while native hydration is pending');
        assert.ok(pending.duration < 2600, `pending key and six pages took ${pending.duration} ms`);
        assert.ok(!pending.events.some(event => event.state === 'failed'));
        await page.evaluate(() => document.removeEventListener('timeline-request-scroll-turn', stalledBridge, true));
      }
      await page.evaluate(() => fixture.resetToTop());
      await page.waitForTimeout(400);
      const last = await jumpOnce('u42', { clickMarker: true, leaveDuringReveal: true });
      assert.ok(last.duration < 2500, `six newer history pages took ${last.duration} ms`);

      // Last click wins even while history pages are still loading.
      await page.evaluate(() => { fixture.resetToBottom(); ChatGPTTimelineAPI.jumpToTurn('u1'); });
      await page.waitForFunction(() => timelineManagerInstance.virtualJumpSession?.progressive);
      const superseded = await page.evaluate(() => {
        const old = timelineManagerInstance.navigationController.getCurrent().requestId;
        ChatGPTTimelineAPI.jumpToTurn('u42');
        return old;
      });
      await page.waitForFunction(() => !timelineManagerInstance.navigationController.getCurrent());
      assert.equal(await page.evaluate(() => timelineManagerInstance.activeTurnId), 'u42');
      assert.ok(await page.evaluate(requestId => ChatGPTTimelineAPI.getDiagnostics().some(event =>
        event.requestId === requestId && event.state === 'cancelled'), superseded));

      // Manual input cancels all scheduled movement, including at a loading edge.
      await page.evaluate(() => { fixture.resetToBottom(); ChatGPTTimelineAPI.jumpToTurn('u1'); });
      await page.waitForFunction(() => timelineManagerInstance.virtualJumpSession?.progressive);
      const cancelled = await page.evaluate(reverse => {
        if (reverse) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        else document.querySelector('.timeline-dot').dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 20 }));
        return document.querySelector('#scroll-root').scrollTop;
      }, reverse);
      await page.waitForTimeout(350);
      assert.equal(await page.locator('#scroll-root').evaluate(element => element.scrollTop), cancelled);
      assert.equal(await page.evaluate(() => timelineManagerInstance.virtualJumpTimers.size), 0);
      assert.equal(await page.evaluate(() => timelineManagerInstance.navigationController.getCurrent()), null);
      assert.equal(await page.locator('.timeline-navigation-status').isVisible(), false);

      if (!reverse) {
        // The index can contain a turn that never mounts between two real rows.
        await page.evaluate(() => {
          fixture.resetToBottom();
          const turns = fixture.turns.slice();
          turns.splice(34, 0, { id: 'missing-row', summary: 'Missing' });
          document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
            detail: { conversationId: 'paged-fixture', complete: true, turns }
          }));
          ChatGPTTimelineAPI.jumpToTurn('missing-row');
        });
        await page.waitForFunction(() => ChatGPTTimelineAPI.getDiagnostics().some(event =>
          event.targetId === 'missing-row' && event.state === 'failed'
          && event.reason === 'target-skipped-after-native-reveal'), null, { timeout: 8000 });
        assert.equal(await page.evaluate(() => timelineManagerInstance.virtualJumpTimers.size), 0);

        // Reaching an unloaded edge is not a successful jump. A stalled site
        // must stop by itself and tell the user rather than loop indefinitely.
        await page.evaluate(() => {
          fixture.blockHistory = true;
          fixture.resetToBottom();
          ChatGPTTimelineAPI.jumpToTurn('u1');
        });
        await page.waitForFunction(() => ChatGPTTimelineAPI.getDiagnostics().some(event =>
          event.state === 'failed' && event.reason === 'progressive-history-stalled'), null, {timeout:10000});
        assert.equal(await page.evaluate(() => timelineManagerInstance.virtualJumpTimers.size), 0);
        assert.match(await page.locator('.timeline-navigation-status').innerText(), /未能定位/);
        assert.equal(await page.evaluate(() => timelineManagerInstance.navigationController.getCurrent()), null);
        await page.evaluate(() => { fixture.blockHistory = false; });
      }

      // Route changes retire the progressive owner before any delayed scroll.
      const retired = await page.evaluate(() => {
        fixture.resetToBottom(); ChatGPTTimelineAPI.jumpToTurn('u1');
        const manager = timelineManagerInstance;
        history.pushState({}, '', '/c/other-fixture');
        window.retiredManager = manager;
        return { destroyed: manager.destroyed, timers: manager.virtualJumpTimers.size };
      });
      assert.equal(retired.destroyed, true);
      assert.equal(retired.timers, 0);
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => retiredManager.navigationController.getCurrent()), null);
      assert.equal(await page.locator('.timeline-navigation-status').count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('ok - distant jumps load history in both directions, marker previews dismiss, and cancellation, replacement and route cleanup remain immediate');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
