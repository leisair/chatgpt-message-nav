(() => {
  const defaults = { axisStyle: 'nodes', axisDraggable: false, axisPosition: null,
    returnReading: false, jumpMotion: 'smooth' };
  function observe(listener, initial = defaults) {
    const store = globalThis.chrome?.storage;
    if (!store?.local) { listener({ ...initial }); return () => {}; }
    let active = true, hydrated = false;
    const current = { ...initial };
    const touched = new Set();
    const change = (changes, area) => {
      if (area !== 'local') return;
      let dirty = false;
      for (const key of Object.keys(initial)) {
        if (!changes[key]) continue;
        touched.add(key); dirty = true;
        current[key] = changes[key].newValue ?? initial[key];
      }
      if (dirty && hydrated) listener({ ...current });
    };
    store.onChanged.addListener(change);
    store.local.get(initial, values => {
      if (!active) return;
      for (const key of Object.keys(initial)) {
        if (!touched.has(key)) current[key] = values?.[key] ?? initial[key];
      }
      hydrated = true;
      listener({ ...current });
    });
    return () => { active = false; store.onChanged.removeListener(change); };
  }
  globalThis.ChatNavPreferences = { defaults, observe };
})();
