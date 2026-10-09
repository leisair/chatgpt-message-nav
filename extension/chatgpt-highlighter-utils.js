(function (root, factory) {
  const api = factory();
  root.ChatGPTHighlighterUtils = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DEFAULT_CONTEXT = 36;

  function normalizeInlineText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function clampOffset(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return min;
    return Math.max(min, Math.min(max, Math.floor(number)));
  }

  function createTextAnchor(input = {}) {
    const fullText = String(input.fullText || '');
    const exact = String(input.exact || '');
    const contextLength = Math.max(8, Number(input.contextLength) || DEFAULT_CONTEXT);
    const startOffset = clampOffset(input.startOffset, 0, fullText.length);
    const endOffset = clampOffset(input.endOffset, startOffset, fullText.length);
    const selectedText = exact || fullText.slice(startOffset, endOffset);
    if (!selectedText) return null;

    return {
      exact: selectedText,
      prefix: fullText.slice(Math.max(0, startOffset - contextLength), startOffset),
      suffix: fullText.slice(endOffset, Math.min(fullText.length, endOffset + contextLength)),
      startOffset,
      endOffset: startOffset + selectedText.length
    };
  }

  function scoreCandidate(fullText, candidateStart, candidateEnd, anchor) {
    let score = 0;
    if (Number(anchor.startOffset) === candidateStart) score += 8;
    if (Number(anchor.endOffset) === candidateEnd) score += 8;
    if (anchor.prefix && fullText.slice(Math.max(0, candidateStart - anchor.prefix.length), candidateStart) === anchor.prefix) score += 5;
    if (anchor.suffix && fullText.slice(candidateEnd, candidateEnd + anchor.suffix.length) === anchor.suffix) score += 5;
    score -= Math.abs(candidateStart - (Number(anchor.startOffset) || 0)) / 1000;
    return score;
  }

  function findTextAnchor(fullTextValue, anchor = {}) {
    const fullText = String(fullTextValue || '');
    const exact = String(anchor.exact || '');
    if (!fullText || !exact) return null;

    const preferredStart = clampOffset(anchor.startOffset, 0, fullText.length);
    const preferredEnd = preferredStart + exact.length;
    if (fullText.slice(preferredStart, preferredEnd) === exact) {
      return { startOffset: preferredStart, endOffset: preferredEnd, exact };
    }

    let best = null;
    let searchFrom = 0;
    while (searchFrom <= fullText.length) {
      const index = fullText.indexOf(exact, searchFrom);
      if (index === -1) break;
      const end = index + exact.length;
      const score = scoreCandidate(fullText, index, end, anchor);
      if (!best || score > best.score) best = { startOffset: index, endOffset: end, exact, score };
      searchFrom = index + Math.max(1, exact.length);
    }

    if (!best) return null;
    return { startOffset: best.startOffset, endOffset: best.endOffset, exact };
  }

  function makeHighlightId(input = {}) {
    const now = Number(input.now) || Date.now();
    const random = String(input.random || Math.random().toString(36).slice(2, 8));
    return `hl_${now.toString(36)}_${random}`;
  }

  function summarizeHighlight(text, maxChars = 96) {
    const clean = normalizeInlineText(text);
    const limit = Math.max(24, Number(maxChars) || 96);
    if (clean.length <= limit) return clean;
    return `${clean.slice(0, Math.max(0, limit - 1)).trim()}…`;
  }

  function formatHighlightsAsMarkdown(records = []) {
    const highlights = Array.isArray(records)
      ? records
        .filter(record => record && String(record.exact || '').trim())
        .slice()
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
      : [];
    if (!highlights.length) return '';

    const quotes = highlights.map(record => {
      const lines = String(record.exact)
        .replace(/\r\n?/g, '\n')
        .trim()
        .split('\n');
      return lines.map(line => `> ${line}`).join('\n');
    });
    return quotes.join('\n\n');
  }

  return {
    createTextAnchor,
    findTextAnchor,
    formatHighlightsAsMarkdown,
    makeHighlightId,
    normalizeInlineText,
    summarizeHighlight
  };
});
