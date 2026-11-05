(() => {
  const q = selector => document.querySelector(selector);
  document.addEventListener('DOMContentLoaded', () => {
    const globalToggle = q('#globalToggle');
    const highlighterToggle = q('#feature-highlighter-toggle');
    if (!globalToggle || !highlighterToggle) return;
    const applyGlobal = enabled => {
      globalToggle.checked = !!enabled;
      document.body.classList.toggle('global-off', !enabled);
      highlighterToggle.disabled = !enabled;
    };
    try {
      chrome.storage.local.get({ timelineActive: true, timelineProviders: {}, highlighterActive: true }, res => {
        const value = res.timelineProviders?.chatgpt;
        applyGlobal(!!res.timelineActive && value !== false);
        highlighterToggle.checked = typeof res.highlighterActive === 'boolean' ? res.highlighterActive : true;
        requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('boot')));
      });
    } catch {}
    globalToggle.addEventListener('change', () => {
      const enabled = !!globalToggle.checked;
      try {
        chrome.storage.local.get({ timelineProviders: {} }, res => {
          // Preserve legacy keys while making this the only enable switch.
          const map = { ...(res.timelineProviders || {}), chatgpt: enabled };
          chrome.storage.local.set({ timelineActive: enabled, timelineProviders: map });
          applyGlobal(enabled);
        });
      } catch {}
    });
    highlighterToggle.addEventListener('change', () => {
      try { chrome.storage.local.set({ highlighterActive: !!highlighterToggle.checked }); } catch {}
    });
  });
})();
