// Runs in page's MAIN world, where React fibers and page fetch calls are visible.
// It never changes ChatGPT requests or responses: successful conversation
// responses are cloned, reduced to user-turn metadata, then sent to the content
// script through DOM events. Paged responses also trigger a separate read of
// the complete active branch with the page's existing request credentials.
(() => {
  const ConversationUtils = globalThis.ChatGPTConversationUtils;
  const cachedIndexes = new Map();
  const originalFetch = window.fetch;
  const fullIndexRequests = new Map();
  const modernReveals = new Map();
  let activeConversationId = currentConversationId();
  let routeGeneration = 0;
  let conversationFetchOrder = 0;
  let acceptedConversationFetchOrder = 0;
  let upcomingIndex = null;
  const TURN_SELECTOR = '[data-turn-key]';
  const nativeScrollBlocks = new Map();
  let originalScrollIntoView = null;
  let originalElementScrollTo = null;
  let originalElementScrollBy = null;

  function conversationIdFromUrl(value) {
    try {
      const url = new URL(value, location.href);
      if (url.origin !== location.origin) return '';
      const match = url.pathname.match(/^\/backend-api\/conversations?\/([A-Za-z0-9_-]+)$/);
      return match?.[1] || '';
    } catch {
      return '';
    }
  }

  function currentConversationId() {
    const parts = location.pathname.split('/').filter(Boolean);
    const index = parts.indexOf('c');
    return index >= 0 ? String(parts[index + 1] || '') : '';
  }

  function routeContext() {
    return { conversationId: currentConversationId(), generation: routeGeneration };
  }

  function isCurrentRoute(context) {
    const conversationId = currentConversationId();
    return !!context
      && context.generation === routeGeneration
      && context.conversationId === activeConversationId
      && context.conversationId === conversationId;
  }

  function handleRouteChange() {
    const nextConversationId = currentConversationId();
    if (nextConversationId !== activeConversationId) {
      routeGeneration += 1;
      activeConversationId = nextConversationId;
      acceptedConversationFetchOrder = 0;
      for (const request of fullIndexRequests.values()) request.controller.abort();
      fullIndexRequests.clear();
      cachedIndexes.clear();
      releaseNativeScrollBlock();
      const staged = upcomingIndex;
      upcomingIndex = null;
      if (staged) acceptCapturedIndex(staged);
    }
    try { document.dispatchEvent(new CustomEvent('timeline-route-changed')); } catch {}
  }

  function emitConversationIndex(index) {
    if (!index?.conversationId || !Array.isArray(index.turns)) return;
    try {
      document.dispatchEvent(new CustomEvent('timeline-conversation-index', { detail: index }));
    } catch {}
  }

  function emitDiagnostic(event, detail = {}) {
    try {
      document.dispatchEvent(new CustomEvent('timeline-bridge-diagnostic', {
        detail: {
          event,
          conversationId: currentConversationId(),
          ...detail
        }
      }));
    } catch {}
  }

  function loadFullConversationIndex(conversationId, input, init, currentNode, context) {
    if (!isCurrentRoute(context) || conversationId !== context.conversationId) return;
    const cached = cachedIndexes.get(conversationId);
    if (cached?.complete && cached.currentNode === currentNode) return;
    const existing = fullIndexRequests.get(conversationId);
    if (existing?.currentNode === currentNode && existing.routeGeneration === context.generation) return;
    existing?.controller.abort();
    const controller = new AbortController();
    const request = { controller, currentNode, conversationId, routeGeneration: context.generation };
    fullIndexRequests.set(conversationId, request);
    // The paged endpoint omits earlier turns. Read the still-supported complete
    // branch endpoint separately using the page request's existing credentials.
    // Neither the original request nor its response is modified.
    const url = new URL(`/backend-api/conversation/${encodeURIComponent(conversationId)}`, location.href);
    let fetchInput;
    try { fetchInput = new Request(url, input instanceof Request ? input : undefined); } catch { fetchInput = url.href; }
    let responsePromise;
    try {
      responsePromise = originalFetch.call(window, fetchInput, {
        ...init, method: 'GET', body: undefined, signal: controller.signal
      });
    } catch (error) {
      responsePromise = Promise.reject(error);
    }
    Promise.resolve(responsePromise).then(async response => {
      if (!isCurrentRoute(context) || fullIndexRequests.get(conversationId) !== request) return;
      if (!response.ok) throw new Error('complete-index-request-failed');
      const payload = await response.json();
      if (!isCurrentRoute(context) || fullIndexRequests.get(conversationId) !== request) return;
      const turns = ConversationUtils.extractUserTurns(payload);
      if (!turns.length) return;
      const index = { conversationId, turns, complete: true, currentNode };
      cachedIndexes.set(conversationId, index);
      emitConversationIndex(index);
    }).catch(() => {
      if (!controller.signal.aborted && isCurrentRoute(context)
        && fullIndexRequests.get(conversationId) === request) {
        emitDiagnostic('conversation-index-failed', { reason: 'complete-index-request-failed' });
      }
    }).finally(() => {
      if (fullIndexRequests.get(conversationId) === request) fullIndexRequests.delete(conversationId);
    });
  }

  function acceptCapturedIndex({ index, input, init, context }) {
    if (!isCurrentRoute(context) || context.fetchOrder <= acceptedConversationFetchOrder) return;
    acceptedConversationFetchOrder = context.fetchOrder;
    const { conversationId, currentNode, complete } = index;
    const previous = cachedIndexes.get(conversationId);
    if (!previous?.complete || previous.currentNode !== currentNode || complete) {
      cachedIndexes.set(conversationId, index);
      emitConversationIndex(index);
    }
    if (!complete) loadFullConversationIndex(conversationId, input, init, currentNode, context);
    else {
      fullIndexRequests.get(conversationId)?.controller.abort();
      fullIndexRequests.delete(conversationId);
    }
  }

  function captureConversationResponse(input, response, init, context) {
    const requestId = conversationIdFromUrl(input instanceof Request ? input.url : input);
    if (!requestId || requestId !== context?.conversationId
      || (!isCurrentRoute(context) && context.generation !== routeGeneration + 1)
      || !Number.isSafeInteger(context.fetchOrder)
      || context.fetchOrder <= acceptedConversationFetchOrder
      || !response?.ok || !ConversationUtils) return;
    response.clone().json().then(payload => {
      const turns = ConversationUtils.extractUserTurns(payload);
      if (!turns.length) return;
      const conversationId = ConversationUtils.getConversationId(payload) || requestId;
      if (conversationId !== requestId || conversationId !== context.conversationId) return;
      const currentNode = String(payload.current_node || '');
      const requestUrl = new URL(input instanceof Request ? input.url : input, location.href);
      const limitedPage = Array.isArray(payload.messages) && requestUrl.searchParams.has('num_turns');
      const complete = limitedPage
        ? payload.page_info?.has_previous_page === false && payload.page_info?.has_next_page === false
        : !payload.page_info?.has_previous_page && !payload.page_info?.has_next_page;
      const captured = { index: { conversationId, turns, complete, currentNode }, input, init, context };
      if (context.generation === routeGeneration + 1) {
        // The data can finish loading before pushState too. Stage only the
        // latest destination's index and discard it on any other transition.
        if (!upcomingIndex || context.fetchOrder > upcomingIndex.context.fetchOrder) upcomingIndex = captured;
      } else {
        acceptCapturedIndex(captured);
      }
    }).catch(() => {
      if (isCurrentRoute(context)) emitDiagnostic('conversation-index-failed', { reason: 'response-parse-failed' });
    });
  }

  if (typeof originalFetch === 'function' && !originalFetch.__timelineConversationBridge) {
    const wrappedFetch = function (...args) {
      const context = routeContext();
      const requestId = conversationIdFromUrl(args[0] instanceof Request ? args[0].url : args[0]);
      if (requestId) {
        // SPA navigation can start fetching B while the address still says A.
        // Accept that response only if B is the immediately following route.
        if (requestId !== context.conversationId) {
          context.conversationId = requestId;
          context.generation++;
        }
        context.fetchOrder = ++conversationFetchOrder;
      }
      const responsePromise = originalFetch.apply(this, args);
      Promise.resolve(responsePromise).then(response => captureConversationResponse(args[0], response, args[1], context)).catch(() => {});
      return responsePromise;
    };
    try { Object.defineProperty(wrappedFetch, '__timelineConversationBridge', { value: true }); } catch {}
    try {
      window.fetch = wrappedFetch;
    } catch {
      emitDiagnostic('conversation-index-failed', { reason: 'fetch-wrap-failed' });
    }
  }

  function findModernTurnList() {
    const conversationId = currentConversationId();
    const searched = new Set();
    for (const element of document.querySelectorAll('[data-turn-key]')) {
      const fiberKey = Object.keys(element).find(key => key.startsWith('__reactFiber'));
      let fiber = fiberKey ? element[fiberKey] : null;
      let root = fiber;
      const seen = new Set();
      while (root?.return && !seen.has(root)) { seen.add(root); root = root.return; }
      // DOM fiber handles can still point at the previous render after a
      // history commit. React's root.current identifies the committed tree.
      if (root?.stateNode?.current) fiber = root.stateNode.current;
      // Mounted rows commonly share the same committed React root.
      if (!fiber || searched.has(fiber)) continue;
      searched.add(fiber);
      const match = ConversationUtils?.findFiberTurnList?.(fiber, conversationId);
      if (match) return match;
    }
    return null;
  }

  async function waitForModernTurnList(targetId, conversationId, signal) {
    const deadline = Date.now() + 1000;
    do {
      signal.throwIfAborted();
      if (conversationId !== currentConversationId()) throw new Error('conversation-changed');
      const list = findModernTurnList();
      if (list?.entries.some(entry => entry.turnKey === targetId)) return list;
      await new Promise(resolve => setTimeout(resolve, 16));
    } while (Date.now() < deadline);
    throw new Error('history-target-unavailable');
  }

  function findMountedTurn(targetId) {
    const id = CSS.escape(targetId);
    return document.querySelector(`[data-turn-key="${id}"]`);
  }

  function releaseModernReveal(requestId = '') {
    for (const [id, session] of modernReveals) {
      if (requestId && id !== requestId) continue;
      modernReveals.delete(id);
      session.controller.abort();
    }
  }

  function revealModernTurn(targetId, requestId) {
    const list = findModernTurnList();
    if (!list) return null;
    const api = ConversationUtils?.findFiberVirtualListApi?.(list.fiber);
    if (!api) return null;
    const needsHistory = !list.entries.some(entry => entry.turnKey === targetId);
    const conversationId = currentConversationId();
    const search = needsHistory
      ? ConversationUtils?.findFiberConversationSearch?.(list.fiber, conversationId) : null;
    if (needsHistory && !search) return null;
    releaseModernReveal();
    const controller = new AbortController();
    modernReveals.set(requestId, { controller, targetId });
    // A pending key request keeps the virtual row mounted. Returning no native
    // scroll anchor leaves visible scrolling to our navigation controller.
    (async () => {
      if (needsHistory) {
        // Empty native search hydrates the conversation store without opening
        // search UI or navigating to any result. Do not fabricate React entries.
        await search.search('', { signal: controller.signal });
      }
      if (controller.signal.aborted || conversationId !== currentConversationId()) return;
      const currentList = await waitForModernTurnList(targetId, conversationId, controller.signal);
      controller.signal.throwIfAborted();
      const currentApi = ConversationUtils.findFiberVirtualListApi(currentList.fiber);
      if (!currentApi) throw new Error('virtual-list-api-unavailable');
      await currentApi.scrollToKey(targetId, () => null, { signal: controller.signal });
    })()
      .catch(() => {
        if (!controller.signal.aborted && conversationId === currentConversationId()) {
          emitDiagnostic('modern-reveal-failed', {
            requestId, targetId, strategy: 'virtual-list-key', reason: 'virtual-list-request-failed'
          });
          emitScrollResult({requestId, targetId, handled:false, strategy:'virtual-list-key', reason:'virtual-list-request-failed'});
        }
      });
    return { timeoutMs: needsHistory ? 10000 : 2400 };
  }

  function emitScrollResult(detail) {
    try {
      document.dispatchEvent(new CustomEvent('timeline-scroll-turn-result', {
        detail: { ...detail, conversationId: currentConversationId() }
      }));
    } catch {}
  }

  function blockAppliesToElement(element) {
    if (!element || !nativeScrollBlocks.size) return false;
    for (const block of nativeScrollBlocks.values()) {
      // A handler can scroll the root before React commits the target turn.
      // In that interval querying by target ID alone cannot identify the
      // affected element, so retain the actual scroll root captured when the
      // request began.
      if (block.scrollRoot && element === block.scrollRoot) return true;
      const target = findMountedTurn(block.targetId);
      if (!target) continue;
      try {
        if (element === target || element.contains?.(target) || target.contains?.(element)) return true;
      } catch {}
    }
    return false;
  }

  function findScrollableAncestor(element) {
    let node = element?.parentElement || null;
    while (node && node !== document.body) {
      try {
        const style = getComputedStyle(node);
        const overflowY = String(style.overflowY || style.overflow || '');
        if (/(auto|scroll|overlay)/.test(overflowY)
          && (Number(node.scrollHeight) || 0) - (Number(node.clientHeight) || 0) > 4) {
          return node;
        }
      } catch {}
      node = node.parentElement;
    }
    const documentScroll = document.scrollingElement || document.documentElement || document.body;
    return documentScroll
      && (Number(documentScroll.scrollHeight) || 0) - (Number(documentScroll.clientHeight) || 0) > 4
      ? documentScroll
      : null;
  }

  function installNativeScrollBlockers() {
    if (originalScrollIntoView || originalElementScrollTo || originalElementScrollBy) return;
    try {
      originalScrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (...args) {
        if (blockAppliesToElement(this)) return;
        return originalScrollIntoView.apply(this, args);
      };
    } catch { originalScrollIntoView = null; }
    try {
      originalElementScrollTo = Element.prototype.scrollTo;
      Element.prototype.scrollTo = function (...args) {
        if (blockAppliesToElement(this)) return;
        return originalElementScrollTo.apply(this, args);
      };
    } catch { originalElementScrollTo = null; }
    try {
      originalElementScrollBy = Element.prototype.scrollBy;
      Element.prototype.scrollBy = function (...args) {
        if (blockAppliesToElement(this)) return;
        return originalElementScrollBy.apply(this, args);
      };
    } catch { originalElementScrollBy = null; }
  }

  function restoreNativeScrollBlockers() {
    if (nativeScrollBlocks.size) return;
    if (originalScrollIntoView) {
      try { Element.prototype.scrollIntoView = originalScrollIntoView; } catch {}
      originalScrollIntoView = null;
    }
    if (originalElementScrollTo) {
      try { Element.prototype.scrollTo = originalElementScrollTo; } catch {}
      originalElementScrollTo = null;
    }
    if (originalElementScrollBy) {
      try { Element.prototype.scrollBy = originalElementScrollBy; } catch {}
      originalElementScrollBy = null;
    }
  }

  function blockNativeScroll(requestId, targetId) {
    if (!requestId || !targetId) return;
    installNativeScrollBlockers();
    let scrollRoot = null;
    try {
      scrollRoot = findScrollableAncestor(document.querySelector(TURN_SELECTOR));
    } catch {}
    nativeScrollBlocks.set(requestId, { targetId, scrollRoot });
  }

  function releaseNativeScrollBlock(requestId = '') {
    releaseModernReveal(requestId);
    if (requestId) nativeScrollBlocks.delete(requestId);
    else nativeScrollBlocks.clear();
    restoreNativeScrollBlockers();
  }

  document.addEventListener('timeline-request-conversation-index', () => {
    const conversationId = currentConversationId();
    const modernList = findModernTurnList();
    const modernTurns = ConversationUtils?.extractUserTurnsFromEntries?.(modernList?.entries);
    let index = cachedIndexes.get(conversationId);
    if (modernTurns?.length && !index?.complete) {
      const turns = index && ConversationUtils.mergeTurnWindow(index.turns, modernTurns);
      index = { ...index, conversationId, turns: turns || modernTurns, complete: false };
      cachedIndexes.set(conversationId, index);
    } else if (modernTurns?.length && index?.complete) {
      // Pending newly sent turns can precede the next server index response.
      const known = new Set(index.turns.map(turn => turn.id));
      const appended = modernTurns.filter(turn => !known.has(turn.id));
      if (appended.length) {
        const turns = ConversationUtils.mergeTurnWindow(index.turns, modernTurns) || [...index.turns, ...appended];
        index = { ...index, turns };
        cachedIndexes.set(conversationId, index);
      }
    }
    if (index) emitConversationIndex(index);
  });

  // Block native scroll writes before requesting a virtual row so React can
  // mount the target while the extension retains the visible scroll position.
  document.addEventListener('timeline-block-scroll-turn', event => {
    const targetId = String(event?.detail?.targetId || '').trim();
    const requestId = String(event?.detail?.requestId || '').trim();
    const conversationId = String(event?.detail?.conversationId || '').trim();
    if (conversationId && conversationId !== currentConversationId()) return;
    if (targetId && requestId) blockNativeScroll(requestId, targetId);
  });

  document.addEventListener('timeline-request-scroll-turn', event => {
    const targetId = String(event?.detail?.targetId || '').trim();
    const requestId = String(event?.detail?.requestId || '').trim();
    const conversationId = String(event?.detail?.conversationId || '').trim();
    const targetIndex = Number(event?.detail?.targetIndex);
    if (!targetId || !requestId) return;
    if (conversationId && conversationId !== currentConversationId()) {
      emitScrollResult({
        targetId,
        requestId,
        targetIndex: Number.isFinite(targetIndex) ? targetIndex : null,
        handled: false,
        strategy: 'virtual-list-key',
        reason: 'conversation-mismatch'
      });
      return;
    }
    blockNativeScroll(requestId, targetId);
    let reason = 'virtual-list-api-unavailable';
    try {
      const reveal = revealModernTurn(targetId, requestId);
      if (reveal) {
        emitScrollResult({targetId, requestId, targetIndex, handled:true, strategy:'virtual-list-key', timeoutMs:reveal.timeoutMs, reason:null});
        return;
      }
    } catch { reason = 'virtual-list-request-failed'; }
    emitScrollResult({targetId, requestId, targetIndex, handled:false, strategy:'virtual-list-key', reason});
  });

  document.addEventListener('timeline-cancel-scroll-turn', event => {
    const requestId = String(event?.detail?.requestId || '').trim();
    releaseNativeScrollBlock(requestId);
  });
  document.addEventListener('timeline-release-scroll-block', event => {
    releaseNativeScrollBlock(String(event?.detail?.requestId || '').trim());
  });
  document.addEventListener('timeline-stabilize-scroll-turn', event => {
    const targetId = String(event?.detail?.targetId || '').trim();
    const requestId = String(event?.detail?.requestId || '').trim();
    const conversationId = String(event?.detail?.conversationId || '').trim();
    if (!targetId || !requestId) return;
    if (conversationId && conversationId !== currentConversationId()) {
      try {
        document.dispatchEvent(new CustomEvent('timeline-scroll-turn-stabilized', {
          detail: {
            targetId,
            requestId,
            handled: false,
            reason: 'conversation-mismatch',
            conversationId: currentConversationId()
          }
        }));
      } catch {}
      return;
    }
    let handled = false;
    handled = modernReveals.get(requestId)?.targetId === targetId;
    try {
      document.dispatchEvent(new CustomEvent('timeline-scroll-turn-stabilized', {
        detail: {
          targetId,
          requestId,
          handled,
          reason: handled ? null : 'stabilizer-unavailable',
          conversationId: currentConversationId()
        }
      }));
    } catch {}
  });
  // pushState/replaceState do not emit popstate. Notify the isolated content
  // script synchronously, even when a blank new chat produces no DOM mutation.
  // A route transition also retires every page-owned index/reveal session so
  // late work from a previous route cannot populate the active conversation.
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      handleRouteChange();
      return result;
    };
  }

  window.addEventListener('popstate', handleRouteChange);

  window.addEventListener('pagehide', () => {
    upcomingIndex = null;
    releaseModernReveal();
    for (const request of fullIndexRequests.values()) request.controller.abort();
    fullIndexRequests.clear();
    cachedIndexes.clear();
    releaseNativeScrollBlock();
  }, { once: true });

})();
