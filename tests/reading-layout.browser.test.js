const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const composer = '<div class="--thread-content-max-width" id="composer"><form data-chatgpt-composer><textarea id="prompt-textarea"></textarea></form></div>';
const answer = `<div data-chatgpt-search-unit-key="fixture:u1:assistant" data-chatgpt-search-message-ids="a1">
  <h4 data-conversation-role="assistant">Assistant</h4>
  <div data-markdown-text-style><p>Alpha useful sentence omega.</p><p id="second">Second</p>
    <ul><li>One<ul><li id="nested">Two</li></ul></li></ul>
    <table><tr><td><p id="cell">Cell</p></td></tr></table>
    <pre><code id="code">x</code></pre><p id="formula"><span class="katex-display">y</span></p>
  </div></div>`;
function fixture(home) {
  return `<!doctype html><style>
    body{margin:0;font:16px/24px system-ui} main{width:1000px;max-width:100%;margin:auto}
    [class*="--thread-content-max-width"]{--thread-content-max-width:768px;max-width:var(--thread-content-max-width);margin:auto}
    pre{font:13px/20px monospace} p{margin:12px 0} td{font-size:14px}
  </style><main>${home ? '' : `
    <div data-turn-key="u1" class="--thread-content-max-width">
      <div class="max-w-(--thread-content-max-width)" id="column">
        <div data-user-message-bubble><p id="question">Question</p></div>${answer}
      </div>
    </div>`}${composer}</main>`;
}

// The transcript and composer share the padded thread-body class. Action rows
// also reference the width variable, but are siblings of the answer text.
const threadBody = '[--thread-content-max-width:var(--thread-content-responsive-max-width,inherit)] max-w-(--thread-body-max-width)';
const threadFixture = `<!doctype html><style>
  *{box-sizing:border-box} body{margin:0} main{width:1000px;margin:auto;overflow:clip}
  [class*="--thread-body-max-width"]{--thread-content-max-width:768px;max-width:calc(var(--thread-content-max-width) + 48px);padding-inline:24px;margin:auto}
  #actions{max-width:var(--thread-content-max-width);margin:auto}
  [data-markdown-table][data-wide-block]{width:100%;box-sizing:content-box;margin-inline:-140px;padding-inline:140px}
  [data-horizontal-scroll]{display:flex;overflow-x:auto;margin-inline:-140px;padding-inline-start:140px;scrollbar-width:none}
  [data-horizontal-scroll]>div{flex:none;min-width:100%}
  table{border-spacing:0;width:100%} td{min-width:360px}
</style><main>
  <div data-thread-user-message-navigation-content class="${threadBody}">
    <div data-turn-key="u1">
      <div data-user-message-bubble>Question</div>
      <div data-chatgpt-search-unit-key="fixture:u1:assistant">
        <div data-markdown-text-style="assistant-message">
          <p id="reply">Answer</p>
          <div data-markdown-table data-wide-block data-scrollable>
            <div data-horizontal-scroll><div>
              <table><tr><td>First</td><td>Middle</td><td>Last</td></tr></table>
            </div></div>
          </div>
        </div>
        <div id="actions" class="max-w-(--thread-content-max-width)">Copy</div>
      </div>
    </div>
  </div>
  <div class="${threadBody}"><form data-chatgpt-composer>Message</form></div>
</main>`;

