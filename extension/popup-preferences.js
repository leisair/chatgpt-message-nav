(() => {
  const panel = document.getElementById('nav-options');
  const update = prefs => {
    for (const radio of panel.querySelectorAll('[name="axisStyle"]')) radio.checked = radio.value === prefs.axisStyle;
  };
  ChatNavPreferences.observe(update);
  panel.addEventListener('change', event => {
    const input = event.target;
    if (input.name === 'axisStyle') chrome.storage.local.set({ axisStyle: input.value });
  });
})();
