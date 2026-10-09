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
  const stepStart = '        this.jumpRafId = null;\n        if (this.destroyed || generation';
  const nextFrame = '        if (dt < dur) this.jumpRafId = requestAnimationFrame(step);';
  const firstFrame = '\n      this.jumpRafId = requestAnimationFrame(step);\n    }';
  const cancelStart = '      if (this.jumpRafId !== null) {\n        try { cancelAnimationFrame(this.jumpRafId); } catch {}';
  assert.ok(source.includes(stepStart), 'jump-frame callback is instrumentable');
  assert.ok(source.includes(nextFrame), 'jump-frame rescheduling is instrumentable');
  assert.ok(source.includes(firstFrame), 'initial jump frame is instrumentable');
  assert.ok(source.includes(cancelStart), 'jump-frame cancellation is instrumentable');
  return source.replace(declaration, `${declaration}\n  window.__providerManagerForTest = () => manager;`)
    .replace('    manager = new ' + className + '();', `    manager = new ${className}();\n    window.__providerManagersForTest?.push(manager);`)
    .replace(stepStart, `        if (window.__providerTestStats) window.__providerTestStats.jumpFrames.delete(this.jumpRafId);\n${stepStart}`)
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
        stats.pending.set(id, true);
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
