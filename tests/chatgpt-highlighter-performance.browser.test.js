const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { listenForBrowser } = require('./browser-server');

const rootDir = path.resolve(__dirname, '..');
const route = '/c/highlighter-performance-fixture';
const conversationId = 'highlighter-performance-fixture';
const storageKey = `chatgptTimelineHighlights:${conversationId}`;
const fixture = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Highlighter performance fixture</title></head>
<body>
  <section data-chatgpt-search-unit-key="fixture:assistant-one:assistant" data-chatgpt-search-message-ids="assistant-one">
    <h4 data-conversation-role="assistant">Assistant one</h4>
    <div data-markdown-text-style><p id="assistant-one-text"></p></div>
  </section>
  <section data-chatgpt-search-unit-key="fixture:assistant-two:assistant" data-chatgpt-search-message-ids="assistant-two">
    <h4 data-conversation-role="assistant">Assistant two</h4>
    <div data-markdown-text-style><p id="assistant-two-text">Unmarked response, revision 0.</p></div>
  </section>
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

function createRecords() {
  const exactValues = Array.from({ length: 24 }, (_, index) => `phrase${String(index).padStart(2, '0')}`);
  const fullText = exactValues.map((exact, index) => `Block ${index}: ${exact} remains intact.`).join(' ');
  const records = exactValues.map((exact, index) => {
    const startOffset = fullText.indexOf(exact);
    return {
      id: `hl_perf_${String(index).padStart(2, '0')}`,
      conversationId,
      turnId: 'assistant-one',
      exact,
      prefix: fullText.slice(Math.max(0, startOffset - 36), startOffset),
      suffix: fullText.slice(startOffset + exact.length, startOffset + exact.length + 36),
      startOffset,
      endOffset: startOffset + exact.length,
      color: ['yellow', 'blue', 'green', 'red'][index % 4],
      createdAt: index + 1
    };
  });
  return { fullText, records };
}

function instrumentContentSource(source) {
  const creation = 'manager = new ChatGPTHighlighter();';
  assert.ok(source.includes(creation), 'highlighter bootstrap should keep the expected manager construction');
  return source.replace(creation, `${creation}
    globalThis.__highlighterTestManager = manager;
    const __renderDirtyTurns = manager.renderDirtyTurns.bind(manager);
    manager.renderDirtyTurns = (...args) => {
      __renderDirtyTurns(...args);
      globalThis.__highlighterRenderFinished = (globalThis.__highlighterRenderFinished || 0) + 1;
    };`);
}

async function waitForRender(page, expectedCount) {
  await page.waitForFunction(expected => globalThis.__highlighterRenderFinished >= expected, expectedCount);
}

