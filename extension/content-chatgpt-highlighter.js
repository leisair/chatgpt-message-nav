(function () {
  const Utils = globalThis.ChatGPTHighlighterUtils;
  if (!Utils) return;

  const COLORS = ['yellow', 'blue', 'green', 'red'];
  const COLOR_LABELS = {
    yellow: '黄色高亮',
    blue: '蓝色高亮',
    green: '绿色高亮',
    red: '红色高亮'
  };
  class ChatGPTHighlighter {
    constructor() {
      this.conversationId = this.extractConversationIdFromPath(location.pathname);
      this.records = [];
      this.ui = { toolbar: null, panel: null, toggle: null, list: null, count: null, copy: null };
      this.pendingSelection = null;
      this.editingId = null;
      this.panelOpen = false;
      this.observer = null;
      this.observerOptions = {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          'data-chatgpt-search-unit-key',
          'data-chatgpt-search-message-ids',
          'data-conversation-role',
          'data-markdown-text-style',
          'data-testid',
          'data-tool-result',
          'data-tool-call',
          'data-target-turn-id'
        ]
      };
      this.mountedTurns = new Map();
      this.turnIdsByUnit = new WeakMap();
      this.dirtyTurnIds = new Set();
      this.renderTimer = null;
      this.selectionReadVersion = 0;
      this.mouseUpHadSelection = false;
      this.renderDeferredForSelection = false;
      this.copyFeedbackTimers = new Map();
      this.bound = {};
    }

    init() {
      this.injectUI();
      this.loadRecords();
      this.savedRecords = structuredClone(this.records);
      this.libraryOwners = new Map();
      this.stopLibrary = globalThis.ChatNavPage?.observe('highlight', this.conversationId, (items, removed) => {
        const records = new Map(this.records.map(record => [record.id, record]));
        const dirty = new Set();
        for (const item of removed) {
          if (records.has(item.id)) dirty.add(records.get(item.id).turnId);
          records.delete(item.id);
          this.libraryOwners.delete(item.id);
        }
        for (const item of items) {
          this.libraryOwners.set(item.id, item.ownerTurnId);
          const next = globalThis.ChatNavPage.highlighterRecord(item);
          if (JSON.stringify(records.get(item.id)) !== JSON.stringify(next)) dirty.add(item.turnId);
          records.set(item.id, next);
        }
        if (dirty.size) {
          this.records = [...records.values()];
          this.saveRecords(false);
          this.renderAll(dirty);
        }
      });
      this.attachEvents();
      this.observePage();
      this.renderAll();
    }

    destroy() {
      this.stopLibrary?.();
      try { this.observer?.disconnect(); } catch {}
      try { clearTimeout(this.renderTimer); } catch {}
      this.copyFeedbackTimers.forEach(timer => {
        try { clearTimeout(timer); } catch {}
      });
      this.copyFeedbackTimers.clear();
      try { document.removeEventListener('mouseup', this.bound.onMouseUp, true); } catch {}
      try { document.removeEventListener('keyup', this.bound.onKeyUp, true); } catch {}
      try { document.removeEventListener('scroll', this.bound.onScroll, true); } catch {}
      try { document.removeEventListener('click', this.bound.onDocumentClick, true); } catch {}
      try { document.removeEventListener('selectionchange', this.bound.onSelectionChange); } catch {}
      try { window.removeEventListener('resize', this.bound.onResize); } catch {}
      this.unwrapAllMarks();
      try { this.ui.toolbar?.remove(); } catch {}
      try { this.ui.panel?.remove(); } catch {}
      try { this.ui.toggle?.remove(); } catch {}
      this.ui = { toolbar: null, panel: null, toggle: null, list: null, count: null, copy: null };
      this.pendingSelection = null;
      this.editingId = null;
      this.updateTimelineDots();
      this.mountedTurns.clear();
      this.dirtyTurnIds.clear();
      this.turnIdsByUnit = new WeakMap();
    }

    extractConversationIdFromPath(pathname = location.pathname) {
      try {
        const segs = String(pathname || '').split('/').filter(Boolean);
        const i = segs.indexOf('c');
        const slug = i >= 0 ? segs[i + 1] : null;
        return slug && /^[A-Za-z0-9_-]+$/.test(slug) ? slug : null;
      } catch { return null; }
    }

    storageKey() {
      return this.conversationId ? `chatgptTimelineHighlights:${this.conversationId}` : null;
    }

    loadRecords() {
      this.records = [];
      const key = this.storageKey();
      if (!key) return;
      try {
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) {
          this.records = parsed
            .filter(record => record && record.id && record.turnId && record.exact)
            .map(record => ({
              id: String(record.id),
              conversationId: String(record.conversationId || this.conversationId),
              turnId: String(record.turnId),
              exact: String(record.exact),
              prefix: String(record.prefix || ''),
              suffix: String(record.suffix || ''),
              startOffset: Number(record.startOffset) || 0,
              endOffset: Number(record.endOffset) || 0,
              color: COLORS.includes(record.color) ? record.color : 'yellow',
              createdAt: Number(record.createdAt) || Date.now()
            }));
        }
      } catch {}
    }

    saveRecords(publish = true) {
      const key = this.storageKey();
      if (!key) return;
      if (publish) globalThis.ChatNavPage?.publishHighlights(this.savedRecords || [], this.records, this);
      this.savedRecords = structuredClone(this.records);
      try { localStorage.setItem(key, JSON.stringify(this.records)); } catch {}
    }

    injectUI() {
      if (!this.ui.toolbar) {
        const toolbar = document.createElement('div');
        toolbar.className = 'ct-highlight-toolbar ct-highlighter-ui';
        toolbar.setAttribute('role', 'toolbar');
        toolbar.setAttribute('aria-label', '高亮标注工具');
        toolbar.innerHTML = `
          <div class="ct-highlight-colors">
            ${COLORS.map(color => `<button type="button" class="ct-highlight-color ct-highlight-color-${color}" data-color="${color}" aria-label="${COLOR_LABELS[color]}" aria-pressed="false"></button>`).join('')}
          </div>
          <button type="button" class="ct-highlight-copy" aria-label="复制标注内容" title="复制标注内容">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="8" y="8" width="11" height="11" rx="2"></rect>
              <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"></path>
            </svg>
          </button>
          <button type="button" class="ct-highlight-erase" aria-label="取消高亮" title="取消高亮">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m7.5 20.5-4-4a2.4 2.4 0 0 1 0-3.4L13.1 3.5a2.4 2.4 0 0 1 3.4 0l4 4a2.4 2.4 0 0 1 0 3.4l-9.6 9.6H7.5Z"></path>
              <path d="m8.5 8.1 7.4 7.4M14 20.5h7"></path>
            </svg>
          </button>
        `;
        document.body.appendChild(toolbar);
        this.ui.toolbar = toolbar;
      }

      if (!this.ui.toggle) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'ct-highlights-toggle ct-highlighter-ui';
        toggle.setAttribute('aria-label', '打开高亮列表');
        toggle.innerHTML = `<span class="ct-highlights-toggle-icon">H</span><span class="ct-highlights-toggle-count">0</span>`;
        if (!globalThis.ChatNavDirectory) document.body.appendChild(toggle);
        this.ui.toggle = toggle;
        this.ui.count = toggle.querySelector('.ct-highlights-toggle-count');
      }

      if (!this.ui.panel) {
        const panel = document.createElement('aside');
        panel.className = 'ct-highlights-panel ct-highlighter-ui';
        panel.setAttribute('aria-label', '高亮列表');
        panel.innerHTML = `
          <div class="ct-highlights-panel-head">
            <div>
              <div class="ct-highlights-title">本对话高亮</div>
              <div class="ct-highlights-subtitle">点击标注可跳回原消息</div>
            </div>
            <div class="ct-highlights-panel-actions">
              <button type="button" class="ct-highlights-copy" aria-label="以 Markdown 格式复制全部标注" title="复制全部标注（Markdown）">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="8" y="8" width="11" height="11" rx="2"></rect>
                  <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"></path>
                </svg>
                <span>复制 MD</span>
              </button>
              <button type="button" class="ct-highlights-panel-close" aria-label="收起高亮列表">×</button>
            </div>
          </div>
          <div class="ct-highlights-list"></div>
        `;
        if (!globalThis.ChatNavDirectory) document.body.appendChild(panel);
        this.ui.panel = panel;
        this.ui.list = panel.querySelector('.ct-highlights-list');
        this.ui.copy = panel.querySelector('.ct-highlights-copy');
      }
    }

    attachEvents() {
      this.bound.onMouseUp = event => {
        if (this.isExtensionUI(event.target)) {
          this.mouseUpHadSelection = false;
          return;
        }
        this.mouseUpHadSelection = this.hasActiveTextSelection();
        const version = this.selectionReadVersion;
        setTimeout(() => {
          if (version === this.selectionReadVersion) this.readSelection();
        }, 20);
      };
      this.bound.onKeyUp = event => {
        if (event.key === 'Shift' || event.key.startsWith('Arrow')) setTimeout(() => this.readSelection(), 20);
      };
      this.bound.onScroll = () => this.hideToolbar();
      this.bound.onResize = () => this.hideToolbar();
      this.bound.onDocumentClick = event => this.handleDocumentClick(event);
      this.bound.onSelectionChange = () => this.handleSelectionChange();

      document.addEventListener('mouseup', this.bound.onMouseUp, true);
      document.addEventListener('keyup', this.bound.onKeyUp, true);
      document.addEventListener('scroll', this.bound.onScroll, true);
      document.addEventListener('click', this.bound.onDocumentClick, true);
      document.addEventListener('selectionchange', this.bound.onSelectionChange);
      window.addEventListener('resize', this.bound.onResize);

      this.ui.toolbar.addEventListener('click', event => {
        const colorButton = event.target.closest('.ct-highlight-color');
        if (colorButton) {
          event.preventDefault();
          event.stopPropagation();
          this.applyColor(colorButton.dataset.color);
          return;
        }
        const copyButton = event.target.closest('.ct-highlight-copy');
        if (copyButton) {
          event.preventDefault();
          event.stopPropagation();
          this.copyHighlight(this.editingId, copyButton);
          return;
        }
        if (event.target.closest('.ct-highlight-erase')) {
          event.preventDefault();
          event.stopPropagation();
          this.deleteHighlight(this.editingId);
          this.hideToolbar();
        }
      });

      this.ui.toggle.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        this.setPanelOpen(!this.panelOpen);
      });

      this.ui.copy.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        this.copyAllHighlights();
      });
      this.ui.panel.addEventListener('click', event => {
        const close = event.target.closest('.ct-highlights-panel-close');
        if (close) {
          event.preventDefault();
          this.setPanelOpen(false);
          return;
        }
        const copyButton = event.target.closest('[data-highlight-copy]');
        if (copyButton) {
          event.preventDefault();
          event.stopPropagation();
          this.copyHighlight(copyButton.dataset.highlightCopy, copyButton);
          return;
        }
        const deleteButton = event.target.closest('[data-highlight-delete]');
        if (deleteButton) {
          event.preventDefault();
          event.stopPropagation();
          this.deleteHighlight(deleteButton.dataset.highlightDelete);
          return;
        }
        const card = event.target.closest('[data-highlight-id]');
        if (card) {
          event.preventDefault();
          this.directory?.setOpen(false);
          this.jumpToHighlight(card.dataset.highlightId);
        }
      });
    }

    observePage() {
      this.observer = new MutationObserver(mutations => {
        this.handlePageMutations(mutations);
      });
      this.refreshMountedTurnLookup();
      this.connectPageObserver();
    }

    connectPageObserver() {
      try {
        if (this.observer && document.body) this.observer.observe(document.body, this.observerOptions);
      } catch {}
    }

    refreshMountedTurnLookup() {
      this.mountedTurns.clear();
      this.turnIdsByUnit = new WeakMap();
      document.querySelectorAll('[data-chatgpt-search-unit-key][data-chatgpt-search-message-ids]')
        .forEach(unit => this.registerMountedTurn(unit));
    }

    registerMountedTurn(unit) {
      if (!unit?.isConnected || !this.isModernAssistantUnit(unit)) return null;
      const turnId = this.getTurnId(unit);
      if (!turnId) return null;
      const previousTurnId = this.turnIdsByUnit.get(unit);
      if (previousTurnId && previousTurnId !== turnId && this.mountedTurns.get(previousTurnId) === unit) {
        this.mountedTurns.delete(previousTurnId);
      }
      this.turnIdsByUnit.set(unit, turnId);
      this.mountedTurns.set(turnId, unit);
      return turnId;
    }

    unregisterMountedTurn(unit) {
      if (!unit) return null;
      const turnId = this.turnIdsByUnit.get(unit) || this.getTurnId(unit);
      if (turnId && this.mountedTurns.get(turnId) === unit) this.mountedTurns.delete(turnId);
      try { this.turnIdsByUnit.delete(unit); } catch {}
      return turnId || null;
    }

    getAssistantUnitsInNode(node) {
      const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      if (!element || element.closest?.('.ct-highlighter-ui')) return [];
      const units = [];
      if (element.matches?.('[data-chatgpt-search-unit-key]')) units.push(element);
      try {
        element.querySelectorAll?.('[data-chatgpt-search-unit-key]').forEach(unit => units.push(unit));
      } catch {}
      return units;
    }

    isTimelineDotMutation(mutation) {
      const target = mutation?.target?.nodeType === Node.ELEMENT_NODE
        ? mutation.target
        : mutation?.target?.parentElement;
      if (target?.closest?.('.timeline-dot, .chatgpt-timeline-bar')) return true;
      const changedNodes = [...(mutation?.addedNodes || []), ...(mutation?.removedNodes || [])];
      return changedNodes.some(node => {
        const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
        if (!element || element.closest?.('.ct-highlighter-ui')) return false;
        return element.matches?.('.timeline-dot, .chatgpt-timeline-bar')
          || !!element.querySelector?.('.timeline-dot, .chatgpt-timeline-bar');
      });
    }

    handlePageMutations(mutations, { schedule = true } = {}) {
      let timelineDotsChanged = false;
      let conversationChanged = false;
      for (const mutation of mutations || []) {
        const target = mutation?.target?.nodeType === Node.ELEMENT_NODE
          ? mutation.target
          : mutation?.target?.parentElement;
        if (target?.closest?.('.ct-highlighter-ui')) continue;
        if (this.isTimelineDotMutation(mutation)) timelineDotsChanged = true;

        const affectedUnits = new Set();
        const targetUnit = target?.closest?.('[data-chatgpt-search-unit-key]');
        if (targetUnit) affectedUnits.add(targetUnit);
        for (const node of mutation?.removedNodes || []) {
          this.getAssistantUnitsInNode(node).forEach(unit => affectedUnits.add(unit));
        }
        for (const node of mutation?.addedNodes || []) {
          this.getAssistantUnitsInNode(node).forEach(unit => affectedUnits.add(unit));
        }

        for (const unit of affectedUnits) {
          const previousTurnId = this.turnIdsByUnit.get(unit);
          if (previousTurnId) {
            this.dirtyTurnIds.add(previousTurnId);
            conversationChanged = true;
          }

          if (unit.isConnected && this.isModernAssistantUnit(unit)) {
            const turnId = this.registerMountedTurn(unit);
            if (turnId) {
              this.dirtyTurnIds.add(turnId);
              conversationChanged = true;
            }
          } else if (previousTurnId || this.turnIdsByUnit.has(unit)) {
            const removedTurnId = this.unregisterMountedTurn(unit);
            if (removedTurnId) {
              this.dirtyTurnIds.add(removedTurnId);
              conversationChanged = true;
            }
          }
        }
      }

      if (timelineDotsChanged) this.updateTimelineDots();
      if (conversationChanged && schedule) this.scheduleRender();
    }

    scheduleRender() {
      try { clearTimeout(this.renderTimer); } catch {}
      if (this.hasActiveTextSelection()) {
        this.renderTimer = null;
        this.renderDeferredForSelection = true;
        return;
      }
      this.renderTimer = setTimeout(() => this.renderDirtyTurns(), 180);
    }

    handleSelectionChange() {
      if (this.hasActiveTextSelection() || !this.renderDeferredForSelection) return;
      this.renderDeferredForSelection = false;
      this.scheduleRender();
    }

    hasActiveTextSelection() {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
      const range = selection.getRangeAt(0);
      if (this.isExtensionUI(range.commonAncestorContainer)) return false;
      return !!Utils.normalizeInlineText(range.toString());
    }

    handleDocumentClick(event) {
      if (event.target.closest('.ct-highlights-panel, .ct-highlights-toggle')) return;
      if (this.panelOpen) this.setPanelOpen(false);
      if (event.target.closest('.ct-highlighter-ui')) return;
      const selectionGesture = this.mouseUpHadSelection || this.hasActiveTextSelection();
      this.mouseUpHadSelection = false;
      if (selectionGesture) return;
      const mark = event.target.closest('mark.ct-highlight-mark');
      if (mark) {
        event.preventDefault();
        event.stopPropagation();
        this.showEditToolbar(mark);
        return;
      }
      this.hideToolbar();
    }

    readSelection() {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        this.pendingSelection = null;
        this.hideToolbar();
        return;
      }

      const range = selection.getRangeAt(0);
      const selectedText = range.toString();
      if (!Utils.normalizeInlineText(selectedText)) {
        this.hideToolbar();
        return;
      }

      if (this.isExtensionUI(range.commonAncestorContainer)) return;
      const turn = this.resolveAssistantTurn(range.commonAncestorContainer);
      if (!turn) {
        this.hideToolbar();
        return;
      }
      const root = this.resolveTextRoot(turn, range.commonAncestorContainer);
      if (!root || !root.contains(range.commonAncestorContainer)) {
        this.hideToolbar();
        return;
      }
      const selectedElement = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
      if (selectedElement?.closest?.('button, [role="button"]')) {
        this.hideToolbar();
        return;
      }

      const offsets = this.rangeToOffsets(root, range);
      if (!offsets || offsets.endOffset <= offsets.startOffset) {
        this.hideToolbar();
        return;
      }

      const fullText = this.getRootText(root);
      const anchor = Utils.createTextAnchor({
        fullText,
        exact: fullText.slice(offsets.startOffset, offsets.endOffset),
        startOffset: offsets.startOffset,
        endOffset: offsets.endOffset
      });
      if (!anchor) {
        this.hideToolbar();
        return;
      }

      const turnId = this.getTurnId(turn);
      if (!turnId) {
        this.hideToolbar();
        return;
      }
      this.pendingSelection = {
        turnId,
        anchor,
        rect: this.pickRangeRect(range)
      };
      this.editingId = null;
      this.setToolbarActiveColor(null);
      this.showToolbarAt(this.pendingSelection.rect, false);
    }

    isExtensionUI(node) {
      const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      return !!el?.closest?.('.ct-highlighter-ui, .chatgpt-timeline-bar, .timeline-left-slider');
    }

    resolveAssistantTurn(node) {
      const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      if (!el) return null;
      const searchUnit = el.closest('[data-chatgpt-search-unit-key]');
      if (searchUnit) return this.isModernAssistantUnit(searchUnit) ? searchUnit : null;
      return null;
    }

    isModernAssistantUnit(unit) {
      if (!unit?.hasAttribute?.('data-chatgpt-search-unit-key')) return false;
      const unitKey = String(unit.getAttribute('data-chatgpt-search-unit-key') || '');
      if (unitKey.split(':').pop() !== 'assistant') return false;
      return unit.matches('[data-conversation-role="assistant"]')
        || !!unit.querySelector('[data-conversation-role="assistant"]');
    }

    getTurnId(turn) {
      if (!this.isModernAssistantUnit(turn)) return null;
      const ids = String(turn.getAttribute('data-chatgpt-search-message-ids') || '').trim().split(/\s+/);
      return ids[0] || null;
    }

    resolveTextRoot(turn, selectedNode = null) {
      const selectedEl = selectedNode?.nodeType === Node.ELEMENT_NODE ? selectedNode : selectedNode?.parentElement;
      if (this.isModernAssistantUnit(turn)) {
        const candidates = [
          ...(turn.matches('[data-markdown-text-style]') ? [turn] : []),
          ...turn.querySelectorAll('[data-markdown-text-style]')
        ];
        const textRoots = candidates.filter(candidate => !candidate.closest('[data-testid*="tool"], [data-tool-result], [data-tool-call]'));
        const containing = selectedEl ? textRoots.find(el => el.contains(selectedEl)) : textRoots[0];
        return containing && Utils.normalizeInlineText(containing.textContent) ? containing : null;
      }
      return null;
    }

    rangeToOffsets(root, range) {
      const textNodes = this.getTextNodes(root);
      let current = 0;
      let textStart = null;
      let textEnd = null;
      for (const node of textNodes) {
        const length = node.nodeValue.length;
        if (node === range.startContainer) textStart = current + range.startOffset;
        if (node === range.endContainer) textEnd = current + range.endOffset;
        current += length;
      }
      if (textStart !== null && textEnd !== null) {
        return { startOffset: textStart, endOffset: textEnd };
      }

      try {
        const startRange = document.createRange();
        startRange.selectNodeContents(root);
        startRange.setEnd(range.startContainer, range.startOffset);
        const startOffset = startRange.toString().length;

        const endRange = document.createRange();
        endRange.selectNodeContents(root);
        endRange.setEnd(range.endContainer, range.endOffset);
        const endOffset = endRange.toString().length;
        return { startOffset, endOffset };
      } catch {
        return null;
      }
    }

    pickRangeRect(range) {
      const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
      return rects[rects.length - 1] || range.getBoundingClientRect();
    }

    showToolbarAt(rect, editMode) {
      const toolbar = this.ui.toolbar;
      if (!toolbar || !rect) return;
      toolbar.classList.toggle('editing', !!editMode);
      toolbar.classList.add('visible');
      toolbar.style.left = '0px';
      toolbar.style.top = '0px';
      const width = toolbar.offsetWidth || 190;
      const height = toolbar.offsetHeight || 38;
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2));
      const belowTop = rect.bottom + 10;
      const aboveTop = rect.top - height - 10;
      const preferredTop = editMode ? aboveTop : belowTop;
      const top = preferredTop >= 8 && preferredTop + height <= window.innerHeight - 8
        ? preferredTop
        : Math.max(8, Math.min(window.innerHeight - height - 8, belowTop));
      toolbar.style.left = `${Math.round(left)}px`;
      toolbar.style.top = `${Math.round(top)}px`;
    }

    showEditToolbar(mark) {
      const id = mark?.dataset?.highlightId;
      if (!id) return;
      const record = this.records.find(item => item.id === id);
      if (!record) return;
      this.selectionReadVersion += 1;
      this.editingId = id;
      this.pendingSelection = null;
      this.setToolbarActiveColor(record.color);
      this.showToolbarAt(mark.getBoundingClientRect(), true);
    }

    setToolbarActiveColor(color) {
      this.ui.toolbar?.querySelectorAll('.ct-highlight-color').forEach(button => {
        const selected = button.dataset.color === color;
        button.classList.toggle('selected', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
    }

    hideToolbar() {
      if (!this.ui.toolbar) return;
      this.ui.toolbar.classList.remove('visible', 'editing');
      this.setToolbarActiveColor(null);
      this.pendingSelection = null;
      this.editingId = null;
    }

    applyColor(color) {
      if (!COLORS.includes(color)) return;
      if (this.editingId) {
        const record = this.records.find(item => item.id === this.editingId);
        if (record) {
          const turnId = record.turnId;
          record.color = color;
          this.saveRecords();
          this.renderAll([turnId]);
        }
        this.hideToolbar();
        return;
      }

      const pending = this.pendingSelection;
      if (!pending?.turnId || !pending.anchor) return;
      if (!this.replaceSelectionHighlight(pending, color)) return;
      this.saveRecords();
      try { window.getSelection()?.removeAllRanges(); } catch {}
      this.hideToolbar();
      this.renderAll([pending.turnId]);
    }

    replaceSelectionHighlight(pending, color) {
      const turn = this.getTurnById(pending?.turnId);
      const root = turn ? this.resolveTextRoot(turn) : null;
      if (!root) return false;
      const fullText = this.getRootText(root);
      const startOffset = Number(pending.anchor?.startOffset);
      const endOffset = Number(pending.anchor?.endOffset);
      if (!Number.isFinite(startOffset) || !Number.isFinite(endOffset) || endOffset <= startOffset) return false;

      const now = Date.now();
      const untouched = [];
      const segments = [];
      for (const record of this.records) {
        if (String(record.turnId) !== String(pending.turnId)) {
          untouched.push(record);
          continue;
        }
        const range = Utils.findTextAnchor(fullText, record);
        if (!range) {
          untouched.push(record);
          continue;
        }
        const overlaps = startOffset < range.endOffset && endOffset > range.startOffset;
        if (!overlaps) {
          segments.push({
            startOffset: range.startOffset,
            endOffset: range.endOffset,
            color: record.color,
            createdAt: record.createdAt,
            record
          });
          continue;
        }
        if (range.startOffset < startOffset) {
          segments.push({
            startOffset: range.startOffset,
            endOffset: startOffset,
            color: record.color,
            createdAt: record.createdAt
          });
        }
        if (range.endOffset > endOffset) {
          segments.push({
            startOffset: endOffset,
            endOffset: range.endOffset,
            color: record.color,
            createdAt: record.createdAt
          });
        }
      }

      segments.push({ startOffset, endOffset, color, createdAt: now });
      segments.sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);
      const merged = [];
      for (const segment of segments) {
        const previous = merged[merged.length - 1];
        if (previous && previous.endOffset === segment.startOffset && previous.color === segment.color) {
          previous.endOffset = segment.endOffset;
          previous.createdAt = Math.max(Number(previous.createdAt) || 0, Number(segment.createdAt) || 0);
          previous.record = null;
        } else {
          merged.push({ ...segment });
        }
      }

      const rebuilt = merged.map(segment => {
        if (segment.record
          && segment.record.startOffset === segment.startOffset
          && segment.record.endOffset === segment.endOffset) return segment.record;
        const anchor = Utils.createTextAnchor({
          fullText,
          startOffset: segment.startOffset,
          endOffset: segment.endOffset
        });
        if (!anchor) return null;
        return {
          id: Utils.makeHighlightId({ now: segment.createdAt || now }),
          conversationId: this.conversationId,
          turnId: String(pending.turnId),
          exact: anchor.exact,
          prefix: anchor.prefix,
          suffix: anchor.suffix,
          startOffset: anchor.startOffset,
          endOffset: anchor.endOffset,
          color: segment.color,
          createdAt: Number(segment.createdAt) || now
        };
      }).filter(Boolean);
      this.records = untouched.concat(rebuilt);
      return true;
    }

    deleteHighlight(id) {
      if (!id) return;
      const removed = this.records.find(record => record.id === id);
      const next = this.records.filter(record => record.id !== id);
      if (next.length === this.records.length) return;
      this.records = next;
      this.saveRecords();
      this.renderAll(removed ? [removed.turnId] : []);
    }

    getTurnById(turnId) {
      if (!turnId) return null;
      const key = String(turnId);
      const turn = this.mountedTurns.get(key) || null;
      if (!turn?.isConnected || !this.isModernAssistantUnit(turn) || this.getTurnId(turn) !== key) {
        if (turn) this.unregisterMountedTurn(turn);
        return null;
      }
      return turn;
    }

    renderAll(turnIds = null) {
      this.renderTimer = null;
      const targetIds = turnIds == null
        ? this.records.map(record => String(record.turnId))
        : Array.from(turnIds, turnId => String(turnId));
      targetIds.forEach(turnId => this.dirtyTurnIds.add(turnId));
      this.renderList();
      document.dispatchEvent(new Event("chatnav-highlights-changed"));
      this.updateTimelineDots();
      if (this.hasActiveTextSelection()) {
        this.renderDeferredForSelection = true;
        return;
      }
      this.renderDirtyTurns();
    }

    renderDirtyTurns() {
      this.renderTimer = null;
      if (!this.dirtyTurnIds.size) return;
      if (this.hasActiveTextSelection()) {
        this.renderDeferredForSelection = true;
        return;
      }
      this.renderDeferredForSelection = false;

      // Drain page work queued before disconnecting so external changes are not
      // mistaken for our own wrapping mutations or lost during the render.
      const pendingMutations = this.observer?.takeRecords?.() || [];
      if (pendingMutations.length) this.handlePageMutations(pendingMutations, { schedule: false });
      if (this.hasActiveTextSelection()) {
        this.renderDeferredForSelection = true;
        return;
      }

      const turnIds = Array.from(this.dirtyTurnIds);
      this.dirtyTurnIds.clear();
      try { this.observer?.disconnect(); } catch {}
      try {
        for (const turnId of turnIds) this.renderTurn(turnId);
      } finally {
        this.connectPageObserver();
      }
    }

    renderTurn(turnId) {
      const turn = this.getTurnById(turnId);
      if (!turn) return;
      const root = this.resolveTextRoot(turn);
      if (!root) return;

      this.unwrapMarksWithinTurn(turn);
      const fullText = this.getRootText(root);
      const matches = this.records
        .filter(record => String(record.turnId) === String(turnId))
        .map(record => ({ record, match: Utils.findTextAnchor(fullText, record) }))
        .filter(item => item.match)
        .sort((a, b) => b.match.startOffset - a.match.startOffset || b.match.endOffset - a.match.endOffset);
      for (const { record, match } of matches) {
        // Wrapping changes text-node boundaries, so offsets are recomputed for
        // each range from the turn's current DOM rather than cached as nodes.
        this.wrapTextOffsets(root, match.startOffset, match.endOffset, record);
      }
    }

    unwrapMarksWithinTurn(turn) {
      const marks = [];
      if (turn.matches?.('mark.ct-highlight-mark')) marks.push(turn);
      try { turn.querySelectorAll('mark.ct-highlight-mark').forEach(mark => marks.push(mark)); } catch {}
      for (const mark of marks) {
        const parent = mark.parentNode;
        if (!parent) continue;
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
        try { parent.normalize(); } catch {}
      }
    }

    unwrapAllMarks() {
      document.querySelectorAll('mark.ct-highlight-mark').forEach(mark => {
        const parent = mark.parentNode;
        if (!parent) return;
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
        try { parent.normalize(); } catch {}
      });
    }

    getTextNodes(root) {
      const nodes = [];
      try {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
          acceptNode: node => {
            const parent = node.parentElement;
            if (!parent) return NodeFilter.FILTER_REJECT;
            if (parent.closest('.ct-highlighter-ui, script, style, textarea, input, button')) return NodeFilter.FILTER_REJECT;
            if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
        });
        while (walker.nextNode()) nodes.push(walker.currentNode);
      } catch {}
      return nodes;
    }

    getRootText(root) {
      return this.getTextNodes(root).map(node => node.nodeValue || '').join('');
    }

    wrapTextOffsets(root, startOffset, endOffset, record) {
      const nodes = this.getTextNodes(root);
      const segments = [];
      let current = 0;
      for (const node of nodes) {
        const length = node.nodeValue.length;
        const next = current + length;
        if (endOffset <= current) break;
        if (startOffset < next && endOffset > current) {
          const start = Math.max(0, startOffset - current);
          const end = Math.min(length, endOffset - current);
          if (end > start) segments.push({ node, start, end });
        }
        current = next;
      }

      const groups = [];
      for (const segment of segments) {
        const block = this.getHighlightBlock(segment.node, root);
        const currentGroup = groups[groups.length - 1];
        if (currentGroup?.block === block) currentGroup.segments.push(segment);
        else groups.push({ block, segments: [segment] });
      }

      for (let i = groups.length - 1; i >= 0; i--) {
        const group = groups[i];
        if (!this.wrapSegmentGroup(group.segments, record)) {
          for (let j = group.segments.length - 1; j >= 0; j--) {
            this.wrapSingleTextSegment(group.segments[j], record);
          }
        }
      }
    }

    getHighlightBlock(node, root) {
      const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      const block = element?.closest?.('p, li, blockquote, pre, h1, h2, h3, h4, h5, h6, td, th');
      return block && root.contains(block) ? block : root;
    }

    createHighlightMark(record) {
      const mark = document.createElement('mark');
      mark.className = `ct-highlight-mark ct-highlight-${record.color}`;
      mark.dataset.highlightId = record.id;
      mark.title = '点击修改高亮';
      return mark;
    }

    wrapSegmentGroup(segments, record) {
      const first = segments[0];
      const last = segments[segments.length - 1];
      if (!first?.node?.isConnected || !last?.node?.isConnected) return false;
      try {
        const range = document.createRange();
        range.setStart(first.node, first.start);
        range.setEnd(last.node, last.end);
        if (!Utils.normalizeInlineText(range.toString())) return true;
        range.surroundContents(this.createHighlightMark(record));
        return true;
      } catch {
        return false;
      }
    }

    wrapSingleTextSegment(segment, record) {
      try {
        const textNode = segment.node;
        const text = textNode.nodeValue;
        const before = text.slice(0, segment.start);
        const middle = text.slice(segment.start, segment.end);
        const after = text.slice(segment.end);
        if (!middle || !Utils.normalizeInlineText(middle)) return;

        const frag = document.createDocumentFragment();
        if (before) frag.appendChild(document.createTextNode(before));
        const mark = this.createHighlightMark(record);
        mark.textContent = middle;
        frag.appendChild(mark);
        if (after) frag.appendChild(document.createTextNode(after));
        textNode.parentNode.replaceChild(frag, textNode);
      } catch {}
    }

    offsetsToRange(root, startOffset, endOffset) {
      const nodes = this.getTextNodes(root);
      let current = 0;
      let start = null;
      let end = null;
      for (const node of nodes) {
        const length = node.nodeValue.length;
        const next = current + length;
        if (!start && startOffset >= current && startOffset <= next) {
          start = { node, offset: Math.max(0, Math.min(length, startOffset - current)) };
        }
        if (!end && endOffset >= current && endOffset <= next) {
          end = { node, offset: Math.max(0, Math.min(length, endOffset - current)) };
          break;
        }
        current = next;
      }
      if (!start || !end) return null;
      try {
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        return range.collapsed ? null : range;
      } catch {
        return null;
      }
    }

    renderList() {
      if (!this.ui.list) return;
      const count = this.records.length;
      if (this.ui.count) {
        this.ui.count.textContent = String(count);
        this.ui.count.classList.toggle('empty', count === 0);
      }
      this.ui.toggle?.classList.toggle('has-items', count > 0);
      if (this.ui.copy) this.ui.copy.disabled = count === 0;
      if (!count) {
        this.ui.list.innerHTML = `<div class="ct-highlights-empty">选中 ChatGPT 回复中的句子，即可创建高亮。</div>`;
        return;
      }
      const frag = document.createDocumentFragment();
      this.records
        .slice()
        .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))
        .forEach(record => {
          const card = document.createElement('div');
          card.className = `ct-highlight-card ct-highlight-card-${record.color}`;
          card.dataset.highlightId = record.id;
          card.innerHTML = `
            <span class="ct-highlight-card-rail" aria-hidden="true"></span>
            <button type="button" class="ct-highlight-card-jump" aria-label="跳回原消息">
              <span class="ct-highlight-card-text"></span>
            </button>
            <span class="ct-highlight-card-actions">
              <button type="button" class="ct-highlight-card-copy" data-highlight-copy="${record.id}" aria-label="复制标注内容" title="复制标注内容">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="8" y="8" width="11" height="11" rx="2"></rect>
                  <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"></path>
                </svg>
              </button>
              <button type="button" class="ct-highlight-card-erase" data-highlight-delete="${record.id}" aria-label="取消高亮" title="取消高亮">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m7.5 20.5-4-4a2.4 2.4 0 0 1 0-3.4L13.1 3.5a2.4 2.4 0 0 1 3.4 0l4 4a2.4 2.4 0 0 1 0 3.4l-9.6 9.6H7.5Z"></path>
                  <path d="m8.5 8.1 7.4 7.4M14 20.5h7"></path>
                </svg>
              </button>
            </span>
          `;
          card.querySelector('.ct-highlight-card-text').textContent = Utils.summarizeHighlight(record.exact, 110);
          frag.appendChild(card);
        });
      this.ui.list.replaceChildren(frag);
    }

    async copyAllHighlights() {
      const markdown = Utils.formatHighlightsAsMarkdown(this.records);
      if (!markdown) return;
      await this.copyText(markdown, this.ui.copy);
    }

    async copyHighlight(id, button) {
      const record = this.records.find(item => item.id === id);
      if (!record) return;
      await this.copyText(record.exact, button);
    }

    async copyText(text, button) {
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(String(text));
          copied = true;
        }
      } catch {}
      if (!copied) copied = this.copyTextFallback(String(text));
      this.showCopyFeedback(button, copied);
      return copied;
    }

    copyTextFallback(text) {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.className = 'ct-highlights-copy-buffer ct-highlighter-ui';
      document.body.appendChild(textarea);
      textarea.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch {}
      textarea.remove();
      return copied;
    }

    showCopyFeedback(button, copied) {
      if (!button) return;
      const previousTimer = this.copyFeedbackTimers.get(button);
      try { clearTimeout(previousTimer); } catch {}
      if (!button.dataset.copyDefaultLabel) button.dataset.copyDefaultLabel = button.getAttribute('aria-label') || '复制';
      if (!button.dataset.copyDefaultTitle) button.dataset.copyDefaultTitle = button.getAttribute('title') || '';
      button.classList.toggle('copied', copied);
      button.classList.toggle('copy-failed', !copied);
      const label = button.querySelector('span');
      if (label && !label.dataset.copyDefaultText) label.dataset.copyDefaultText = label.textContent;
      if (label) label.textContent = copied ? '已复制' : '复制失败';
      button.setAttribute('aria-label', copied ? '已复制标注内容' : '复制失败');
      if (button.hasAttribute('title')) button.setAttribute('title', copied ? '已复制' : '复制失败');
      const timer = setTimeout(() => {
        try {
          button.classList.remove('copied', 'copy-failed');
          button.setAttribute('aria-label', button.dataset.copyDefaultLabel);
          if (button.dataset.copyDefaultTitle) button.setAttribute('title', button.dataset.copyDefaultTitle);
          if (label) label.textContent = label.dataset.copyDefaultText;
        } catch {}
        this.copyFeedbackTimers.delete(button);
      }, 1600);
      this.copyFeedbackTimers.set(button, timer);
    }

    setPanelOpen(open) {
      this.panelOpen = !!open;
      this.ui.panel?.classList.toggle('open', this.panelOpen);
      this.ui.toggle?.classList.toggle('open', this.panelOpen);
      this.ui.toggle?.setAttribute('aria-label', this.panelOpen ? '收起高亮列表' : '打开高亮列表');
    }

    jumpToHighlight(id) {
      const record = this.records.find(item => item.id === id);
      if (!record) return;
      if (globalThis.ChatNavPage) {
        const ownerTurnId = this.libraryOwners.get(record.id) || this.getTurnById(record.turnId)?.closest('[data-turn-key]')?.dataset.turnKey;
        void globalThis.ChatNavPage.locate({ ...record, kind: 'highlight', ownerTurnId });
        return;
      }
      const mark = document.querySelector(`mark.ct-highlight-mark[data-highlight-id="${CSS.escape(id)}"]`);
      const turn = this.getTurnById(record.turnId);
      const target = mark || turn;
      if (!target) return;

      let handled = false;
      try {
        if (globalThis.ChatGPTTimelineAPI?.jumpToTurn && turn) {
          handled = !!globalThis.ChatGPTTimelineAPI.jumpToTurn(record.turnId);
        }
      } catch {}
      if (!handled) {
        try { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { target.scrollIntoView(); }
      }
      this.flashTarget(mark || turn);
    }

    flashTarget(target) {
      if (!target) return;
      try {
        target.classList.remove('ct-highlight-flash');
        void target.offsetWidth;
        target.classList.add('ct-highlight-flash');
        setTimeout(() => {
          try { target.classList.remove('ct-highlight-flash'); } catch {}
        }, 1400);
      } catch {}
    }

    updateTimelineDots() {
      const highlighted = new Set(this.records.map(record => record.turnId));
      document.querySelectorAll('.timeline-dot').forEach(dot => {
        const has = highlighted.has(dot.dataset.targetTurnId);
        dot.classList.toggle('has-highlight', has);
      });
    }
  }

  // Locate an excerpt without re-enabling persistent highlighting.
  if (globalThis.ChatNavPage) globalThis.ChatNavPage.flashSavedRange = (item, reply, nav) => {
    const reader = manager || new ChatGPTHighlighter();
    const root = reader.resolveTextRoot(reply);
    if (!root) return false;
    const nodes = reader.getTextNodes(root);
    const match = Utils.findTextAnchor(nodes.map(node => node.nodeValue).join(''), { ...item, exact: item.text ?? item.exact });
    if (!match) return false;
    const range = document.createRange();
    let offset = 0;
    for (const node of nodes) {
      const end = offset + node.length;
      if (match.startOffset >= offset && match.startOffset < end) range.setStart(node, match.startOffset - offset);
      if (match.endOffset > offset && match.endOffset <= end) { range.setEnd(node, match.endOffset - offset); break; }
      offset = end;
    }
    range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'instant' });
    nav?.centerRange?.(range);
    if (globalThis.CSS?.highlights && globalThis.Highlight) {
      const highlight = new Highlight(range);
      CSS.highlights.set('ct-saved-excerpt', highlight);
      setTimeout(() => { if (CSS.highlights.get('ct-saved-excerpt') === highlight) CSS.highlights.delete('ct-saved-excerpt'); }, 1600);
    }
    return true;
  };

  let manager = null;
  globalThis.ChatNavCurrentHighlighter = () => manager;
  let currentHref = location.href;
  let routeTimer = null;
  let timelineActive = true;
  let highlighterActive = true;

  function isConversationRoute(pathname = location.pathname) {
    const segs = pathname.split('/').filter(Boolean);
    const i = segs.indexOf('c');
    const slug = i >= 0 ? segs[i + 1] : null;
    return typeof slug === 'string' && slug.length > 0 && /^[A-Za-z0-9_-]+$/.test(slug);
  }

  function shouldRun() {
    return timelineActive && highlighterActive && isConversationRoute();
  }

  function start() {
    if (!shouldRun()) return stop();
    if (manager) return;
    manager = new ChatGPTHighlighter();
    manager.init();
  }

  function stop() {
    if (!manager) return;
    try { manager.destroy(); } catch {}
    manager = null;
    document.dispatchEvent(new Event("chatnav-highlights-changed"));
  }

  function handleRouteChange() {
    if (location.href === currentHref) return;
    currentHref = location.href;
    stop();
    if (shouldRun()) setTimeout(start, 250);
  }

  function loadSettingsThenStart() {
    try {
      chrome.storage.local.get({ timelineActive: true, timelineProviders: {}, highlighterActive: true }, res => {
        timelineActive = !!res.timelineActive;
        highlighterActive = typeof res.highlighterActive === 'boolean' ? !!res.highlighterActive : true;
        start();
      });
    } catch {
      start();
    }
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if ('timelineActive' in changes) timelineActive = !!changes.timelineActive.newValue;
      if ('highlighterActive' in changes) highlighterActive = !!changes.highlighterActive.newValue;
      if (shouldRun()) start(); else stop();
    });
  } catch {}

  const bootObserver = new MutationObserver(() => {
    if (document.querySelector('[data-turn-key], [data-chatgpt-search-unit-key]')) {
      loadSettingsThenStart();
      try { bootObserver.disconnect(); } catch {}
    }
  });
  try { bootObserver.observe(document.body, { childList: true, subtree: true }); } catch {}
  if (document.querySelector('[data-turn-key], [data-chatgpt-search-unit-key]')) loadSettingsThenStart();

  try {
    routeTimer = setInterval(handleRouteChange, 800);
    window.addEventListener('beforeunload', () => {
      try { clearInterval(routeTimer); } catch {}
      stop();
    });
  } catch {}
})();
