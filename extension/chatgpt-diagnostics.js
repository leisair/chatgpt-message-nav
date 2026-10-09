(function (root, factory) {
  const api = factory();
  root.ChatGPTTimelineDiagnostics = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SAFE_FIELDS = new Set([
    'conversationId',
    'requestId',
    'sessionId',
    'targetId',
    'targetIndex',
    'markerCount',
    'mountedCount',
    'revision',
    'state',
    'previousState',
    'strategy',
    'handled',
    'reason',
    'durationMs',
    'scrollTop',
    'scrollHeight'
  ]);

  function safeValue(value) {
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return value.slice(0, 160);
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'boolean') return value;
    return String(value).slice(0, 160);
  }

  class TimelineDiagnosticBuffer {
    constructor(options = {}) {
      this.limit = Math.max(10, Number(options.limit) || 100);
      this.now = typeof options.now === 'function' ? options.now : Date.now;
      this.entries = [];
    }

    record(event, fields = {}) {
      const entry = {
        at: Number(this.now()) || Date.now(),
        event: String(event || 'unknown').slice(0, 80)
      };
      for (const [key, value] of Object.entries(fields || {})) {
        if (!SAFE_FIELDS.has(key)) continue;
        entry[key] = safeValue(value);
      }
      this.entries.push(entry);
      if (this.entries.length > this.limit) {
        this.entries.splice(0, this.entries.length - this.limit);
      }
      return { ...entry };
    }

    list() {
      return this.entries.map(entry => ({ ...entry }));
    }

    clear() {
      this.entries = [];
    }
  }

  return {
    SAFE_FIELDS,
    TimelineDiagnosticBuffer
  };
});
