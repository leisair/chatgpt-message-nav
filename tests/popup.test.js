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

function boot(initial = {}) {
  const state = structuredClone(initial);
  const controls = new Map([...html.matchAll(/<input\b[^>]*\bid="([^"]+)"/g)].map(match => [match[1], {
    checked: false, disabled: false, listeners: {},
    addEventListener(type, callback) { this.listeners[type] = callback; }
  }]));
  const classes = new Set(['boot']);
  const listeners = {};
  vm.runInNewContext(source, {
    document: {
      querySelector: selector => controls.get(selector.slice(1)),
      addEventListener: (type, callback) => { listeners[type] = callback; },
      body: { classList: {
        toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
        remove: name => classes.delete(name)
      } }
    },
    chrome: { storage: { local: {
      get: (defaults, callback) => callback({ ...defaults, ...structuredClone(state) }),
      set: values => Object.assign(state, structuredClone(values))
    } } },
    requestAnimationFrame: callback => callback()
  });
  listeners.DOMContentLoaded();
  const change = (id, checked) => {
    const control = controls.get(id);
    assert.ok(control, `${id} exists in the actual popup HTML`);
    control.checked = checked;
    control.listeners.change();
  };
  return { state, controls, classes, change };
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
