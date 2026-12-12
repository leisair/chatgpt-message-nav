const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const dir = path.resolve(__dirname, '../extension');
  const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/chatgpt-modern-list.html'), 'utf8')
    .replace('height:4200px', 'height:82000px')
    .replace('{u1:160,u2:920,u3:1760,u4:2780,u5:3620}', 'Object.fromEntries(Array.from({length:80}, (_,i)=>["u"+(i+1),i*1000+160]))')
    .replace('allEntries.slice(-2)', 'allEntries.slice()')
    .replaceAll("['u4','u5']", "['u79','u80']")
    .replace('turn.appendChild(answer);', 'turn.appendChild(answer); for(let n=0;n<15;n++){let p=document.createElement("p");p.textContent=id+" paragraph "+n;text.append(p)}');
  const context = await chromium.launchPersistentContext('', {
    channel:'chromium', headless:true, args:['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try {
    await context.route('https://chatgpt.com/**', route => route.fulfill({ contentType:'text/html', body:fixture }));
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const settings = await context.newPage();
    await settings.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html');
    await settings.locator('[data-pref=returnReading]').check();
    assert.equal(await settings.locator('[data-pref=pinDirectory]').count(), 0);
    await worker.evaluate(() => chrome.storage.local.set({ pinDirectory: true }));
    await settings.locator('[data-pref=axisDraggable]').check();
    await settings.locator('[data-pref=jumpMotion]').selectOption('instant');
    const page = await context.newPage();
    await page.goto('https://chatgpt.com/c/modern-fixture');
    const panel = page.locator('.ct-directory'), axis = page.locator('.chatgpt-timeline-bar');
    await axis.waitFor();
    assert.equal(await panel.isVisible(), false, 'obsolete pinned preference leaves the directory closed');
    await page.locator('.ct-directory-toggle').click();
    await panel.waitFor();
    const paragraph = page.locator('[data-turn-key=u80] p').nth(7);
    await paragraph.evaluate(node => node.scrollIntoView({ block:'start' }));
    const top = await paragraph.evaluate(node => node.getBoundingClientRect().top);
    await panel.locator('input').fill('Question 12');
    await panel.locator('button[data-id=u12]').click();
    const back = page.locator('.ct-return');
    await back.waitFor();
    assert.equal(await back.textContent(), '');
    assert.equal(await back.locator('svg[aria-hidden=true]').isVisible(), true);
    assert.equal(await back.getAttribute('aria-label'), '返回跳转前位置');
    await back.hover();
    const tipVisibility = () => back.evaluate(el => getComputedStyle(el, '::after').visibility);
    assert.equal(await tipVisibility(), 'hidden');
    await page.mouse.move(0, 0);
    await page.waitForTimeout(550);
    assert.equal(await tipVisibility(), 'hidden');
    await back.hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.ct-return'), '::after').visibility === 'visible');
    assert.match(await back.evaluate(el => getComputedStyle(el, '::after').content), /返回跳转前位置/);
    await page.mouse.move(0, 0);
    assert.equal(await tipVisibility(), 'hidden');
    assert.equal(await panel.isVisible(), false);
    await back.click();
    await back.waitFor({ state:'hidden' });
    assert.ok(Math.abs(await paragraph.evaluate(node => node.getBoundingClientRect().top) - top) <= 3);
    await page.locator('.ct-directory-toggle').click();
    await panel.waitFor();
    await panel.locator('input').press('Escape');
    await panel.waitFor({ state:'hidden' });
    const initial = await axis.boundingBox();
    await page.locator('.ct-axis-grip').hover();
    await page.mouse.down();
    await page.mouse.move(100, 30, { steps:8 }); await page.mouse.up();
    await settings.waitForFunction(() => !document.querySelector('#reset-axis').disabled);
    const after = await axis.boundingBox();
    assert.ok(after.x < initial.x - 100);
    await page.setViewportSize({ width:410, height:540 });
    await page.emulateMedia({ colorScheme:'dark' });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await axis.hover();
    const rect = await axis.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 411);
    await page.locator('.ct-directory-toggle').click();
    const bounds = await panel.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 411);
    await settings.locator('#reset-axis').click();
    await page.waitForFunction(() => !document.querySelector('.chatgpt-timeline-bar').style.left);
    await settings.locator('[data-pref=jumpMotion]').selectOption('smooth');
    await panel.locator('input').fill('Question 12');
    await panel.locator('button[data-id=u12]').click();
    await back.waitFor();
    await page.goto('https://chatgpt.com/c/another');
    await page.locator('.ct-return').waitFor({ state:'attached' });
    assert.equal(await page.locator('.ct-return').isVisible(), false);
    console.log('ok - return from turn 12 to the original paragraph of turn 80, obsolete preference, drag/reset, narrow dark layout and both motions');
  } finally { await context.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
