const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ConversationUtils = require('../extension/chatgpt-conversation-utils');

const bridgePath = path.join(__dirname, '..', 'extension', 'fiber-bridge-chatgpt.js');
const bridgeSource = fs.readFileSync(bridgePath, 'utf8');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function makeResponse(payload, { cloneJson } = {}) {
  let bodyUsed = false;
  let cloneCount = 0;
  return {
    ok: true,
    get bodyUsed() { return bodyUsed; },
    get cloneCount() { return cloneCount; },
    clone() {
      cloneCount += 1;
      return { json: () => cloneJson ? cloneJson() : Promise.resolve(payload) };
    },
    json() {
      bodyUsed = true;
      return Promise.resolve(payload);
    }
  };
}

function pagedPayload(conversationId, currentNode, ids = ['u1']) {
  return {
    conversation_id: conversationId,
    current_node: currentNode,
    messages: ids.map(id => ({
      id,
      author: { role: 'user' },
      content: { parts: [`${conversationId} ${id}`] }
    })),
    page_info: { has_previous_page: true, has_next_page: false }
  };
}

function completePayload(conversationId, currentNode, ids = ['u1', 'u2']) {
  return {
    conversation_id: conversationId,
    current_node: currentNode,
    messages: ids.map(id => ({
      id,
      author: { role: 'user' },
      content: { parts: [`${conversationId} ${id}`] }
    }))
  };
}

function makeHarness(initialConversationId = 'A', options = {}) {
  const origin = 'https://chatgpt.example';
  let pathname = `/c/${initialConversationId}`;
  const location = {
    origin,
    get pathname() { return pathname; },
    get href() { return `${origin}${pathname}`; }
  };
  const documentListeners = new Map();
  const windowListeners = new Map();
  const emitted = [];
  const calls = { page: [], full: [] };
  let pageHandler = options.pageHandler || (() => Promise.resolve(makeResponse(pagedPayload(initialConversationId, 'node-A'))));
  let fullHandler = options.fullHandler || (() => Promise.resolve(makeResponse(completePayload(initialConversationId, 'node-A'))));

  class FakeCustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  }

  class FakeElement {
    scrollIntoView() {}
    scrollTo() {}
    scrollBy() {}
  }
  const originalElementMethods = {
    scrollIntoView: FakeElement.prototype.scrollIntoView,
    scrollTo: FakeElement.prototype.scrollTo,
    scrollBy: FakeElement.prototype.scrollBy
  };

  const document = {
    body: null,
    documentElement: null,
    scrollingElement: null,
    addEventListener(type, callback) {
      const listeners = documentListeners.get(type) || [];
      listeners.push(callback);
      documentListeners.set(type, listeners);
    },
    dispatchEvent(event) {
      emitted.push(event);
      for (const callback of documentListeners.get(event.type) || []) callback(event);
      return true;
    },
    querySelectorAll() { return []; },
    querySelector() { return null; }
  };

  function setPath(url) {
    pathname = new URL(url, location.href).pathname;
  }

  const history = {
    pushState(_state, _title, url) { if (url != null) setPath(url); },
    replaceState(_state, _title, url) { if (url != null) setPath(url); }
  };

  const originalFetch = function (...args) {
    const input = args[0];
    const url = input instanceof Request ? input.url : new URL(String(input), location.href).href;
    const call = { args, url, init: args[1], promise: null };
    if (/\/backend-api\/conversation\/[^/?#]+(?:[?#].*)?$/.test(url)) {
      const conversationId = decodeURIComponent(new URL(url).pathname.split('/').pop());
      calls.full.push(call);
      call.promise = Promise.resolve().then(() => fullHandler({ conversationId, ...call }));
    } else {
      const match = new URL(url).pathname.match(/\/backend-api\/conversations?\/([^/]+)$/);
      const conversationId = match?.[1] || '';
      calls.page.push(call);
      call.promise = Promise.resolve().then(() => pageHandler({ conversationId, ...call }));
    }
    return call.promise;
  };

  const window = {
    fetch: originalFetch,
    history,
    addEventListener(type, callback) {
      const listeners = windowListeners.get(type) || [];
      listeners.push(callback);
      windowListeners.set(type, listeners);
    },
    dispatchEvent(event) {
      for (const callback of windowListeners.get(event.type) || []) callback(event);
      return true;
    }
  };

  const context = vm.createContext({
    window,
    history,
    document,
    location,
    URL,
    Request,
    AbortController,
    AbortSignal,
    CustomEvent: FakeCustomEvent,
    Element: FakeElement,
    CSS: { escape: value => String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&') },
    ChatGPTConversationUtils: ConversationUtils,
    setTimeout,
    clearTimeout,
    Date,
    Promise,
    Map,
    Set
  });

  const instrumentedSource = bridgeSource.replace(/\n\}\)\(\);\s*$/, `
  globalThis.__bridgeLifecycleTest = {
    cachedIndexes,
    fullIndexRequests,
    modernReveals,
    nativeScrollBlocks,
    get routeGeneration() { return routeGeneration; }
  };
})();
`);
  assert.notEqual(instrumentedSource, bridgeSource, 'the test-only closure accessor must attach to the actual bridge source');
  vm.runInContext(instrumentedSource, context, { filename: bridgePath });

  return {
    window,
    document,
    location,
    history,
    calls,
    emitted,
    state: context.__bridgeLifecycleTest,
    ElementClass: FakeElement,
    originalElementMethods,
    setPageHandler(handler) { pageHandler = handler; },
    setFullHandler(handler) { fullHandler = handler; },
    dispatchDocument(type, detail = {}) { document.dispatchEvent(new FakeCustomEvent(type, { detail })); },
    pushState(url) { history.pushState({}, '', url); },
    replaceState(url) { history.replaceState({}, '', url); },
    popState(url) {
      setPath(url);
      window.dispatchEvent({ type: 'popstate' });
    },
    async requestPaged(conversationId, init) {
      return window.fetch(`${origin}/backend-api/conversations/${conversationId}`, init);
    },
    createResponse: makeResponse
  };
}

