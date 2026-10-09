const assert = require('node:assert/strict');

const {
  createTextAnchor,
  findTextAnchor,
  formatHighlightsAsMarkdown,
  makeHighlightId,
  normalizeInlineText,
  summarizeHighlight
} = require('../extension/chatgpt-highlighter-utils.js');

function run(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
}

run('createTextAnchor stores exact text and surrounding context', () => {
  const fullText = 'Alpha beta gamma beta delta';
  const startOffset = fullText.indexOf('gamma');
  const anchor = createTextAnchor({
    fullText,
    startOffset,
    endOffset: startOffset + 'gamma'.length,
    contextLength: 6
  });

  assert.equal(anchor.exact, 'gamma');
  assert.equal(anchor.prefix, 'ha beta ');
  assert.equal(anchor.suffix, ' beta de');
  assert.equal(anchor.startOffset, startOffset);
});

run('findTextAnchor prefers the stored offset when text is unchanged', () => {
  const fullText = 'repeat target repeat target';
  const startOffset = fullText.lastIndexOf('target');
  const anchor = createTextAnchor({
    fullText,
    startOffset,
    endOffset: startOffset + 'target'.length
  });

  assert.deepEqual(findTextAnchor(fullText, anchor), {
    startOffset,
    endOffset: startOffset + 'target'.length,
    exact: 'target'
  });
});

run('findTextAnchor uses prefix and suffix to disambiguate repeated text', () => {
  const oldText = 'first answer. useful sentence. second answer. useful sentence.';
  const startOffset = oldText.lastIndexOf('useful sentence');
  const anchor = createTextAnchor({
    fullText: oldText,
    startOffset,
    endOffset: startOffset + 'useful sentence'.length,
    contextLength: 18
  });
  const newText = 'intro. first answer. useful sentence. second answer. useful sentence.';
  const match = findTextAnchor(newText, anchor);

  assert.equal(match.startOffset, newText.lastIndexOf('useful sentence'));
});

run('findTextAnchor returns null when exact text cannot be found', () => {
  assert.equal(findTextAnchor('The answer changed.', {
    exact: 'missing text',
    prefix: 'before',
    suffix: 'after',
    startOffset: 4,
    endOffset: 16
  }), null);
});

run('normalizeInlineText collapses whitespace for UI summaries', () => {
  assert.equal(normalizeInlineText('  A\n\nuseful\t sentence  '), 'A useful sentence');
});

run('summarizeHighlight trims long text with an ellipsis', () => {
  const summary = summarizeHighlight('word '.repeat(40), 32);
  assert.ok(summary.length <= 32);
  assert.ok(summary.endsWith('…'));
});

run('formatHighlightsAsMarkdown exports every highlight as a Markdown quote', () => {
  const markdown = formatHighlightsAsMarkdown([
    { exact: 'Older highlight', createdAt: 1 },
    { exact: 'Newer\nmultiline highlight', createdAt: 2 }
  ]);
  assert.equal(markdown, '> Newer\n> multiline highlight\n\n> Older highlight');
});

run('formatHighlightsAsMarkdown ignores empty records', () => {
  assert.equal(formatHighlightsAsMarkdown([{ exact: '  ' }, null]), '');
});

run('makeHighlightId includes the expected stable prefix', () => {
  assert.equal(makeHighlightId({ now: 123456, random: 'abc123' }), 'hl_2n9c_abc123');
});
