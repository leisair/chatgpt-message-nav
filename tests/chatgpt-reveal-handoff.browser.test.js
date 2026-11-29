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
        fixture.scrollListeners = new Set();
        const addListener = scroll.addEventListener.bind(scroll);
        const removeListener = scroll.removeEventListener.bind(scroll);
        scroll.addEventListener = (type, listener, options) => {
          if (type === 'scroll') fixture.scrollListeners.add(listener);
          return addListener(type, listener, options);
        };
        scroll.removeEventListener = (type, listener, options) => {
          if (type === 'scroll') fixture.scrollListeners.delete(listener);
          return removeListener(type, listener, options);
        };
        scroll.style.flexDirection = reverse ? 'column-reverse' : 'column';
        scroll.scrollTop = reverse ? 0 : scroll.scrollHeight;
        const ids = ['u1', 'u2', 'u3', 'u4', 'u5'];
        fixture.entries.splice(0, fixture.entries.length, ...ids.map(id => ({ turnKey: id,
          turn: { items: [{ type: 'user-message', message: `Question ${id}` }] } })));
        fixture.losses = 0;
        document.addEventListener('timeline-stabilize-scroll-turn', event => {
          if (fixture.losses >= 2) return;
          const target = document.querySelector(`[data-turn-key="${event.detail.targetId}"]`);
          if (!target) return;
          fixture.losses++;
          const conversation = document.querySelector('#conversation');
          target.remove();
          // Match the live failure: ready is reached, the list shrinks and
          // recycles the target before the next animation frame can take over.
          if (fixture.losses === 1) conversation.style.height = '1200px';
          setTimeout(() => {
            conversation.style.height = '4200px';
            conversation.append(target);
          }, 160);
        }, true);
      }, reverse);
      await page.addStyleTag({ path: path.join(root, 'extension/styles-chatgpt.css') });
      for (const script of ['chatgpt-conversation-utils.js', 'fiber-bridge-chatgpt.js',
        'chatgpt-initial-jump-utils.js', 'chatgpt-navigation-controller.js',
        'chatgpt-page-adapter.js', 'chatgpt-diagnostics.js', 'content-chatgpt.js']) {
        await page.addScriptTag({ path: path.join(root, 'extension', script) });
      }
      await page.waitForFunction(() => globalThis.ChatGPTTimelineAPI?.getState().markerCount === 5
        && timelineManagerInstance.initialJumpReady);
      const listenersBefore = await page.evaluate(() => {
        const count = fixture.scrollListeners.size;
        ChatGPTTimelineAPI.jumpToTurn('u1');
        return count;
      });
      await page.waitForFunction(() => !timelineManagerInstance.navigationController.getCurrent(), null, { timeout: 8000 });
      const result = await page.evaluate(() => {
        const manager = timelineManagerInstance;
        const target = manager.resolvePendingJumpTarget({ targetId: 'u1' })?.targetElement;
        return { events: ChatGPTTimelineAPI.getDiagnostics(), losses: fixture.losses,
          actual: manager.scrollContainer.scrollTop, expected: manager.getTargetScrollTop(target),
          locks: manager.scrollAnchoringLockCount, timers: manager.virtualJumpTimers.size,
          frozen: manager.isTimelineUiFrozen(), pending: fixture.pending(), listeners: fixture.scrollListeners.size };
      });
      assert.equal(result.losses, 2);
      assert.ok(result.events.some(e => e.state === 'completed'), JSON.stringify(result));
      assert.ok(!result.events.some(e => e.state === 'failed'), JSON.stringify(result));
      assert.equal(result.events.filter(e => e.state === 'revealing' && e.previousState === 'ready').length, 2);
      assert.equal(new Set(result.events.filter(e => e.event === 'navigation-state').map(e => e.requestId)).size, 1);
      assert.ok(Math.abs(result.actual - result.expected) <= 2, JSON.stringify(result));
      assert.equal(result.locks, 0);
      assert.equal(result.timers, 0);
      assert.equal(result.frozen, false);
      assert.equal(result.pending, null);
      assert.equal(result.listeners, listenersBefore, 'handoff recovery removes the native scroll guard listener');
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('ok - native list collapse and repeated target loss during ready handoff recover under one request');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
