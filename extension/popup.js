(() => {
  const q = selector => document.querySelector(selector);
  document.addEventListener('DOMContentLoaded', () => {
    const globalToggle = q('#globalToggle');
    const providerToggle = q('#provider-chatgpt-toggle');
    const highlighterToggle = q('#feature-highlighter-toggle');
    if (!globalToggle || !providerToggle || !highlighterToggle) return;
    const applyGlobal = enabled => {
      globalToggle.checked = !!enabled;
      document.body.classList.toggle('global-off', !enabled);
      providerToggle.disabled = !enabled;
      highlighterToggle.disabled = !enabled;
    };
    try {
      chrome.storage.local.get({ timelineActive: true, timelineProviders: {}, highlighterActive: true }, res => {
        applyGlobal(!!res.timelineActive);
        const value = res.timelineProviders?.chatgpt;
        providerToggle.checked = typeof value === 'boolean' ? value : true;
        highlighterToggle.checked = typeof res.highlighterActive === 'boolean' ? res.highlighterActive : true;
        requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('boot')));
      });
    } catch {}
    globalToggle.addEventListener('change', () => {
      const enabled = !!globalToggle.checked;
      try { chrome.storage.local.set({ timelineActive: enabled }); } catch {}
      applyGlobal(enabled);
    });
    providerToggle.addEventListener('change', () => {
      const enabled = !!providerToggle.checked;
      try {
        chrome.storage.local.get({ timelineProviders: {} }, res => {
          const map = { ...(res.timelineProviders || {}), chatgpt: enabled };
          chrome.storage.local.set({ timelineProviders: map });
        });
      } catch {}
    });
    highlighterToggle.addEventListener('change', () => {
      try { chrome.storage.local.set({ highlighterActive: !!highlighterToggle.checked }); } catch {}
    });
  });
})();
