(function (root, factory) {
  const api = factory();
  root.ChatGPTPageAdapter = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const EVENTS = Object.freeze({
    conversationIndex: 'timeline-conversation-index',
    requestConversationIndex: 'timeline-request-conversation-index',
    blockRevealScroll: 'timeline-block-scroll-turn',
    requestReveal: 'timeline-request-scroll-turn',
    revealResult: 'timeline-scroll-turn-result',
    stabilizeReveal: 'timeline-stabilize-scroll-turn',
    revealStabilized: 'timeline-scroll-turn-stabilized',
    cancelReveal: 'timeline-cancel-scroll-turn',
    releaseRevealBlock: 'timeline-release-scroll-block',
    bridgeDiagnostic: 'timeline-bridge-diagnostic'
  });
  const TURN_SELECTOR = '[data-turn-key]';
  const USER_BUBBLE_SELECTOR = '[data-user-message-bubble="true"], [data-user-message-bubble=""]';
  const USER_SEARCH_UNIT_SELECTOR = '[data-chatgpt-search-unit-key]';
  const MODERN_CONVERSATION_ROOT_SELECTOR = '[data-thread-user-message-navigation-content], [data-chatgpt-conversation-selection-target]';

  function cleanId(value) {
    return String(value || '').trim();
  }

  function conversationIdFromPath(pathname = '') {
    try {
      const segments = String(pathname || '').split('/').filter(Boolean);
      const index = segments.indexOf('c');
      const id = index >= 0 ? cleanId(segments[index + 1]) : '';
      return id && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
    } catch {
      return null;
    }
  }

  function hasMountedTurns(root) {
    return !!root?.querySelector?.(TURN_SELECTOR);
  }

  function getTurnIdFromElement(element) {
    const turn = element?.closest?.(TURN_SELECTOR);
    return cleanId(turn?.getAttribute?.('data-turn-key')) || null;
  }

  function getUserSearchUnit(turn) {
    const units = Array.from(turn?.querySelectorAll?.(USER_SEARCH_UNIT_SELECTOR) || []);
    for (const unit of units) {
      const key = cleanId(unit?.getAttribute?.('data-chatgpt-search-unit-key'));
      if (/(?:^|:)user$/i.test(key)) return unit;
    }
    return null;
  }

  function getUserTextRoot(turn) {
    if (!turn) return null;
    const bubble = turn.matches?.(USER_BUBBLE_SELECTOR)
      ? turn
      : turn.querySelector?.(USER_BUBBLE_SELECTOR);
    if (bubble) return bubble;
    return getUserSearchUnit(turn) || null;
  }

  function isModernUserTurn(element) {
    return !!cleanId(element?.getAttribute?.('data-turn-key')) && !!getUserTextRoot(element);
  }

  class ChatGPTPageAdapter {
    constructor(options = {}) {
      this.target = options.target || null;
      this.conversationUtils = options.conversationUtils || null;
      this.conversationId = cleanId(options.conversationId) || null;
      this.retiredTurns = options.retiredTurns || new WeakMap();
      this.eventFactory = typeof options.eventFactory === 'function'
        ? options.eventFactory
        : ((type, detail) => new CustomEvent(type, { detail }));
      this.snapshot = null;
      this.revision = 0;
      this.listeners = [];
    }

    setConversationId(conversationId) {
      const next = cleanId(conversationId) || null;
      if (next === this.conversationId) return false;
      this.conversationId = next;
      this.snapshot = null;
      this.revision++;
      return true;
    }

    acceptConversationIndex(detail = {}) {
      const conversationId = cleanId(detail.conversationId);
      if (!conversationId || conversationId !== this.conversationId || !Array.isArray(detail.turns)) return null;
      const seen = new Set();
      let turns = [];
      for (const turn of detail.turns) {
        const id = cleanId(turn?.id);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        turns.push({
          id,
          order: turns.length,
          summary: String(turn?.summary || '')
        });
      }
      if (!turns.length) return null;
      let complete = detail.complete === true;
      if (this.snapshot?.complete && !complete) {
        const previousOrder = new Map(this.snapshot.turns.map((turn, index) => [turn.id, index]));
        let lastIndex = -1;
        const isLoadedWindow = turns.every(turn => {
          const index = previousOrder.get(turn.id);
          if (index === undefined || index <= lastIndex) return false;
          lastIndex = index;
          return true;
        });
        if (isLoadedWindow) {
          // A partial native history window is not a new branch snapshot.
          // Retain the complete directory while its DOM window moves.
          const summaries = new Map(turns.filter(turn => turn.summary).map(turn => [turn.id, turn.summary]));
          turns = this.snapshot.turns.map(turn => ({ ...turn,
            summary: summaries.get(turn.id) || turn.summary }));
          complete = true;
        }
      }
      const unchanged = this.snapshot?.turns?.length === turns.length
        && this.snapshot.complete === complete
        && turns.every((turn, index) => this.snapshot.turns[index]?.id === turn.id
          && this.snapshot.turns[index]?.summary === turn.summary);
      if (unchanged) return { changed: false, snapshot: this.snapshot };
      this.snapshot = {
        conversationId,
        revision: ++this.revision,
        complete,
        turns
      };
      return { changed: true, snapshot: this.snapshot };
    }

    getSnapshot() {
      return this.snapshot;
    }

    subscribe(handlers = {}) {
      this.destroyListeners();
      this.listen(EVENTS.conversationIndex, event => {
        const accepted = this.acceptConversationIndex(event?.detail);
        if (accepted?.changed) handlers.onSnapshot?.(accepted.snapshot);
      });
      this.listen(EVENTS.revealResult, event => {
        const detail = this.normalizeBridgeDetail(event?.detail);
        if (detail) handlers.onRevealResult?.(detail);
      });
      this.listen(EVENTS.revealStabilized, event => {
        const detail = this.normalizeBridgeDetail(event?.detail);
        if (detail) handlers.onRevealStabilized?.(detail);
      });
      this.listen(EVENTS.bridgeDiagnostic, event => {
        const detail = this.normalizeBridgeDetail(event?.detail);
        if (detail) handlers.onDiagnostic?.(detail);
      });
      return () => this.destroyListeners();
    }

    normalizeBridgeDetail(detail = {}) {
      const eventConversationId = cleanId(detail.conversationId) || this.conversationId;
      if (!eventConversationId || eventConversationId !== this.conversationId) return null;
      return { ...detail, conversationId: eventConversationId };
    }

    requestConversationIndex() {
      return this.emit(EVENTS.requestConversationIndex, {});
    }

    blockRevealScroll(detail) {
      return this.emit(EVENTS.blockRevealScroll, detail);
    }

    requestReveal(detail) {
      return this.emit(EVENTS.requestReveal, detail);
    }

    stabilizeReveal(detail) {
      return this.emit(EVENTS.stabilizeReveal, detail);
    }

    cancelReveal(requestId) {
      return this.emit(EVENTS.cancelReveal, { requestId: cleanId(requestId) });
    }

    releaseRevealBlock(requestId) {
      return this.emit(EVENTS.releaseRevealBlock, { requestId: cleanId(requestId) });
    }

    emit(type, detail = {}) {
      if (!this.target?.dispatchEvent || !this.conversationId) return false;
      const payload = { ...detail, conversationId: this.conversationId };
      this.target.dispatchEvent(this.eventFactory(type, payload));
      return true;
    }

    getMountedUserTurns(root) {
      if (!root?.querySelectorAll) return [];
      const candidates = this.getAllMountedTurns(root);
      const byId = new Map();
      for (const turn of candidates.filter(isModernUserTurn)) {
        const id = getTurnIdFromElement(turn);
        if (id && !byId.has(id)) byId.set(id, turn);
      }
      return [...byId.values()];
    }

    getAllMountedTurns(root) {
      if (!root?.querySelectorAll) return [];
      return Array.from(root.querySelectorAll(TURN_SELECTOR)).filter(turn => !this.isRetiredTurn(turn));
    }

    isRetiredTurn(turn) {
      const previous = this.retiredTurns.get(turn);
      if (!previous) return false;
      if (previous.conversationId !== this.conversationId
        && previous.turnId === getTurnIdFromElement(turn)) return true;
      // A cached view may still be hidden when its route is restored. Wait
      // for React to reveal it before using its root and scroll geometry.
      return typeof turn.checkVisibility === 'function' && !turn.checkVisibility();
    }

    getFirstMountedTurn(root) {
      if (root?.querySelectorAll) return this.getAllMountedTurns(root)[0] || null;
      const turn = root?.querySelector?.(TURN_SELECTOR);
      return turn && !this.isRetiredTurn(turn) ? turn : null;
    }

    getFirstMountedUserTurn(root) {
      return this.getMountedUserTurns(root)[0] || null;
    }

    getUserTextRoot(turn) {
      return getUserTextRoot(turn);
    }

    getTurnIdFromElement(element) {
      return getTurnIdFromElement(element);
    }

    findConversationRoot(documentRoot) {
      const turns = this.getAllMountedTurns(documentRoot);
      const first = turns[0] || (!documentRoot?.querySelectorAll ? this.getFirstMountedTurn(documentRoot) : null);
      if (!first) return null;
      let stableCandidate = first;
      while (stableCandidate && stableCandidate !== documentRoot.body) {
        if (stableCandidate.matches?.(MODERN_CONVERSATION_ROOT_SELECTOR)
          && turns.every(turn => stableCandidate.contains?.(turn))) return stableCandidate;
        stableCandidate = stableCandidate.parentElement;
      }
      let candidate = first.parentElement;
      while (candidate && candidate !== documentRoot.body) {
        if (turns.every(turn => candidate.contains?.(turn))) break;
        candidate = candidate.parentElement;
      }
      return candidate || first.parentElement || null;
    }

    getMountedTurn(root, targetId) {
      const id = cleanId(targetId);
      if (!id) return null;
      if (root?.querySelectorAll) {
        return this.getAllMountedTurns(root).find(turn =>
          cleanId(turn?.getAttribute?.('data-turn-key')) === id
        ) || null;
      }
      if (!root?.querySelector) return null;
      const escape = globalThis.CSS?.escape || (value => String(value).replace(/["\\]/g, '\\$&'));
      const turn = root.querySelector(`[data-turn-key="${escape(id)}"]`);
      return turn && !this.isRetiredTurn(turn) ? turn : null;
    }

    listen(type, handler) {
      if (!this.target?.addEventListener) return;
      this.target.addEventListener(type, handler);
      this.listeners.push({ type, handler });
    }

    destroyListeners() {
      for (const { type, handler } of this.listeners) {
        try { this.target?.removeEventListener?.(type, handler); } catch {}
      }
      this.listeners = [];
    }

    destroy() {
      this.destroyListeners();
      this.snapshot = null;
    }
  }

  return {
    EVENTS,
    TURN_SELECTOR,
    USER_BUBBLE_SELECTOR,
    USER_SEARCH_UNIT_SELECTOR,
    ChatGPTPageAdapter,
    conversationIdFromPath,
    getTurnIdFromElement,
    getUserTextRoot,
    hasMountedTurns
  };
});
