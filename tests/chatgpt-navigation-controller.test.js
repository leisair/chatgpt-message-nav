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
  const cancelled = [];
  return {
    request(callback) {
      const id = ++sequence;
      callbacks.set(id, callback);
      return id;
    },
    cancel(id) {
      cancelled.push(id);
      callbacks.delete(id);
    },
    callback(id) {
      return callbacks.get(id);
    },
    step(time) {
      const pending = Array.from(callbacks.values());
      callbacks.clear();
      for (const callback of pending) callback(time);
    },
    size() {
      return callbacks.size;
    },
    cancelledIds() {
      return cancelled.slice();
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

run('a target lost between ready and animation returns to reveal under the same request', () => {
  const { controller } = createController();
  const { session } = controller.start({conversationId:'c',targetId:'u2',targetIndex:1});
  controller.markReady(session);
  assert.equal(controller.returnToReveal(session), session);
  assert.equal(session.state, 'revealing');
  assert.equal(controller.getCurrent(), session);
  controller.markReady(session);
  controller.markAnimating(session);
  controller.complete(session);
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

run('a recycled target returns the same owner to reveal and resumes exactly once', () => {
  const scheduler = createFrameScheduler();
  const writes = [];
  const transitions = [];
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback),
    cancelFrame: id => scheduler.cancel(id),
    onTransition: event => transitions.push(event.state)
  });
  const { session } = controller.start({conversationId:'conversation-1',targetId:'turn-2',targetIndex:1});
  let valid = true;
  controller.animate(session, {duration:600,readStart:()=>1000,readTarget:()=>100,
    write:position=>writes.push(position),isValid:()=>valid,
    onInvalid:current=>!!controller.returnToReveal(current,{strategy:'progressive-scroll'})});
  scheduler.step(0);
  valid = false;
  scheduler.step(100);
  assert.equal(controller.getCurrent(), session);
  assert.equal(session.state, 'revealing');
  assert.equal(scheduler.size(), 0, 'the old animation cannot keep writing while history reloads');
  assert.deepEqual(writes, [1000]);
  controller.animate(session, {duration:200,readStart:()=>1000,readTarget:()=>100,
    write:position=>writes.push(position)});
  scheduler.step(200);
  scheduler.step(400);
  assert.deepEqual(transitions, ['revealing','ready','animating','revealing','ready','animating','completed']);
  assert.equal(writes.at(-1), 100);
  assert.equal(controller.getCurrent(), null);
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

run('a late superseded frame cannot clear or write through a newer animation handle', () => {
  const scheduler = createFrameScheduler();
  const writes = [];
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback),
    cancelFrame: id => scheduler.cancel(id)
  });
  const first = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-1',
    targetIndex: 0
  }).session;
  controller.markReady(first);
  controller.animate(first, {
    duration: 600,
    readStart: () => 1000,
    readTarget: () => 100,
    write: (position, progress, session) => writes.push({ position, progress, targetId: session.targetId })
  });
  const oldFrameId = controller.animationFrameId;
  const oldCallback = scheduler.callback(oldFrameId);
  assert.equal(typeof oldCallback, 'function');

  const second = controller.start({
    conversationId: 'conversation-1',
    targetId: 'turn-2',
    targetIndex: 1
  }).session;
  controller.markReady(second);
  controller.animate(second, {
    duration: 600,
    readStart: () => 1000,
    readTarget: () => 200,
    write: (position, progress, session) => writes.push({ position, progress, targetId: session.targetId })
  });
  const newFrameId = controller.animationFrameId;
  assert.notEqual(newFrameId, oldFrameId);

  oldCallback(16);
  assert.deepEqual(writes, [], 'a callback from the superseded animation cannot write');
  assert.equal(controller.animationFrameId, newFrameId, 'the stale callback cannot erase the new animation handle');

  controller.cancel(second, 'route-change');
  assert.equal(controller.animationFrameId, null);
  assert.ok(scheduler.cancelledIds().includes(newFrameId), 'cancellation still reaches the new frame handle');
  assert.equal(scheduler.size(), 0);
  oldCallback(32);
  assert.deepEqual(writes, [], 'a late callback delivered after cancellation also cannot write');
});

run('an invalid animation owner fails instead of completing against a replaced container', () => {
  const scheduler = createFrameScheduler();
  const target = { isConnected: true };
  const writes = [];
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
    isValid: () => target.isConnected,
    write: position => writes.push(position),
    onFailure: failed => { failure = failed; }
  });
  target.isConnected = false;
  scheduler.step(0);

  assert.equal(session.state, 'failed');
  assert.equal(session.reason, 'animation-owner-invalid');
  assert.equal(failure, session);
  assert.equal(controller.getCurrent(), null);
  assert.deepEqual(writes, [], 'a removed animation target cannot reach the scroll writer');
  assert.equal(scheduler.size(), 0);
});

