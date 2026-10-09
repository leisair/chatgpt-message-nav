const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');

const root = path.resolve(__dirname, '..');
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/providers-runtime.html'));

function percentile(values, fraction) {
  const ordered = values.slice().sort((a, b) => a - b);
  return ordered[Math.max(0, Math.ceil(ordered.length * fraction) - 1)] || 0;
}

function instrumentProviderSource(source, className) {
  source = source.replace(/\r\n/g, '\n');
  const declaration = '  let manager = null;';
  assert.ok(source.includes(declaration), 'provider manager declaration is instrumentable');
  const stepStart = '        if (this.destroyed || generation !== this.jumpGeneration || this.jumpTarget !== targetEl) return;\n        this.jumpRafId = null;';
  const nextFrame = '        if (dt < dur) this.jumpRafId = requestAnimationFrame(step);';
  const firstFrame = '\n      this.jumpRafId = requestAnimationFrame(step);\n    }';
  const cancelStart = '      if (this.jumpRafId !== null) {\n        try { cancelAnimationFrame(this.jumpRafId); } catch {}';
  assert.ok(source.includes(stepStart), 'jump-frame callback owner guard is instrumentable');
  assert.ok(source.includes(nextFrame), 'jump-frame rescheduling is instrumentable');
  assert.ok(source.includes(firstFrame), 'initial jump frame is instrumentable');
  assert.ok(source.includes(cancelStart), 'jump-frame cancellation is instrumentable');
  return source.replace(declaration, `${declaration}\n  window.__providerManagerForTest = () => manager;`)
    .replace('    manager = new ' + className + '();', `    manager = new ${className}();\n    window.__providerManagersForTest?.push(manager);`)
    .replace(stepStart, `        if (this.destroyed || generation !== this.jumpGeneration || this.jumpTarget !== targetEl) return;\n        if (window.__providerTestStats) window.__providerTestStats.jumpFrames.delete(this.jumpRafId);\n        this.jumpRafId = null;`)
    .replace(nextFrame, `        if (dt < dur) {\n          this.jumpRafId = requestAnimationFrame(step);\n          if (window.__providerTestStats) { window.__providerTestStats.jumpFrames.add(this.jumpRafId); window.__providerTestStats.maxJumpFrames = Math.max(window.__providerTestStats.maxJumpFrames, window.__providerTestStats.jumpFrames.size); }\n        }`)
    .replace(firstFrame, `\n      this.jumpRafId = requestAnimationFrame(step);\n      if (window.__providerTestStats) { window.__providerTestStats.jumpFrames.add(this.jumpRafId); window.__providerTestStats.maxJumpFrames = Math.max(window.__providerTestStats.maxJumpFrames, window.__providerTestStats.jumpFrames.size); }\n    }`)
    .replace(cancelStart, `      if (this.jumpRafId !== null) {\n        if (window.__providerTestStats) window.__providerTestStats.jumpFrames.delete(this.jumpRafId);\n        try { cancelAnimationFrame(this.jumpRafId); } catch {}`);
}

