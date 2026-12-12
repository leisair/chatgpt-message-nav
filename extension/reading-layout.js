(() => {
  const root = document.documentElement;
  const layout = globalThis.ChatNavLayout;
  let saved, previewPort;
  const properties = ['--ct-column', '--ct-composer-column', '--ct-font-scale', '--ct-line-height', '--ct-paragraph-gap'];

  function apply(values) {
    if (!values) {
      if (!root.classList.contains('ct-reading-layout')) return;
      root.classList.remove('ct-reading-layout', 'ct-scaled-prose');
      for (const key of properties) root.style.removeProperty(key);
      return;
    }
    root.style.setProperty('--ct-column', values.widthPercent + '%');
    root.style.setProperty('--ct-composer-column', values.composerWidthPercent + '%');
    root.style.setProperty('--ct-font-scale', values.fontSizePercent / 100);
    root.style.setProperty('--ct-line-height', values.lineHeightPercent / 100);
    root.style.setProperty('--ct-paragraph-gap', values.paragraphSpacingPx + 'px');
    root.classList.toggle('ct-scaled-prose', values.fontSizePercent !== 100);
    root.classList.add('ct-reading-layout');
  }

  layout.observe(({ active, enabled, values }) => {
    saved = active && enabled ? values : null;
    if (!saved) previewPort = null;
    if (!previewPort) apply(saved);
  });

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== layout.portName) return;
    port.onMessage.addListener(values => {
      if (!saved) return;
      previewPort = port;
      apply(layout.normalize(values));
    });
    port.onDisconnect.addListener(() => {
      if (previewPort !== port) return;
      previewPort = null;
      apply(saved);
    });
  });
})();
