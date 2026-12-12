(() => {
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
  class ReadingControls {
    constructor(nav) {
      this.nav = nav;
      this.bar = nav.ui.timelineBar;
      this.life = new AbortController();
      const on = (node, name, callback, options = {}) =>
        node.addEventListener(name, callback, { ...options, signal: this.life.signal });
      this.grip = document.createElement('span');
      this.grip.className = 'ct-axis-grip';
      this.grip.title = '拖动导航轴';
      this.bar.append(this.grip);
      this.button = document.createElement('button');
      this.button.className = 'ct-return ct-highlighter-ui';
      this.button.type = 'button';
      this.button.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 4-5 5 5 5M4 9h10a6 6 0 0 1 0 12h-2"/></svg>';
      this.button.setAttribute('aria-label', '返回跳转前位置');
      this.button.hidden = true;
      document.body.append(this.button);
      on(this.button, 'click', () => this.goBack());
      on(this.bar, 'pointerdown', event => this.startDrag(event));
      on(this.bar, 'pointermove', event => this.moveDrag(event));
      on(this.bar, 'pointerup', event => this.endDrag(event, true));
      on(this.bar, 'pointercancel', event => this.endDrag(event, false));
      on(this.bar, 'lostpointercapture', event => this.endDrag(event, false));
      on(this.bar, 'click', event => {
        if (performance.now() < this.ignoreClickUntil) {
          event.stopImmediatePropagation(); event.preventDefault();
        }
      }, { capture: true });
      on(window, 'resize', () => this.place());
    }
    setPreferences(prefs) {
      this.prefs = prefs;
      this.bar.classList.toggle('ct-draggable', prefs.axisDraggable);
      if (!prefs.returnReading) this.clearOrigin();
      this.place();
    }
    startDrag(event) {
      if (!this.prefs?.axisDraggable || event.button !== 0 || !event.isPrimary ||
          event.target.closest('.timeline-dot,button,input')) return;
      const rect = this.bar.getBoundingClientRect();
      this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, moved: false };
      this.bar.setPointerCapture(event.pointerId);
    }
    moveDrag(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx,dy) < 5) return;
      drag.moved = true;
      const maxX = Math.max(1, innerWidth - this.bar.offsetWidth);
      const maxY = Math.max(1, innerHeight - this.bar.offsetHeight);
      drag.position = { x: clamp((drag.left + dx) / maxX, 0, 1), y: clamp((drag.top + dy) / maxY, 0, 1) };
      this.place(drag.position);
    }
    endDrag(event, save) {
      if (!this.drag || this.drag.id !== event.pointerId) return;
      const drag = this.drag;
      this.drag = null;
      if (this.bar.hasPointerCapture(event.pointerId)) this.bar.releasePointerCapture(event.pointerId);
      if (drag.moved) {
        this.ignoreClickUntil = performance.now() + 350;
        if (save) chrome.storage.local.set({ axisPosition: drag.position });
        else this.place();
      }
    }
    place(position = this.prefs?.axisPosition) {
      if (this.prefs?.axisDraggable && Number.isFinite(position?.x) && Number.isFinite(position?.y)) {
        this.bar.style.left = Math.round(clamp(position.x,0,1) * Math.max(0,innerWidth - this.bar.offsetWidth)) + 'px';
        this.bar.style.top = Math.round(clamp(position.y,0,1) * Math.max(0,innerHeight - this.bar.offsetHeight)) + 'px';
        this.bar.style.right = 'auto';
      } else {
        for (const key of ['top','left','right']) this.bar.style.removeProperty(key);
      }
      this.nav.updateSlider();
      this.nav.directory?.position();
      if (this.button.hidden) return;
      const rect = this.bar.getBoundingClientRect();
      this.button.classList.toggle('ct-return-on-right', rect.left > innerWidth / 2);
      const left = rect.left > innerWidth / 2 ? rect.left - this.button.offsetWidth - 8 : rect.right + 8;
      this.button.style.left = clamp(left, 4, innerWidth - this.button.offsetWidth - 4) + 'px';
      this.button.style.top = clamp(rect.bottom - this.button.offsetHeight, 4, innerHeight - this.button.offsetHeight - 4) + 'px';
    }
    clearOrigin() {
      this.origin = null; this.pending = null; this.button.hidden = true;
    }
    viewport() {
      const scroller = this.nav.scrollContainer;
      return scroller === document.scrollingElement ? { top: 0, height: innerHeight } : scroller.getBoundingClientRect();
    }
    capture(targetId) {
      if (!this.prefs?.returnReading) return;
      const nav = this.nav;
      const viewport = this.viewport();
      const line = viewport.top + Math.min(90, viewport.height * .15);
      // The reading line can be deep inside an answer while its question is above the viewport.
      const visible = nav.pageAdapter.getMountedUserTurns(nav.conversationContainer).map(row => {
        const turn = row.closest('[data-turn-key]') || row;
        const rect = turn.getBoundingClientRect();
        return { turn, distance: Math.max(rect.top - line, line - rect.bottom, 0) };
      }).sort((a,b) => a.distance - b.distance);
      const turn = visible[0]?.turn;
      if (!turn) { this.pending = null; return; }
      const id = turn.dataset.turnKey;
      const paragraphs = [...turn.querySelectorAll('p,pre,li,[data-markdown-text-style]')];
      const segment = paragraphs.filter(node => node.getBoundingClientRect().top <= line).at(-1);
      this.pending = { targetId, id, relativeTop: turn.getBoundingClientRect().top - viewport.top,
        index: segment ? paragraphs.indexOf(segment) : -1, text: segment?.textContent.slice(0,100),
        segmentTop: segment ? segment.getBoundingClientRect().top - viewport.top : 0 };
    }
    transition(state, session) {
      const pending = this.pending;
      if (!pending || session.targetId !== pending.targetId) return;
      if (!pending.requestId && ['revealing','ready','animating'].includes(state)) pending.requestId = session.requestId;
      if (session.requestId !== pending.requestId) return;
      if (state === 'failed' || state === 'cancelled') { this.pending = null; return; }
      if (state !== 'completed') return;
      this.origin = pending; this.pending = null;
      this.button.hidden = false;
      this.place();
    }
    async goBack() {
      const { origin, nav } = this;
      if (!origin || this.restoring) return;
      if (!nav.markerMap.has(origin.id)) {
        this.clearOrigin();
        nav.setNavigationStatus('原阅读位置不在当前分支', null, 3000);
        return;
      }
      this.pending = null;
      this.restoring = true;
      const controller = new AbortController();
      this.restoreController = controller;
      let success;
      try { success = await nav.locateTurn(origin.id, controller.signal, { fromReturn: true }); }
      finally { this.restoring = false; this.restoreController = null; }
      if (!success || this.origin !== origin || nav.destroyed) return;
      const element = nav.resolvePendingJumpTarget({ targetId: origin.id })?.targetElement;
      const turn = element?.closest('[data-turn-key]') || element;
      if (!turn) return;
      nav.cancelScrollCorrection();
      nav.unlockScrollAnchoring();
      nav.releaseActiveNavigationLock();
      const segment = turn.querySelectorAll('p,pre,li,[data-markdown-text-style]')[origin.index];
      const match = segment && segment.textContent.slice(0,100) === origin.text;
      const target = match ? segment : turn;
      const viewport = this.viewport();
      nav.scrollContainer.scrollTop += target.getBoundingClientRect().top - viewport.top - (match ? origin.segmentTop : origin.relativeTop);
      nav.scheduleScrollSync();
      this.clearOrigin();
    }
    destroy() { this.restoreController?.abort(); this.life.abort(); this.button.remove(); this.grip.remove(); }
  }
  globalThis.ChatNavReadingControls = ReadingControls;
})();