async function main() {
  const dir = path.resolve(__dirname, '../extension');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  try {
    context.setDefaultTimeout(10000);
    const virtual = fs.readFileSync(path.join(__dirname, 'fixtures/chatgpt-modern-list.html'), 'utf8')
      .replace('turn.appendChild(answer);', 'turn.appendChild(answer); text.innerHTML = "<p>Answer</p>";');
    const flow = virtual.replace('allEntries.slice(-2)', 'allEntries.slice()')
      .replace("mount(['u4','u5']);", "mount(Object.keys(tops));")
      .replace('turn.dataset.turnKey=id;', "turn.dataset.turnKey=id;turn.className='max-w-(--thread-content-max-width)';")
      .replace('<p>Answer</p>', '<p>' + 'Reading text that wraps. '.repeat(60) + '</p>')
      .replace('</style>', `
        #scroll-root {flex-direction:column}
        #conversation {height:auto;padding-bottom:600px}
        [data-turn-key] {position:static;width:auto}
      </style>`);
    await context.route('https://chatgpt.com/**', route => {
      const url = new URL(route.request().url());
      if (url.search === '?thread') return route.fulfill({ contentType: 'text/html', body: threadFixture });
      return route.fulfill({ contentType: 'text/html', body: url.search === '?flow'
        ? flow : url.pathname.endsWith('modern-fixture') ? virtual : fixture(url.pathname === '/') });
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const popup = await context.newPage();
    const errors = [];
    popup.on('pageerror', e => errors.push(e.message));
    await popup.setViewportSize({ width: 280, height: 600 });
    await popup.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html');
    const toggle = popup.locator('#layout-toggle'), controls = popup.locator('#layout-controls');
    const number = key => popup.locator('#layout-' + key);
    const row = key => controls.locator('.layout-field').filter({ has: number(key) });
    const range = row('widthPercent').locator('input[type=range]');
    const edit = async (key, value) => {
      await number(key).fill(String(value));
      await number(key).press('Enter');
    };
    const home = await context.newPage();
    await home.goto('https://chatgpt.com/');
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('chatgptTimelineHighlights:layout-fixture', JSON.stringify([{
        id: 'hl_layout', conversationId: 'layout-fixture', turnId: 'a1', exact: 'useful sentence',
        prefix: 'Alpha ', suffix: ' omega.', startOffset: 6, endOffset: 21, color: 'blue', createdAt: 1
      }]));
    });
    await page.goto('https://chatgpt.com/c/layout-fixture');
    const width = (tab, selector, expected) => tab.waitForFunction(([selector, expected]) =>
      document.querySelector(selector)?.offsetWidth === expected, [selector, expected]);
    const storage = () => popup.evaluate(() => chrome.storage.local.get(null));
    const mark = page.locator('mark.ct-highlight-mark');
    await mark.waitFor();
    assert.equal(await toggle.isChecked(), false);
    assert.equal(await controls.isVisible(), false);
    await width(page, '#column', 768);
    await toggle.check();
    await controls.waitFor();
    await width(page, '#column', 700);
    await width(home, '#composer', 700);
    await width(page, '#composer', 700);
    assert.equal(await popup.locator('#layout-reset').isDisabled(), true);
    await popup.emulateMedia({ colorScheme: 'dark' });
    assert.ok(await popup.evaluate(() => document.documentElement.scrollWidth <= 280 &&
      document.querySelector('#settings-view').scrollWidth <= document.querySelector('#settings-view').clientWidth));

    // The extension page is a separate tab in Playwright. Keep the actual
    // conversation active while the popup operates its real tabs.connect port.
    await page.bringToFront();
    await range.scrollIntoViewIfNeeded();
    const box = await range.boundingBox();
    await popup.mouse.move(box.x + box.width * .85, box.y + box.height / 2);
    await popup.mouse.down();
    await page.waitForFunction(() => document.querySelector('#column').offsetWidth > 800);
    await width(page, '#composer', 700);
    await width(home, '#composer', 700);
    assert.equal((await storage()).readingLayout, undefined);
    await popup.mouse.up();
    const committed = Number(await number('widthPercent').inputValue());
    await popup.waitForFunction(async w => (await chrome.storage.local.get('readingLayout')).readingLayout?.widthPercent === w, committed);
    await width(home, '#composer', 700);
    await popup.mouse.move(box.x + box.width * .15, box.y + box.height / 2);
    await popup.mouse.down();
    await page.waitForFunction(() => document.querySelector('#column').offsetWidth < 500);
    await popup.reload();
    await popup.mouse.up();
    await width(page, '#column', committed * 10);
    await edit('widthPercent', 10);
    await width(page, '#column', 320);
    await edit('widthPercent', '');
    assert.equal(await number('widthPercent').inputValue(), '30');
    await edit('widthPercent', 75);
    await width(page, '#column', 750);
    await page.bringToFront();
    const composerRange = row('composerWidthPercent').locator('input[type=range]');
    await composerRange.scrollIntoViewIfNeeded();
    const composerBox = await composerRange.boundingBox();
    await popup.mouse.move(composerBox.x + composerBox.width * .2, composerBox.y + composerBox.height / 2);
    await popup.mouse.down();
    await page.waitForFunction(() => document.querySelector('#composer').offsetWidth < 500);
    await width(page, '#column', 750);
    await width(home, '#composer', 700);
    await popup.mouse.up();
    await width(home, '#composer', Number(await number('composerWidthPercent').inputValue()) * 10);
    await edit('composerWidthPercent', 60);
    await width(home, '#composer', 600);
    await page.locator('main').evaluate(main => main.style.width = '640px');
    await width(page, '#column', 480);
    await width(page, '#composer', 384);
    await home.setViewportSize({ width: 290, height: 600 });
    await width(home, '#composer', 290);
    await edit('fontSizePercent', 999);
    await edit('lineHeightPercent', 200);
    await edit('paragraphSpacingPx', 22);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#second')).marginTop === '22px');
    await page.evaluate(() => document.querySelector('[data-markdown-text-style]')
      .insertAdjacentHTML('beforeend', '<p id="stream">New paragraph</p>'));
    const sizes = await page.evaluate(() => ['second','nested','cell','code','formula','question','stream']
      .map(id => getComputedStyle(document.getElementById(id)).fontSize));
    assert.deepEqual(sizes, ['24px','24px','21px','13px','16px','16px','24px']);
    assert.equal(await page.locator('#second').evaluate(el => getComputedStyle(el).lineHeight), '48px');
    assert.equal(await mark.count(), 1);
    assert.equal(await mark.textContent(), 'useful sentence');
    await row('fontSizePercent').locator('button').click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#second')).fontSize === '16px');
    assert.equal(await number('lineHeightPercent').inputValue(), '200');
    await popup.locator('#layout-expand').click();
    await controls.waitFor({ state:'hidden' });
    await popup.reload();
    await popup.waitForFunction(() => document.querySelector('#layout-toggle').checked);
    assert.equal(await controls.isVisible(), false);
    await popup.locator('#globalToggle').uncheck();
    await width(page, '#column', 640);
    await width(page, '#composer', 640);
    await popup.locator('#globalToggle').check();
    await width(page, '#column', 480);
    await width(page, '#composer', 384);
    await popup.locator('#layout-expand').click();
    await popup.locator('#layout-reset').click();
    await width(page, '#column', 448);
    await width(page, '#composer', 448);
    await page.reload();
    await width(page, '#column', 700);
    assert.deepEqual((await storage()).readingLayout, {
      widthPercent: 70, composerWidthPercent: 70, fontSizePercent: 100, lineHeightPercent: 160, paragraphSpacingPx: 16
    });
    await edit('widthPercent', 100);
    await width(page, '#column', 1000);
    await toggle.uncheck();
    await width(page, '#column', 768);
    assert.equal((await storage()).readingLayout, undefined);
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--ct-column')), '');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--ct-composer-column')), '');
    await toggle.check();
    await width(page, '#column', 700);

    await page.goto('https://chatgpt.com/g/project/c/layout-fixture?thread');
    const checkThread = async (expected, composerWidth) => {
      await width(page, '#reply', expected);
      await width(page, 'form', composerWidth);
      const bounds = await page.evaluate(() => ['form', '#reply', '#actions', '[data-horizontal-scroll]'].map(selector => {
        const { x, width } = document.querySelector(selector).getBoundingClientRect();
        return [x, width];
      }));
      const center = await page.evaluate(() => innerWidth / 2);
      assert.deepEqual(bounds, [composerWidth, expected, expected, expected].map(w => [center - w / 2, w]));
    };
    await checkThread(700 - 48, 700 - 48);
    // A saved single width initializes both controls until the first edit.
    await popup.evaluate(() => chrome.storage.local.set({ readingLayout: { widthPercent: 82 } }));
    await checkThread(820 - 48, 820 - 48);
    assert.equal(await number('composerWidthPercent').inputValue(), '82');
    await edit('widthPercent', 55);
    await checkThread(550 - 48, 820 - 48);
    await page.reload();
    await checkThread(550 - 48, 820 - 48);
    await row('composerWidthPercent').locator('button').click();
    await checkThread(550 - 48, 700 - 48);
    await edit('composerWidthPercent', 45);
    await row('widthPercent').locator('button').click();
    await checkThread(700 - 48, 450 - 48);
    await edit('widthPercent', 100);
    await checkThread(1000 - 48, 450 - 48);
    const scroll = page.locator('[data-horizontal-scroll]');
    assert.ok(await scroll.evaluate(el => {
      const { left, right } = el.getBoundingClientRect();
      const cells = el.querySelectorAll('td');
      if (el.scrollWidth <= el.clientWidth || getComputedStyle(el).scrollbarWidth === 'none' ||
          getComputedStyle(el).overflowX !== 'auto' || cells[0].getBoundingClientRect().left < left) return false;
      el.scrollLeft = el.scrollWidth;
      return el.scrollLeft > 0 && cells[2].getBoundingClientRect().right <= right &&
        document.querySelector('main').scrollWidth === 1000;
    }), 'wide table scrolls locally from first to last column');
    await scroll.locator('table').evaluate(table => table.rows[0].deleteCell(-1));
    assert.ok(await scroll.evaluate(el => el.scrollWidth === el.clientWidth), 'fitting table needs no scrolling');
    await toggle.uncheck();
    await width(page, '#reply', 768);
    assert.equal(await scroll.evaluate(el => getComputedStyle(el).marginLeft), '-140px');
    await toggle.check();

    // A virtual turn mounted after navigation must pick up the active layout.
    await page.goto('https://chatgpt.com/c/modern-fixture');
    await page.locator('.timeline-dot[data-target-turn-id=u4]').waitFor();
    await edit('fontSizePercent', 125);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('timeline-conversation-index', {
      detail:{conversationId:'modern-fixture',complete:true,turns:['u1','u2','u3','u4','u5'].map(id => ({id,summary:id}))}
    })));
    await page.locator('.timeline-dot[data-target-turn-id=u2]').evaluate(el => el.click());
    await page.waitForFunction(() => {
      const bubble = document.querySelector('[data-turn-key=u2] [data-user-message-bubble]');
      return bubble && Math.abs(bubble.getBoundingClientRect().top - 14) <= 2 &&
        document.querySelector('.timeline-dot.active')?.dataset.targetTurnId === 'u2';
    });
    assert.equal(await page.locator('[data-turn-key=u2] p').evaluate(p => getComputedStyle(p).fontSize), '20px');

    // Real wrapping changes all subsequent offsets without replacing the turns.
    await page.goto('https://chatgpt.com/c/modern-fixture?flow');
    await page.locator('.timeline-dot[data-target-turn-id=u4]').waitFor({ state:'attached' });
    let previousHeight = await page.locator('#conversation').evaluate(el => el.offsetHeight);
    for (const [style, percent, id] of [['nodes', 35, 'u3'], ['ruler', 90, 'u4'], ['compact', 45, 'u2']]) {
      await popup.locator('label').filter({ has: popup.locator('input[value="' + style + '"]') }).click();
      await page.waitForFunction(s => document.querySelector('.chatgpt-timeline-bar').dataset.navStyle === s, style);
      await edit('widthPercent', percent);
      await page.waitForFunction(h => document.querySelector('#conversation').offsetHeight !== h, previousHeight);
      previousHeight = await page.locator('#conversation').evaluate(el => el.offsetHeight);
      await page.locator('[data-turn-key=' + id + ']').evaluate(el => el.scrollIntoView({block:'start'}));
      await page.waitForFunction(target =>
        document.querySelector('.timeline-dot.active')?.dataset.targetTurnId === target, id);
    }
    assert.deepEqual(errors, []);
    console.log('ok - independent transcript and composer widths, saved layout compatibility, table scrolling, preview, reset, typography, highlights and virtual navigation');
  } finally { await context.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
