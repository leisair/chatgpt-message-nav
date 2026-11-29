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
  const failures = [];
  try {
    for (const scenario of ['placeholder', 'guard', 'remount', 'remount-down', 'remount-skip', 'correction', 'late-layout']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/c/modern-fixture`);
        await page.evaluate(() => {
          const ids = ['u1', 'u2', 'u3', 'u4', 'u5'];
          fixture.entries.splice(0, fixture.entries.length, ...ids.map(id => ({ turnKey: id,
            turn: { items: [{ type: 'user-message', message: `Question ${id}` }] } })));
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

        if (scenario === 'placeholder') {
          const result = await page.evaluate(() => {
            const turn = document.querySelector('[data-turn-key="u3"]');
            turn.querySelector('[data-user-message-bubble]').remove();
            const resolved = timelineManagerInstance.resolvePendingJumpTarget({ targetId: 'u3' });
            return { hasTurn: !!resolved.turnElement, hasAnchor: !!resolved.targetElement };
          });
          assert.equal(result.hasTurn, true);
          assert.equal(result.hasAnchor, false, 'an answer or placeholder is not the requested user message');
        } else if (scenario === 'guard') {
          await page.evaluate(() => { fixture.mount(['u4', 'u5']); ChatGPTTimelineAPI.jumpToTurn('u1'); });
          await page.waitForFunction(() => timelineManagerInstance.virtualJumpSession?.state === 'animating'
            && document.querySelector('#scroll-root').scrollTop < -400);
          const result = await page.evaluate(() => {
            const scroll = document.querySelector('#scroll-root');
            const before = scroll.scrollTop;
            ChatGPTTimelineAPI.jumpToTurn('u4');
            return { before, after: scroll.scrollTop };
          });
          assert.ok(Math.abs(result.after - result.before) <= 1,
            `a new click must start from the current position, not the old reveal origin: ${JSON.stringify(result)}`);
        } else if (scenario === 'correction') {
          const result = await page.evaluate(async () => {
            const manager = timelineManagerInstance;
            const turn = document.querySelector('[data-turn-key="u4"]');
            const bubble = turn.querySelector('[data-user-message-bubble]');
            manager.scrollContainer.scrollTop = manager.getTargetScrollTop(bubble);
            const expected = manager.scrollContainer.scrollTop;
            manager.beginScrollCorrection(bubble, { wantedTurnId: 'u4' });
            const replacement = turn.cloneNode(true);
            turn.dataset.turnKey = 'recycled';
            turn.style.top = '500px';
            turn.parentElement.append(replacement);
            const samples = [];
            for (let i = 0; i < 8; i++) {
              await new Promise(requestAnimationFrame);
              samples.push(manager.scrollContainer.scrollTop);
            }
            return { expected, samples };
          });
          assert.ok(result.samples.every(top => Math.abs(top - result.expected) <= 1),
            `correction must follow the turn ID after connected DOM recycling: ${JSON.stringify(result)}`);
        } else {
          const targetId = scenario === 'remount-down' ? 'u2' : scenario === 'remount-skip' ? 'u3' : 'u4';
          await page.evaluate(async ({ scenario, targetId }) => {
            const manager = timelineManagerInstance;
            const scroll = manager.scrollContainer;
            const target = document.querySelector(`[data-turn-key="${targetId}"]`);
            if (scenario === 'remount-down' || scenario === 'remount-skip') {
              scroll.scrollTop = manager.getTargetScrollTop(document.querySelector('[data-turn-key="u1"] [data-user-message-bubble]'));
              await new Promise(requestAnimationFrame);
              await new Promise(requestAnimationFrame);
            }
            window.samples = [scroll.scrollTop];
            scroll.addEventListener('scroll', () => samples.push(scroll.scrollTop));
            if (scenario.startsWith('remount')) {
              scroll.addEventListener('scroll', () => {
                target.remove();
                setTimeout(() => document.querySelector('#conversation').append(target), 48);
              }, { once: true });
            } else {
              const animate = manager.navigationController.animate.bind(manager.navigationController);
              manager.navigationController.animate = (session, options) => {
                const write = options.write;
                let changed = false;
                return animate(session, { ...options, write(position, progress, owner) {
                  write(position, progress, owner);
                  if (progress === 1 && !changed) {
                    changed = true;
                    requestAnimationFrame(() => {
                      document.querySelector('[data-turn-key="u4"]').style.top = '2980px';
                    });
                  }
                } });
              };
              fixture.mount(['u5']);
            }
            ChatGPTTimelineAPI.jumpToTurn(targetId);
          }, { scenario, targetId });
          await page.waitForFunction(() => !timelineManagerInstance.navigationController.getCurrent(), null, { timeout: 6000 });
          await page.waitForTimeout(250);
          const result = await page.evaluate(targetId => {
            const manager = timelineManagerInstance;
            const target = manager.resolvePendingJumpTarget({ targetId })?.targetElement;
            return { events: ChatGPTTimelineAPI.getDiagnostics(), samples,
              actual: manager.scrollContainer.scrollTop,
              expected: target ? manager.getTargetScrollTop(target) : null,
              locks: manager.scrollAnchoringLockCount, timers: manager.virtualJumpTimers.size };
          }, targetId);
          assert.ok(result.events.some(event => event.state === 'completed'), JSON.stringify(result));
          if (scenario.startsWith('remount')) {
            assert.ok(!result.events.some(event => event.strategy === 'progressive-scroll'),
              'a 48 ms remount of a nearby message must not start viewport searching');
            const direction = scenario === 'remount' ? -1 : 1;
            assert.ok(result.samples.every((top, i, all) => !i || direction * (top - all[i - 1]) >= -1),
              `a nearby jump must not reverse direction: ${JSON.stringify(result.samples)}`);
          }
          assert.ok(Math.abs(result.actual - result.expected) <= 2, JSON.stringify(result));
          assert.equal(result.locks, 0);
          assert.equal(result.timers, 0);
        }
        assert.deepEqual(errors, []);
        console.log(`ok - navigation stability: ${scenario}`);
      } catch (error) {
        failures.push(`${scenario}: ${error.stack}`);
      } finally { await page.close(); }
    }
    assert.deepEqual(failures, []);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
