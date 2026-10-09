const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');

const rootDir = path.resolve(__dirname, '..');
const route = '/c/highlighter-modern-fixture';
const conversationId = 'highlighter-modern-fixture';
const storageKey = `chatgptTimelineHighlights:${conversationId}`;
const fixture = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Highlighter compatibility fixture</title></head>
<body>
  <article id="modern-turn" data-turn-key="user-message-uuid"></article>
</body>
</html>`;

function createServer() {
  const server = http.createServer((request, response) => {
    if (request.url === route) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(fixture);
      return;
    }
    response.writeHead(404);
    response.end('not found');
  });
  return listenForBrowser(server);
}

async function installHighlighter(page) {
  await page.addScriptTag({ path: path.join(rootDir, 'extension', 'chatgpt-highlighter-utils.js') });
  await page.addScriptTag({ path: path.join(rootDir, 'extension', 'content-chatgpt-highlighter.js') });
  await page.waitForSelector('.ct-highlights-toggle');
}

async function mountConversation(page) {
  await page.evaluate(() => {
    document.querySelector('#modern-turn').innerHTML = `
      <div data-chatgpt-search-unit-key="fallback-turn-0:0:user" data-chatgpt-search-message-ids="user-message-uuid">
        <div data-user-message-bubble="true" data-markdown-text-style><p>User question fixture.</p></div>
      </div>
      <section data-chatgpt-search-unit-key="fallback-turn-0:2:assistant" data-chatgpt-search-message-ids="assistant-message-uuid assistant-message-uuid">
        <h4 data-conversation-role="assistant">Assistant</h4>
        <div data-markdown-text-style>
          <p>Modern answer <strong>phrase across inline</strong> tail.</p>
          <button type="button">Button label fixture</button>
        </div>
        <div data-testid="tool-result">Tool output fixture.</div>
      </section>`;
  });
}

async function selectText(page, selector, exact) {
  await page.locator(selector).evaluate((root, targetText) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const start = node.nodeValue.indexOf(targetText);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + targetText.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      return;
    }
    throw new Error(`Could not select fixture text: ${targetText}`);
  }, exact);
  await page.waitForTimeout(70);
}

async function applyColor(page, color) {
  await page.locator(`.ct-highlight-color-${color}`).evaluate(button => button.click());
  await page.waitForFunction(expected => document.querySelector(`mark.ct-highlight-${expected}`), color);
}

async function main() {
  const server = await createServer();
  const address = server.address();
  const executablePath = String(process.env.CHROME_PATH || '').trim();
  if (executablePath && !require('node:fs').existsSync(executablePath)) {
    throw new Error(`Configured Chrome executable does not exist: ${executablePath}`);
  }
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {})
  });

  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${address.port}${route}`);
    await installHighlighter(page);
    await mountConversation(page);
    await page.waitForTimeout(220);

    await selectText(page, '[data-user-message-bubble="true"]', 'User question fixture');
    assert.equal(
      await page.locator('.ct-highlight-toolbar').evaluate(node => node.classList.contains('visible')),
      false,
      'modern user message selection must not open the highlighter'
    );
    assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), null, 'user text must not be saved as a highlight');

    await selectText(page, '[data-chatgpt-search-unit-key$=":assistant"] [data-markdown-text-style]', 'phrase across inline');
    await page.waitForFunction(() => document.querySelector('.ct-highlight-toolbar')?.classList.contains('visible'));
    await applyColor(page, 'green');

    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), storageKey);
    assert.deepEqual(
      saved.map(record => ({ turnId: record.turnId, exact: record.exact })).sort((a, b) => a.turnId.localeCompare(b.turnId)),
      [
        { turnId: 'assistant-message-uuid', exact: 'phrase across inline' }
      ],
      'modern assistant selections save stable assistant identifiers and selected text only'
    );
    assert.equal(await page.locator('[data-user-message-bubble="true"] mark').count(), 0, 'assistant highlights must not wrap user text');
    assert.equal(await page.locator('[data-testid="tool-result"] mark').count(), 0, 'assistant highlights must not wrap tool output');
    assert.equal(await page.locator('button mark').count(), 0, 'assistant highlights must not wrap button labels');

    await page.reload();
    await installHighlighter(page);
    await page.waitForTimeout(100);
    await mountConversation(page);
    await page.waitForFunction(() => document.querySelectorAll('mark.ct-highlight-mark').length === 1);
    assert.equal(
      await page.locator('[data-chatgpt-search-unit-key$=":assistant"] mark').textContent(),
      'phrase across inline',
      'saved modern assistant highlights restore by the first assistant message ID'
    );
    assert.equal(await page.locator('[data-user-message-bubble="true"] mark').count(), 0, 'restoration keeps user text excluded');
    assert.equal(await page.locator('[data-turn-key]').getAttribute('data-turn-key'), 'user-message-uuid', 'page turn keys remain unchanged');
    await page.close();
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
