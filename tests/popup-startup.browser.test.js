const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');

(async () => {
  const root = path.resolve(__dirname, '../extension');
  const provider = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'))).name.includes('ChatGPT') ? 'chatgpt' : 'grok';
  const requests = [];
  const server = http.createServer((request, response) => {
    const name = request.url.split('?')[0];
    requests.push(name);
    if (name === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    if (!['/popup.html', '/popup.js'].includes(name)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {
      'Content-Type': name.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8',
      'Content-Security-Policy': "script-src 'self'; object-src 'self'",
      'Cache-Control': 'no-store'
    });
    response.end(fs.readFileSync(path.join(root, name.slice(1))));
  });
  await listenForBrowser(server);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const page = await browser.newPage({ viewport: { width: 280, height: 340 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(provider => {
      window.__settings = { timelineActive: true, timelineProviders: { [provider]: false, retired: false }, highlighterActive: false };
      window.__reads = 0;
      window.__writes = [];
      window.chrome = { runtime: {}, storage: { local: {
        get: (defaults, callback) => {
          window.__reads++;
          window.__deliverSettings = () => callback({ ...defaults, ...window.__settings });
        },
        set: values => window.__writes.push(structuredClone(values))
      } } };
    }, provider);
    await page.goto(`http://127.0.0.1:${server.address().port}/popup.html`);
    assert.equal(await page.locator('.header-title').isVisible(), true, 'panel content renders without waiting for storage');
    assert.equal(await page.locator('#globalToggle').isDisabled(), true);
    assert.equal(await page.locator('#globalToggle').evaluate(el => getComputedStyle(el).visibility), 'hidden', 'no false initial switch flash');
    assert.equal(await page.evaluate(() => document.documentElement.getBoundingClientRect().width), 280);
    await page.evaluate(() => window.__deliverSettings());
    assert.equal(await page.locator('#globalToggle').isVisible(), true);
    assert.equal(await page.locator('#globalToggle').isChecked(), false, 'legacy provider-off preference is preserved');
    assert.equal(await page.locator('#globalToggle').evaluate(el => el.getAnimations({ subtree: true }).length), 0, 'hydration never slides from the wrong state');
    assert.equal(await page.locator('#globalToggle').isDisabled(), false);
    for (const enabled of [true, false, true]) {
      await page.locator('#globalToggle').click();
      assert.equal(await page.locator('#globalToggle').isChecked(), enabled);
      assert.equal(await page.evaluate(() => document.body.classList.contains('global-off')), !enabled, 'feedback precedes persistence');
      if (provider === 'chatgpt') assert.equal(await page.locator('#feature-highlighter-toggle').isDisabled(), !enabled);
    }
    const result = await page.evaluate(() => ({ reads: window.__reads, writes: window.__writes, interactive: document.body.classList.contains('interactive') }));
    assert.equal(result.reads, 1, 'interactions do not create a storage-read waterfall');
    assert.equal(result.writes.at(-1).timelineProviders[provider], true);
    assert.equal(result.writes.at(-1).timelineProviders.retired, false);
    assert.equal(result.interactive, true);
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, [], 'deferred script and inline CSS work under extension-style CSP');
    assert.equal(requests.filter(url => url.endsWith('.css')).length, 0, 'first render needs no separate stylesheet fetch');
    assert.equal(requests.filter(url => url === '/popup.js').length, 1);
    console.log(`ok - ${provider} popup renders before delayed settings, hydrates without animation, handles rapid input and needs no CSS request`);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
