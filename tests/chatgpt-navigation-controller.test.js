const assert = require('node:assert/strict');
const {
  NavigationSessionController
} = require('../extension/chatgpt-navigation-controller.js');

function run(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
}

function createController() {
  let now = 1000;
  const transitions = [];
  const controller = new NavigationSessionController({
    now: () => ++now,
    onTransition: transition => transitions.push({
      previousState: transition.previousState,
      state: transition.state,
      requestId: transition.session.requestId
    })
  });
  return { controller, transitions };
}

function createFrameScheduler() {
  let sequence = 0;
  const callbacks = new Map();
  return {
    request(callback) {
      const id = ++sequence;
      callbacks.set(id, callback);
      return id;
    },
    cancel(id) {
      callbacks.delete(id);
    },
    step(time) {
      const pending = Array.from(callbacks.values());
      callbacks.clear();
      for (const callback of pending) callback(time);
    },
    size() {
      return callbacks.size;
    }
  };
}

run('navigation follows the single successful state path', () => {
  const { controller, transitions } = createController();
  const { session } = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1,
    previousActiveId: 'turn-5',
    originScrollTop: 900
  });

  assert.equal(session.state, 'revealing');
  assert.equal(controller.markReady(session).state, 'ready');
  assert.equal(controller.markAnimating(session).state, 'animating');
  assert.equal(controller.complete(session).state, 'completed');
  assert.equal(controller.getCurrent(), null);
  assert.deepEqual(transitions.map(item => item.state), [
    'revealing',
    'ready',
    'animating',
    'completed'
  ]);
});

run('a new click cancels the previous request before starting', () => {
  const { controller, transitions } = createController();
  const first = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-1',
    targetIndex: 0
  }).session;
  const secondStart = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-3',
    targetIndex: 2
  });

  assert.equal(first.state, 'cancelled');
  assert.equal(first.reason, 'superseded');
  assert.equal(secondStart.replaced, first);
  assert.equal(controller.getCurrent(), secondStart.session);
  assert.deepEqual(transitions.map(item => item.state), [
    'revealing',
    'cancelled',
    'revealing'
  ]);
});

run('stale results cannot advance the current request', () => {
  const { controller } = createController();
  const stale = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-1',
    targetIndex: 0
  }).session;
  const current = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1
  }).session;

  assert.equal(controller.markReady(stale), null);
  assert.equal(current.state, 'revealing');
  assert.equal(controller.getCurrent(), current);
});

run('results from another conversation are rejected', () => {
  const { controller } = createController();
  const { session } = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1
  });

  assert.equal(controller.isCurrent({
    conversationId: 'conversation-2',
    requestId: session.requestId,
    targetId: session.targetId
  }), false);
});

run('failure records a reason and closes the request', () => {
  const { controller } = createController();
  const { session } = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1,
    previousActiveId: 'turn-5'
  });
  const failed = controller.fail(session, 'target-not-mounted');

  assert.equal(failed.state, 'failed');
  assert.equal(failed.reason, 'target-not-mounted');
  assert.equal(failed.previousActiveId, 'turn-5');
  assert.equal(controller.getCurrent(), null);
});

run('invalid transitions fail loudly instead of silently corrupting state', () => {
  const { controller } = createController();
  const { session } = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1
  });

  assert.throws(() => controller.markAnimating(session), /revealing -> animating/);
  assert.equal(session.state, 'revealing');
});

run('the controller owns one animation from ready through completion', () => {
  const scheduler = createFrameScheduler();
  const writes = [];
  const transitions = [];
  const controller = new NavigationSessionController({
    now: () => 1000,
    requestFrame: callback => scheduler.request(callback),
    cancelFrame: id => scheduler.cancel(id),
    onTransition: transition => transitions.push(transition.state)
  });
  const { session } = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1
  });
  controller.markReady(session);
  controller.animate(session, {
    duration: 600,
    readStart: () => 1000,
    readTarget: () => 100,
    write: (position, progress) => writes.push({ position, progress })
  });

  scheduler.step(0);
  scheduler.step(300);
  scheduler.step(600);

  assert.deepEqual(transitions, ['revealing', 'ready', 'animating', 'completed']);
  assert.equal(writes[0].position, 1000);
  assert.equal(writes.at(-1).position, 100);
  assert.equal(writes.at(-1).progress, 1);
  assert.equal(controller.getCurrent(), null);
  assert.equal(scheduler.size(), 0);
});

run('cancelling an animation removes its pending frame and prevents completion', () => {
  const scheduler = createFrameScheduler();
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback),
    cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1
  });
  controller.markReady(session);
  controller.animate(session, {
    duration: 600,
    readStart: () => 1000,
    readTarget: () => 100,
    write: () => {}
  });
  controller.cancel(session, 'manual-input');

  assert.equal(session.state, 'cancelled');
  assert.equal(scheduler.size(), 0);
});

run('an invalid animation owner fails instead of completing against a replaced container', () => {
  const scheduler = createFrameScheduler();
  let valid = true;
  let failure = null;
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback),
    cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1
  });
  controller.markReady(session);
  controller.animate(session, {
    duration: 600,
    readStart: () => 1000,
    readTarget: () => 100,
    isValid: () => valid,
    write: () => {},
    onFailure: failed => { failure = failed; }
  });
  valid = false;
  scheduler.step(0);

  assert.equal(session.state, 'failed');
  assert.equal(session.reason, 'animation-owner-invalid');
  assert.equal(failure, session);
  assert.equal(controller.getCurrent(), null);
});
