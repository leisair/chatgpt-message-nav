(() => {
  const defaults = { axisStyle: 'nodes', axisDraggable: false, axisPosition: null,
    returnReading: false, pinDirectory: false, jumpMotion: 'smooth' };
  function observe(listener) {
    const store = globalThis.chrome?.storage;
    if (!store?.local) { listener({ ...defaults }); return () => {}; }
    let active = true;
    const current = { ...defaults };
    const touched = new Set();
    const change = (changes, area) => {
      if (area !== 'local') return;
      let dirty = false;
      for (const key of Object.keys(defaults)) {
        if (!changes[key]) continue;
        touched.add(key); dirty = true;
        current[key] = changes[key].newValue ?? defaults[key];
      }
      if (dirty) listener({ ...current });
    };
    store.onChanged.addListener(change);
    store.local.get(defaults, values => {
      if (!active || !values) return;
      for (const key of Object.keys(defaults)) if (!touched.has(key)) current[key] = values[key];
      listener({ ...current });
    });
    return () => { active = false; store.onChanged.removeListener(change); };
  }
  globalThis.ChatNavPreferences = { defaults, observe };
})();