async function flush() {
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
}

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  assert.ok(predicate(), message || 'timed out waiting for bridge state');
}

test('route changes retain only the active conversation index and reindex revisits', async () => {
  const harness = makeHarness('start', {
    fullHandler: ({ conversationId }) => Promise.resolve(makeResponse(completePayload(conversationId, `node-${conversationId}`)))
  });

  for (let index = 0; index < 20; index += 1) {
    const conversationId = `conversation-${index}`;
    harness.pushState(`/c/${conversationId}`);
    harness.setPageHandler(({ conversationId: requestedId }) => Promise.resolve(
      makeResponse(pagedPayload(requestedId, `node-${index}`))
    ));
    await harness.requestPaged(conversationId);
    await waitFor(() => harness.state.cachedIndexes.get(conversationId)?.complete
      && harness.state.fullIndexRequests.size === 0, `conversation ${index} should finish indexing`);
    assert.ok(harness.state.cachedIndexes.size <= 1, 'only the current conversation index remains cached');
    assert.equal(harness.state.fullIndexRequests.size, 0, 'terminal full-index requests leave no registry entry');
  }

  const priorRevisitCount = harness.calls.full.length;
  harness.pushState('/c/conversation-0');
  assert.equal(harness.state.cachedIndexes.size, 0, 'route transition evicts the previous conversation');
  await harness.requestPaged('conversation-0');
  await waitFor(() => harness.state.cachedIndexes.get('conversation-0')?.complete
    && harness.state.fullIndexRequests.size === 0, 'a revisited conversation should be reindexed');
  assert.equal(harness.calls.full.length, priorRevisitCount + 1, 'revisiting an evicted conversation performs a fresh full read');
});

