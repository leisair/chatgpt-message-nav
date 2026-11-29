const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const dir = path.resolve(__dirname, '../extension');
  const html = fs.readFileSync(path.join(__dirname, 'fixtures/chatgpt-modern-list.html'), 'utf8')
    .replace('allEntries.slice(-2)', 'allEntries.slice()')
    .replace('message:`Question ${id.slice(1)}`', "message: ['u2','u3'].includes(id) ? '重复问题' : 'Question ' + id.slice(1)");
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try {
    await context.route('https://chatgpt.com/**', route => route.fulfill({ contentType:'text/html', body:html }));
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const settings = await context.newPage();
    await settings.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html');
    const page = await context.newPage();
    await page.goto('https://chatgpt.com/c/modern-fixture');
    await page.locator('.ct-directory-toggle').waitFor({ state:'attached' });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('timeline-conversation-index', { detail: {
        conversationId:'modern-fixture', complete:true, turns:['u1','u2','u3','u4','u5'].map(id => ({
          id, summary: id === 'u2' || id === 'u3' ? '重复问题' : 'Question ' + id.slice(1)
        }))
      }}));
    });
    const panel = page.locator('.ct-directory'), bar = page.locator('.chatgpt-timeline-bar');
    for (const style of ['nodes','ruler','compact']) {
      const before = await page.locator('#scroll-root').evaluate(node => node.scrollTop);
      await settings.locator('label').filter({ has: settings.locator('input[value="' + style + '"]') }).click();
      await page.waitForFunction(s => document.querySelector('.chatgpt-timeline-bar').dataset.navStyle === s, style);
      assert.equal(await page.locator('#scroll-root').evaluate(node => node.scrollTop), before);
      if (style === 'compact') await bar.focus();
      else await page.locator('.ct-directory-toggle').click();
      await panel.waitFor();
      await panel.locator('input').fill('重复问题');
      assert.equal(await panel.locator('.ct-dir-rows button').count(), 2);
      await panel.locator('input').press('ArrowDown');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.id), 'u2');
      await page.keyboard.press('Escape');
      await panel.waitFor({ state:'hidden' });
      if (style === 'ruler') {
        const dot = page.locator('.timeline-dot[data-target-turn-id=u4]');
        await dot.hover();
        const bookmark = page.locator('.ct-tip-bookmark');
        await bookmark.hover(); await bookmark.click();
        await page.waitForFunction(() => document.querySelector('.timeline-dot[data-target-turn-id=u4]').classList.contains('starred'));
        assert.equal(await bookmark.getAttribute('aria-pressed'), 'true');
      }
    }
    await bar.hover();
    await panel.locator('input').fill('重复问题');
    await panel.locator('[data-id=u2]').click();
    await page.waitForFunction(() => document.querySelector('[data-turn-key=u2]') && !document.querySelector('.ct-directory:not([hidden])'));
    console.log('ok - all three rail styles share full-index search, keyboard control, stable style switching and ruler bookmarks');
  } finally { await context.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
