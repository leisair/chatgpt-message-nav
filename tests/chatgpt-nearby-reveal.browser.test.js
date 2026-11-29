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
    for (const reverse of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/c/modern-fixture`);
      await page.evaluate(reverse => {
        const scroll = document.querySelector('#scroll-root');
        const root = document.querySelector('#conversation');
        scroll.style.flexDirection = reverse ? 'column-reverse' : 'column';
        const ids = ['u1', 'u2', 'u3', 'u4', 'u5'];
        fixture.entries.splice(0, fixture.entries.length, ...ids.map(id => ({ turnKey: id,
          turn: { items: [{ type: 'user-message', message: `Question ${id}` }] } })));
        fixture.mount(ids);
        const templates = new Map([...root.children].map(turn => [turn.dataset.turnKey, turn.cloneNode(true)]));
        const positions = { u1: 100, u2: 700, u3: 1360, u4: 1980, u5: 3500 };
        fixture.positions = positions;
        fixture.renderNearby = () => {
          if (fixture.blockNearby) return;
          const top = scroll.scrollTop + (reverse ? 3600 : 0);
          // Keep previous messages mounted, but mount upcoming messages only
          // when normal viewport movement brings them within 40 px of the view.
          for (const id of ids) {
            if (positions[id] > top + 640 || root.querySelector(`[data-turn-key="${id}"]`)) continue;
            const turn = templates.get(id).cloneNode(true);
            turn.__reactFiber$fixture = { return: fixture.listFiber };
            turn.style.top = `${positions[id]}px`;
            root.append(turn);
          }
        };
        fixture.resetNearby = (id = 'u2') => {
          fixture.blockNearby = false;
          root.replaceChildren();
          scroll.scrollTop = positions[id] - 14 - (reverse ? 3600 : 0);
          fixture.renderNearby();
        };
        fixture.resetNearby();
        scroll.addEventListener('scroll', fixture.renderNearby);
        // A native reveal remains available, but its initial geometry is stale.
        // Nearby navigation should not need it at all.
        const api = fixture.listFiber.memoizedState.memoizedState[0];
        api.scrollToKey = async (id, _anchor, options = {}) => {
          fixture.calls++;
          scroll.scrollTop += 1800;
          await new Promise(resolve => setTimeout(resolve, 80));
          if (options.signal?.aborted) return;
          let turn = root.querySelector(`[data-turn-key="${id}"]`);
          if (!turn) {
            turn = templates.get(id).cloneNode(true);
            turn.__reactFiber$fixture = { return: fixture.listFiber };
            root.append(turn);
          }
          turn.style.top = `${positions[id]}px`;
        };
      }, reverse);
      await page.addStyleTag({ path: path.join(root, 'extension/styles-chatgpt.css') });
      for (const script of ['chatgpt-conversation-utils.js', 'fiber-bridge-chatgpt.js',
        'chatgpt-initial-jump-utils.js', 'chatgpt-navigation-controller.js',
        'chatgpt-page-adapter.js', 'chatgpt-diagnostics.js', 'content-chatgpt.js']) {
        await page.addScriptTag({ path: path.join(root, 'extension', script) });
      }
      await page.waitForFunction(() => globalThis.ChatGPTTimelineAPI?.getState().markerCount === 5
        && timelineManagerInstance.initialJumpReady);
      async function jump(id) {
        const before = await page.evaluate(id => {
          const manager = timelineManagerInstance;
          window.nearbySamples = [manager.scrollContainer.scrollTop];
          window.statusShown = false;
          const status = manager.setNavigationStatus.bind(manager);
          manager.setNavigationStatus = (...args) => { if (args[0]) statusShown = true; return status(...args); };
          window.sampleScroll = () => nearbySamples.push(manager.scrollContainer.scrollTop);
          manager.scrollContainer.addEventListener('scroll', sampleScroll);
          const mounted = !!manager.resolvePendingJumpTarget({ targetId: id })?.targetElement;
          ChatGPTTimelineAPI.jumpToTurn(id);
          return { mounted, requestId: manager.navigationController.getCurrent()?.requestId };
        }, id);
        await page.waitForFunction(() => !timelineManagerInstance.navigationController.getCurrent(), null, { timeout: 6000 });
        const result = await page.evaluate(({ id, requestId }) => {
          const manager = timelineManagerInstance;
          manager.scrollContainer.removeEventListener('scroll', sampleScroll);
          const target = manager.resolvePendingJumpTarget({ targetId: id })?.targetElement;
          return { calls: fixture.calls, samples: nearbySamples, statusShown,
            expected: target ? manager.getTargetScrollTop(target) : null,
            actual: manager.scrollContainer.scrollTop, locks: manager.scrollAnchoringLockCount,
            events: ChatGPTTimelineAPI.getDiagnostics().filter(event => event.requestId === requestId) };
        }, { id, requestId: before.requestId });
        return { ...result, mounted: before.mounted };
      }
      const down = await jump('u3');
      assert.equal(down.mounted, false, 'the third bubble is absent at click time');
      assert.equal(down.calls, 0, 'nearby downward navigation must not invoke stale native reveal');
      assert.equal(down.statusShown, false, 'a nearby reveal does not enter the history-search UI');
      assert.ok(down.events.some(event => event.state === 'completed'), JSON.stringify(down));
      assert.ok(Math.abs(down.expected - down.actual) <= 2, JSON.stringify(down));
      assert.ok(down.samples.every((top, i, all) => !i || top >= all[i - 1] - 1), JSON.stringify(down.samples));
      assert.ok(down.samples.every(top => top <= down.expected + 2), 'no overshoot before returning to the target');
      const up = await jump('u2');
      assert.equal(up.mounted, true, 'the previous bubble remains mounted');
      assert.equal(up.calls, 0);
      assert.ok(up.samples.every((top, i, all) => !i || top <= all[i - 1] + 1), JSON.stringify(up.samples));
      assert.ok(Math.abs(up.expected - up.actual) <= 2);
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => timelineManagerInstance.scrollAnchoringLockCount), 0);

      // Skipping one marker can still be physically nearby; do not use marker
      // count as a substitute for the bounded viewport movement.
      await page.evaluate(() => fixture.resetNearby('u1'));
      await page.waitForTimeout(100);
      const skipped = await jump('u3');
      assert.equal(skipped.mounted, false);
      assert.equal(skipped.calls, 0);
      assert.equal(skipped.statusShown, false);
      assert.ok(Math.abs(skipped.expected - skipped.actual) <= 2);
      assert.ok(skipped.samples.every((top, i, all) => !i || top >= all[i - 1] - 1));

      // Live evidence: adjacent questions can span more than 1.5 viewports.
      // Exhausting the initial probe must continue natural scrolling instead
      // of invoking a native key reveal that may collapse the entire list.
      await page.evaluate(() => {
        Object.assign(fixture.positions, { u3: 2800, u4: 3300, u5: 3500 });
        fixture.resetNearby();
      });
      await page.waitForTimeout(100);
      const longAdjacent = await jump('u3');
      assert.equal(longAdjacent.calls, 0, 'a longer adjacent answer still avoids native key reveal');
      assert.ok(longAdjacent.events.some(event => event.event === 'nearby-reveal-fallback'));
      assert.ok(longAdjacent.events.some(event => event.state === 'completed'));
      assert.ok(Math.abs(longAdjacent.expected - longAdjacent.actual) <= 2);
      assert.ok(longAdjacent.samples.every((top, i, all) => !i || top >= all[i - 1] - 1));
      await page.evaluate(() => { Object.assign(fixture.positions, { u3: 1360, u4: 1980 }); });

      // Cancel while the target is still absent, before any native request.
      await page.evaluate(() => fixture.resetNearby());
      await page.waitForTimeout(100);
      const cancelled = await page.evaluate(async () => {
        const manager = timelineManagerInstance;
        ChatGPTTimelineAPI.jumpToTurn('u3');
        await new Promise(resolve => setTimeout(resolve, 40));
        const local = manager.virtualJumpSession?.localReveal;
        document.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 10 }));
        const top = manager.scrollContainer.scrollTop;
        await new Promise(resolve => setTimeout(resolve, 150));
        return { local, top, after: manager.scrollContainer.scrollTop,
          current: manager.navigationController.getCurrent(), locks: manager.scrollAnchoringLockCount,
          timers: manager.virtualJumpTimers.size, calls: fixture.calls };
      });
      assert.equal(cancelled.local, true);
      assert.equal(cancelled.current, null);
      assert.equal(cancelled.after, cancelled.top);
      assert.equal(cancelled.locks, 0);
      assert.equal(cancelled.timers, 0);
      assert.equal(cancelled.calls, 0);

      await page.evaluate(() => fixture.resetNearby());
      await page.waitForTimeout(100);
      const superseded = await page.evaluate(async () => {
        const manager = timelineManagerInstance;
        ChatGPTTimelineAPI.jumpToTurn('u3');
        const old = manager.navigationController.getCurrent();
        await new Promise(resolve => setTimeout(resolve, 40));
        ChatGPTTimelineAPI.jumpToTurn('u1');
        return { oldState: old.state, frame: old.localRevealRafId };
      });
      assert.equal(superseded.oldState, 'cancelled');
      assert.equal(superseded.frame, null);
      await page.waitForFunction(() => !timelineManagerInstance.navigationController.getCurrent());
      assert.equal(await page.evaluate(() => timelineManagerInstance.activeTurnId), 'u1');

      // A local attempt cannot hang forever or report success without a bubble.
      await page.evaluate(() => { fixture.resetNearby(); fixture.blockNearby = true; });
      await page.waitForTimeout(100);
      const fallback = await jump('u3');
      assert.equal(fallback.calls, 1);
      assert.ok(fallback.events.some(event => event.event === 'nearby-reveal-fallback'));
      assert.ok(fallback.events.some(event => event.state === 'completed'));
      assert.equal(fallback.events.filter(event => event.previousState === null && event.state === 'revealing').length, 1);
      assert.ok(Math.abs(fallback.actual - fallback.expected) <= 2);
      assert.equal(fallback.locks, 0);

      await page.evaluate(() => fixture.resetNearby('u1'));
      await page.waitForTimeout(100);
      const distant = await jump('u5');
      assert.ok(!distant.events.some(event => event.event === 'nearby-reveal-start'),
        'a distant request bypasses the local probe');
      assert.ok(distant.events.some(event => event.state === 'completed'));
      assert.ok(Math.abs(distant.actual - distant.expected) <= 2);

      await page.evaluate(() => fixture.resetNearby());
      await page.waitForTimeout(100);
      const route = await page.evaluate(async () => {
        const manager = timelineManagerInstance;
        ChatGPTTimelineAPI.jumpToTurn('u3');
        const session = manager.navigationController.getCurrent();
        history.pushState({}, '', '/c/another-conversation');
        await new Promise(resolve => setTimeout(resolve, 80));
        return { destroyed: manager.destroyed, frame: session.localRevealRafId,
          current: manager.navigationController.getCurrent(), locks: manager.scrollAnchoringLockCount };
      });
      assert.equal(route.destroyed, true);
      assert.equal(route.frame, null);
      assert.equal(route.current, null);
      assert.equal(route.locks, 0);
      assert.deepEqual(errors, []);
      console.log(`ok - nearby initial absence, skip-one, upward return, cancellation, fallback and distant navigation (${reverse ? 'reversed' : 'normal'})`);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
