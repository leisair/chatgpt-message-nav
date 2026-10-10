(() => {
  const q = (s, r=document) => r.querySelector(s);
  document.addEventListener('DOMContentLoaded', () => {
    const globalToggle = q('#globalToggle');
    const providerToggle = q('#provider-chatgpt-toggle');
    const geminiToggle = q('#provider-gemini-toggle');
    const grokToggle = q('#provider-grok-toggle');
    const highlighterToggle = q('#feature-highlighter-toggle');
    if (!globalToggle || !providerToggle || !geminiToggle || !grokToggle || !highlighterToggle) return;

    const applyGlobal = (val) => {
      globalToggle.checked = !!val;
      document.body.classList.toggle('global-off', !val);
      providerToggle.disabled = !val;
      geminiToggle.disabled = !val;
      grokToggle.disabled = !val;
      highlighterToggle.disabled = !val;
    };
    const applyProvider = (val) => {
      providerToggle.checked = !!val;
    };
    const applyGemini = (val) => {
      geminiToggle.checked = !!val;
    };
    const applyGrok = (val) => {
      grokToggle.checked = !!val;
    };
    const applyHighlighter = (val) => {
      highlighterToggle.checked = !!val;
    };

    // Read stored state (new keys only)
    try {
      chrome.storage.local.get({ timelineActive: true, timelineProviders: {}, highlighterActive: true }, (res) => {
        const active = !!res.timelineActive;
        const chatgptVal = (res.timelineProviders && typeof res.timelineProviders.chatgpt === 'boolean') ? !!res.timelineProviders.chatgpt : true;
        const geminiVal = (res.timelineProviders && typeof res.timelineProviders.gemini === 'boolean') ? !!res.timelineProviders.gemini : true;
        const grokVal = (res.timelineProviders && typeof res.timelineProviders.grok === 'boolean') ? !!res.timelineProviders.grok : true;
        const highlighterVal = (typeof res.highlighterActive === 'boolean') ? !!res.highlighterActive : true;
        applyGlobal(active);
        applyProvider(chatgptVal);
        applyGemini(geminiVal);
        applyGrok(grokVal);
        applyHighlighter(highlighterVal);
        // Re-enable transitions after initial state is applied and painted
        requestAnimationFrame(() => { requestAnimationFrame(() => { try { document.body.classList.remove('boot'); } catch {} }); });
      });
    } catch {}

    // Write on change
    globalToggle.addEventListener('change', () => {
      const enabled = !!globalToggle.checked;
      try { chrome.storage.local.set({ timelineActive: enabled }); } catch {}
      document.body.classList.toggle('global-off', !enabled);
      providerToggle.disabled = !enabled;
      geminiToggle.disabled = !enabled;
      grokToggle.disabled = !enabled;
      highlighterToggle.disabled = !enabled;
    });

    providerToggle.addEventListener('change', () => {
      const enabled = !!providerToggle.checked;
      try {
        chrome.storage.local.get({ timelineProviders: {} }, (res) => {
          const map = res.timelineProviders || {};
          map.chatgpt = enabled;
          try { chrome.storage.local.set({ timelineProviders: map }); } catch {}
        });
      } catch {}
    });

    geminiToggle.addEventListener('change', () => {
      const enabled = !!geminiToggle.checked;
      try {
        chrome.storage.local.get({ timelineProviders: {} }, (res) => {
          const map = res.timelineProviders || {};
          map.gemini = enabled;
          try { chrome.storage.local.set({ timelineProviders: map }); } catch {}
        });
      } catch {}
    });

    grokToggle.addEventListener('change', () => {
      const enabled = !!grokToggle.checked;
      try {
        chrome.storage.local.get({ timelineProviders: {} }, (res) => {
          const map = res.timelineProviders || {};
          map.grok = enabled;
          try { chrome.storage.local.set({ timelineProviders: map }); } catch {}
        });
      } catch {}
    });

    highlighterToggle.addEventListener('change', () => {
      const enabled = !!highlighterToggle.checked;
      try { chrome.storage.local.set({ highlighterActive: enabled }); } catch {}
    });
  });
})();
