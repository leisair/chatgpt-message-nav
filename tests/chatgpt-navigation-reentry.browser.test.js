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
    await page.evaluate(() => {
      const ids = ['u1', 'u2', 'u3', 'u4', 'u5'];
      fixture.entries.splice(0, fixture.entries.length, ...ids.map(id => ({turnKey: id,
        turn: {items: [{type: 'user-message', messageId: id, message: `Question ${id}`}]}})));
      fixture.mount(ids);
    });
    await page.addStyleTag({ path: path.join(root, 'extension/styles-chatgpt.css') });
    for (const script of ['chatgpt-conversation-utils.js', 'fiber-bridge-chatgpt.js',
      'chatgpt-initial-jump-utils.js', 'chatgpt-navigation-controller.js',
      'chatgpt-page-adapter.js', 'chatgpt-diagnostics.js', 'content-chatgpt.js']) {
      await page.addScriptTag({ path: path.join(root, 'extension', script) });
    }
    await page.waitForFunction(() => globalThis.ChatGPTTimelineAPI?.getState().markerCount === 5
      && timelineManagerInstance.initialJumpReady);

    async function runMountedSequence(ids) {
      await page.evaluate(async ids => {
        const manager = timelineManagerInstance;
        for (const id of ids) {
          manager.markerMap.get(id).dotElement.click();
          // This is the same recalculation called by streaming, resize and index refreshes.
          await new Promise(resolve => setTimeout(resolve, 40));
          manager.recalculateAndRenderMarkers();
          await new Promise(resolve => setTimeout(resolve, 60));
        }
      }, ids);
      await page.waitForTimeout(1000);
      assert.deepEqual(errors, [], 'recalculation during mounted navigation must not restart it');
      const result = await page.evaluate(id => {
        const manager = timelineManagerInstance;
        const target = manager.resolvePendingJumpTarget({ targetId: id }).targetElement;
        const events = manager.diagnostics.getEvents?.() || ChatGPTTimelineAPI.getDiagnostics();
        return { active: manager.activeTurnId, scrolling: manager.isScrolling,
          actual: manager.scrollContainer.scrollTop, expected: manager.getTargetScrollTop(target),
          completed: events.some(event => event.targetId === id && event.state === 'completed') };
      }, ids.at(-1));
      assert.equal(result.active, ids.at(-1));
      assert.equal(result.scrolling, false);
      assert.equal(result.completed, true);
      assert.ok(Math.abs(result.actual - result.expected) <= 2,
        `last click must land on its live target: ${JSON.stringify(result)}`);
    }
    await runMountedSequence(['u1']);
    await runMountedSequence(['u5', 'u1', 'u3']);
    await runMountedSequence(['u2', 'u2', 'u2']);

    await page.evaluate(() => fixture.mount(['u4', 'u5']));
    await page.waitForTimeout(450);
    await page.evaluate(() => ChatGPTTimelineAPI.jumpToTurn('u1'));
    await page.waitForFunction(() => timelineManagerInstance.virtualJumpSession?.state === 'animating');
    const late = await page.evaluate(() => {
      const manager = timelineManagerInstance;
      const session = manager.virtualJumpSession;
      const frame = manager.navigationController.animationFrameId;
      manager.recalculateAndRenderMarkers();
      manager.handleVirtualJumpResult({conversationId: session.conversationId, requestId: session.requestId,
        targetId: session.targetId, targetIndex: session.targetIndex, handled: false, reason: 'late-failure'});
      manager.finishVirtualSmoothCompletion(session);
      return { state: session.state, sameFrame: frame === manager.navigationController.animationFrameId };
    });
    assert.equal(late.state, 'animating', 'late reveal callbacks must not abort or restart the animation');
    assert.equal(late.sameFrame, true);
    await page.waitForTimeout(850);
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => timelineManagerInstance.activeTurnId), 'u1');
    console.log('ok - mounted and virtual jumps remain single-owner during recalculation, repeated clicks and late reveal callbacks');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
