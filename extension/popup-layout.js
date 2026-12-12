(() => {
  const layout = globalThis.ChatNavLayout;
  const toggle = document.getElementById('layout-toggle');
  const expand = document.getElementById('layout-expand');
  const controls = document.getElementById('layout-controls');
  const resetAll = document.getElementById('layout-reset');
  const rows = new Map();
  let saved = layout.normalize(), drag = null;

  function render(values) {
    let changed = false;
    for (const [key, { range, number, reset }] of rows) {
      range.value = values[key];
      range.style.setProperty('--progress', 100 * (range.valueAsNumber - range.min) / (range.max - range.min) + '%');
      number.value = values[key];
      reset.disabled = values[key] === layout.fields[key].initial;
      if (!reset.disabled) changed = true;
    }
    resetAll.disabled = !changed;
  }

  function save(values) {
    saved = layout.normalize(values);
    render(saved);
    return chrome.storage.local.set({ readingLayout: saved });
  }

  // The port belongs to this drag. Closing the popup also disconnects it,
  // removing any uncommitted preview from the active tab.
  async function begin(event, key) {
    if (event.button !== 0 || drag) return;
    const hold = drag = { key, pointerId: event.pointerId, draft: saved };
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (drag !== hold || tab?.id == null) return;
      const port = hold.port = chrome.tabs.connect(tab.id, { name: layout.portName });
      port.onDisconnect.addListener(() => {
        // No content script on non-ChatGPT pages. Saving still works.
        void chrome.runtime.lastError;
        hold.port = null;
      });
      if (hold.draft !== saved) preview(hold);
    } catch { /* Preview is optional outside a supported tab. */ }
  }

  function preview(hold) {
    if (hold.frame || !hold.port) return;
    hold.frame = requestAnimationFrame(() => {
      hold.frame = null;
      hold.port?.postMessage(hold.draft);
    });
  }

  async function finish(commit) {
    if (!drag) return;
    const hold = drag;
    drag = null;
    cancelAnimationFrame(hold.frame);
    try {
      if (commit && hold.draft[hold.key] !== saved[hold.key]) {
        await save({ ...saved, [hold.key]: hold.draft[hold.key] });
      } else render(saved);
    } finally {
      hold.port?.disconnect();
    }
  }
  window.addEventListener('pointerup', e => {
    if (drag?.pointerId === e.pointerId) finish(true);
  }, true);
  window.addEventListener('pointercancel', e => {
    if (drag?.pointerId === e.pointerId) finish(false);
  }, true);
  window.addEventListener('blur', () => finish(false));
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') finish(false);
  });

  for (const [key, field] of Object.entries(layout.fields)) {
    const row = document.createElement('div');
    row.className = 'layout-field';
    const label = document.createElement('label');
    label.textContent = field.label;
    const number = document.createElement('input');
    number.id = label.htmlFor = 'layout-' + key;
    const unit = document.createElement('span');
    unit.textContent = field.unit;
    const range = document.createElement('input');
    number.type = 'number';
    range.type = 'range';
    for (const input of [number, range]) {
      input.min = field.min;
      input.max = field.max;
      input.step = 1;
      input.setAttribute('aria-label', field.label + '（' + field.unit + '）');
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = '↺';
    reset.title = '重置' + field.label + '为 ' + field.initial + field.unit;
    reset.setAttribute('aria-label', reset.title);
    reset.addEventListener('click', () => save({ ...saved, [key]: field.initial }));
    number.addEventListener('keydown', e => {
      if (e.key === 'Enter') number.blur();
    });
    number.addEventListener('blur', () => {
      const value = number.valueAsNumber;
      if (!Number.isFinite(value)) number.value = saved[key];
      else if (value !== saved[key]) save({ ...saved, [key]: value });
    });
    range.addEventListener('pointerdown', e => begin(e, key));
    range.addEventListener('input', () => {
      const values = { ...saved, [key]: range.valueAsNumber };
      if (!drag) return save(values); // Keyboard step.
      drag.draft = values;
      render(values);
      preview(drag);
    });
    row.append(label, number, unit, reset, range);
    controls.insertBefore(row, resetAll);
    rows.set(key, { range, number, reset });
  }

  resetAll.addEventListener('click', () => save());
  toggle.addEventListener('change', () => {
    const enabled = toggle.checked;
    chrome.storage.local.set({ readingLayoutEnabled: enabled, readingLayoutCollapsed: !enabled });
    if (!enabled) chrome.storage.local.remove('readingLayout');
  });
  expand.addEventListener('click', () => {
    chrome.storage.local.set({ readingLayoutCollapsed: !controls.hidden });
  });

  layout.observe(({ active, enabled, collapsed, values }) => {
    const opening = controls.hidden && active && enabled && !collapsed;
    toggle.checked = enabled;
    toggle.disabled = !active;
    expand.disabled = !active || !enabled;
    controls.hidden = !active || !enabled || collapsed;
    expand.setAttribute('aria-expanded', String(!controls.hidden));
    saved = values;
    if (controls.hidden) finish(false);
    if (!drag) render(values);
    if (opening && document.body.classList.contains('interactive')) {
      const view = document.getElementById('settings-view');
      view.scrollTop = view.scrollHeight;
    }
  });
})();
