const assert = require('node:assert/strict');

const {
  extractUserTurns,
  extractUserTurnsFromEntries,
  findFiberTurnList,
  findFiberVirtualListApi,
  findFiberConversationSearch,
  isMatchingJumpResult
} = require('../extension/chatgpt-conversation-utils.js');

function run(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
}

function message(id, role, parts = []) {
  return { id, author: { role }, content: { parts } };
}

run('extractUserTurns returns all user messages on the active branch in order', () => {
  const turns = extractUserTurns({
    current_node: 'a4',
    mapping: {
      root: { id: 'root', parent: null, message: null },
      u1: { id: 'u1', parent: 'root', message: message('u1', 'user', [' First question ']) },
      a1: { id: 'a1', parent: 'u1', message: message('a1', 'assistant', ['Answer']) },
      u2: { id: 'u2', parent: 'a1', message: message('u2', 'user', ['Second', ' question']) },
      a4: { id: 'a4', parent: 'u2', message: message('a4', 'assistant', ['Answer two']) }
    }
  });

  assert.deepEqual(turns, [
    { id: 'u1', summary: 'First question' },
    { id: 'u2', summary: 'Second question' }
  ]);
});

run('extractUserTurns ignores sibling branches, system messages, and empty nodes', () => {
  const turns = extractUserTurns({
    current_node: 'a2',
    mapping: {
      root: { id: 'root', parent: null, message: null },
      u1: { id: 'u1', parent: 'root', message: message('u1', 'user', ['Kept']) },
      system: { id: 'system', parent: 'u1', message: message('system', 'system', ['Ignored']) },
      a2: { id: 'a2', parent: 'system', message: message('a2', 'assistant', ['Done']) },
      branch: { id: 'branch', parent: 'u1', message: message('branch', 'user', ['Ignored branch']) }
    }
  });

  assert.deepEqual(turns, [{ id: 'u1', summary: 'Kept' }]);
});

run('extractUserTurns safely returns no turns for malformed data', () => {
  assert.deepEqual(extractUserTurns({ mapping: {}, current_node: 'missing' }), []);
  assert.deepEqual(extractUserTurns({}), []);
});

run('paged active-branch responses retain ordered user messages without duplicates', () => {
  assert.deepEqual(extractUserTurns({ messages: [
    message('u1', 'user', ['First']), message('a1', 'assistant', ['Ignored']),
    message('u1', 'user', ['Duplicate']), message('u2', 'user', ['Second'])
  ], page_info: { has_previous_page: true } }), [
    { id: 'u1', summary: 'First' }, { id: 'u2', summary: 'Second' }
  ]);
});

run('modern entries index user turn keys and exclude assistant-only entries', () => {
  const entry = (key, items) => ({ turnKey: key, turn: { items } });
  assert.deepEqual(extractUserTurnsFromEntries([
    entry('u1', [{ type: 'user-message', message: ' First  question ', messageId: 'local' }, { type: 'assistant-message', content: 'Ignored' }]),
    entry('assistant', [{ type: 'assistant-message', content: 'Ignored' }]),
    entry('u1', [{ type: 'user-message', message: 'Duplicate' }]),
    entry('u2', [{ type: 'user-message', message: '', images: ['image'] }])
  ]), [{ id: 'u1', summary: 'First question' }, { id: 'u2', summary: '' }]);
});

run('modern list discovery uses the active conversation and current props', () => {
  const entries = [{ turnKey: 'u1' }];
  const list = { memoizedProps: { conversationId: 'current', entries } };
  const row = { return: list };
  assert.equal(findFiberTurnList(row, 'current')?.fiber, list);
  assert.equal(findFiberTurnList(row, 'other'), null);
  assert.equal(findFiberTurnList({ memoizedProps: { conversationId: 'other', entries }, child: list }, 'current')?.entries, entries);
  assert.equal(findFiberTurnList({ alternate: list }, 'current'), null, 'an inactive alternate cannot restore a stale branch');
});

run('modern virtual-list API discovery supports memoized state and compiler cache', () => {
  const api = { scrollToKey() {}, getEntryGeometry() {} };
  assert.equal(findFiberVirtualListApi({ memoizedState: { memoizedState: [api, []] } }), api);
  assert.equal(findFiberVirtualListApi({ updateQueue: { memoCache: { data: [[api]] } } }), api);
  assert.equal(findFiberVirtualListApi({ memoizedState: { memoizedState: { scrollToKey() {} } } }), null);
});

run('conversation search discovery is scoped to the current render and conversation', () => {
  const search = {domain:'conversation',contextId:'chatgpt:current',search(){},ensureVisible(){}};
  const parent = {memoizedProps:{conversationId:'current'},updateQueue:{memoCache:{data:[[search]]}}};
  assert.equal(findFiberConversationSearch({return:parent},'current'),search);
  assert.equal(findFiberConversationSearch({return:parent},'other'),null);
  assert.equal(findFiberConversationSearch({alternate:parent},'current'),null);
  assert.equal(findFiberConversationSearch({...parent,memoizedProps:{conversationId:'other'}},'current'),null);
});

run('extractUserTurns retains all five user anchors when only the final DOM window is mounted', () => {
  const mapping = { root: { id: 'root', parent: null, message: null } };
  let parent = 'root';
  for (let index = 1; index <= 5; index++) {
    const userId = `u${index}`;
    const assistantId = `a${index}`;
    mapping[userId] = { id: userId, parent, message: message(userId, 'user', [`Question ${index}`]) };
    mapping[assistantId] = { id: assistantId, parent: userId, message: message(assistantId, 'assistant', ['Answer']) };
    parent = assistantId;
  }

  // The caller may only have DOM nodes for u4/u5, but the full mapping must
  // still produce all five timeline anchors.
  assert.deepEqual(extractUserTurns({ mapping, current_node: parent }).map(turn => turn.id), [
    'u1', 'u2', 'u3', 'u4', 'u5'
  ]);
});

run('isMatchingJumpResult rejects stale request tokens', () => {
  const session = { requestId: 'jump-2', targetId: 'u3' };
  assert.equal(isMatchingJumpResult(session, { requestId: 'jump-2', targetId: 'u3' }), true);
  assert.equal(isMatchingJumpResult(session, { requestId: 'jump-1', targetId: 'u3' }), false);
  assert.equal(isMatchingJumpResult(session, { requestId: 'jump-2', targetId: 'u2' }), false);
});
