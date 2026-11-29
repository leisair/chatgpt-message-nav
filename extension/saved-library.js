(() => {
  const storageKey = 'chatgptSavedLibraryV1';
  const colors = ['yellow', 'green', 'blue', 'red'];
  const empty = () => ({ items: [], removed: [] });
  const key = item => JSON.stringify([item.conversationId, item.kind, item.id]);
  const identity = ({ conversationId, kind, id }) => ({ conversationId, kind, id });
  const validId = value => typeof value === 'string' && /^[\w:.-]{1,256}$/.test(value);
  function conversationUrl(value, cid) {
    try {
      const url = new URL(value);
      if (!['https://chatgpt.com', 'https://chat.openai.com'].includes(url.origin)
        || url.username || url.password || !validId(cid)
        || !url.pathname.replace(/\/$/, '').endsWith('/c/' + cid)) return null;
      return url.origin + url.pathname.replace(/\/$/, '');
    } catch { return null; }
  }
  function normalize(item) {
    const invalid = () => { throw new Error('收藏数据格式无效'); };
    if (!item || !validId(item.id) || !validId(item.conversationId) || !validId(item.turnId)
      || !['star', 'highlight'].includes(item.kind) || typeof item.title !== 'string'
      || typeof item.text !== 'string' || !Number.isSafeInteger(item.createdAt) || item.createdAt < 0) invalid();
    const url = conversationUrl(item.url, item.conversationId);
    if (!url) invalid();
    const base = { ...identity(item), url, title: item.title, turnId: item.turnId, text: item.text, createdAt: item.createdAt };
    if (item.kind === 'star') {
      if (item.id !== item.turnId) invalid();
      return base;
    }
    if (!item.text || !colors.includes(item.color) || typeof item.prefix !== 'string' || typeof item.suffix !== 'string'
      || !Number.isSafeInteger(item.startOffset) || !Number.isSafeInteger(item.endOffset)
      || item.startOffset < 0 || item.endOffset <= item.startOffset
      || (item.ownerTurnId && !validId(item.ownerTurnId))) invalid();
    return { ...base, color: item.color, prefix: item.prefix, suffix: item.suffix, startOffset: item.startOffset,
      endOffset: item.endOffset, ownerTurnId: item.ownerTurnId || '' };
  }
  function mutate(state, puts, deletes, importing = false) {
    const entries = puts.map(normalize);
    const items = new Map(state.items.map(item => [key(item), item]));
    const removed = new Map(state.removed.map(item => [key(item), item]));
    for (const item of deletes) {
      const k = key(item);
      if (!items.delete(k)) continue;
      removed.set(k, identity(item));
    }
    let skipped = 0;
    for (const item of entries) {
      const k = key(item);
      if (importing && items.has(k)) { skipped++; continue; }
      removed.delete(k);
      items.set(k, item);
    }
    return { state: { items: [...items.values()], removed: [...removed.values()] }, added: entries.length - skipped, skipped };
  }
  function backup(items) { return { format: 'chatgpt-message-nav', version: 1, items }; }
  function unpack(data) {
    if (data?.format !== 'chatgpt-message-nav' || data.version !== 1 || !Array.isArray(data.items)) {
      throw new Error('无法识别这份收藏备份或其版本');
    }
    return data.items.map(normalize);
  }
  function markdown(items) {
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.url)) groups.set(item.url, []);
      groups.get(item.url).push(item);
    }
    const lines = ['# 对话收藏'];
    for (const [url, group] of groups) {
      lines.push('', '## ' + (group[0].title || '未命名对话'), '', url);
      for (const item of group) lines.push('', item.kind === 'star' ? '★ 星标' : '高亮', '', item.text.replace(/^/gm, '> '));
    }
    return lines.join('\n') + '\n';
  }
  async function request(action, payload = {}) {
    const result = await chrome.runtime.sendMessage({ channel: 'chat-nav-library', action, ...payload });
    if (!result?.ok) throw new Error(result?.error || '无法读取或保存收藏');
    return result;
  }
  function subscribe(listener) {
    const changes = globalThis.chrome?.storage?.onChanged;
    if (!changes || !globalThis.chrome?.runtime?.sendMessage) return () => {};
    let revision = 0;
    const changed = (delta, area) => {
      if (area === 'local' && delta[storageKey]) {
        revision++;
        listener(delta[storageKey].newValue || empty());
      }
    };
    changes.addListener(changed);
    chrome.storage.local.get(storageKey).then(result => {
      if (!revision) listener(result[storageKey] || empty());
    }).catch(() => {});
    return () => { revision++; changes.removeListener(changed); };
  }
  const api = { storageKey, empty, key, identity, normalize, mutate, backup, unpack, markdown, request, subscribe, conversationUrl };
  globalThis.ChatNavLibrary = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
