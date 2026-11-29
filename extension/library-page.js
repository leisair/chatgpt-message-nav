(() => {
  const lib = globalThis.ChatNavLibrary;
  const cid = () => location.pathname.match(/\/c\/([\w-]+)\/?$/)?.[1];
  function notice(message) {
    let box = document.querySelector('#ct-library-notice');
    if (!box) {
      box = document.createElement('div');
      box.id = 'ct-library-notice';
      box.className = 'ct-highlighter-ui';
      box.setAttribute('role', 'status');
      document.body.append(box);
    }
    box.textContent = message;
    clearTimeout(notice.timer);
    notice.timer = setTimeout(() => box.remove(), 4500);
  }
  const available = () => !!globalThis.chrome?.runtime?.sendMessage;
  function metadata() {
    return { conversationId: cid(), url: location.origin + location.pathname.replace(/\/$/, ''),
      title: document.title.replace(/\s*[-|·]\s*ChatGPT$/, '').trim() };
  }
  function write(puts, deletes) {
    if (available() && (puts.length || deletes.length)) lib.request('mutate', { puts, deletes }).catch(error => notice(error.message));
  }
  function highlighterRecord(item) {
    const { id, conversationId, turnId, prefix, suffix, startOffset, endOffset, color, createdAt } = item;
    return { id, conversationId, turnId, exact: item.text, prefix, suffix, startOffset, endOffset, color, createdAt };
  }
  function publishHighlights(before, after, manager) {
    const previous = new Map(before.map(record => [record.id, record]));
    const puts = [];
    for (const record of after) {
      const old = previous.get(record.id);
      previous.delete(record.id);
      if (old && JSON.stringify(record) === JSON.stringify(old)) continue;
      const ownerTurnId = manager.getTurnById(record.turnId)?.closest('[data-turn-key]')?.dataset.turnKey || '';
      puts.push({ ...record, ...metadata(), kind: 'highlight', text: record.exact, ownerTurnId });
    }
    write(puts, [...previous.values()].map(record => ({ ...lib.identity(record), kind: 'highlight' })));
  }
  function publishStar(manager, id) {
    const item = { ...metadata(), kind: 'star', id, turnId: id, createdAt: Date.now(),
      text: manager.markerMap.get(id)?.summary || '' };
    write(manager.starred.has(id) ? [item] : [], manager.starred.has(id) ? [] : [lib.identity(item)]);
  }
  function observe(kind, conversationId, apply) {
    return lib.subscribe(state => {
      const matches = entry => entry.kind === kind && entry.conversationId === conversationId;
      apply(state.items.filter(matches), state.removed.filter(matches));
    });
  }
  let attempt;
  async function locate(item) {
    attempt?.abort();
    const controller = new AbortController();
    attempt = controller;
    const { signal } = controller;
    const cancel = () => controller.abort();
    const interrupt = event => {
      if (event.type === 'keydown' && !['Escape','PageUp','PageDown','ArrowUp','ArrowDown','Home','End',' '].includes(event.key)) return;
      cancel();
    };
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) document.addEventListener(event, interrupt, { capture: true, passive: true, signal });
    const active = () => !signal.aborted && cid() === item.conversationId;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    try {
      const settings = available() ? await chrome.storage.local.get({ timelineActive: true, timelineProviders: {}, highlighterActive: true }) : {};
      if (!active()) return;
      const railDisabled = settings.timelineActive === false || settings.timelineProviders?.chatgpt === false;
      if (railDisabled) {
        globalThis.ChatNavPage.beginLookup?.(signal);
      }
      const target = item.kind === 'star' ? item.turnId : item.ownerTurnId;
      const end = performance.now() + 30000;
      let nav;
      if (target) {
        while (active() && performance.now() < end) {
          nav = globalThis.ChatGPTTimelineAPI;
          if (nav?.hasTurn?.(target)) break;
          await wait(80);
        }
        if (!active()) return;
        if (!nav?.hasTurn?.(target)) { notice('当前对话分支中未找到该轮'); return; }
        const success = await nav.locateTurn(target, signal);
        if (!success || !active()) return;
      }
      if (item.kind === 'highlight') {
        const limit = performance.now() + 2800;
        let reply, mark;
        while (active() && performance.now() < limit) {
          reply = document.querySelector('[data-chatgpt-search-message-ids~="' + CSS.escape(item.turnId) + '"][data-chatgpt-search-unit-key$=":assistant"]');
          mark = reply?.querySelector('mark[data-highlight-id="' + CSS.escape(item.id) + '"]');
          if (mark?.isConnected || (reply && (railDisabled || settings.highlighterActive === false))) break;
          await wait(70);
        }
        if (!active()) return;
        nav?.finishDetail?.();
        if (!mark && reply && globalThis.ChatNavPage.flashSavedRange?.(item, reply, nav)) return;
        const node = mark || reply;
        node?.scrollIntoView({ behavior: 'instant', block: 'center' });
        if (mark) {
          mark.classList.add('ct-highlight-flash');
          setTimeout(() => mark.classList.remove('ct-highlight-flash'), 1400);
        } else notice(reply ? '已定位到回复，未找到原标注句' : '未找到原回复，收藏摘录仍保留');
      }
    } catch (error) { if (active()) notice(error.message); }
    finally { cancel(); }
  }
  globalThis.ChatNavPage = { publishStar, publishHighlights, observe, highlighterRecord, locate, notice, metadata };
  if (!available()) return;
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== 'ct-locate-item') return;
    const accepted = !!lib.conversationUrl(location.href, msg.item.conversationId);
    reply({ accepted });
    if (accepted) void locate(msg.item);
  });
  lib.request('pending').then(({ item }) => { if (item) void locate(item); }).catch(() => {});
})();
