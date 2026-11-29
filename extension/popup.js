(() => {
  // The deferred head script runs after parsing, without another DOM-ready hop.
  const globalToggle = document.querySelector('#globalToggle');
  const highlighterToggle = document.querySelector('#feature-highlighter-toggle');
  if (!globalToggle || !highlighterToggle) return;
  let providers = {};
  const applyGlobal = enabled => {
    globalToggle.checked = !!enabled;
    document.body.classList.toggle('global-off', !enabled);
    highlighterToggle.disabled = !enabled;
  };
  const enableTransitions = () => document.body.classList.add('interactive');

  const unavailable = () => {
    document.body.classList.remove('boot');
    globalToggle.title = '无法读取设置，请重新打开菜单';
  };
  try {
    chrome.storage.local.get({ timelineActive: true, timelineProviders: {}, highlighterActive: true }, res => {
      if (chrome.runtime?.lastError || !res) { unavailable(); return; }
      providers = { ...(res.timelineProviders || {}) };
      applyGlobal(!!res.timelineActive && providers.chatgpt !== false);
      highlighterToggle.checked = typeof res.highlighterActive === 'boolean' ? res.highlighterActive : true;
      globalToggle.disabled = false;
      // Initial state is now final. Interaction enables animation, not two RAFs.
      document.body.classList.remove('boot');
      document.addEventListener('pointerdown', enableTransitions, { once: true });
      document.addEventListener('keydown', enableTransitions, { once: true });
    });
  } catch { unavailable(); }

  globalToggle.addEventListener('change', () => {
    const enabled = !!globalToggle.checked;
    applyGlobal(enabled);
    // This popup is the only writer of the provider map in this extension.
    providers = { ...providers, chatgpt: enabled };
    try { chrome.storage.local.set({ timelineActive: enabled, timelineProviders: providers }); } catch {}
  });
  highlighterToggle.addEventListener('change', () => {
    try { chrome.storage.local.set({ highlighterActive: !!highlighterToggle.checked }); } catch {}
  });
})();
