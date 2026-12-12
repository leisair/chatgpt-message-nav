(() => {
  const lib = globalThis.ChatNavLibrary;
  const el = id => document.getElementById(id);
  const list = el('library-list'), search = el('library-search');
  const filters = { all: '全部', star: '星标', highlight: '高亮' };
  let filter = 'all', items = [], unsubscribe;
  const status = message => { el('library-status').textContent = message; };
  function button(label, click) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.addEventListener('click', () => Promise.resolve().then(click).catch(error => status(error.message)));
    return node;
  }
  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    const selected = items.filter(item => (filter === 'all' || item.kind === filter)
      && (item.text + '\n' + item.title).toLocaleLowerCase().includes(query));
    for (const tab of el('library-filters').children) {
      const kind = tab.dataset.kind;
      tab.textContent = filters[kind] + ' ' + (kind === 'all' ? items.length : items.filter(i => i.kind === kind).length);
      tab.setAttribute('aria-pressed', String(filter === kind));
    }
    const rows = document.createDocumentFragment();
    for (const item of selected) {
      const row = document.createElement('article');
      const open = button('', async () => { await lib.request('open', { key: lib.key(item) }); window.close(); });
      open.className = 'entry';
      const excerpt = document.createElement('strong'), meta = document.createElement('small');
      excerpt.textContent = item.text || '未命名问题';
      meta.textContent = [filters[item.kind], item.title || '未命名对话', new Date(item.createdAt).toLocaleDateString()].join(' · ');
      open.append(excerpt, meta);
      const remove = button('移除', () => lib.request('mutate', { deletes: [lib.identity(item)] }));
      remove.setAttribute('aria-label', item.kind === 'star' ? '取消星标' : '移除高亮');
      row.append(open, remove);
      rows.append(row);
    }
    if (!selected.length) {
      const empty = document.createElement('p');
      empty.textContent = query ? '没有找到匹配的收藏' : '这里还没有收藏';
      rows.append(empty);
    }
    list.replaceChildren(rows);
    const bytes = new Blob([JSON.stringify(items)]).size;
    el('library-size').textContent = items.length + ' 条 · 约 ' + (bytes / 1024).toFixed(1) + ' KB';
  }
  for (const kind of Object.keys(filters)) {
    const tab = button('', () => { filter = kind; render(); });
    tab.dataset.kind = kind;
    el('library-filters').append(tab);
  }
  el('library-open').addEventListener('click', () => {
    if (!el('library-view').hidden) return;
    el('settings-view').hidden = true;
    el('library-view').hidden = false;
    el('library-open').setAttribute('aria-pressed', 'true');
    el('library-back').setAttribute('aria-pressed', 'false');
    unsubscribe = lib.subscribe(state => { items = [...state.items].sort((a,b) => b.createdAt - a.createdAt); render(); });
    render(); search.focus();
  });
  el('library-back').addEventListener('click', () => {
    if (el('library-view').hidden) return;
    unsubscribe?.();
    el('library-view').hidden = true;
    el('settings-view').hidden = false;
    el('library-open').setAttribute('aria-pressed', 'false');
    el('library-back').setAttribute('aria-pressed', 'true');
  });
  search.addEventListener('input', render);
  for (const action of document.querySelectorAll('[data-export]')) action.addEventListener('click', () => {
    const json = action.dataset.export === 'json';
    const data = json ? JSON.stringify(lib.backup(items), null, 2) : lib.markdown(items);
    const url = URL.createObjectURL(new Blob([data], { type: json ? 'application/json' : 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ChatGPT-收藏-' + new Date().toISOString().slice(0, 10) + (json ? '.json' : '.md');
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  el('library-import').addEventListener('click', () => el('library-file').click());
  el('library-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const result = await lib.request('import', { data: JSON.parse(await file.text()) });
      status('已新增 ' + result.added + ' 条，跳过 ' + result.skipped + ' 条');
    } catch (error) { status('导入失败：' + error.message); }
    event.target.value = '';
  });
})();
