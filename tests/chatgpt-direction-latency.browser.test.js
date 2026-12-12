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
        const conversation = document.querySelector('#conversation');
        scroll.style.flexDirection = reverse ? 'column-reverse' : 'column';
        conversation.style.height = '10800px';
        const ids = ['u1', 'u2', 'u3', 'u4', 'u5'];
        fixture.entries.splice(0, fixture.entries.length, ...ids.map(id => ({ turnKey: id,
          turn: { items: [{ type: 'user-message', message: `Question ${id}` }] } })));
        fixture.mount(ids);
        const templates = new Map([...conversation.children].map(turn => [turn.dataset.turnKey, turn.cloneNode(true)]));
        conversation.replaceChildren();
        const render = () => {
          const logicalTop = scroll.scrollTop + (reverse ? 10200 : 0);
          ids.forEach((id, index) => {
            const top = 100 + index * 2400;
            if (top > logicalTop + 1200 || conversation.querySelector(`[data-turn-key="${id}"]`)) return;
            const turn = templates.get(id).cloneNode(true);
            turn.style.top = `${top}px`;
            // Like the live page, a mounted row spans its question and long
            // answer. Its bottom is measurable before the next bubble mounts.
            turn.style.height = '2388px';
            turn.__reactFiber$fixture = { return: fixture.listFiber };
            conversation.append(turn);
          });
        };
        scroll.scrollTop = 2486 - (reverse ? 10200 : 0);
        render();
        scroll.addEventListener('scroll', render);
      }, reverse);
      await page.addStyleTag({ path: path.join(root, 'extension/styles-chatgpt.css') });
      for (const script of ['chatgpt-conversation-utils.js', 'fiber-bridge-chatgpt.js',
        'chatgpt-initial-jump-utils.js', 'chatgpt-navigation-controller.js',
        'chatgpt-page-adapter.js', 'chatgpt-diagnostics.js', 'content-chatgpt.js']) {
        await page.addScriptTag({ path: path.join(root, 'extension', script) });
      }
      await page.waitForFunction(() => globalThis.ChatGPTTimelineAPI?.getState().markerCount === 5
        && timelineManagerInstance.initialJumpReady);
      const measurements = [];
      for (const id of ['u3', 'u2']) {
        measurements.push(await page.evaluate(async id => {
          const m = timelineManagerInstance;
          const start = performance.now();
          const samples = [];
          const record = () => {
            const target = m.resolvePendingJumpTarget({ targetId: id })?.targetElement;
            samples.push({ ms: performance.now() - start, top: m.scrollContainer.scrollTop,
              targetY: target?.getBoundingClientRect().top ?? null,
              state: m.navigationController.getCurrent()?.state || null });
          };
          record();
          m.markerMap.get(id).dotElement.click();
          const requestId = m.navigationController.getCurrent()?.requestId;
          do {
            await new Promise(requestAnimationFrame);
            record();
          } while (m.navigationController.getCurrent() && performance.now() - start < 8000);
          const target = m.resolvePendingJumpTarget({ targetId: id })?.targetElement;
          return { id, samples, duration: performance.now() - start,
            events: m.diagnostics.list().filter(e => e.requestId === requestId),
            calls: fixture.calls, error: target ? Math.abs(m.scrollContainer.scrollTop - m.getTargetScrollTop(target)) : null };
        }, id));
        await page.waitForTimeout(100);
      }
      const [down, up] = measurements;
      const motion = run => run.samples.find(s => Math.abs(s.top - run.samples[0].top) >= 8)?.ms;
      console.log(JSON.stringify({ reverse, downMs: down.duration, upMs: up.duration,
        downResponse: motion(down), upResponse: motion(up),
        bubbleAt: down.samples.find(s => s.targetY !== null)?.ms,
        alignmentAt: down.samples.find(s => s.state === 'animating')?.ms }));
      assert.equal(down.samples[0].targetY, null, 'downward target is absent at click');
      assert.notEqual(up.samples[0].targetY, null, 'upward target remains mounted');
      for (const run of measurements) {
        assert.ok(run.events.some(e => e.state === 'completed'), JSON.stringify(run.events));
        assert.equal(run.calls, 0);
        assert.ok(run.error <= 2);
        assert.ok(motion(run) < 120, 'both directions respond promptly');
        const start = run.samples[0].top;
        const distance = run.samples.at(-1).top - start;
        const middle = run.samples.map(({top}) => (top - start) / distance)
          .filter(progress => progress > 0.1 && progress < 0.9);
        assert.ok(new Set(middle).size >= 4, 'smooth mode visibly travels through the middle of the jump');
        assert.ok(run.duration < 600, `four viewports took ${run.duration} ms`);
      }
      assert.ok(down.duration <= up.duration + 250,
        `same-distance downward motion must not accumulate discovery plus another full animation: ${down.duration} vs ${up.duration}`);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
