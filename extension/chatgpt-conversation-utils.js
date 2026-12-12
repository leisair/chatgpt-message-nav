(function (root, factory) {
  const api = factory();
  root.ChatGPTConversationUtils = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function normalizeText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function extractMessageText(message) {
    const content = message?.content;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    const partText = parts.filter(part => typeof part === 'string').join(' ');
    return normalizeText(partText || content?.text || message?.text || '');
  }

  // ChatGPT stores all branch nodes in mapping. Following current_node through
  // parent links gives the exact conversation branch the user is viewing.
  function extractUserTurns(payload = {}) {
    // The newer paged endpoint supplies the active branch as ordered messages.
    if (Array.isArray(payload?.messages)) {
      const seen = new Set();
      return payload.messages.filter(message => {
        const id = String(message?.id || '').trim();
        if (!id || seen.has(id) || message?.author?.role !== 'user') return false;
        seen.add(id);
        return true;
      }).map(message => ({ id: String(message.id).trim(), summary: extractMessageText(message) }));
    }
    const mapping = payload?.mapping;
    const currentNodeId = String(payload?.current_node || payload?.currentNode || '').trim();
    if (!mapping || typeof mapping !== 'object' || !currentNodeId) return [];

    const reversePath = [];
    const visited = new Set();
    let nodeId = currentNodeId;
    while (nodeId && !visited.has(nodeId)) {
      visited.add(nodeId);
      const node = mapping[nodeId];
      if (!node || typeof node !== 'object') break;
      reversePath.push(node);
      nodeId = String(node.parent || '').trim();
    }

    const turns = [];
    const ids = new Set();
    for (const node of reversePath.reverse()) {
      const message = node?.message;
      const id = String(message?.id || node?.id || '').trim();
      if (!id || ids.has(id) || message?.author?.role !== 'user') continue;
      ids.add(id);
      turns.push({ id, summary: extractMessageText(message) });
    }
    return turns;
  }

  function getConversationId(payload = {}) {
    return String(payload?.conversation_id || payload?.id || '').trim();
  }

  // Combine compatible windows using shared message IDs as ordering anchors.
  // A conflicting suffix (for example after editing a question) is a new branch.
  function mergeTurnWindow(previous, windowTurns) {
    const positions = new Map(previous.map((turn, index) => [turn.id, index]));
    const result = [];
    let next = 0;
    let anchored = false;
    let pending = [];
    for (const turn of windowTurns) {
      const index = positions.get(turn.id);
      if (index === undefined) {
        pending.push(turn);
        continue;
      }
      if (index < next || (pending.length && index > next && anchored)) return null;
      result.push(...previous.slice(next, index), ...pending, {
        id: turn.id, summary: turn.summary || previous[index].summary
      });
      pending = [];
      anchored = true;
      next = index + 1;
    }
    if (!anchored || (pending.length && next < previous.length)) return null;
    return result.concat(pending, previous.slice(next));
  }

  function extractUserTurnsFromEntries(entries = []) {
    if (!Array.isArray(entries)) return [];
    const seen = new Set();
    const turns = [];
    for (const entry of entries) {
      const user = entry?.turn?.items?.find?.(item => item?.type === 'user-message');
      const id = String(entry?.turnKey || user?.serverMessageId || user?.messageId || '').trim();
      if (!user || !id || seen.has(id)) continue;
      seen.add(id);
      turns.push({ id, summary: normalizeText(user.message || '') });
    }
    return turns;
  }

  function findFiberTurnList(startFiber, conversationId, maxNodes = 20000) {
    const matches = fiber => {
      const props = fiber?.memoizedProps;
      return String(props?.conversationId || '') === String(conversationId || '')
        && Array.isArray(props?.entries) ? { fiber, entries: props.entries } : null;
    };
    // In the modern layout the mounted row is a descendant of the active list.
    const ancestors = new Set();
    for (let fiber = startFiber; fiber && !ancestors.has(fiber); fiber = fiber.return) {
      ancestors.add(fiber);
      const match = matches(fiber);
      if (match) return match;
    }
    const stack = [startFiber];
    const visited = new Set();
    while (stack.length && visited.size < maxNodes) {
      const fiber = stack.pop();
      if (!fiber || visited.has(fiber)) continue;
      visited.add(fiber);
      const match = matches(fiber);
      if (match) return match;
      if (fiber.sibling) stack.push(fiber.sibling);
      if (fiber.child) stack.push(fiber.child);
    }
    return null;
  }

  function findFiberVirtualListApi(fiber) {
    const isApi = value => value && typeof value.scrollToKey === 'function'
      && typeof value.getEntryGeometry === 'function';
    let hook = fiber?.memoizedState;
    const seen = new Set();
    while (hook && !seen.has(hook) && seen.size < 200) {
      seen.add(hook);
      const state = hook.memoizedState;
      const candidates = [state, state?.current, ...(Array.isArray(state) ? state : [])];
      for (const candidate of candidates) if (isApi(candidate)) return candidate;
      hook = hook.next;
    }
    const rows = fiber?.updateQueue?.memoCache?.data;
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (Array.isArray(row)) for (const candidate of row) if (isApi(candidate)) return candidate;
      }
    }
    return null;
  }

  // The native conversation search adapter hydrates paged history before
  // searching. Discover it by its semantic identity, never compiler slot IDs
  // or an inactive alternate from a previous route.
  function findFiberConversationSearch(startFiber, conversationId) {
    const seen = new Set();
    for (let fiber = startFiber; fiber && !seen.has(fiber) && seen.size < 200; fiber = fiber.return) {
      seen.add(fiber);
      if (fiber.memoizedProps?.conversationId !== conversationId) continue;
      for (const row of fiber.updateQueue?.memoCache?.data || []) {
        if (!Array.isArray(row)) continue;
        for (const candidate of row) {
          if (candidate?.domain === 'conversation'
            && candidate.contextId === `chatgpt:${conversationId}`
            && typeof candidate.search === 'function'
            && typeof candidate.ensureVisible === 'function') return candidate;
        }
      }
    }
    return null;
  }

  function isMatchingJumpResult(session, result) {
    if (!session || !result) return false;
    return String(session.requestId || '') === String(result.requestId || '')
      && String(session.targetId || '') === String(result.targetId || '');
  }

  return {
    extractMessageText,
    extractUserTurns,
    extractUserTurnsFromEntries,
    mergeTurnWindow,
    findFiberTurnList,
    findFiberVirtualListApi,
    findFiberConversationSearch,
    getConversationId,
    isMatchingJumpResult,
    normalizeText
  };
});
