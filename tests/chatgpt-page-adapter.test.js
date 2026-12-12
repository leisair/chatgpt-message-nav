const assert = require('node:assert/strict');
const {
  EVENTS,
  ChatGPTPageAdapter,
  conversationIdFromPath,
  getTurnIdFromElement,
  getUserTextRoot,
  hasMountedTurns
} = require('../extension/chatgpt-page-adapter.js');
const ConversationUtils = require('../extension/chatgpt-conversation-utils.js');

function run(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
}

class FakeEventTarget {
  constructor() {
    this.listeners = new Map();
    this.dispatched = [];
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
  }
  removeEventListener(type, handler) {
    this.listeners.get(type)?.delete(handler);
  }
  dispatchEvent(event) {
    this.dispatched.push(event);
    for (const handler of this.listeners.get(event.type) || []) handler(event);
    return true;
  }
}

function createAdapter(conversationId = 'abc-123') {
  const target = new FakeEventTarget();
  const adapter = new ChatGPTPageAdapter({
    target,
    conversationId,
    conversationUtils: ConversationUtils,
    eventFactory: (type, detail) => ({ type, detail })
  });
  return { adapter, target };
}

function selectorMatches(element, selector) {
  return selector.split(',').some(part => {
    const match = part.trim().match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
    if (!match) return false;
    const [, name, expected] = match;
    const value = element.getAttribute(name);
    return value !== null && (expected === undefined || value === expected);
  });
}

