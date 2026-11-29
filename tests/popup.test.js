const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json')));
const provider = manifest.content_scripts[0].matches[0].includes('chatgpt') ? 'chatgpt' : 'grok';
const hasHighlighter = provider === 'chatgpt';
const source = fs.readFileSync(path.join(root, 'extension/popup.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'extension/popup.html'), 'utf8');

function boot(initial = {}, options = {}) {
  const state = structuredClone(initial);
  const controls = new Map([...html.matchAll(/<input\b[^>]*\bid="([^"]+)"/g)].map(match => [match[1], {
    checked: false, disabled: true, listeners: {},
    addEventListener(type, callback) { this.listeners[type] = callback; }
  }]));
  const classes = new Set(['boot']);
  const listeners = {};
  const pendingReads = [];
  const pendingWrites = [];
  let readCount = 0;
  vm.runInNewContext(source, {
    document: {
      querySelector: selector => controls.get(selector.slice(1)),
      addEventListener: (type, callback) => { listeners[type] = callback; },
      body: { classList: {
        add: name => classes.add(name),
        toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
        remove: name => classes.delete(name)
      } }
    },
    chrome: { runtime: { lastError: options.error ? { message: 'unavailable' } : undefined }, storage: { local: {
      get: (defaults, callback) => {
        readCount++;
        const deliver = () => callback({ ...defaults, ...structuredClone(state) });
        if (options.deferReads) pendingReads.push(deliver); else deliver();
      },
      set: values => {
        const copy = structuredClone(values);
        const persist = () => Object.assign(state, copy);
        if (options.deferWrites) pendingWrites.push(persist); else persist();
      }
    } } },
    requestAnimationFrame: () => { throw new Error('Popup hydration must not wait for animation frames'); }
  });
  const change = (id, checked) => {
    const control = controls.get(id);
    assert.ok(control, `${id} exists in the actual popup HTML`);
    control.checked = checked;
    control.listeners.change();
  };
  return { state, controls, classes, change, listeners,
    get readCount() { return readCount; },
    flushReads: () => pendingReads.splice(0).forEach(callback => callback()),
    flushWrites: () => pendingWrites.splice(0).forEach(callback => callback()) };
}

const defaults = boot();
assert.equal(defaults.controls.get('globalToggle').checked, true);
assert.equal(defaults.controls.has(`provider-${provider}-toggle`), false);
assert.equal(defaults.classes.has('boot'), false);
if (hasHighlighter) assert.equal(defaults.controls.get('feature-highlighter-toggle').checked, true);

for (const global of [true, false]) {
  for (const site of [true, false]) {
    const stored = boot({ timelineActive: global, timelineProviders: { [provider]: site, retired: false }, highlighterActive: false });
    assert.equal(stored.controls.get('globalToggle').checked, global && site, 'single switch reflects legacy effective state');
    assert.equal(stored.classes.has('global-off'), !(global && site));
    if (hasHighlighter) {
      assert.equal(stored.controls.get('feature-highlighter-toggle').checked, false);
      assert.equal(stored.controls.get('feature-highlighter-toggle').disabled, !(global && site));
    }
    stored.change('globalToggle', true);
    assert.equal(stored.state.timelineActive, true);
    assert.equal(stored.state.timelineProviders[provider], true, 'single switch enables a legacy disabled site');
    assert.equal(stored.state.timelineProviders.retired, false);
    assert.equal(stored.classes.has('global-off'), false);
    if (hasHighlighter) {
      assert.equal(stored.controls.get('feature-highlighter-toggle').disabled, false);
      assert.equal(stored.controls.get('feature-highlighter-toggle').checked, false);
      stored.change('feature-highlighter-toggle', true);
      assert.equal(stored.state.highlighterActive, true);
    }
    stored.change('globalToggle', false);
    assert.equal(stored.state.timelineActive, false);
    assert.equal(stored.state.timelineProviders[provider], false);
    assert.equal(stored.state.timelineProviders.retired, false);
    assert.equal(stored.classes.has('global-off'), true);
    if (hasHighlighter) {
      assert.equal(stored.state.highlighterActive, true, 'master off preserves highlight preference');
      assert.equal(stored.controls.get('feature-highlighter-toggle').disabled, true);
    }
  }
}
console.log(`ok - ${provider} single popup switch preserves and controls all legacy enable states`);

const delayed = boot({ timelineActive: false, timelineProviders: { [provider]: false, retired: false }, highlighterActive: false }, { deferReads: true, deferWrites: true });
assert.equal(delayed.controls.get('globalToggle').disabled, true);
assert.equal(delayed.classes.has('boot'), true);
delayed.flushReads();
assert.equal(delayed.controls.get('globalToggle').disabled, false);
assert.equal(delayed.controls.get('globalToggle').checked, false);
assert.equal(delayed.classes.has('boot'), false, 'hydration completes before any animation-frame callback');
assert.equal(delayed.classes.has('interactive'), false, 'restored settings do not animate');
delayed.listeners.pointerdown();
assert.equal(delayed.classes.has('interactive'), true);
for (const enabled of [true, false, true]) {
  delayed.change('globalToggle', enabled);
  assert.equal(delayed.classes.has('global-off'), !enabled, 'visual feedback does not wait for storage');
  if (hasHighlighter) assert.equal(delayed.controls.get('feature-highlighter-toggle').disabled, !enabled);
}
assert.equal(delayed.readCount, 1, 'rapid clicks do not issue more storage reads');
delayed.flushWrites();
assert.equal(delayed.state.timelineActive, true);
assert.equal(delayed.state.timelineProviders[provider], true);
assert.equal(delayed.state.timelineProviders.retired, false);
const failed = boot({}, { error: true });
assert.equal(failed.classes.has('boot'), false, 'storage failure does not leave an invisible loading control');
assert.equal(failed.controls.get('globalToggle').disabled, true);
assert.ok(failed.controls.get('globalToggle').title);
console.log(`ok - ${provider} delayed startup, first-interaction animation and rapid toggles remain responsive`);
