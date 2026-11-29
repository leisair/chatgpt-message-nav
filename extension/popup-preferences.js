(() => {
  const style = document.getElementById('nav-options');
  const reading = document.getElementById('reading-options');
  const reset = document.getElementById('reset-axis');
  ChatNavPreferences.observe(prefs => {
    for (const input of style.querySelectorAll('[name="axisStyle"]')) input.checked = input.value === prefs.axisStyle;
    for (const control of reading.querySelectorAll('[data-pref]')) {
      if (control.type === 'checkbox') control.checked = prefs[control.dataset.pref];
      else control.value = prefs[control.dataset.pref];
    }
    reset.disabled = !prefs.axisPosition;
  });
  style.addEventListener('change', event => {
    if (event.target.name === 'axisStyle') chrome.storage.local.set({ axisStyle: event.target.value });
  });
  reading.addEventListener('change', event => {
    const control = event.target;
    if (control.dataset.pref) chrome.storage.local.set({ [control.dataset.pref]: control.type === 'checkbox' ? control.checked : control.value });
  });
  reset.addEventListener('click', () => chrome.storage.local.remove('axisPosition'));
})();