run('settling ignores a one-frame layout spike and completes only at the live target', () => {
  const scheduler = createFrameScheduler();
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback), cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({conversationId:'c',targetId:'u2',targetIndex:1});
  let position = 500;
  let target = 100;
  const writes = [];
  controller.animate(session, {duration:100, settleFrames:3,
    readStart:()=>position, readTarget:()=>target,
    write:value=>{ position=value; writes.push(value); }});
  scheduler.step(0);
  scheduler.step(100);
  // Finish approaching the destination, then introduce a transient estimate.
  for (let time = 116; time < 500 && position !== 100; time += 16) scheduler.step(time);
  assert.equal(position, 100);
  target = -400;
  scheduler.step(500);
  target = 100;
  scheduler.step(516);
  assert.equal(position, 100, 'a one-frame estimate never moves the viewport');
  assert.equal(session.state, 'animating', 'completion waits for fresh stable geometry');
  scheduler.step(532);
  scheduler.step(548);
  scheduler.step(564);
  assert.equal(session.state, 'completed');
  assert.ok(writes.every(value => value >= 100));
});

run('smooth motion corrects a persistent late reflow within 80 ms even at 25 fps', () => {
  const scheduler = createFrameScheduler();
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback), cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({conversationId:'c',targetId:'u2',targetIndex:1});
  let top = 0, target = 200;
  controller.animate(session, {duration:280, settleFrames:3,
    readStart:()=>top, readTarget:()=>target, write:value=>{ top=value; }});
  for (let time = 0; time <= 280; time += 40) scheduler.step(time);
  target = 12000;
  const before = top;
  scheduler.step(320);
  assert.equal(top, before, 'a transient estimate must not snap the viewport');
  scheduler.step(360);
  assert.ok(top > before && top < target);
  scheduler.step(400);
  assert.equal(top, target);
  for (const time of [440,480,520]) scheduler.step(time);
  assert.equal(session.state, 'completed');
});

run('zero-duration jumps write the full measured distance and verify later layout changes', () => {
  const scheduler = createFrameScheduler();
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback), cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({conversationId:'c',targetId:'u2',targetIndex:1,instant:true});
  let top = 0, target = 8000;
  controller.animate(session, {duration:0,settleFrames:3,
    readStart:()=>top, readTarget:()=>target, write:value=>{ top=value; }});
  scheduler.step(0);
  assert.equal(top, 8000, 'arrival takes one write even when the jump spans many screens');
  assert.equal(session.state, 'animating', 'stable alignment still needs confirmation');
  target = 6200;
  scheduler.step(16);
  scheduler.step(32);
  assert.equal(top, 6200, 'a persistent layout change is corrected in one write');
  for (const time of [48,64,80]) scheduler.step(time);
  assert.equal(session.state, 'completed');
});

run('unreachable geometry fails within the settling deadline instead of reporting success', () => {
  const scheduler = createFrameScheduler();
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback), cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({conversationId:'c',targetId:'u2',targetIndex:1});
  controller.animate(session, {duration:0, settleFrames:3, settleTimeoutMs:100,
    readStart:()=>0, readTarget:()=>100, write:()=>{}});
  scheduler.step(0);
  scheduler.step(100);
  assert.equal(session.state, 'failed');
  assert.equal(session.reason, 'animation-layout-unstable');
  assert.equal(scheduler.size(), 0);
});

run('manual cancellation during the remount grace period removes all future writes', () => {
  const scheduler = createFrameScheduler();
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback), cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({conversationId:'c',targetId:'u2',targetIndex:1});
  const writes = [];
  controller.animate(session, {duration:600, missingTargetGraceMs:120,
    readStart:()=>500, readTarget:()=>100, isValid:()=>false, write:value=>writes.push(value)});
  scheduler.step(0);
  scheduler.step(60);
  assert.equal(session.state, 'animating');
  controller.cancel(session, 'manual-input');
  scheduler.step(200);
  assert.deepEqual(writes, []);
  assert.equal(scheduler.size(), 0);
});

run('animation follows the remaining viewport distance after the scroll coordinate origin shifts', () => {
  const scheduler = createFrameScheduler();
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback), cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({conversationId:'c',targetId:'u2',targetIndex:1});
  let position = 1000;
  let target = 0;
  controller.animate(session, {duration:600, readStart:()=>position, readTarget:()=>target,
    write:value=>{position=value;}});
  scheduler.step(0);
  scheduler.step(300);
  assert.equal(position, 500);
  // Placeholder resizing shifts both absolute coordinates but leaves the
  // target's viewport-relative distance unchanged at -500 px.
  position += 4000;
  target += 4000;
  scheduler.step(450);
  assert.ok(position >= target && position <= 4500, `origin change must not overshoot: ${position}`);
  assert.equal(position, 4125);
  scheduler.step(600);
  assert.equal(position, target);
});

run('materialization hands off elapsed easing progress without restarting the animation', () => {
  const scheduler = createFrameScheduler();
  const controller = new NavigationSessionController({
    requestFrame: callback => scheduler.request(callback), cancelFrame: id => scheduler.cancel(id)
  });
  const { session } = controller.start({conversationId:'c',targetId:'u2',targetIndex:1});
  let position = 500;
  controller.animate(session, {duration:600, elapsedMs:300,
    readStart:()=>position, readTarget:()=>0, write:value=>{position=value;}});
  scheduler.step(0);
  assert.equal(position, 500, 'handoff retains the current viewport');
  scheduler.step(150);
  assert.equal(position, 125, 'the second half continues the same easing curve');
  scheduler.step(300);
  assert.equal(position, 0);
  assert.equal(session.state, 'completed', 'only the remaining 300 ms is needed');
});
