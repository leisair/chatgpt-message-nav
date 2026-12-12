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
      const ticks = await bar.locator('.timeline-dot').evaluateAll(dots => dots
        .map(dot => dot.getBoundingClientRect().top + dot.offsetHeight / 2).sort((a,b) => a-b));
      assert.equal(ticks.length, 5);
      if (style !== 'nodes') {
        assert.ok(Math.abs(ticks[4] - ticks[0] - 32) < 1, 'five ticks form a centered cluster with 8px spacing');
        const box = await bar.boundingBox();
        assert.ok(Math.abs(ticks[2] - box.y - box.height / 2) < 1);
      }
      if (style === 'compact') await bar.focus();
      else await page.locator('.ct-directory-toggle').click();
      await panel.waitFor();
      await panel.locator('input').fill('重复问题');
      const focus = await panel.locator('input').evaluate(el => {
        const css = getComputedStyle(el);
        return { border: css.borderTopWidth, outline: css.outlineColor, shadow: css.boxShadow };
      });
      assert.deepEqual(focus, { border:'0px', outline:'rgb(16, 163, 127)', shadow:'none' });
      assert.equal(await panel.locator('.ct-dir-rows button').count(), 2);
      await panel.locator('input').press('ArrowDown');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.id), 'u2');
      await page.keyboard.press('Escape');
      await panel.waitFor({ state:'hidden' });
      if (style === 'ruler') {
        const crest = () => page.locator('.timeline-dot[data-target-turn-id=u5]').evaluate(el => Number(el.style.getPropertyValue('--ct-crest')));
        const atBottom = await crest();
        await page.locator('#scroll-root').evaluate(el => { el.scrollTop = -el.scrollHeight; });
        await page.waitForFunction(initial => Number(document.querySelector('.timeline-dot[data-target-turn-id=u5]').style.getPropertyValue('--ct-crest')) < initial - .2, atBottom);
        await page.locator('#scroll-root').evaluate((el, top) => { el.scrollTop = top; }, before);
        const dot = page.locator('.timeline-dot[data-target-turn-id=u4]');
        await dot.evaluate(el => el.setAttribute('aria-label', '这段中文预览应该只显示三个完整的文本行。'.repeat(12)));
        await dot.hover();
        const label = page.locator('.timeline-tooltip.visible > span');
        await label.waitFor();
        assert.ok(await label.evaluate(el => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length === 3 && el.textContent.endsWith('…');
        }), 'the measured ruler preview must fit three lines beside the bookmark');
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
