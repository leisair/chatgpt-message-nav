importScripts('saved-library.js');
const library = globalThis.ChatNavLibrary;
let writes = Promise.resolve();
async function loadLibrary() {
  const data = await chrome.storage.local.get(library.storageKey);
  return data[library.storageKey] || library.empty();
}
function update(message) {
  const transaction = writes.then(async () => {
    const current = await loadLibrary();
    const importing = message.action === 'import';
    const puts = importing ? library.unpack(message.data) : (message.puts || []);
    const result = library.mutate(current, puts, message.deletes || [], importing);
    await chrome.storage.local.set({ [library.storageKey]: result.state });
    return { added: result.added, skipped: result.skipped };
  });
  writes = transaction.catch(() => {});
  return transaction;
}
async function openItem(key) {
  const state = await loadLibrary();
  const item = state.items.find(record => library.key(record) === key);
  if (!item) throw new Error('这条收藏已移除');
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (current?.id != null) {
    let response;
    try { response = await chrome.tabs.sendMessage(current.id, { type: 'ct-locate-item', item }); } catch {}
    if (response?.accepted) return {};
  }
  const tab = await chrome.tabs.create({ url: 'about:blank' });
  await chrome.storage.session.set({ ['ct-locate:' + tab.id]: item });
  await chrome.tabs.update(tab.id, { url: item.url });
  return {};
}
async function command(message, sender) {
  if (message.action === 'mutate' || message.action === 'import') return update(message);
  if (message.action === 'open') return openItem(message.key);
  if (message.action === 'pending' && sender.tab) {
    const k = 'ct-locate:' + sender.tab.id;
    const result = await chrome.storage.session.get(k);
    const item = result[k];
    if (item && library.conversationUrl(sender.url, item.conversationId)) {
      await chrome.storage.session.remove(k);
      return { item };
    }
    return {};
  }
  throw new Error('无法执行此操作');
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.channel !== 'chat-nav-library') return;
  command(message, sender).then(result => reply({ ok: true, ...result }),
    error => reply({ ok: false, error: error.message }));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => { chrome.storage.session.remove('ct-locate:' + tabId); });