class FakeElement {
  constructor(attributes = {}) {
    this.attributes = new Map(Object.entries(attributes));
    this.children = [];
    this.parentElement = null;
  }
  append(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  matches(selector) {
    return selectorMatches(this, selector);
  }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) {
      if (node.matches(selector)) return node;
    }
    return null;
  }
  contains(node) {
    for (let current = node; current; current = current.parentElement) {
      if (current === this) return true;
    }
    return false;
  }
  querySelectorAll(selector) {
    const matches = [];
    const visit = node => {
      for (const child of node.children) {
        if (child.matches(selector)) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

run('conversation ids are extracted from top-level and nested routes', () => {
  assert.equal(conversationIdFromPath('/c/abc-123'), 'abc-123');
  assert.equal(conversationIdFromPath('/g/custom/c/abc_123'), 'abc_123');
  assert.equal(conversationIdFromPath('/c/not.valid'), null);
  assert.equal(conversationIdFromPath('/'), null);
});

run('page structure probes are contained by the adapter contract', () => {
  const turn = { getAttribute: name => name === 'data-turn-key' ? 'u2' : null };
  const child = { closest: selector => selector.includes('data-turn-key') ? turn : null };
  const root = { querySelector: selector => selector.includes('data-turn-key') ? turn : null };

  assert.equal(hasMountedTurns(root), true);
  assert.equal(hasMountedTurns({ querySelector: () => null }), false);
  assert.equal(getTurnIdFromElement(child), 'u2');
  assert.equal(getTurnIdFromElement(null), null);
});

run('turn discovery ignores retired legacy-only nodes', () => {
  const root=new FakeElement();
  const retired=root.append(new FakeElement({'data-turn-id':'retired','data-turn':'user'}));
  const modern=root.append(new FakeElement({'data-turn-key':'current'}));
  modern.append(new FakeElement({'data-user-message-bubble':'true'}));
  const {adapter}=createAdapter();
  assert.equal(getTurnIdFromElement(retired),null);
  assert.equal(adapter.getMountedTurn(root,'retired'),null);
  assert.equal(adapter.getMountedTurn(root,'current'),modern);
  assert.deepEqual(adapter.getMountedUserTurns(root),[modern]);
});

run('mounted user turns include modern user content and exclude assistant-only turns', () => {
  const root = new FakeElement();
  const modernUser = root.append(new FakeElement({ 'data-turn-key': 'modern-user-uuid' }));
  const userBubble = modernUser.append(new FakeElement({ 'data-user-message-bubble': 'true' }));
  const modernAssistant = root.append(new FakeElement({ 'data-turn-key': 'modern-assistant-uuid' }));
  modernAssistant.append(new FakeElement({
    'data-chatgpt-search-unit-key': 'fallback-turn-1:0:assistant',
    'data-chatgpt-search-message-ids': 'modern-assistant-uuid'
  }));
  const unitOnlyUser = root.append(new FakeElement({ 'data-turn-key': 'unit-user-uuid' }));
  const userUnit = unitOnlyUser.append(new FakeElement({
    'data-chatgpt-search-unit-key': 'fallback-turn-0:0:user',
    'data-chatgpt-search-message-ids': 'unit-user-uuid'
  }));
  const { adapter } = createAdapter();

  assert.deepEqual(adapter.getMountedUserTurns(root), [modernUser, unitOnlyUser]);
  assert.equal(adapter.getFirstMountedUserTurn(root), modernUser);
  assert.equal(adapter.getUserTextRoot(modernUser), userBubble);
  assert.equal(getUserTextRoot(unitOnlyUser), userUnit);
  assert.equal(adapter.getUserTextRoot(modernAssistant), null);
});

run('complete snapshots are normalized, deduplicated, and revisioned atomically', () => {
  const { adapter } = createAdapter();
  const first = adapter.acceptConversationIndex({
    conversationId: 'abc-123',
    turns: [
      { id: 'u1', summary: 'one' },
      { id: 'u1', summary: 'duplicate' },
      { id: 'u2', summary: 'two' }
    ]
  });
  const unchanged = adapter.acceptConversationIndex({
    conversationId: 'abc-123',
    turns: [{ id: 'u1', summary: 'one' }, { id: 'u2', summary: 'two' }]
  });

  assert.equal(first.changed, true);
  assert.deepEqual(first.snapshot.turns.map(turn => [turn.id, turn.order]), [['u1', 0], ['u2', 1]]);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.snapshot.revision, first.snapshot.revision);
});

run('partial loaded windows cannot shrink a complete same-branch index', () => {
  const { adapter } = createAdapter();
  adapter.acceptConversationIndex({ conversationId: 'abc-123', complete: true,
    turns: ['u1', 'u2', 'u3', 'u4'].map(id => ({ id, summary: id })) });
  const refreshed = adapter.acceptConversationIndex({ conversationId: 'abc-123', complete: false,
    turns: [{ id: 'u3', summary: 'updated' }, { id: 'u4', summary: '' }] });
  assert.deepEqual(refreshed.snapshot.turns.map(turn => turn.id), ['u1', 'u2', 'u3', 'u4']);
  assert.equal(refreshed.snapshot.turns[2].summary, 'updated');
  assert.equal(refreshed.snapshot.turns[3].summary, 'u4');
  assert.equal(refreshed.snapshot.complete, true);

  const branch = adapter.acceptConversationIndex({ conversationId: 'abc-123', complete: false,
    turns: [{ id: 'u1', summary: 'one' }, { id: 'other-branch', summary: 'changed branch' }] });
  assert.deepEqual(branch.snapshot.turns.map(turn => turn.id), ['u1', 'other-branch']);
  assert.equal(branch.snapshot.complete, false, 'a new branch cannot inherit the old complete index');
});

run('index completeness upgrades even when message metadata is unchanged', () => {
  const { adapter } = createAdapter();
  const detail = { conversationId: 'abc-123', turns: [{id:'u1',summary:'one'}] };
  adapter.acceptConversationIndex(detail);
  const upgraded = adapter.acceptConversationIndex({...detail, complete:true});
  assert.equal(upgraded.changed, true);
  assert.equal(upgraded.snapshot.complete, true);
});

run('overlapping partial windows retain five turns as the mounted window shrinks to two', () => {
  const { adapter } = createAdapter();
  const accept = ids => adapter.acceptConversationIndex({conversationId:'abc-123', complete:false,
    turns:ids.map(id => ({id}))}).snapshot.turns.map(turn => turn.id);
  accept(['3','4','5']);
  assert.deepEqual(accept(['1','2','3']), ['1','2','3','4','5']);
  assert.deepEqual(accept(['4','5']), ['1','2','3','4','5']);
});

run('snapshots and bridge results from another conversation are ignored', () => {
  const { adapter, target } = createAdapter();
  let snapshots = 0;
  let revealResults = 0;
  adapter.subscribe({
    onSnapshot: () => snapshots++,
    onRevealResult: () => revealResults++
  });
  target.dispatchEvent({
    type: EVENTS.conversationIndex,
    detail: { conversationId: 'other', turns: [{ id: 'u1' }] }
  });
  target.dispatchEvent({
    type: EVENTS.revealResult,
    detail: { conversationId: 'other', requestId: 'r1', targetId: 'u1' }
  });

  assert.equal(snapshots, 0);
  assert.equal(revealResults, 0);
});

run('bridge requests always carry the active conversation id', () => {
  const { adapter, target } = createAdapter();
  adapter.requestReveal({ sessionId: 'r1', requestId: 'r1', targetId: 'u2', targetIndex: 1 });

  assert.deepEqual(target.dispatched.at(-1), {
    type: EVENTS.requestReveal,
    detail: {
      conversationId: 'abc-123',
      sessionId: 'r1',
      requestId: 'r1',
      targetId: 'u2',
      targetIndex: 1
    }
  });
});

run('conversation root discovery returns the lowest ancestor containing every mounted turn', () => {
  const { adapter } = createAdapter();
  const body = { parentElement: null, contains: () => true };
  const conversation = { parentElement: body, contains: node => node === first || node === second };
  const firstWrapper = { parentElement: conversation, contains: node => node === first };
  const secondWrapper = { parentElement: conversation, contains: node => node === second };
  const first = { parentElement: firstWrapper };
  const second = { parentElement: secondWrapper };
  const documentRoot = {
    body,
    querySelector: () => first,
    querySelectorAll: () => [first, second]
  };

  assert.equal(adapter.findConversationRoot(documentRoot), conversation);
});

run('conversation root discovery includes all modern mounted turns', () => {
  const { adapter } = createAdapter();
  const body = new FakeElement();
  const conversation = body.append(new FakeElement());
  const modernUser = conversation.append(new FakeElement({ 'data-turn-key': 'modern-user' }));
  modernUser.append(new FakeElement({ 'data-user-message-bubble': 'true' }));
  conversation.append(new FakeElement({ 'data-turn-key': 'modern-assistant' }));
  const documentRoot = {
    body,
    querySelector: selector => conversation.querySelector(selector),
    querySelectorAll: selector => body.querySelectorAll(selector)
  };

  assert.equal(adapter.findConversationRoot(documentRoot), conversation);
});

run('single and sibling modern turns resolve to the closest stable conversation container', () => {
  const { adapter } = createAdapter();
  const body = new FakeElement();
  const outer = body.append(new FakeElement({ 'data-chatgpt-conversation-selection-target': '' }));
  const stableContainer = outer.append(new FakeElement({ 'data-thread-user-message-navigation-content': '' }));
  const firstRow = stableContainer.append(new FakeElement());
  const firstTurn = firstRow.append(new FakeElement({ 'data-turn-key': 'modern-user-1' }));
  firstTurn.append(new FakeElement({ 'data-user-message-bubble': 'true' }));
  const documentRoot = {
    body,
    querySelector: selector => body.querySelector(selector),
    querySelectorAll: selector => body.querySelectorAll(selector)
  };

  assert.equal(adapter.findConversationRoot(documentRoot), stableContainer);

  const siblingRow = stableContainer.append(new FakeElement());
  siblingRow.append(new FakeElement({ 'data-turn-key': 'modern-assistant-1' }));
  assert.equal(adapter.findConversationRoot(documentRoot), stableContainer);
});

run('destroy removes all page event listeners', () => {
  const { adapter, target } = createAdapter();
  let results = 0;
  adapter.subscribe({ onRevealResult: () => results++ });
  adapter.destroy();
  target.dispatchEvent({
    type: EVENTS.revealResult,
    detail: { conversationId: 'abc-123', requestId: 'r1', targetId: 'u1' }
  });
  assert.equal(results, 0);
});
