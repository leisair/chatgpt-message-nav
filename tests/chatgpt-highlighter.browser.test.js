const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');
const rootDir = path.resolve(__dirname, '..');
async function main() {
  const server=await listenForBrowser(http.createServer((request,response)=>{
    response.writeHead(200,{'content-type':'text/html'});
    response.end(fs.readFileSync(path.join(__dirname,'fixtures/chatgpt-highlighter.html')));
  }));
  const address=server.address();
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  try {
    const highlighterPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await highlighterPage.goto(`http://127.0.0.1:${address.port}/c/highlighter-fixture`);
    await highlighterPage.addStyleTag({ path: path.join(rootDir, 'extension', 'styles-chatgpt.css') });
    const expectedExact = 'useful sentence';
    const expectedMarkdownText = '这在安全团队那边是加分项，不是减分项。';
    const expectedLongText = 'I was not fully satisfied with the initial response, so I used the restore function several times within a very long highlighted sentence to verify that every card remains inside the panel.';
    await highlighterPage.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async text => {
          window.__copiedHighlightText = text;
          window.__copiedHighlightMarkdown = text;
        } }
      });
      const exact = 'useful sentence';
      const fullText = 'Alpha useful sentence omega.';
      const startOffset = fullText.indexOf(exact);
      const markdownText = '这在安全团队那边是加分项，不是减分项。';
      const longText = 'I was not fully satisfied with the initial response, so I used the restore function several times within a very long highlighted sentence to verify that every card remains inside the panel.';
      localStorage.setItem('chatgptTimelineHighlights:highlighter-fixture', JSON.stringify([
        {
          id: 'hl_fixture_blue',
          conversationId: 'highlighter-fixture',
          turnId: 'assistant-1',
          exact,
          prefix: fullText.slice(0, startOffset),
          suffix: fullText.slice(startOffset + exact.length),
          startOffset,
          endOffset: startOffset + exact.length,
          color: 'blue',
          createdAt: 1
        },
        {
          id: 'hl_fixture_markdown',
          conversationId: 'highlighter-fixture',
          turnId: 'assistant-markdown',
          exact: markdownText,
          prefix: '',
          suffix: '',
          startOffset: 0,
          endOffset: markdownText.length,
          color: 'yellow',
          createdAt: 2
        },
        {
          id: 'hl_fixture_long',
          conversationId: 'highlighter-fixture',
          turnId: 'assistant-missing-long',
          exact: longText,
          prefix: '',
          suffix: '',
          startOffset: 0,
          endOffset: longText.length,
          color: 'red',
          createdAt: 3
        }
      ]));
    });
    await highlighterPage.addScriptTag({ path: path.join(rootDir, 'extension', 'chatgpt-highlighter-utils.js') });
    await highlighterPage.addScriptTag({ path: path.join(rootDir, 'extension', 'content-chatgpt-highlighter.js') });
    await highlighterPage.waitForSelector('mark.ct-highlight-mark');
    await highlighterPage.waitForFunction(() => document.querySelectorAll('mark.ct-highlight-mark').length === 2);

    const markdownHighlight = highlighterPage.locator('[data-chatgpt-search-message-ids="assistant-markdown"] mark.ct-highlight-mark');
    assert.equal(await markdownHighlight.count(), 1, 'inline Markdown must render as one highlight element');
    assert.equal(await markdownHighlight.textContent(), '这在安全团队那边是加分项，不是减分项。');
    assert.equal(await markdownHighlight.locator('strong').textContent(), '加分项', 'bold Markdown remains intact inside the highlight');
    await markdownHighlight.evaluate(node => { window.__stableMarkdownHighlight = node; });
    const markdownBox = await markdownHighlight.boundingBox();
    await highlighterPage.mouse.move(markdownBox.x + markdownBox.width / 2, markdownBox.y + markdownBox.height / 2);
    assert.notEqual(
      await markdownHighlight.evaluate(node => getComputedStyle(node).boxShadow),
      'none',
      'hovering a highlight exposes the stable edit affordance'
    );
    await highlighterPage.evaluate(() => {
      const unrelated = document.createElement('div');
      unrelated.className = 'chatgpt-unrelated-popover';
      unrelated.textContent = 'Unrelated page UI';
      document.body.appendChild(unrelated);
    });
    await highlighterPage.waitForTimeout(260);
    assert.equal(
      await markdownHighlight.evaluate(node => node === window.__stableMarkdownHighlight && node.matches(':hover')),
      true,
      'unrelated page mutations must not replace the hovered highlight element'
    );

    await highlighterPage.click('.ct-highlights-toggle');
    assert.equal(await highlighterPage.locator('.ct-highlights-panel').evaluate(node => node.classList.contains('open')), true);
    assert.equal(await highlighterPage.locator('.ct-highlights-subtitle').textContent(), '点击标注可跳回原消息');
    assert.equal(await highlighterPage.locator('.ct-highlights-copy').isEnabled(), true, 'copy action is enabled when highlights exist');
    await highlighterPage.click('.ct-highlights-copy');
    await highlighterPage.waitForFunction(() => document.querySelector('.ct-highlights-copy span').textContent === '已复制');
    assert.equal(
      await highlighterPage.evaluate(() => window.__copiedHighlightMarkdown),
      `> ${expectedLongText}\n\n> ${expectedMarkdownText}\n\n> ${expectedExact}`,
      'copy action writes every visible record as Markdown in panel order'
    );
    assert.equal(
      await highlighterPage.locator('.ct-highlights-panel').evaluate(node => node.classList.contains('open')),
      true,
      'copying keeps the highlight panel open'
    );
    assert.equal(await highlighterPage.locator('.ct-highlight-card-meta').count(), 0, 'cards do not repeat the shared jump hint');
    await highlighterPage.click('[data-highlight-copy="hl_fixture_markdown"]');
    await highlighterPage.waitForFunction(expected => window.__copiedHighlightText === expected, expectedMarkdownText);
    assert.equal(await markdownHighlight.evaluate(node => node.classList.contains('ct-highlight-flash')), false, 'copying a card does not jump to its message');
    assert.equal(
      await highlighterPage.locator('.ct-highlights-panel').evaluate(node => node.classList.contains('open')),
      true,
      'copying one card keeps the panel open'
    );
    await highlighterPage.locator('.ct-highlights-panel').evaluate(node => { node.style.maxHeight = '250px'; });
    const cardLayout = await highlighterPage.evaluate(() => {
      const list = document.querySelector('.ct-highlights-list');
      const listRect = list.getBoundingClientRect();
      const cards = Array.from(list.querySelectorAll('.ct-highlight-card'));
      return {
        cardCount: cards.length,
        scrollsVertically: list.scrollHeight > list.clientHeight,
        noHorizontalScroll: list.scrollWidth <= list.clientWidth,
        cardsDoNotShrink: cards.every(card => getComputedStyle(card).flexShrink === '0'),
        cardsContained: cards.every(card => {
          const cardRect = card.getBoundingClientRect();
          const textRect = card.querySelector('.ct-highlight-card-text').getBoundingClientRect();
          const actionsRect = card.querySelector('.ct-highlight-card-actions').getBoundingClientRect();
          return cardRect.left >= listRect.left
            && cardRect.right <= listRect.right
            && textRect.right <= cardRect.right
            && textRect.bottom <= cardRect.bottom
            && actionsRect.right <= cardRect.right;
        }),
        textBalanced: cards.every(card => {
          const cardRect = card.getBoundingClientRect();
          const textRect = card.querySelector('.ct-highlight-card-text').getBoundingClientRect();
          return Math.abs((textRect.top - cardRect.top) - (cardRect.bottom - textRect.bottom)) <= 2;
        }),
        actionsCentered: cards.every(card => {
          const cardRect = card.getBoundingClientRect();
          const actionsRect = card.querySelector('.ct-highlight-card-actions').getBoundingClientRect();
          return Math.abs((actionsRect.top + actionsRect.height / 2) - (cardRect.top + cardRect.height / 2)) <= 1;
        }),
        eraserCount: list.querySelectorAll('.ct-highlight-card-erase svg').length,
        copyCount: list.querySelectorAll('.ct-highlight-card-copy svg').length
      };
    });
    assert.equal(cardLayout.cardCount, 3, 'the fixture includes a long-text card');
    assert.equal(cardLayout.scrollsVertically, true, 'a constrained list scrolls instead of compressing its cards');
    assert.equal(cardLayout.noHorizontalScroll, true, 'the list must not overflow horizontally');
    assert.equal(cardLayout.cardsDoNotShrink, true, 'long cards retain their natural height');
    assert.equal(cardLayout.cardsContained, true, 'long text and actions must remain inside every card');
    assert.equal(cardLayout.textBalanced, true, 'single-line and multi-line text need balanced vertical padding');
    assert.equal(cardLayout.actionsCentered, true, 'card erasers stay vertically centered');
    assert.equal(cardLayout.eraserCount, 3, 'each card uses the shared eraser icon');
    assert.equal(cardLayout.copyCount, 3, 'each card exposes a copy action');
    await highlighterPage.click('.ct-highlights-title');
    assert.equal(
      await highlighterPage.locator('.ct-highlights-panel').evaluate(node => node.classList.contains('open')),
      true,
      'clicking inside the highlight list must keep it open'
    );
    await highlighterPage.evaluate(() => document.querySelector('.ct-highlight-toolbar').classList.add('visible'));
    await highlighterPage.locator('.ct-highlight-color-yellow').evaluate(node => node.click());
    assert.equal(
      await highlighterPage.locator('.ct-highlights-panel').evaluate(node => node.classList.contains('open')),
      false,
      'clicking another highlighter surface outside the list must also close the list'
    );
    await highlighterPage.click('.ct-highlights-toggle');
    await highlighterPage.click('#outside');
    assert.equal(
      await highlighterPage.locator('.ct-highlights-panel').evaluate(node => node.classList.contains('open')),
      false,
      'clicking outside the highlight list must close it'
    );

    await highlighterPage.click('mark.ct-highlight-mark');
    await highlighterPage.waitForTimeout(60);
    assert.equal(
      await highlighterPage.locator('.ct-highlight-toolbar').evaluate(node => node.classList.contains('visible')),
      true,
      'clicking an existing highlight must leave the edit toolbar visible after selection processing'
    );
    assert.equal(
      await highlighterPage.locator('.ct-highlight-color-blue').getAttribute('aria-pressed'),
      'true',
      'the existing highlight color must be restored as selected'
    );
    assert.equal(
      await highlighterPage.locator('.ct-highlight-color-blue').evaluate(node => node.classList.contains('selected')),
      true,
      'the existing highlight color must receive the selected ring'
    );
    assert.equal(await highlighterPage.locator('.ct-highlight-erase').count(), 1, 'editing exposes one eraser action');
    assert.equal(await highlighterPage.locator('.ct-highlight-copy').isVisible(), true, 'editing exposes the single-highlight copy action');
    await highlighterPage.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async () => { throw new Error('clipboard unavailable'); } }
      });
      document.execCommand = command => {
        window.__fallbackCopiedHighlightText = document.querySelector('.ct-highlights-copy-buffer')?.value || '';
        return command === 'copy';
      };
    });
    await highlighterPage.click('.ct-highlight-copy');
    await highlighterPage.waitForFunction(expected => window.__fallbackCopiedHighlightText === expected, expectedExact);
    assert.equal(await highlighterPage.locator('.ct-highlight-toolbar').evaluate(node => node.classList.contains('visible')), true, 'copying from the toolbar keeps it open');
    assert.equal(await highlighterPage.locator('.ct-highlight-close').count(), 0, 'the redundant toolbar close action is removed');
    await highlighterPage.click('#outside');
    assert.equal(
      await highlighterPage.locator('.ct-highlight-toolbar').evaluate(node => node.classList.contains('visible')),
      false,
      'the edit toolbar must still close when clicking elsewhere'
    );

    const replacementSelection = await highlighterPage.evaluate(() => {
      const root = document.querySelector('.markdown');
      const fullText = root.textContent;
      const selectedText = 'Alpha useful sentence omega';
      const startOffset = fullText.indexOf(selectedText);
      const endOffset = startOffset + selectedText.length;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      let current = 0;
      let start = null;
      let end = null;
      for (const node of nodes) {
        const next = current + node.nodeValue.length;
        if (!start && startOffset >= current && startOffset <= next) start = { node, offset: startOffset - current };
        if (!end && endOffset >= current && endOffset <= next) {
          end = { node, offset: endOffset - current };
          break;
        }
        current = next;
      }
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);

      const nativePopover = document.createElement('div');
      nativePopover.className = 'native-selection-popover';
      nativePopover.textContent = 'Ask ChatGPT';
      document.body.appendChild(nativePopover);
      const mark = document.querySelector('mark.ct-highlight-mark');
      mark.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      mark.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return { selectedText, selectionBottom: range.getBoundingClientRect().bottom };
    });
    await highlighterPage.waitForTimeout(260);
    assert.equal(
      await highlighterPage.evaluate(() => window.getSelection().toString()),
      replacementSelection.selectedText,
      'unrelated ChatGPT DOM mutations must not expand or move the native selection'
    );
    assert.equal(
      await highlighterPage.locator('.ct-highlight-toolbar').evaluate(node => node.classList.contains('editing')),
      false,
      'a drag selection ending on an existing highlight must not be mistaken for a whole-highlight click'
    );
    assert.equal(await highlighterPage.locator('.ct-highlight-copy').isVisible(), false, 'new selections do not expose the existing-highlight copy action');
    assert.equal(
      await highlighterPage.locator('.ct-highlight-toolbar').evaluate(node => node.classList.contains('visible')),
      true,
      'an overlapping replacement selection still exposes the color toolbar'
    );
    assert.ok(
      await highlighterPage.locator('.ct-highlight-toolbar').evaluate(node => node.getBoundingClientRect().top)
        >= replacementSelection.selectionBottom,
      'the selection toolbar must be positioned below the selected text'
    );

    await highlighterPage.click('.ct-highlight-color-red');
    await highlighterPage.waitForFunction(() => {
      const marks = Array.from(document.querySelectorAll('mark.ct-highlight-mark'));
      return marks.length === 2
        && marks.some(mark => mark.textContent === 'Alpha useful sentence omega'
          && mark.classList.contains('ct-highlight-red'));
    });
    assert.equal(
      await highlighterPage.locator('mark.ct-highlight-blue').count(),
      0,
      'the old contained highlight must be replaced instead of layered under the new range'
    );

    await highlighterPage.click('mark.ct-highlight-red');
    await highlighterPage.click('.ct-highlight-erase');
    assert.equal(await highlighterPage.locator('mark.ct-highlight-mark').count(), 1, 'the eraser removes only the edited highlight');
    assert.equal(await markdownHighlight.count(), 1, 'the Markdown highlight remains intact after editing another record');
    await highlighterPage.click('.ct-highlights-toggle');
    await highlighterPage.click('[data-highlight-delete="hl_fixture_long"]');
    assert.equal(await highlighterPage.locator('.ct-highlight-card').count(), 1, 'the card eraser removes its highlight record');
    await highlighterPage.close();

    console.log('ok - modern highlighter restoration, editing, erasing, toolbar copy, and panel layout');
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