async function runProvider(provider) {
  const isGemini = provider === 'gemini';
  const sourceName = isGemini ? 'content-gemini.js' : 'content-grok.js';
  const className = isGemini ? 'GeminiTimelineScaffold' : 'GrokTimelineScaffold';
  const providerScript = instrumentProviderSource(
    fs.readFileSync(path.join(root, 'extension', sourceName), 'utf8'),
    className
  );
  const stylesheet = path.join(root, 'extension', isGemini ? 'styles-gemini.css' : 'styles-grok.css');
  const routeFor = id => isGemini ? `/gemini/app/${id}` : `/grok/c/${id}`;
  const server = http.createServer((request, response) => {
    if (request.url === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    if (request.url.startsWith('/delayed-image.svg')) {
      setTimeout(() => {
        response.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' });
        response.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="128"><rect width="640" height="128" fill="#79a"/></svg>');
      }, 120);
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(fixture);
  });
  await listenForBrowser(server);
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  const cycleTimes = [];

  try {
    await page.addInitScript(providerName => {
      const state = { timelineActive: true, timelineProviders: {} };
      const storageListeners = [];
      window.__providerManagersForTest = [];
      window.__providerTestStats = {
        observers: {
          MutationObserver: { instances: [], active: 0, maxActive: 0, activeTargets: 0, maxActiveTargets: 0, observes: 0, disconnects: 0 },
          ResizeObserver: { instances: [], active: 0, maxActive: 0, activeTargets: 0, maxActiveTargets: 0, observes: 0, disconnects: 0 },
          IntersectionObserver: { instances: [], active: 0, maxActive: 0, activeTargets: 0, maxActiveTargets: 0, observes: 0, disconnects: 0 }
        },
        viewport: { listeners: new Set(), adds: 0, removes: 0 },
        raf: { pending: new Map(), scheduled: 0, canceled: 0, maxPending: 0 },
        jumpFrames: new Set(),
        maxJumpFrames: 0
      };
      window.__providerLayoutStats = { messageReads: 0, scrollerReads: 0, metricReads: 0 };
      window.__resetProviderLayoutStats = () => {
        window.__providerLayoutStats.messageReads = 0;
        window.__providerLayoutStats.scrollerReads = 0;
        window.__providerLayoutStats.metricReads = 0;
      };
      const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function (...args) {
        if (this.matches?.('[data-testid="user-message"], .user-query-bubble-with-background')) {
          window.__providerLayoutStats.messageReads++;
        }
        if (this.matches?.('.chat-history-scroll-container, .overflow-y-auto')) {
          window.__providerLayoutStats.scrollerReads++;
        }
        return originalGetBoundingClientRect.apply(this, args);
      };
      for (const metricName of ['scrollHeight', 'clientHeight', 'clientWidth', 'scrollWidth']) {
        let prototype = HTMLElement.prototype;
        while (prototype && !Object.prototype.hasOwnProperty.call(prototype, metricName)) prototype = Object.getPrototypeOf(prototype);
        const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, metricName);
        if (!descriptor?.get) continue;
        Object.defineProperty(prototype, metricName, {
          ...descriptor,
          get() {
            if (this.matches?.('#conversation, .chat-history-scroll-container, .overflow-y-auto')) {
              window.__providerLayoutStats.metricReads++;
            }
            return descriptor.get.call(this);
          }
        });
      }

      for (const name of Object.keys(window.__providerTestStats.observers)) {
        const NativeObserver = window[name];
        window[name] = class extends NativeObserver {
          constructor(callback) {
            const entry = { observer: null, callback, targets: new Set(), callbackCalls: 0 };
            super((...args) => {
              entry.callbackCalls++;
              return callback(...args);
            });
            entry.observer = this;
            this.__providerEntry = entry;
            window.__providerTestStats.observers[name].instances.push(entry);
          }
          observe(target, options) {
            const result = super.observe(target, options);
            const entry = this.__providerEntry;
            if (!entry.targets.has(target)) {
              entry.targets.add(target);
              updateObserverStats(name, 1, entry.targets.size === 1 ? 1 : 0);
            }
            return result;
          }
          unobserve(target) {
            const result = super.unobserve(target);
            const entry = this.__providerEntry;
            if (entry.targets.delete(target)) updateObserverStats(name, -1, entry.targets.size === 0 ? -1 : 0);
            return result;
          }
          disconnect() {
            const entry = this.__providerEntry;
            const count = entry.targets.size;
            super.disconnect();
            if (count) updateObserverStats(name, -count, -1);
            entry.targets.clear();
            window.__providerTestStats.observers[name].disconnects++;
          }
        };
      }
      function updateObserverStats(name, targetDelta, observerDelta) {
        const stats = window.__providerTestStats.observers[name];
        stats.activeTargets += targetDelta;
        if (observerDelta) stats.active += observerDelta;
        stats.observes++;
        stats.maxActive = Math.max(stats.maxActive, stats.active);
        stats.maxActiveTargets = Math.max(stats.maxActiveTargets, stats.activeTargets);
      }

      const originalRequestAnimationFrame = window.requestAnimationFrame.bind(window);
      const originalCancelAnimationFrame = window.cancelAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => {
        let id = null;
        id = originalRequestAnimationFrame(timestamp => {
          window.__providerTestStats.raf.pending.delete(id);
          callback(timestamp);
        });
        const stats = window.__providerTestStats.raf;
        stats.pending.set(id, callback);
        stats.scheduled++;
        stats.maxPending = Math.max(stats.maxPending, stats.pending.size);
        return id;
      };
      window.cancelAnimationFrame = id => {
        const stats = window.__providerTestStats.raf;
        if (stats.pending.delete(id)) stats.canceled++;
        return originalCancelAnimationFrame(id);
      };

      try {
        const viewport = window.visualViewport;
        const originalAdd = viewport.addEventListener.bind(viewport);
        const originalRemove = viewport.removeEventListener.bind(viewport);
        viewport.addEventListener = (type, listener, options) => {
          if (type === 'resize' && !window.__providerTestStats.viewport.listeners.has(listener)) {
            window.__providerTestStats.viewport.listeners.add(listener);
            window.__providerTestStats.viewport.adds++;
          }
          return originalAdd(type, listener, options);
        };
        viewport.removeEventListener = (type, listener, options) => {
          if (type === 'resize' && window.__providerTestStats.viewport.listeners.delete(listener)) {
            window.__providerTestStats.viewport.removes++;
          }
          return originalRemove(type, listener, options);
        };
      } catch {}

      window.chrome = {
        storage: {
          local: {
            get(defaults, callback) {
              setTimeout(() => callback({ ...defaults, ...state }), 0);
            }
          },
          onChanged: {
            addListener(listener) { storageListeners.push(listener); }
          }
        }
      };
      window.__setProviderEnabled = enabled => {
        const oldValue = state.timelineProviders;
        state.timelineProviders = { ...oldValue, [providerName]: enabled };
        const change = { timelineProviders: { oldValue, newValue: state.timelineProviders } };
        for (const listener of storageListeners.slice()) listener(change, 'local');
      };
    }, provider);

    await page.goto(`http://127.0.0.1:${server.address().port}${routeFor('initial')}`);
    await page.evaluate(providerName => {
      const root = document.querySelector('#fixture-root');
      const conversation = document.createElement('section');
      conversation.id = 'conversation';
      conversation.style.cssText = 'position:relative;height:6200px;min-height:6200px;width:100%';
      if (providerName === 'gemini') {
        const scroller = document.createElement('div');
        scroller.id = 'chat-history';
        scroller.className = 'chat-history-scroll-container';
        scroller.style.cssText = 'height:720px;overflow-y:auto;position:relative;width:100%';
        scroller.appendChild(conversation);
        root.appendChild(scroller);
      } else {
        const main = document.createElement('main');
        main.id = 'grok-content-area';
        const scroller = document.createElement('div');
        scroller.className = 'overflow-y-auto';
        scroller.style.cssText = 'height:720px;overflow-y:auto;position:relative;width:100%';
        scroller.appendChild(conversation);
        main.appendChild(scroller);
        root.appendChild(main);
      }
      for (let index = 0; index < 6; index++) {
        const bubble = document.createElement('div');
        bubble.textContent = `Fixture question ${index + 1}`;
        bubble.style.cssText = `position:absolute;top:${index * 960 + 24}px;left:18%;width:55%;min-height:80px`;
        if (providerName === 'gemini') bubble.className = 'user-query-bubble-with-background';
        else bubble.setAttribute('data-testid', 'user-message');
        conversation.appendChild(bubble);
      }
      document.documentElement.dataset.provider = providerName;
    }, provider);
    await page.addStyleTag({ path: stylesheet });
    await page.addScriptTag({ content: providerScript });
    await page.waitForFunction(() => {
      const manager = window.__providerManagerForTest?.();
      return manager && !manager.destroyed && manager.markers.length >= 5 && manager.intersectionObserver;
    }, null, { timeout: 5000 });
    await page.waitForTimeout(50);
    assert.equal(await page.locator('.timeline-dot').count(), 6, `${provider} renders all fixture markers`);

    const click = async index => page.locator('.timeline-dot').nth(index).click({ force: true });
    for (const index of [0, 1, 2]) {
      await click(index);
      await page.waitForTimeout(100);
    }
    const rapidClickState = await page.evaluate(() => {
      const manager = window.__providerManagerForTest();
      const raf = window.__providerTestStats.raf;
      return {
        finalTarget: manager.jumpTarget === manager.markers[2].el,
        jumpRafId: manager.jumpRafId,
        jumpFramePending: raf.pending.has(manager.jumpRafId),
        activeJumpFrames: window.__providerTestStats.jumpFrames.size,
        pendingFrames: raf.pending.size
      };
    });
    assert.equal(rapidClickState.finalTarget, true, `${provider} rapid clicks leave the final target as the active jump`);
    assert.notEqual(rapidClickState.jumpRafId, null, `${provider} final click owns a scheduled jump frame`);
    assert.equal(rapidClickState.jumpFramePending, true, `${provider} owned jump frame is pending in the browser`);
    assert.equal(rapidClickState.activeJumpFrames, 1, `${provider} owns exactly one jump frame after rapid clicks`);
    await page.waitForFunction(() => window.__providerManagerForTest().jumpRafId === null, null, { timeout: 1000 });

    const staleJumpCallbackState = await page.evaluate(() => {
      const manager = window.__providerManagerForTest();
      const dots = manager.timelineBar.querySelectorAll('.timeline-dot');
      dots[0].click();
      const staleId = manager.jumpRafId;
      const staleStep = window.__providerTestStats.raf.pending.get(staleId);
      if (typeof staleStep !== 'function') throw new Error('old jump step callback was not retained by test instrumentation');
      dots[1].click();
      const currentId = manager.jumpRafId;
      const currentTarget = manager.jumpTarget;
      const scrollTopBeforeStaleCallback = manager.scrollContainer.scrollTop;
      staleStep(performance.now());
      const state = {
        currentId,
        jumpRafId: manager.jumpRafId,
        currentTargetPreserved: manager.jumpTarget === currentTarget && currentTarget === manager.markers[1].el,
        staleCallbackDidNotWriteScroll: manager.scrollContainer.scrollTop === scrollTopBeforeStaleCallback,
        activeFrames: window.__providerTestStats.jumpFrames.size
      };
      manager.cancelJump();
      return state;
    });
    assert.notEqual(staleJumpCallbackState.currentId, null, `${provider} replacement jump owns a RAF before the stale callback is forced`);
    assert.equal(staleJumpCallbackState.jumpRafId, staleJumpCallbackState.currentId, `${provider} a late old callback preserves the current jump RAF owner`);
    assert.equal(staleJumpCallbackState.currentTargetPreserved, true, `${provider} a late old callback preserves the newer target`);
    assert.equal(staleJumpCallbackState.staleCallbackDidNotWriteScroll, true, `${provider} a late old callback cannot write the scroll position`);
    assert.equal(staleJumpCallbackState.activeFrames, 1, `${provider} stale callback leaves only the current jump frame tracked`);
    assert.equal(await page.evaluate(() => window.__providerTestStats.jumpFrames.size), 0, `${provider} replacement jump cancellation releases its owned RAF`);

    // Assert each supported manual input against a live click handler.
    for (const [index, type] of [[0, 'wheel'], [1, 'touchstart'], [2, 'keydown']]) {
      await click(index);
      await page.waitForFunction(() => window.__providerManagerForTest().jumpRafId !== null);
      await page.evaluate(typeName => {
        const event = typeName === 'wheel'
          ? new WheelEvent('wheel', { bubbles: true, deltaY: 10 })
          : typeName === 'keydown'
            ? new KeyboardEvent('keydown', { bubbles: true, key: 'PageDown' })
            : new Event('touchstart', { bubbles: true });
        document.dispatchEvent(event);
      }, type);
      assert.equal(await page.evaluate(() => window.__providerManagerForTest().jumpRafId), null, `${provider} ${type} cancels the jump`);
      assert.equal(await page.evaluate(() => window.__providerTestStats.jumpFrames.size), 0, `${provider} ${type} releases its tracked jump frame`);
    }

    await click(3);
    await page.waitForFunction(() => window.__providerManagerForTest().jumpRafId !== null);
    await page.evaluate(() => window.__providerManagerForTest().markers[3].el.remove());
    await page.waitForFunction(() => window.__providerManagerForTest().jumpRafId === null, null, { timeout: 1000 });

    await click(0);
    await page.waitForFunction(() => window.__providerManagerForTest().jumpRafId !== null);
    await page.evaluate(() => {
      window.__routeDestroyedManager = window.__providerManagerForTest();
      history.pushState({}, '', location.pathname.replace(/[^/]+$/, 'route-cancel'));
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    assert.equal(await page.evaluate(() => window.__routeDestroyedManager.destroyed), true, `${provider} route change destroys the current manager`);
    assert.equal(await page.evaluate(() => window.__routeDestroyedManager.jumpRafId), null, `${provider} route change cancels its jump frame`);
    await page.waitForFunction(() => {
      const manager = window.__providerManagerForTest?.();
      return manager && !manager.destroyed && manager.markers.length >= 5 && manager.intersectionObserver;
    }, null, { timeout: 2500 });

    const disabledState = await page.evaluate(() => {
      const old = window.__providerManagerForTest();
      const originalGeometry = old.updateTimelineGeometry;
      let staleEffects = 0;
      old.updateTimelineGeometry = function (...args) {
        staleEffects++;
        return originalGeometry.apply(this, args);
      };
      const themeCallback = old.themeObserver.__providerEntry.callback;
      const viewportCallback = old.onVisualViewportResize;
      window.__setProviderEnabled(false);
      themeCallback([], old.themeObserver);
      viewportCallback();
      return {
        staleEffects,
        destroyed: old.destroyed,
        cleared: old.markers.length === 0 && old.visibleUserTurns.size === 0 && old.markerIndexByEl.size === 0,
        observerRefsCleared: old.themeObserver === null && old.resizeObserver === null && old.intersectionObserver === null,
        viewportListeners: window.__providerTestStats.viewport.listeners.size
      };
    });
    assert.equal(disabledState.destroyed, true, `${provider} toggle off destroys the manager`);
    assert.equal(disabledState.cleared, true, `${provider} toggle off clears retained marker nodes and maps`);
    assert.equal(disabledState.observerRefsCleared, true, `${provider} toggle off clears observer references`);
    assert.equal(disabledState.staleEffects, 0, `${provider} stale theme and viewport callbacks are ignored`);
    assert.equal(disabledState.viewportListeners, 0, `${provider} visualViewport listener is removed on destroy`);

    await page.evaluate(() => window.__setProviderEnabled(true));
    await page.waitForFunction(() => {
      const manager = window.__providerManagerForTest?.();
      return manager && !manager.destroyed && manager.markers.length >= 5 && manager.intersectionObserver;
    }, null, { timeout: 2500 });

    for (let iteration = 1; iteration <= 20; iteration++) {
      const start = process.hrtime.bigint();
      await page.evaluate(({ route }) => {
        history.pushState({}, '', route);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, { route: routeFor(`route-${iteration}`) });
      await page.waitForFunction(() => {
        const manager = window.__providerManagerForTest?.();
        return manager && !manager.destroyed && manager.markers.length >= 5 && manager.intersectionObserver;
      }, null, { timeout: 2500 });
      await page.evaluate(() => window.__setProviderEnabled(false));
      assert.equal(await page.evaluate(() => window.__providerManagerForTest()), null, `${provider} toggle off removes manager in cycle ${iteration}`);
      await page.evaluate(() => window.__setProviderEnabled(true));
      await page.waitForFunction(() => {
        const manager = window.__providerManagerForTest?.();
        return manager && !manager.destroyed && manager.markers.length >= 5 && manager.intersectionObserver;
      }, null, { timeout: 2500 });
      cycleTimes.push(Number(process.hrtime.bigint() - start) / 1e6);
    }

    const stats = await page.evaluate(() => {
      const observerStats = Object.fromEntries(Object.entries(window.__providerTestStats.observers).map(([name, value]) => [name, {
        instances: value.instances.length,
        active: value.active,
        maxActive: value.maxActive,
        activeTargets: value.activeTargets,
        maxActiveTargets: value.maxActiveTargets,
        disconnects: value.disconnects,
        observes: value.observes
      }]));
      return {
        observers: observerStats,
        viewport: {
          active: window.__providerTestStats.viewport.listeners.size,
          adds: window.__providerTestStats.viewport.adds,
          removes: window.__providerTestStats.viewport.removes
        },
        raf: {
          pending: window.__providerTestStats.raf.pending.size,
          scheduled: window.__providerTestStats.raf.scheduled,
          canceled: window.__providerTestStats.raf.canceled,
          maxPending: window.__providerTestStats.raf.maxPending
        },
        maxJumpFrames: window.__providerTestStats.maxJumpFrames,
        activeJumpFrames: window.__providerTestStats.jumpFrames.size,
        managerCount: window.__providerManagersForTest.length
      };
    });
    assert.ok(stats.observers.MutationObserver.maxActive <= 4, `${provider} active MutationObservers stay bounded`);
    assert.ok(stats.observers.ResizeObserver.maxActive <= 1, `${provider} active ResizeObservers stay bounded`);
    assert.ok(stats.observers.IntersectionObserver.maxActive <= 1, `${provider} active IntersectionObservers stay bounded`);
    assert.ok(stats.observers.IntersectionObserver.maxActiveTargets <= 6, `${provider} intersection targets do not accumulate across rebuilds`);
    assert.equal(stats.observers.ResizeObserver.active, 1, `${provider} exactly one ResizeObserver remains on the active manager`);
    assert.equal(stats.observers.IntersectionObserver.active, 1, `${provider} exactly one IntersectionObserver remains on the active manager`);
    assert.equal(stats.viewport.active, 1, `${provider} exactly one visualViewport listener remains on the active manager`);
    assert.equal(stats.viewport.adds, stats.viewport.removes + 1, `${provider} each destroyed visualViewport listener was removed`);
    assert.ok(stats.maxJumpFrames <= 1, `${provider} never retains more than one jump animation frame`);
    assert.equal(stats.activeJumpFrames, 0, `${provider} leaves no jump animation frame active after rebuild cycles`);
    assert.deepEqual(pageErrors, [], `${provider} runtime produces no page errors`);

    console.log(`ok - ${provider} runtime: 20 route/toggle cycles; managers=${stats.managerCount}; observers=${JSON.stringify(stats.observers)}; viewport=${JSON.stringify(stats.viewport)}; raf=${JSON.stringify(stats.raf)}; rebuild-ms median=${percentile(cycleTimes, 0.5).toFixed(1)} p95=${percentile(cycleTimes, 0.95).toFixed(1)}`);

    const positionBenchmarks = [];
    for (const count of [100, 1000]) {
      await page.evaluate(({ providerName, messageCount }) => {
        const manager = window.__providerManagerForTest();
        const conversation = manager.conversationContainer;
        const scroller = manager.scrollContainer;
        scroller.scrollTop = 0;
        conversation.style.cssText = 'position:relative;width:100%;height:auto;min-height:0;display:flex;flex-direction:column;gap:8px';
        const fragment = document.createDocumentFragment();
        for (let index = 0; index < messageCount; index++) {
          const bubble = document.createElement('div');
          bubble.textContent = `Benchmark message ${index + 1}`;
          bubble.style.cssText = 'position:relative;top:auto;left:18%;width:55%;min-height:32px;flex:none;box-sizing:border-box';
          if (providerName === 'gemini') bubble.className = 'user-query-bubble-with-background';
          else bubble.setAttribute('data-testid', 'user-message');
          fragment.appendChild(bubble);
        }
        conversation.replaceChildren(fragment);
      }, { providerName: provider, messageCount: count });
      await page.waitForFunction(expectedCount => {
        const manager = window.__providerManagerForTest?.();
        return manager && !manager.destroyed && manager.markers.length === expectedCount &&
          manager.messagePositionCacheValid && manager.messageScrollYPositions.length === expectedCount;
      }, count, { timeout: 10000 });
      await page.waitForTimeout(100);

      const benchmark = await page.evaluate(async () => {
        const manager = window.__providerManagerForTest();
        const scroller = manager.scrollContainer;
        const referenceActiveIndex = current => {
          const containerRect = current.scrollContainer.getBoundingClientRect();
          const scrollTop = current.scrollContainer.scrollTop;
          const ref = scrollTop + current.scrollContainer.clientHeight * 0.45;
          let active = 0;
          if (current.visibleUserTurns.size > 0) {
            let bestIdx = -1;
            let bestScore = Infinity;
            for (const el of current.visibleUserTurns) {
              const idx = current.markerIndexByEl.get(el);
              if (typeof idx !== 'number') continue;
              const top = current.markers[idx].el.getBoundingClientRect().top - containerRect.top + scrollTop;
              const dy = ref - top;
              const score = dy >= 0 ? dy : Math.abs(dy) + 10000;
              if (score < bestScore) { bestScore = score; bestIdx = idx; }
            }
            if (bestIdx >= 0) return bestIdx;
          }
          for (let index = 0; index < current.markers.length; index++) {
            const top = current.markers[index].el.getBoundingClientRect().top - containerRect.top + scrollTop;
            if (top <= ref) active = index; else break;
          }
          return active;
        };

        manager.minActiveChangeInterval = 0;
        const mismatches = [];
        const durations = [];
        let messageReads = 0;
        let scrollerReads = 0;
        let selectionMetricReads = 0;
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        for (const fraction of [0, 0.08, 0.21, 0.4, 0.63, 0.82, 1]) {
          scroller.scrollTop = maxScroll * fraction;
          for (const includeVisible of [false, true]) {
            manager.visibleUserTurns.clear();
            if (includeVisible) {
              const ref = scroller.scrollTop + manager.positionLayoutSnapshot.clientHeight * 0.45;
              const center = Math.max(0, manager.upperBound(manager.messageScrollYPositions, ref));
              for (let index = Math.max(0, center - 2); index <= Math.min(manager.markers.length - 1, center + 2); index++) {
                manager.visibleUserTurns.add(manager.markers[index].el);
              }
            }
            const expected = referenceActiveIndex(manager);
            window.__resetProviderLayoutStats();
            const repeats = 25;
            const start = performance.now();
            for (let repeat = 0; repeat < repeats; repeat++) {
              manager.lastActiveChangeTime = -Infinity;
              manager.computeActiveByScroll();
            }
            durations.push((performance.now() - start) / repeats);
            messageReads += window.__providerLayoutStats.messageReads;
            scrollerReads += window.__providerLayoutStats.scrollerReads;
            selectionMetricReads += window.__providerLayoutStats.metricReads;
            if (manager.activeIdx !== expected) mismatches.push({ fraction, includeVisible, expected, actual: manager.activeIdx });
          }
        }

        window.__resetProviderLayoutStats();
        for (const fraction of [0.05, 0.17, 0.31, 0.49, 0.67, 0.86, 0.98]) {
          scroller.scrollTop = maxScroll * fraction;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
        const steadyScroll = { ...window.__providerLayoutStats };
        return {
          count: manager.markers.length,
          cacheValid: manager.messagePositionCacheValid,
          layoutSnapshot: manager.positionLayoutSnapshot,
          selectionMessageReads: messageReads,
          selectionScrollerReads: scrollerReads,
          selectionMetricReads,
          steadyScrollMessageReads: steadyScroll.messageReads,
          steadyScrollScrollerReads: steadyScroll.scrollerReads,
          steadyScrollMetricReads: steadyScroll.metricReads,
          resizeObservedTargets: manager.resizeObservedElements.size,
          intersectionObservedTargets: window.__providerTestStats.observers.IntersectionObserver.activeTargets,
          mismatches,
          medianMs: durations.slice().sort((a, b) => a - b)[Math.floor(durations.length / 2)] || 0,
          p95Ms: durations.slice().sort((a, b) => a - b)[Math.ceil(durations.length * 0.95) - 1] || 0
        };
      });
      assert.equal(benchmark.cacheValid, true, `${provider} ${count} message position cache is warm`);
      assert.deepEqual(benchmark.mismatches, [], `${provider} ${count} cached active target matches original visible and binary-search selection`);
      assert.equal(benchmark.selectionMessageReads, 0, `${provider} ${count} cached active selection reads no message layout`);
      assert.equal(benchmark.selectionScrollerReads, 0, `${provider} ${count} cached active selection reads no scroller geometry`);
      assert.equal(benchmark.selectionMetricReads, 0, `${provider} ${count} direct cached active selection reads no layout metrics`);
      assert.equal(benchmark.steadyScrollMessageReads, 0, `${provider} ${count} steady scroll performs no per-message geometry reads`);
      assert.equal(benchmark.steadyScrollMetricReads % 7, 0, `${provider} ${count} steady scroll metric reads group into one seven-field snapshot`);
      assert.ok(benchmark.steadyScrollMetricReads <= 98, `${provider} ${count} steady scroll checks the constant-size snapshot at most once across each of 14 frames`);
      assert.ok(benchmark.resizeObservedTargets <= count + 3, `${provider} ${count} ResizeObserver targets remain bounded`);
      assert.equal(benchmark.intersectionObservedTargets, count, `${provider} ${count} IntersectionObserver targets match current messages`);
      positionBenchmarks.push(benchmark);
    }

    const invalidationResults = await page.evaluate(async () => {
      const manager = window.__providerManagerForTest();
      manager.minActiveChangeInterval = 0;
      const waitFrames = async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      };

      // Even a fractional descending coordinate breaks upperBound's ordering
      // precondition. It must be rejected and use the original live-layout scan.
      const badPositions = manager.messageScrollYPositions.slice();
      badPositions[1] = badPositions[0] - 0.5;
      const fractionalCacheAccepted = manager.cacheRawMessageScrollPositions(manager.markers.map(marker => marker.el), badPositions);
      const fractionalReferencePositions = [100, 99.5];
      const fractionalReference = 99.7;
      let fractionalLinearIndex = 0;
      for (let index = 0; index < fractionalReferencePositions.length; index++) {
        if (fractionalReferencePositions[index] <= fractionalReference) fractionalLinearIndex = index;
        else break;
      }
      const fractionalBinaryIndex = Math.max(0, manager.upperBound(fractionalReferencePositions, fractionalReference));
      manager.visibleUserTurns.clear();
      manager.scrollContainer.scrollTop = Math.min(6000, manager.scrollContainer.scrollHeight / 2);
      const fallbackExpected = (() => {
        const containerRect = manager.scrollContainer.getBoundingClientRect();
        const scrollTop = manager.scrollContainer.scrollTop;
        const ref = scrollTop + manager.scrollContainer.clientHeight * 0.45;
        let active = 0;
        for (let index = 0; index < manager.markers.length; index++) {
          const top = manager.markers[index].el.getBoundingClientRect().top - containerRect.top + scrollTop;
          if (top <= ref) active = index; else break;
        }
        return active;
      })();
      window.__resetProviderLayoutStats();
      manager.lastActiveChangeTime = -Infinity;
      manager.computeActiveByScroll();
      const abnormalFallback = {
        cacheAccepted: fractionalCacheAccepted,
        fractionalLinearIndex,
        fractionalBinaryIndex,
        cacheValid: manager.messagePositionCacheValid,
        expected: fallbackExpected,
        actual: manager.activeIdx,
        messageReads: window.__providerLayoutStats.messageReads
      };
      manager.measureCurrentMessageScrollPositions();

      const waitForFreshCache = async previousVersion => {
        for (let attempt = 0; attempt < 30; attempt++) {
          await waitFrames();
          if (manager.messagePositionCacheValid && manager.messagePositionCacheVersion > previousVersion) return true;
        }
        return false;
      };

      const textBeforeVersion = manager.messagePositionCacheVersion;
      const laterBeforeText = manager.messageScrollYPositions[30];
      manager.markers[10].el.textContent = ('rewrap text that expands this message onto many lines ').repeat(30);
      const textInvalidated = await waitForFreshCache(textBeforeVersion);
      const laterAfterText = manager.messageScrollYPositions[30];

      const imageMarker = manager.markers[40].el;
      const imageBeforeVersion = manager.messagePositionCacheVersion;
      const laterBeforeImage = manager.messageScrollYPositions[60];
      const imageLoad = await new Promise((resolve, reject) => {
        const image = new Image();
        image.style.cssText = 'display:block;width:100%;height:auto';
        const timeout = setTimeout(() => reject(new Error('delayed image did not load')), 5000);
        image.addEventListener('load', async () => {
          clearTimeout(timeout);
          const versionAtLoad = manager.messagePositionCacheVersion;
          await waitForFreshCache(Math.max(imageBeforeVersion, versionAtLoad));
          resolve({ versionAtLoad, finalVersion: manager.messagePositionCacheVersion });
        }, { once: true });
        image.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('delayed image failed to load')); }, { once: true });
        imageMarker.appendChild(image);
        image.src = `${location.origin}/delayed-image.svg?stamp=${Date.now()}`;
      });
      const laterAfterImage = manager.messageScrollYPositions[60];

      const resizeBeforeVersion = manager.messagePositionCacheVersion;
      manager.scrollContainer.style.height = '560px';
      const resizeInvalidated = await new Promise(resolve => {
        const check = () => {
          if (manager.messagePositionCacheValid && manager.messagePositionCacheVersion > resizeBeforeVersion &&
              manager.positionLayoutSnapshot?.clientHeight === 560) return resolve(true);
          requestAnimationFrame(check);
        };
        check();
        setTimeout(() => resolve(false), 3000);
      });

      const fontBeforeVersion = manager.messagePositionCacheVersion;
      document.fonts.dispatchEvent(new Event('loadingdone'));
      const fontInvalidated = await waitForFreshCache(fontBeforeVersion);

      const viewportBeforeVersion = manager.messagePositionCacheVersion;
      window.dispatchEvent(new Event('resize'));
      const windowResizeInvalidated = await waitForFreshCache(viewportBeforeVersion);

      // Simulate a metric change that produces neither a mutation nor a resize
      // notification, then let the ordinary scroll RAF discover it.
      for (let attempt = 0; attempt < 5 && (manager.scrollRafId !== null || manager.positionMeasureRafId !== null); attempt++) {
        await waitFrames();
      }
      const originalReadSnapshot = manager.readMessagePositionLayoutSnapshot.bind(manager);
      const silentMetricBaseHeight = originalReadSnapshot().contentHeight;
      manager.readMessagePositionLayoutSnapshot = () => {
        const metrics = originalReadSnapshot();
        return metrics ? { ...metrics, contentHeight: metrics.contentHeight + 1 } : metrics;
      };
      const silentMetricBeforeVersion = manager.messagePositionCacheVersion;
      manager.scrollContainer.dispatchEvent(new Event('scroll'));
      let silentMetricFrames = 0;
      const silentMetricRemeasured = await new Promise(resolve => {
        const check = () => {
          silentMetricFrames++;
          if (manager.messagePositionCacheValid && manager.messagePositionCacheVersion > silentMetricBeforeVersion) return resolve(true);
          if (silentMetricFrames >= 5) return resolve(false);
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      const silentMetricVersionDelta = manager.messagePositionCacheVersion - silentMetricBeforeVersion;
      const silentMetricSnapshotHeight = manager.positionLayoutSnapshot?.contentHeight;
      manager.readMessagePositionLayoutSnapshot = originalReadSnapshot;

      const disconnectedMarkerVersion = manager.messagePositionCacheVersion;
      const removedMarker = manager.markers[500].el;
      removedMarker.remove();
      await waitFrames();
      const disconnectedMarkerRejected = !manager.messagePositionCacheValid &&
        manager.markers[500]?.el === removedMarker && !removedMarker.isConnected &&
        manager.messageScrollYByEl.size === 0 && manager.messageScrollYPositions.length === 0 &&
        manager.messagePositionCacheVersion > disconnectedMarkerVersion;

      return {
        abnormalFallback,
        textInvalidated,
        textCoordinateShift: laterAfterText - laterBeforeText,
        imageInvalidated: imageLoad.finalVersion > imageLoad.versionAtLoad && imageLoad.finalVersion > imageBeforeVersion,
        imageCoordinateShift: laterAfterImage - laterBeforeImage,
        resizeInvalidated,
        resizedClientHeight: manager.positionLayoutSnapshot?.clientHeight,
        fontInvalidated,
        windowResizeInvalidated,
        silentMetricRemeasured,
        silentMetricVersionDelta,
        silentMetricFrames,
        silentMetricBaseHeight,
        silentMetricSnapshotHeight,
        disconnectedMarkerRejected
      };
    });
    assert.equal(invalidationResults.abnormalFallback.cacheAccepted, false, `${provider} abnormal cache positions are rejected`);
    assert.equal(invalidationResults.abnormalFallback.fractionalLinearIndex, 0, `${provider} original scan stops before a descending 99.5px coordinate at reference 99.7px`);
    assert.equal(invalidationResults.abnormalFallback.fractionalBinaryIndex, 1, `${provider} binary search demonstrates why any descending cache coordinate must be rejected`);
    assert.equal(invalidationResults.abnormalFallback.cacheValid, false, `${provider} abnormal position cache stays invalid`);
    assert.equal(invalidationResults.abnormalFallback.actual, invalidationResults.abnormalFallback.expected, `${provider} abnormal cache uses the original safe active target selection`);
    assert.ok(invalidationResults.abnormalFallback.messageReads > 0, `${provider} abnormal cache falls back to live message geometry`);
    assert.equal(invalidationResults.textInvalidated, true, `${provider} text rewrap invalidates and rebuilds the position cache`);
    assert.ok(invalidationResults.textCoordinateShift > 0, `${provider} text rewrap refreshes later raw message coordinates`);
    assert.equal(invalidationResults.imageInvalidated, true, `${provider} delayed image load invalidates the position cache`);
    assert.ok(invalidationResults.imageCoordinateShift > 0, `${provider} delayed image load refreshes later raw message coordinates`);
    assert.equal(invalidationResults.resizeInvalidated, true, `${provider} ResizeObserver refreshes client-size snapshot`);
    assert.equal(invalidationResults.resizedClientHeight, 560, `${provider} resized client height is captured`);
    assert.equal(invalidationResults.fontInvalidated, true, `${provider} FontFaceSet loadingdone invalidates the position cache`);
    assert.equal(invalidationResults.windowResizeInvalidated, true, `${provider} window resize invalidates the position cache`);
    assert.equal(invalidationResults.silentMetricRemeasured, true, `${provider} scroll RAF detects a silent layout metric change: ${JSON.stringify(invalidationResults)}`);
    assert.equal(invalidationResults.silentMetricVersionDelta, 1, `${provider} silent metric change coalesces to one cache measurement`);
    assert.ok(invalidationResults.silentMetricFrames <= 3, `${provider} silent metric change is remeasured by the following frame`);
    assert.equal(invalidationResults.silentMetricSnapshotHeight, invalidationResults.silentMetricBaseHeight + 1,
      `${provider} silent metric test records the changed content height in the cache`);
    assert.equal(invalidationResults.disconnectedMarkerRejected, true, `${provider} cache rejects a disconnected marker before debounced rebuild`);
    await page.waitForFunction(() => {
      const manager = window.__providerManagerForTest?.();
      return manager && !manager.destroyed && manager.markers.length === 999 && manager.messagePositionCacheValid;
    }, null, { timeout: 3000 });

    const cacheCleanup = await page.evaluate(() => {
      const old = window.__providerManagerForTest();
      const themeObserver = old.themeObserver;
      const resizeObserver = old.resizeObserver;
      const intersectionObserver = old.intersectionObserver;
      const themeCallback = themeObserver.__providerEntry.callback;
      const resizeCallback = resizeObserver.__providerEntry.callback;
      const intersectionCallback = intersectionObserver.__providerEntry.callback;
      const viewportCallback = old.onVisualViewportResize;
      old.invalidateMessageScrollPositions();
      const pendingMeasure = old.positionMeasureRafId;
      const versionBeforeStaleCallbacks = old.messagePositionCacheVersion;
      old.destroy();
      themeCallback([], themeObserver);
      resizeCallback([], resizeObserver);
      intersectionCallback([], intersectionObserver);
      viewportCallback();
      return {
        pendingMeasureCanceled: pendingMeasure !== null && !window.__providerTestStats.raf.pending.has(pendingMeasure),
        cleared: old.messageScrollYByEl.size === 0 && old.messageScrollYPositions.length === 0 &&
          old.resizeObservedElements.size === 0 && !old.messagePositionCacheValid && old.positionLayoutSnapshot === null,
        staleCallbacksIgnored: old.messagePositionCacheVersion === versionBeforeStaleCallbacks,
        destroyedObserverTargets: [themeObserver, resizeObserver, intersectionObserver].map(observer => observer.__providerEntry?.targets.size ?? -1),
        resizeObservers: window.__providerTestStats.observers.ResizeObserver.active,
        intersectionObservers: window.__providerTestStats.observers.IntersectionObserver.active,
        liveManagers: window.__providerManagersForTest.filter(manager => !manager.destroyed).length,
        viewportListeners: window.__providerTestStats.viewport.listeners.size
      };
    });
    assert.equal(cacheCleanup.pendingMeasureCanceled, true, `${provider} destroy cancels a queued cache measurement`);
    assert.equal(cacheCleanup.cleared, true, `${provider} destroy clears cached nodes, coordinates, resize targets, and snapshot`);
    assert.equal(cacheCleanup.staleCallbacksIgnored, true, `${provider} stale theme, resize, and viewport callbacks are ignored`);
    assert.deepEqual(cacheCleanup.destroyedObserverTargets, [0, 0, 0], `${provider} destroy disconnects each manager observer`);
    assert.equal(cacheCleanup.liveManagers, 0, `${provider} lifecycle leaves no live managers after destroy`);
    assert.equal(cacheCleanup.resizeObservers, 0, `${provider} destroy disconnects its ResizeObserver`);
    assert.equal(cacheCleanup.intersectionObservers, 0, `${provider} destroy disconnects its IntersectionObserver`);
    assert.equal(cacheCleanup.viewportListeners, 0, `${provider} destroy removes its visualViewport listener`);

    console.log(`ok - ${provider} raw position cache: ${positionBenchmarks.map(item => `${item.count} messages reads=${item.selectionMessageReads}/${item.selectionScrollerReads}/${item.selectionMetricReads} cached-selection, ${item.steadyScrollMessageReads}/${item.steadyScrollScrollerReads}/${item.steadyScrollMetricReads} steady-scroll; RO/IO=${item.resizeObservedTargets}/${item.intersectionObservedTargets}; median=${item.medianMs.toFixed(4)}ms p95=${item.p95Ms.toFixed(4)}ms`).join('; ')}; invalidation=${JSON.stringify(invalidationResults)}; cleanup=${JSON.stringify(cacheCleanup)}`);
  } finally {
    await page.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function main() {
  await runProvider('gemini');
  await runProvider('grok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
