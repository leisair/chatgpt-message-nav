const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const lib = require('../extension/saved-library');

async function main() {
  const root = path.resolve(__dirname, '..');
  const dir = path.join(root, 'extension');
  const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/chatgpt-modern-list.html'), 'utf8');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try {
    let secondVisits = 0;
    await context.route('https://chatgpt.com/**', route => {
      const cid = new URL(route.request().url()).pathname.split('/').pop();
      let body = fixture.replaceAll('modern-fixture', cid);
      if (cid === 'second' && ++secondVisits === 2) body = body.replace("mount(['u4','u5']);", "mount(['u5']);");
      return route.fulfill({ contentType: 'text/html', body });
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const extension = new URL(worker.url()).host;
    const stored = () => worker.evaluate(async () => (await chrome.storage.local.get('chatgptSavedLibraryV1')).chatgptSavedLibraryV1?.items || []);
    const popup = await context.newPage();
    await popup.goto('chrome-extension://' + extension + '/popup.html');
    await popup.locator('#library-open').click();
    const page = await context.newPage();
    await page.goto('https://chatgpt.com/c/first');
    const dot = page.locator('.timeline-dot[data-target-turn-id="u4"]');
    await dot.hover();
    await page.mouse.down();
    await page.waitForTimeout(650);
    await page.mouse.up();
    await popup.locator('#library-list article').first().waitFor();
    assert.equal((await stored())[0].turnId, 'u4');
    const second = await context.newPage();
    await second.goto('https://chatgpt.com/c/second');
    const answer = second.locator('[data-turn-key="u4"] [data-markdown-text-style]').last();
    await second.locator('.ct-highlights-toggle').waitFor({ state: 'attached' });
    await answer.scrollIntoViewIfNeeded();
    await answer.evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await second.locator('.ct-highlight-toolbar .ct-highlight-color-blue').click();
    await popup.locator('#library-list article').nth(1).waitFor();
    await popup.locator('#library-search').fill('Answer text');
    assert.equal(await popup.locator('#library-list article').count(), 1);
    const items = await stored();
    assert.deepEqual(items.map(x => x.kind).sort(), ['highlight','star']);
    assert.equal(items.find(x => x.kind === 'highlight').ownerTurnId, 'u4');
    await second.bringToFront();
    await second.locator('mark.ct-highlight-mark').first().click();
    await second.locator('.ct-highlight-color-green').click();
    await popup.waitForFunction(async () =>
      (await chrome.storage.local.get('chatgptSavedLibraryV1')).chatgptSavedLibraryV1.items.some(i => i.color === 'green'));
    await second.close();
    const opened = context.waitForEvent('page');
    await popup.locator('#library-list .entry').click();
    const target = await opened;
    await target.waitForURL('**/c/second');
    await target.locator('mark.ct-highlight-flash').waitFor({ state: 'attached', timeout: 12000 });
    await target.close();
    const manage = await context.newPage();
    await manage.goto('chrome-extension://' + extension + '/popup.html');
    await manage.locator('#library-open').click();
    await manage.locator('[aria-label="移除高亮"]').click();
    await manage.waitForFunction(() => document.querySelectorAll('#library-list article').length === 1);
    const reopened = await context.newPage();
    await reopened.goto('https://chatgpt.com/c/second');
    await reopened.waitForFunction(() => JSON.parse(localStorage.getItem('chatgptTimelineHighlights:second') || '[]').length === 0);
    const backup = lib.backup(items);
    const upload = data => manage.locator('#library-file').setInputFiles({
      name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
    });
    await upload(backup);
    await manage.waitForFunction(() => document.querySelector('#library-status').textContent.includes('已新增 1'));
    await reopened.locator('mark.ct-highlight-mark').first().waitFor();
    await upload(backup);
    await manage.waitForFunction(() => document.querySelector('#library-status').textContent.includes('已新增 0'));
    await upload({ ...backup, items: [...items, {}] });
    await manage.waitForFunction(() => document.querySelector('#library-status').textContent.includes('导入失败'));
    assert.equal((await stored()).length, 2);
    const downloaded = manage.waitForEvent('download');
    await manage.locator('[data-export="md"]').click();
    const markdown = fs.readFileSync(await (await downloaded).path(), 'utf8');
    assert.ok(markdown.includes('/c/first') && markdown.includes('/c/second'));
    // The original reply can still exist after ChatGPT has changed the saved sentence.
    await reopened.locator('[data-turn-key=u4] [data-markdown-text-style]').evaluate(node => { node.textContent = 'Updated answer'; });
    await reopened.locator('mark.ct-highlight-mark').waitFor({ state: 'detached' });
    await worker.evaluate(async item => {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        try {
          const response = await chrome.tabs.sendMessage(tab.id, { type: 'ct-locate-item', item });
          if (response?.accepted) break;
        } catch {}
      }
    }, items.find(item => item.kind === 'highlight'));
    await reopened.getByRole('status').filter({ hasText:'已定位到回复' }).waitFor();
    await manage.locator('#library-back').click();
    await manage.locator('#globalToggle').uncheck();
    await manage.locator('#library-open').click();
    await manage.locator('#library-list article').nth(1).waitFor();
    await reopened.evaluate(() => fixture.mount(['u4','u5']));
    await reopened.waitForFunction(() => !document.querySelector('.chatgpt-timeline-bar'));
    const highlight = items.find(item => item.kind === 'highlight');
    await worker.evaluate(async item => {
      for (const tab of await chrome.tabs.query({})) {
        try {
          if ((await chrome.tabs.sendMessage(tab.id, { type: 'ct-locate-item', item }))?.accepted) break;
        } catch {}
      }
    }, highlight);
    await reopened.waitForFunction(() => CSS.highlights.has('ct-saved-excerpt'), null, { timeout:12000 });
    assert.equal(await reopened.locator('.chatgpt-timeline-bar:visible').count(), 0);
    assert.equal(await manage.evaluate(async () => (await chrome.storage.local.get('timelineActive')).timelineActive), false);
    const concurrent = items.find(item => item.kind === 'star');
    const other = await context.newPage();
    await other.goto(manage.url());
    const add = ([star,id]) => ChatNavLibrary.request('mutate', { puts: [{ ...star, turnId:id, id }] });
    await Promise.all([manage.evaluate(add, [concurrent,'concurrent-1']), other.evaluate(add, [concurrent,'concurrent-2'])]);
    assert.equal((await stored()).length, 4);
    console.log('ok - unpacked extension: collect, search, jump to saved sentence, remove offline, restore and export');
  } finally { await context.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