test('complete same-branch indexes dedupe repeated pages while a branch change reads fresh data', async () => {
  const fullResponses = [];
  const harness = makeHarness('A', {
    fullHandler: () => {
      const pending = deferred();
      fullResponses.push(pending);
      return pending.promise;
    }
  });
  harness.setPageHandler(({ conversationId }) => Promise.resolve(makeResponse(pagedPayload(conversationId, 'node-1', ['u1']))));

  await harness.requestPaged('A', { headers: { 'x-page-context': 'kept' } });
  await waitFor(() => harness.calls.full.length === 1 && harness.state.fullIndexRequests.size === 1, 'first paged response should start one full request');
  const fullCall = harness.calls.full[0];
  assert.match(fullCall.url, /\/backend-api\/conversation\/A$/);
  assert.equal(fullCall.init.method, 'GET');
  assert.equal(fullCall.init.headers['x-page-context'], 'kept');
  assert.equal(fullCall.init.body, undefined);
  assert.ok(fullCall.init.signal instanceof AbortSignal);
  fullResponses[0].resolve(makeResponse(completePayload('A', 'node-1', ['u1', 'u2', 'u3'])));
  await waitFor(() => harness.state.cachedIndexes.get('A')?.complete && harness.state.fullIndexRequests.size === 0, 'first full request should complete');
  assert.equal(harness.state.cachedIndexes.get('A').turns.length, 3);

  harness.setPageHandler(({ conversationId }) => Promise.resolve(makeResponse(pagedPayload(conversationId, 'node-1', ['u2']))));
  await harness.requestPaged('A');
  await flush();
  assert.equal(harness.calls.full.length, 1, 'repeated same-branch pages do not refetch a cached complete index');
  assert.equal(harness.state.cachedIndexes.get('A').complete, true);
  assert.equal(harness.state.cachedIndexes.get('A').turns.length, 3, 'incomplete same-branch pages cannot replace complete data');

  harness.setPageHandler(({ conversationId }) => Promise.resolve(makeResponse(pagedPayload(conversationId, 'node-2', ['u3']))));
  await harness.requestPaged('A');
  await waitFor(() => harness.calls.full.length === 2 && harness.state.fullIndexRequests.size === 1, 'a changed branch should start a fresh full request');
  fullResponses[1].resolve(makeResponse(completePayload('A', 'node-2', ['u1', 'u3'])));
  await waitFor(() => harness.state.cachedIndexes.get('A')?.currentNode === 'node-2'
    && harness.state.cachedIndexes.get('A')?.complete && harness.state.fullIndexRequests.size === 0, 'new branch should replace the prior index');
});

test('terminal failures release request entries and allow a retry', async () => {
  let fullAttempt = 0;
  const harness = makeHarness('A', {
    fullHandler: () => {
      fullAttempt += 1;
      if (fullAttempt === 1) return Promise.reject(new Error('fixture failure'));
      return Promise.resolve(makeResponse(completePayload('A', 'node-1', ['u1', 'u2'])));
    }
  });
  harness.setPageHandler(({ conversationId }) => Promise.resolve(makeResponse(pagedPayload(conversationId, 'node-1'))));

  await harness.requestPaged('A');
  await waitFor(() => fullAttempt === 1 && harness.state.fullIndexRequests.size === 0, 'failed full request should terminate and clean up');
  assert.ok(harness.emitted.some(event => event.type === 'timeline-bridge-diagnostic'
    && event.detail.event === 'conversation-index-failed'));

  await harness.requestPaged('A');
  await waitFor(() => harness.state.cachedIndexes.get('A')?.complete && harness.state.fullIndexRequests.size === 0, 'a later page response should retry after failure');
  assert.equal(fullAttempt, 2);
});

test('route generation ignores late paged and full responses across A-to-B-to-A', async () => {
  const clonePending = deferred();
  const fullPending = deferred();
  const nextFullPending = deferred();
  let fullAttempt = 0;
  let stalePageResponse;
  const harness = makeHarness('A', {
    pageHandler: () => Promise.resolve((stalePageResponse = makeResponse(null, { cloneJson: () => clonePending.promise }))),
    fullHandler: () => {
      fullAttempt += 1;
      return fullAttempt === 1 ? fullPending.promise : nextFullPending.promise;
    }
  });

  await harness.requestPaged('A');
  await waitFor(() => stalePageResponse?.cloneCount === 1, 'the original response clone should be pending');
  const firstGeneration = harness.state.routeGeneration;
  harness.pushState('/c/B');
  harness.pushState('/c/A');
  assert.equal(harness.state.routeGeneration, firstGeneration + 2);
  clonePending.resolve(pagedPayload('A', 'stale-page', ['u-stale-page']));
  await flush();
  assert.equal(harness.state.cachedIndexes.size, 0, 'an old paged response cannot refill a revisited conversation');
  assert.equal(harness.calls.full.length, 0, 'stale paged data cannot start a full request');

  harness.setPageHandler(({ conversationId }) => Promise.resolve(makeResponse(pagedPayload(conversationId, 'node-current', ['u-current']))));
  await harness.requestPaged('A');
  await waitFor(() => harness.calls.full.length === 1 && harness.state.fullIndexRequests.size === 1, 'current A route should start a full read');
  const oldFullSignal = harness.calls.full[0].init.signal;
  harness.pushState('/c/B');
  harness.pushState('/c/A');
  assert.equal(oldFullSignal.aborted, true, 'route transition aborts the old complete-index request');
  assert.equal(harness.state.fullIndexRequests.size, 0, 'route transition immediately retires active request bookkeeping');

  await harness.requestPaged('A');
  await waitFor(() => harness.calls.full.length === 2 && harness.state.fullIndexRequests.size === 1, 'revisited A should own a fresh request');
  fullPending.resolve(makeResponse(completePayload('A', 'node-current', ['u-stale-full'])));
  await flush();
  assert.equal(harness.state.fullIndexRequests.size, 1, 'old request finally cannot delete a newer request entry');
  assert.equal(harness.state.cachedIndexes.get('A').complete, false, 'late old full data cannot replace the current paged branch');
  nextFullPending.resolve(makeResponse(completePayload('A', 'node-current', ['u-current', 'u-current-2'])));
  await waitFor(() => harness.state.cachedIndexes.get('A')?.complete && harness.state.fullIndexRequests.size === 0, 'current-generation full response should be accepted');
  assert.equal(JSON.stringify(harness.state.cachedIndexes.get('A').turns.map(turn => turn.id)), JSON.stringify(['u-current', 'u-current-2']));
});