async function main() {
  const server = await createServer();
  const address = server.address();
  const executablePath = String(process.env.CHROME_PATH || '').trim();
  if (executablePath && !fs.existsSync(executablePath)) {
    throw new Error(`Configured Chrome executable does not exist: ${executablePath}`);
  }
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {})
  });

  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${address.port}${route}`);
    const { fullText, records } = createRecords();
    await page.evaluate(({ key, savedRecords, text }) => {
      localStorage.setItem(key, JSON.stringify(savedRecords));
      document.querySelector('#assistant-one-text').textContent = text;
      window.__highlighterMetrics = { capture: false, querySelectorAll: 0, querySelectors: [], markRemovals: 0 };
      const originalDocumentQuerySelectorAll = Document.prototype.querySelectorAll;
      Document.prototype.querySelectorAll = function (...args) {
        if (window.__highlighterMetrics.capture) {
          window.__highlighterMetrics.querySelectorAll += 1;
          window.__highlighterMetrics.querySelectors.push(String(args[0] || ''));
        }
        return originalDocumentQuerySelectorAll.apply(this, args);
      };
      const originalElementQuerySelectorAll = Element.prototype.querySelectorAll;
      Element.prototype.querySelectorAll = function (...args) {
        if (window.__highlighterMetrics.capture) {
          window.__highlighterMetrics.querySelectorAll += 1;
          window.__highlighterMetrics.querySelectors.push(String(args[0] || ''));
        }
        return originalElementQuerySelectorAll.apply(this, args);
      };
      const originalRemoveChild = Node.prototype.removeChild;
      Node.prototype.removeChild = function (node) {
        if (window.__highlighterMetrics.capture && node?.matches?.('mark.ct-highlight-mark')) {
          window.__highlighterMetrics.markRemovals += 1;
        }
        return originalRemoveChild.call(this, node);
      };
      window.__assistantTwoText = document.querySelector('#assistant-two-text');
    }, { key: storageKey, savedRecords: records, text: fullText });

    await page.addScriptTag({ path: path.join(rootDir, 'extension', 'chatgpt-highlighter-utils.js') });
    const contentSource = fs.readFileSync(path.join(rootDir, 'extension', 'content-chatgpt-highlighter.js'), 'utf8');
    await page.addScriptTag({ content: instrumentContentSource(contentSource) });
    await page.waitForFunction(() => document.querySelectorAll('mark.ct-highlight-mark').length === 24);

    await page.evaluate(() => {
      window.__originalMarks = Array.from(document.querySelectorAll('mark.ct-highlight-mark'));
      window.__highlighterMetrics.querySelectorAll = 0;
      window.__highlighterMetrics.querySelectors = [];
      window.__highlighterMetrics.markRemovals = 0;
    });

    const renderSamples = [];
    for (let index = 1; index <= 12; index += 1) {
      const state = await page.evaluate(() => {
        window.__highlighterMetrics.querySelectorAll = 0;
        window.__highlighterMetrics.querySelectors = [];
        window.__highlighterMetrics.markRemovals = 0;
        window.__highlighterMetrics.capture = true;
        return {
          renderCount: globalThis.__highlighterRenderFinished || 0,
          startedAt: performance.now()
        };
      });
      await page.evaluate(revision => {
        const paragraph = window.__assistantTwoText;
        const value = `Unmarked response, revision ${revision}.`;
        if (revision % 3 === 0) paragraph.replaceChildren(document.createTextNode(value));
        else paragraph.firstChild.nodeValue = value;
      }, index);
      await waitForRender(page, state.renderCount + 1);
      const sample = await page.evaluate(startedAt => {
        window.__highlighterMetrics.capture = false;
        return {
          elapsedMs: performance.now() - startedAt,
          querySelectorAll: window.__highlighterMetrics.querySelectorAll,
          querySelectors: window.__highlighterMetrics.querySelectors.slice(),
          markRemovals: window.__highlighterMetrics.markRemovals
        };
      }, state.startedAt);
      renderSamples.push(sample);
    }

    const unrelatedIntegrity = await page.evaluate(() => ({
      originalMarksStillMounted: window.__originalMarks.every(mark => mark.isConnected),
      currentMarkCount: document.querySelectorAll('mark.ct-highlight-mark').length,
      recordsStored: globalThis.__highlighterTestManager.records.length,
      metrics: window.__highlighterMetrics
    }));
    assert.equal(unrelatedIntegrity.currentMarkCount, 24, 'unrelated assistant updates keep all original highlights mounted');
    assert.equal(unrelatedIntegrity.originalMarksStillMounted, true, 'unrelated assistant updates preserve the original mark DOM identities');
    assert.equal(unrelatedIntegrity.recordsStored, 24, 'unrelated assistant updates preserve all saved records');
    assert.equal(unrelatedIntegrity.metrics.markRemovals, 0, 'unrelated assistant updates remove no highlight marks');

    const recordIds = records.map(record => record.id);
    const restoredAfterMarkedTurnMutation = await page.evaluate(() => {
      const paragraph = document.querySelector('#assistant-one-text');
      const tail = Array.from(paragraph.childNodes).reverse().find(node => node.nodeType === Node.TEXT_NODE);
      if (!tail) throw new Error('Could not find unmarked assistant-one text for characterData mutation');
      tail.nodeValue += ' Changed outside the stored highlights.';
      return globalThis.__highlighterRenderFinished || 0;
    });
    await waitForRender(page, restoredAfterMarkedTurnMutation + 1);
    await page.waitForFunction(ids => {
      const marks = Array.from(document.querySelectorAll('mark.ct-highlight-mark'));
      return marks.length === ids.length && ids.every(id => marks.some(mark => mark.dataset.highlightId === id));
    }, recordIds);

    const renderCountBeforeSelection = await page.evaluate(() => {
      const mark = document.querySelector('mark.ct-highlight-mark');
      const textNode = mark?.firstChild;
      if (!textNode || textNode.nodeType !== Node.TEXT_NODE) throw new Error('Could not find a restored highlight text node');
      const range = document.createRange();
      range.selectNodeContents(mark);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      window.__selectedHighlightMark = mark;
      const tail = Array.from(document.querySelector('#assistant-one-text').childNodes)
        .reverse()
        .find(node => node.nodeType === Node.TEXT_NODE);
      if (!tail) throw new Error('Could not find unmarked assistant-one text for selection deferral');
      tail.nodeValue += ' Selection remains active.';
      return globalThis.__highlighterRenderFinished || 0;
    });
    await page.waitForFunction(() => globalThis.__highlighterTestManager.renderDeferredForSelection);
    await page.waitForTimeout(220);
    const selectionStayedStable = await page.evaluate(() => ({
      renderCount: globalThis.__highlighterRenderFinished || 0,
      selectedText: window.getSelection().toString(),
      selectedMarkStillMounted: window.__selectedHighlightMark.isConnected
    }));
    assert.equal(selectionStayedStable.renderCount, renderCountBeforeSelection, 'active text selection defers dirty-turn rendering');
    assert.equal(selectionStayedStable.selectedMarkStillMounted, true, 'active text selection keeps its selected mark mounted');
    assert.equal(selectionStayedStable.selectedText, records[0].exact, 'active text selection text stays stable while rendering is deferred');
    const renderCountAfterSelection = await page.evaluate(() => {
      window.getSelection().removeAllRanges();
      document.dispatchEvent(new Event('selectionchange'));
      return globalThis.__highlighterRenderFinished || 0;
    });
    await waitForRender(page, renderCountAfterSelection + 1);
    await page.waitForFunction(ids => {
      const marks = Array.from(document.querySelectorAll('mark.ct-highlight-mark'));
      return marks.length === ids.length && ids.every(id => marks.some(mark => mark.dataset.highlightId === id));
    }, recordIds);

    const renderCountBeforeDot = await page.evaluate(() => globalThis.__highlighterRenderFinished || 0);
    await page.evaluate(() => {
      const bar = document.createElement('div');
      bar.className = 'chatgpt-timeline-bar';
      bar.innerHTML = '<button class="timeline-dot" data-target-turn-id="assistant-one"></button>';
      document.body.appendChild(bar);
      window.__timelineBar = bar;
    });
    await page.waitForFunction(() => document.querySelector('.timeline-dot')?.classList.contains('has-highlight'));
    await page.evaluate(() => {
      const replacement = document.createElement('div');
      replacement.className = 'chatgpt-timeline-bar';
      replacement.innerHTML = '<button class="timeline-dot" data-target-turn-id="assistant-one"></button>';
      window.__timelineBar.replaceWith(replacement);
      window.__timelineBar = replacement;
    });
    await page.waitForFunction(() => document.querySelector('.timeline-dot')?.classList.contains('has-highlight'));
    assert.equal(await page.evaluate(() => globalThis.__highlighterRenderFinished || 0), renderCountBeforeDot, 'timeline-dot creation and remount sync without a record render');

    const unit = await page.locator('[data-chatgpt-search-unit-key$="assistant-one:assistant"]').elementHandle();
    const beforeRemoval = await page.evaluate(() => globalThis.__highlighterRenderFinished || 0);
    await unit.evaluate(node => node.remove());
    await waitForRender(page, beforeRemoval + 1);
    assert.equal(await page.evaluate(() => globalThis.__highlighterTestManager.records.length), 24, 'unmounted turns keep their saved records');
    const beforeRemount = await page.evaluate(() => globalThis.__highlighterRenderFinished || 0);
    await page.evaluate(node => document.body.insertBefore(node, window.__timelineBar), unit);
    await waitForRender(page, beforeRemount + 1);
    assert.equal(await page.locator('[data-chatgpt-search-unit-key$="assistant-one:assistant"] mark.ct-highlight-mark').count(), 24, 'remounted assistant turns restore their saved highlights');

    const sortedSamples = renderSamples.map(sample => sample.elapsedMs).sort((a, b) => a - b);
    const medianMs = (sortedSamples[5] + sortedSamples[6]) / 2;
    const p95Ms = sortedSamples[Math.ceil(sortedSamples.length * 0.95) - 1];
    const totalQueries = renderSamples.reduce((total, sample) => total + sample.querySelectorAll, 0);
    const totalMarkRemovals = renderSamples.reduce((total, sample) => total + sample.markRemovals, 0);
    assert.equal(totalMarkRemovals, 0, 'sampled unrelated renders must not remove marks');
    console.log(`highlighter performance: ${JSON.stringify({
      unrelatedMutationSamples: renderSamples.length,
      marksPreserved: unrelatedIntegrity.currentMarkCount,
      markRemovals: totalMarkRemovals,
      querySelectorAllTotal: totalQueries,
      querySelectorAllPerMutation: totalQueries / renderSamples.length,
      querySelectorAllByMutation: renderSamples.map(sample => sample.querySelectorAll),
      medianMs: Number(medianMs.toFixed(2)),
      p95Ms: Number(p95Ms.toFixed(2))
    })}`);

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
