const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');

async function main() {
  const server = await listenForBrowser(http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(fs.readFileSync(path.join(__dirname, 'fixtures/chatgpt-modern-list.html')));
  }));
  const browser = await chromium.launch({ headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(() => document.querySelector('#conversation').replaceChildren());
    await page.addStyleTag({ path: path.join(__dirname, '../extension/styles-chatgpt.css') });
    for (const script of ['chatgpt-conversation-utils.js', 'fiber-bridge-chatgpt.js',
      'chatgpt-initial-jump-utils.js', 'chatgpt-navigation-controller.js',
      'chatgpt-page-adapter.js', 'chatgpt-diagnostics.js', 'content-chatgpt.js']) {
      await page.addScriptTag({ path: path.join(__dirname, '../extension', script) });
    }
    async function expectTimeline(id, keys) {
      await page.waitForFunction(({ id, count }) =>
        globalThis.ChatGPTTimelineAPI?.getState().conversationId === id
        && ChatGPTTimelineAPI.getState().markerCount === count,
      { id, count: keys.length }, { timeout: 2500 });
      assert.deepEqual(await page.locator('.timeline-dot').evaluateAll(dots =>
        dots.map(dot => dot.dataset.targetTurnId)), keys);
      assert.equal(await page.locator('.chatgpt-timeline-bar').count(), 1);
      assert.equal(await page.locator('.chatgpt-timeline-bar').isVisible(), true);
    }
    await page.evaluate(() => {
      history.pushState({}, '', '/c/modern-fixture');
      fixture.mount(['u4', 'u5']);
    });
    await expectTimeline('modern-fixture', ['u4', 'u5']);
    await page.evaluate(() => {
      window.cachedA = document.querySelector('#conversation');
      cachedA.hidden = true;
      const b = cachedA.cloneNode(true);
      b.id = 'conversation-b'; b.hidden = false;
      b.querySelectorAll('[data-turn-key]').forEach((turn, i) => turn.dataset.turnKey = `b${i}`);
      document.querySelector('#scroll-root').append(b);
      history.pushState({}, '', '/c/cached-b');
    });
    await expectTimeline('cached-b', ['b0', 'b1']);
    // Return while A is still hidden; React reveals it after route initialization.
    await page.evaluate(() => {
      document.querySelector('#conversation-b').hidden = true;
      history.pushState({}, '', '/c/modern-fixture');
      setTimeout(() => { cachedA.hidden = false; }, 450);
    });
    await expectTimeline('modern-fixture', ['u4', 'u5']);
    for (let index = 0; index < 3; index++) {
      await page.evaluate(() => {
        cachedA.hidden = true;
        document.querySelector('#conversation-b').hidden = false;
        history.pushState({}, '', '/c/cached-b');
      });
      await expectTimeline('cached-b', ['b0', 'b1']);
      await page.evaluate(() => {
        document.querySelector('#conversation-b').hidden = true;
        cachedA.hidden = false;
        history.pushState({}, '', '/c/modern-fixture');
      });
      await expectTimeline('modern-fixture', ['u4', 'u5']);
    }
    // A virtual list can also recycle the same element for a different turn.
    await page.evaluate(() => {
      history.pushState({}, '', '/c/recycled-view');
      setTimeout(() => {
        cachedA.querySelectorAll('[data-turn-key]').forEach((turn, i) => {
          turn.dataset.turnKey = `recycled${i}`;
        });
      }, 450);
    });
    await expectTimeline('recycled-view', ['recycled0', 'recycled1']);
    await page.evaluate(() => {
      cachedA.querySelectorAll('[data-turn-key]').forEach((turn, i) => {
        turn.dataset.turnKey = `committed${i}`;
      });
      history.pushState({}, '', '/c/recycled-before-route');
    });
    await expectTimeline('recycled-before-route', ['committed0', 'committed1']);
    await page.evaluate(() => {
      history.pushState({}, '', '/');
      document.querySelector('#scroll-root').replaceChildren();
    });
    await page.evaluate(() => {
      history.pushState({}, '', '/c/new-chat');
      const row = document.createElement('section');
      row.innerHTML = '<article data-turn-key="first"><div data-user-message-bubble>First</div></article>';
      document.querySelector('#scroll-root').append(row);
    });
    await expectTimeline('new-chat', ['first']);
    assert.equal(await page.evaluate(() => timelineManagerInstance.scrollContainer.id), 'scroll-root');
    await page.evaluate(() => {
      for (const id of ['second', 'third']) {
        const row = document.createElement('section');
        row.innerHTML = '<article><div data-user-message-bubble>Next question</div></article>';
        document.querySelector('#scroll-root').append(row);
        row.firstChild.dataset.turnKey = id;
      }
    });
    await expectTimeline('new-chat', ['first', 'second', 'third']);
    assert.deepEqual(errors, []);
    console.log('ok - repeated cached conversation returns and recycled turn nodes restore one timeline');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
