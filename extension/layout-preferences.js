(() => {
  const fields = {
    widthPercent: { label: '聊天正文宽度', min: 30, max: 100, initial: 70, unit: '%' },
    composerWidthPercent: { label: '输入框宽度', min: 30, max: 100, initial: 70, unit: '%' },
    fontSizePercent: { label: '正文字号', min: 80, max: 150, initial: 100, unit: '%' },
    lineHeightPercent: { label: '行高', min: 120, max: 220, initial: 160, unit: '%' },
    paragraphSpacingPx: { label: '段落间距', min: 0, max: 24, initial: 16, unit: 'px' }
  };
  function normalize(values) {
    const result = {};
    for (const [key, field] of Object.entries(fields)) {
      // Existing installations used widthPercent for both columns.
      const value = key === 'composerWidthPercent' && values?.[key] === undefined
        ? values?.widthPercent : values?.[key];
      result[key] = Number.isFinite(value)
        ? Math.max(field.min, Math.min(field.max, Math.round(value))) : field.initial;
    }
    return result;
  }
  function observe(listener) {
    return ChatNavPreferences.observe(state => listener({
      active: state.timelineActive && state.timelineProviders?.chatgpt !== false,
      enabled: state.readingLayoutEnabled === true,
      collapsed: state.readingLayoutCollapsed !== false,
      values: normalize(state.readingLayout)
    }), {
      timelineActive: true, timelineProviders: {}, readingLayoutEnabled: false,
      readingLayoutCollapsed: true, readingLayout: null
    });
  }
  globalThis.ChatNavLayout = { fields, normalize, observe, portName: 'ct-reading-layout-preview' };
})();