test('route transitions abort reveals and restore native scrolling', () => {
  const harness = makeHarness('A');
  const revealController = new AbortController();
  harness.state.modernReveals.set('reveal-A', { controller: revealController, targetId: 'u1' });
  harness.dispatchDocument('timeline-block-scroll-turn', {
    conversationId: 'A', requestId: 'scroll-A', targetId: 'u1'
  });
  assert.equal(harness.state.nativeScrollBlocks.size, 1);
  assert.notEqual(harness.ElementClass.prototype.scrollIntoView, harness.originalElementMethods.scrollIntoView);

  const initialGeneration = harness.state.routeGeneration;
  harness.replaceState('/c/B');
  assert.equal(revealController.signal.aborted, true);
  assert.equal(harness.state.modernReveals.size, 0);
  assert.equal(harness.state.nativeScrollBlocks.size, 0);
  assert.equal(harness.ElementClass.prototype.scrollIntoView, harness.originalElementMethods.scrollIntoView);
  assert.equal(harness.ElementClass.prototype.scrollTo, harness.originalElementMethods.scrollTo);
  assert.equal(harness.ElementClass.prototype.scrollBy, harness.originalElementMethods.scrollBy);
  assert.equal(harness.state.cachedIndexes.size, 0);
  harness.popState('/c/C');
  assert.equal(harness.state.routeGeneration, initialGeneration + 2, 'replaceState and popstate each advance the route generation');
});

test('fetch returns the original promise and leaves the request and response untouched', async () => {
  const payload = {
    conversation_id: 'A',
    current_node: 'node-complete',
    messages: [{ id: 'u1', author: { role: 'user' }, content: { parts: ['hello'] } }]
  };
  const originalResponse = makeResponse(payload);
  const harness = makeHarness('A', {
    pageHandler: () => Promise.resolve(originalResponse)
  });
  const request = new Request('https://chatgpt.example/backend-api/conversations/A', {
    method: 'POST',
    headers: { 'x-original': 'request' },
    body: 'original body'
  });
  const init = Object.freeze({ headers: Object.freeze({ 'x-init': 'unchanged' }) });
  const result = harness.window.fetch(request, init);
  const originalPromise = harness.calls.page[0].promise;
  assert.equal(result, originalPromise, 'the wrapper returns the page fetch promise itself');
  assert.equal(harness.calls.page[0].args[0], request);
  assert.equal(harness.calls.page[0].args[1], init);
  const response = await result;
  await waitFor(() => harness.state.cachedIndexes.get('A')?.complete, 'complete paged response should be indexed');
  assert.equal(response, originalResponse, 'the page receives the same response object');
  assert.equal(originalResponse.bodyUsed, false, 'indexing reads only a clone');
  assert.equal(originalResponse.cloneCount, 1);
  assert.equal(request.method, 'POST');
  assert.equal(request.bodyUsed, false);
  assert.deepEqual(init, { headers: { 'x-init': 'unchanged' } });
  const indexEvent = harness.emitted.find(event => event.type === 'timeline-conversation-index');
  assert.equal(JSON.stringify(indexEvent.detail), JSON.stringify({
    conversationId: 'A',
    turns: [{ id: 'u1', summary: 'hello' }],
    complete: true,
    currentNode: 'node-complete'
  }), 'public index event shape stays unchanged');
});
