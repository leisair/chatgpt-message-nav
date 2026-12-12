const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');
const root = path.resolve(__dirname, '..');

async function main() {
  const server = await listenForBrowser(http.createServer((request, response) => {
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
    await page.addStyleTag({ path: path.join(root, 'extension/styles-chatgpt.css') });
    for (const script of ['chatgpt-conversation-utils.js', 'fiber-bridge-chatgpt.js',
      'chatgpt-initial-jump-utils.js', 'chatgpt-navigation-controller.js',
      'chatgpt-page-adapter.js', 'chatgpt-diagnostics.js', 'content-chatgpt.js']) {
      await page.addScriptTag({ path: path.join(root, 'extension', script) });
    }
    await page.waitForFunction(() => globalThis.ChatGPTTimelineAPI?.getState().markerCount === 2);
    await page.waitForTimeout(1000);

    const frame = await page.evaluate(async () => {
      const manager = timelineManagerInstance;
      // Let Chromium deliver its initial resize notifications before counting
      // the stable-layout frames, including after the first compositor scroll.
      manager.scrollContainer.scrollTop -= 1;
      for (let i = 0; i < 4; i++) await new Promise(resolve => requestAnimationFrame(resolve));
      const reads = [];
      const measure = manager.getElementScrollAnchorTop;
      const refresh = manager.refreshMarkerScrollPositions;
      let count = 0;
      manager.getElementScrollAnchorTop = function (...args) { count++; return measure.apply(this, args); };
      manager.refreshMarkerScrollPositions = function (...args) {
        const before = count;
        const result = refresh.apply(this, args);
        reads.push(count - before);
        return result;
      };
      manager.activeNavigationLock = null;
      manager.suppressActiveUntil = 0;
      if (manager.scrollRafId !== null) cancelAnimationFrame(manager.scrollRafId);
      manager.scrollRafId = null;
      manager.positionsDirty = true;
      manager.scheduleScrollSync();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      for (let i = 0; i < 6; i++) {
        manager.scrollContainer.scrollTop -= 10;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      manager.getElementScrollAnchorTop = measure;
      manager.refreshMarkerScrollPositions = refresh;
      return { reads, count, mounted: manager.markers.filter(marker => marker.element?.isConnected).length };
    });
    assert.deepEqual(frame.reads, [frame.mounted], 'ordinary scrolling reuses the last layout measurement');
    assert.equal(frame.count, 2, 'two mounted anchors are measured twice in total, instead of eight times');
    const anchor = await page.evaluate(() => {
      const manager = timelineManagerInstance;
      const marker = manager.markers.find(item => item.element?.isConnected);
      const before = manager.markerScrollPositions[marker.index];
      marker.element.style.transform = 'translateY(35px)';
      return { index:marker.index, before };
    });
    await page.waitForFunction(({index,before}) =>
      Math.abs(timelineManagerInstance.markerScrollPositions[index] - before - 35) < 1, anchor);

    await page.evaluate(() => {
      const manager = timelineManagerInstance;
      window.counts = { roots: 0, resets: 0, observes: 0, unobserves: 0, requests: [] };
      const root = manager.pageAdapter.findConversationRoot.bind(manager.pageAdapter);
      manager.pageAdapter.findConversationRoot = (...args) => { counts.roots++; return root(...args); };
      for (const [method, field] of [['disconnect', 'resets'], ['observe', 'observes'], ['unobserve', 'unobserves']]) {
        const original = manager.intersectionObserver[method].bind(manager.intersectionObserver);
        manager.intersectionObserver[method] = (...args) => { counts[field]++; return original(...args); };
      }
      const request = manager.requestConversationIndex.bind(manager);
      manager.requestConversationIndex = () => { counts.requests.push(performance.now()); return request(); };
    });
    const answer = await page.evaluate(async () => {
      for (let index = 0; index < 30; index++) {
        document.querySelector('[data-markdown-text-style]').append(document.createTextNode(' token'));
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      await new Promise(resolve => setTimeout(resolve, 450));
      return counts;
    });
    assert.equal(answer.roots, 0, 'assistant tokens do not rediscover an unchanged conversation root');
    assert.equal(answer.resets, 0, 'assistant tokens do not disconnect the intersection observer');
    assert.equal(answer.observes, 0, 'unchanged user targets retain their observation');
    assert.equal(answer.requests.length, 0, 'assistant tokens do not rebuild the user index');

    const user = await page.evaluate(async () => {
      for (let index = 0; index < 30; index++) {
        document.querySelector('[data-user-message-bubble]').firstChild.nodeValue += ' changed';
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      await new Promise(resolve => setTimeout(resolve, 450));
      return counts;
    });
    assert.ok(user.requests.length >= 2 && user.requests.length <= 4, 'user-text indexing is throttled with a trailing read');
    for (let index = 1; index < user.requests.length; index++) {
      assert.ok(user.requests[index] - user.requests[index - 1] >= 340, 'requests stay approximately 350ms apart');
    }
    assert.equal(user.resets, 0);
    assert.equal(user.observes, 0);

    await page.evaluate(() => {
      fixture.entries.push({ turnKey: 'u2', turn: { items: [{ type: 'user-message', message: 'Question 2' }] } });
      fixture.mount(['u2', 'u4', 'u5']);
    });
    await page.waitForFunction(() => ChatGPTTimelineAPI.getState().markerCount === 3);
    await page.waitForTimeout(450);
    const targets = await page.evaluate(() => ({ ...counts, observed: timelineManagerInstance.observedUserTurns.size }));
    assert.equal(targets.resets, 0, 'replacing rows incrementally releases individual targets');
    assert.equal(targets.unobserves, 2);
    assert.equal(targets.observes, 3);
    assert.equal(targets.observed, 3);

    await page.evaluate(() => {
      const old = document.querySelector('#conversation');
      const replacement = old.cloneNode(true);
      old.replaceWith(replacement);
    });
    await page.waitForFunction(() => timelineManagerInstance.conversationContainer === document.querySelector('#conversation'));
    assert.equal(await page.evaluate(() => timelineManagerInstance.observedUserTurns.size), 3,
      'an externally replaced root is rebound without waiting for a route change');

    const stress = await page.evaluate(() => {
      const manager = timelineManagerInstance;
      const saved = manager.markers;
      const measurement = manager.getElementScrollAnchorTop;
      const results = [];
      manager.getElementScrollAnchorTop = element => element.position;
      for (const count of [100, 1000]) {
        manager.markers = Array.from({ length: count }, (_, index) => ({
          element: index % 2 ? { isConnected: true, position: index * 600 } : null
        }));
        const samples = [];
        for (let index = 0; index < 30; index++) {
          const start = performance.now();
          const positions = manager.refreshMarkerScrollPositions();
          if (positions.some((position, item) => position !== item * 600)) throw new Error('inferred geometry changed');
          samples.push(performance.now() - start);
        }
        samples.sort((a, b) => a - b);
        results.push({ count, medianMs: samples[15], p95Ms: samples[28] });
      }
      manager.markers = saved;
      manager.getElementScrollAnchorTop = measurement;
      manager.refreshMarkerScrollPositions();
      return results;
    });
    const rapid = await page.evaluate(async () => {
      const manager = timelineManagerInstance;
      const controller = manager.navigationController;
      const animate = controller.animate;
      let latest = null;
      let staleWrites = 0;
      const ids = manager.markers.filter(marker => marker.element?.isConnected).map(marker => marker.id);
      controller.animate = function(session, options) {
        latest = session;
        const write = options.write;
        return animate.call(this, session, { ...options, write(...args) {
          if (latest !== session) staleWrites++;
          write(...args);
        } });
      };
      for (let index = 0; index < 3; index++) {
        const dot = manager.markerMap.get(ids[index % ids.length])?.dotElement;
        if (!dot) throw new Error('Mounted turn has no rendered click target');
        dot.click();
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const expected = ids[2 % ids.length];
      const latestTarget = latest?.targetId;
      document.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 10 }));
      await new Promise(resolve => setTimeout(resolve, 100));
      const stopped = !manager.isScrolling && controller.getCurrent() === null;
      controller.animate = animate;
      return { staleWrites, latestTarget, expected, stopped };
    });
    assert.equal(rapid.staleWrites, 0, 'superseded mounted jumps never write after the latest click');
    assert.equal(rapid.latestTarget, rapid.expected);
    assert.equal(rapid.stopped, true, 'manual input ends the latest animation');
    const correction = await page.evaluate(async () => {
      const manager = timelineManagerInstance;
      const target = manager.markers.find(marker => marker.element?.isConnected).element;
      manager.beginScrollCorrection(target, { duration: 500 });
      const scheduled = manager.scrollCorrectionRafId !== null;
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true }));
      const canceled = manager.scrollCorrectionRafId === null;
      const generation = manager.scrollCorrectionSession;
      await new Promise(resolve => setTimeout(resolve, 60));
      return { scheduled, canceled, remainsCanceled: manager.scrollCorrectionRafId === null, generation, currentGeneration: manager.scrollCorrectionSession };
    });
    assert.equal(correction.scheduled, true);
    assert.equal(correction.canceled, true, 'manual scrolling cancels post-animation correction immediately');
    assert.equal(correction.remainsCanceled, true);
    assert.equal(correction.generation, correction.currentGeneration);
    const removedTarget = await page.evaluate(async () => {
      const manager = timelineManagerInstance;
      const marker = manager.markers.find(item => item.element?.isConnected);
      const target = marker.element;
      const parent = target.parentNode;
      const next = target.nextSibling;
      manager.smoothScrollTo(target, 600, { targetId: marker.id });
      const requestId = manager.navigationController.getCurrent().requestId;
      target.remove();
      await new Promise(resolve => setTimeout(resolve, 70));
      const waiting = manager.navigationController.getCurrent()?.requestId === requestId
        && manager.navigationController.getCurrent()?.state === 'animating';
      await new Promise(resolve => setTimeout(resolve, 130));
      const paused = !manager.isScrolling
        && manager.navigationController.getCurrent()?.requestId === requestId
        && manager.navigationController.getCurrent()?.state === 'revealing';
      parent.insertBefore(target, next);
      document.dispatchEvent(new WheelEvent('wheel', {deltaY:20,bubbles:true}));
      return { waiting, paused, canceled:manager.navigationController.getCurrent() === null,
        timers:manager.virtualJumpTimers.size };
    });
    assert.equal(removedTarget.waiting, true, 'a short remount waits without starting history search');
    assert.equal(removedTarget.paused, true, 'persistent target removal resumes reveal under the same request');
    assert.equal(removedTarget.canceled, true, 'manual input can cancel the resumed reveal immediately');
    assert.equal(removedTarget.timers, 0);
    const stopped = await page.evaluate(async () => {
      const manager = timelineManagerInstance;
      manager.scheduleConversationIndex();
      manager.debouncedRecalculateAndRender();
      const marker = manager.markers.find(item => item.element?.isConnected);
      manager.smoothScrollTo(marker.element, 600, { targetId: marker.id });
      history.pushState({}, '', '/c/perf-route-replacement');
      await new Promise(resolve => setTimeout(resolve, 70));
      const requests = counts.requests.length;
      await new Promise(resolve => setTimeout(resolve, 400));
      return { destroyed: manager.destroyed, animationStopped: !manager.isScrolling && manager.navigationController.getCurrent() === null,
        requestsBefore: requests, requestsAfter: counts.requests.length,
        observed: manager.observedUserTurns.size, markers: manager.markerMap.size };
    });
    assert.equal(stopped.requestsBefore, stopped.requestsAfter, 'destroy cancels pending index reads');
    assert.equal(stopped.destroyed, true, 'route change destroys the old conversation instance');
    assert.equal(stopped.animationStopped, true, 'route change cancels the old mounted animation');
    assert.equal(stopped.observed, 0);
    assert.equal(stopped.markers, 0);
    assert.deepEqual(errors, []);
    console.log('PERF chatgpt-timeline ' + JSON.stringify({ frame, answer, userRequests: user.requests.length, stress }));
    console.log('ok - ChatGPT frame measurement, throttled indexing, incremental observers, replacement and cleanup');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
