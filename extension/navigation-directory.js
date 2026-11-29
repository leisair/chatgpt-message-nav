(() => {
  class ConversationDirectory {
    constructor(nav) {
      this.nav = nav;
      this.bar = nav.ui.timelineBar;
      this.life = new AbortController();
      this.style = 'nodes';
      this.open = false;
      this.cursor = -1;
      this.dock = document.createElement('div');
      this.dock.className = 'ct-directory-dock ct-highlighter-ui';
      this.dock.innerHTML = '<button class="ct-directory-toggle" aria-label="打开对话目录" aria-expanded="false">☰</button>';
      this.trigger = this.dock.firstElementChild;
      this.panel = document.createElement('section');
      this.panel.className = 'ct-directory ct-highlighter-ui';
      this.panel.hidden = true;
      this.panel.id = 'ct-conversation-directory';
      this.panel.setAttribute('aria-label', '当前对话目录');
      this.panel.innerHTML = '<header><strong>对话目录</strong><span class="ct-dir-count"></span></header><input type="search" placeholder="搜索当前对话的问题" aria-label="搜索当前对话的问题"><div class="ct-dir-rows"></div>';
      this.input = this.panel.querySelector('input');
      this.rows = this.panel.querySelector('.ct-dir-rows');
      this.count = this.panel.querySelector('.ct-dir-count');
      this.trigger.setAttribute('aria-controls', this.panel.id);
      document.body.append(this.dock, this.panel);
      const on = (node, type, listener, options = {}) => node.addEventListener(type, listener, { ...options, signal: this.life.signal });
      on(this.trigger, 'click', () => this.setOpen(!this.open, true));
      on(this.bar, 'pointerenter', () => { if (this.style === 'compact') this.setOpen(true); });
      on(this.bar, 'focusin', () => { if (this.style === 'compact') this.setOpen(true); });
      on(this.bar, 'click', event => { if (this.style === 'compact' && !event.defaultPrevented) this.setOpen(true, true); });
      on(this.bar, 'keydown', event => {
        if (this.style === 'compact' && ['Enter', ' '].includes(event.key)) { event.preventDefault(); this.setOpen(true, true); }
      });
      for (const node of [this.bar, this.dock, this.panel]) {
        on(node, 'pointerenter', () => clearTimeout(this.closeTimer));
        on(node, 'pointerleave', () => this.closeLater());
        on(node, 'focusout', () => this.closeLater());
      }
      on(this.bar, 'pointermove', event => {
        clearTimeout(this.dockTimer);
        const rect = this.bar.getBoundingClientRect();
        this.dock.classList.toggle('near', Math.abs(event.clientY - rect.top - rect.height / 2) < 35);
      });
      on(this.bar, 'pointerleave', () => { this.dockTimer = setTimeout(() => this.dock.classList.remove('near'), 250); });
      on(this.input, 'input', () => { this.cursor = -1; this.refresh(); });
      on(this.panel, 'keydown', event => this.keydown(event));
      on(this.panel, 'wheel', event => event.stopPropagation(), { passive: true });
      on(this.rows, 'click', event => {
        const row = event.target.closest('button[data-id]');
        if (row) this.select(row.dataset.id);
      });
      on(document, 'pointerdown', event => {
        if (this.open && !this.pinned && ![this.bar, this.dock, this.panel].some(n => n.contains(event.target))) this.setOpen(false);
      }, { capture: true });
      on(window, 'resize', () => this.position());
      on(nav.ui.tooltip, 'pointerenter', () => clearTimeout(nav.tooltipHideTimer));
      on(nav.ui.tooltip, 'pointerleave', () => nav.hideTooltip());
      on(nav.ui.tooltip, 'focusout', () => nav.hideTooltip());
      this.setStyle('nodes');
    }
    closeLater() {
      clearTimeout(this.closeTimer);
      if (this.style !== 'compact' || this.pinned) return;
      this.closeTimer = setTimeout(() => {
        if (![this.panel, this.bar].some(node => node.matches(':hover, :focus-within'))) this.setOpen(false);
      }, 220);
    }
    setStyle(style) {
      this.style = ['nodes','ruler','compact'].includes(style) ? style : 'nodes';
      this.bar.dataset.navStyle = this.style;
      this.nav.ui.tooltip.dataset.navStyle = this.style;
      this.nav.ui.track.inert = this.style === 'compact';
      this.bar.tabIndex = this.style === 'compact' ? 0 : -1;
      if (this.style === 'compact') {
        this.bar.setAttribute('role','button');
        this.bar.setAttribute('aria-label','展开对话目录');
      } else {
        this.bar.removeAttribute('role');
        this.bar.removeAttribute('aria-label');
      }
      this.dock.hidden = this.style === 'compact';
      this.nav.hideTooltip(true);
      this.position();
      this.refresh();
    }
    position() {
      const rect = this.bar.getBoundingClientRect();
      const width = Math.min(318, Math.max(120, innerWidth - 16));
      const leftSide = rect.left + rect.width / 2 > innerWidth / 2;
      const mid = rect.top + rect.height / 2;
      // Leave the rail's existing scroll thumb reachable at mid-height.
      this.dock.style.left = Math.min(innerWidth - 32, Math.max(0, leftSide ? rect.left - 52 : rect.right + 20)) + 'px';
      this.dock.style.top = Math.max(0, mid - 18) + 'px';
      if (!this.open) return;
      this.panel.style.width = width + 'px';
      const x = leftSide ? rect.left - width - 8 : rect.right + 8;
      this.panel.style.left = Math.max(8, Math.min(x, innerWidth - width - 8)) + 'px';
      const height = this.panel.offsetHeight;
      this.panel.style.top = Math.max(8, Math.min(mid - height / 2, innerHeight - height - 8)) + 'px';
    }
    setOpen(open, focus = false) {
      clearTimeout(this.closeTimer);
      const changed = this.open !== open;
      this.open = open;
      this.panel.hidden = !open;
      this.trigger.setAttribute('aria-expanded', String(open));
      if (this.style === 'compact') this.bar.setAttribute('aria-expanded', String(open));
      if (open && changed) { this.refresh(); this.position(); }
      if (focus && open) this.input.focus({ preventScroll: true });
      if (!open) { this.input.value = ''; this.cursor = -1; }
    }
    refresh() {
      if (!this.open) return;
      const query = this.input.value.trim().toLocaleLowerCase();
      const fragment = document.createDocumentFragment();
      const oldFocus = this.rows.contains(document.activeElement) ? document.activeElement.dataset.id : '';
      let count = 0;
      this.nav.markers.forEach((marker, index) => {
        if (query && !marker.summary.toLocaleLowerCase().includes(query)) return;
        const row = document.createElement('button');
        row.type = 'button'; row.dataset.id = marker.id;
        const ordinal = document.createElement('small');
        ordinal.textContent = String(index + 1);
        const title = document.createElement('span');
        title.textContent = marker.summary || '未命名问题';
        row.append(ordinal, title);
        if (this.nav.starred.has(marker.id)) {
          const star = document.createElement('b');
          star.textContent = '★'; star.setAttribute('aria-label','已收藏'); row.append(star);
        }
        fragment.append(row);
        count++;
      });
      if (!count) {
        const empty = document.createElement('p');
        empty.textContent = '没有匹配的问题'; fragment.append(empty);
      }
      this.rows.replaceChildren(fragment);
      this.count.textContent = count + ' 轮';
      this.cursor = Math.min(this.cursor, count - 1);
      this.active();
      if (oldFocus) this.rows.querySelector('[data-id="' + CSS.escape(oldFocus) + '"]')?.focus({ preventScroll: true });
      this.position();
    }
    active() {
      if (!this.open) return;
      this.rows.querySelector('[aria-current]')?.removeAttribute('aria-current');
      const id = this.nav.activeTurnId;
      if (id) this.rows.querySelector('[data-id="' + CSS.escape(id) + '"]')?.setAttribute('aria-current', 'location');
    }
    select(id) {
      if (!this.pinned) this.setOpen(false);
      this.nav.queueOrRunTimelineJump(id, { forceTimelineJump: true });
    }
    keydown(event) {
      event.stopPropagation();
      const items = [...this.rows.querySelectorAll('button')];
      if (event.key === 'Escape') {
        event.preventDefault();
        const target = this.style === 'compact' ? this.bar : this.trigger;
        target.focus({ preventScroll: true }); this.setOpen(false);
      } else if (['ArrowDown','ArrowUp'].includes(event.key) && items.length) {
        event.preventDefault();
        const here = items.indexOf(document.activeElement);
        this.cursor = here < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1)
          : Math.max(0, Math.min(items.length - 1, here + (event.key === 'ArrowDown' ? 1 : -1)));
        items[this.cursor].focus();
      } else if (event.key === 'Enter' && event.target === this.input && items.length) {
        event.preventDefault(); this.select(items[0].dataset.id);
      }
    }
    destroy() {
      this.life.abort(); clearTimeout(this.closeTimer); clearTimeout(this.dockTimer);
      this.dock.remove(); this.panel.remove();
    }
  }
  globalThis.ChatNavDirectory = ConversationDirectory;
})();
