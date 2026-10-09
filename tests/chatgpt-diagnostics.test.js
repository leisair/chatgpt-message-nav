const assert = require('node:assert/strict');
const {
  TimelineDiagnosticBuffer
} = require('../extension/chatgpt-diagnostics.js');

function run(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
}

run('diagnostics retain compatibility state but strip conversation text', () => {
  const buffer = new TimelineDiagnosticBuffer({ now: () => 1234 });
  const entry = buffer.record('reveal-result', {
    conversationId: 'conversation-1',
    requestId: 'request-1',
    targetId: 'turn-2',
    strategy: 'virtual-list-key',
    reason: 'target-not-mounted',
    summary: 'private conversation text',
    messageText: 'also private'
  });

  assert.deepEqual(entry, {
    at: 1234,
    event: 'reveal-result',
    conversationId: 'conversation-1',
    requestId: 'request-1',
    targetId: 'turn-2',
    strategy: 'virtual-list-key',
    reason: 'target-not-mounted'
  });
});

run('diagnostics are bounded and returned as defensive copies', () => {
  let now = 0;
  const buffer = new TimelineDiagnosticBuffer({ limit: 10, now: () => ++now });
  for (let index = 0; index < 14; index++) {
    buffer.record('state', { targetIndex: index });
  }
  const entries = buffer.list();
  entries[0].targetIndex = 999;

  assert.equal(entries.length, 10);
  assert.equal(entries[0].targetIndex, 999);
  assert.equal(buffer.list()[0].targetIndex, 4);
});
