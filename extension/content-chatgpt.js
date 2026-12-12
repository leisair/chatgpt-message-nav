const InitialJumpUtils = globalThis.ChatGPTInitialJumpUtils;
const ConversationUtils = globalThis.ChatGPTConversationUtils;
const NavigationControllerApi = globalThis.ChatGPTNavigationController;
const PageAdapterApi = globalThis.ChatGPTPageAdapter;
const DiagnosticsApi = globalThis.ChatGPTTimelineDiagnostics;

const SMOOTH_JUMP_MS = 280;

class TimelineManager {
    constructor(retiredTurns = new WeakMap()) {
        this.destroyed = false;
        this.cancelMountedTurnWait = null;
        this.retiredTurns = retiredTurns;
        this.scrollContainer = null;
        this.conversationContainer = null;
        this.markers = [];
        this.activeTurnId = null;
        this.ui = { timelineBar: null, tooltip: null };
        this.isScrolling = false;

        this.mutationObserver = null;
        this.resizeObserver = null;
        this.intersectionObserver = null;
        this.themeObserver = null; // observe theme class changes to refresh geometry
        this.visibleUserTurns = new Set();
        this.observedUserTurns = new Set();
        this.conversationIndexTimer = null;
        this.lastConversationIndexRequestAt = 0;
        this.onTimelineBarClick = null;
        this.onScroll = null;
        this.onTimelineBarOver = null;
        this.onTimelineBarOut = null;
        this.onTimelineBarFocusIn = null;
        this.onTimelineBarFocusOut = null;
        this.onWindowResize = null;
        this.onTimelineWheel = null;
        this.scrollRafId = null;
        this.scrollCorrectionRafId = null;
        this.scrollCorrectionSession = 0;
        this.initialJumpRafId = null;
        this.initialJumpReady = false;
        this.initialJumpStableFrames = 0;
        this.initialJumpMetrics = null;
        this.initialJumpStartedAt = 0;
        this.initialJumpReadyDeadline = 0;
        this.pendingInitialJump = null;
        this.pendingVirtualJumpId = null;
        this.virtualJumpSession = null;
        this.virtualJumpTimers = new Set();
        this.navigationStatusTimer = null;
        this.timelineUiFreeze = null;
        this.timelineUiFreezeTimer = null;
        this.onManualVirtualScrollIntent = null;
        this.completeConversationTurns = [];
        this.scrollAnchoringRestoreValue = null;
        this.scrollAnchoringLockCount = 0;
        this.lastActiveChangeTime = 0;
        this.minActiveChangeInterval = 120; // ms
        this.pendingActiveId = null;
        this.activeChangeTimer = null;
        this.activeNavigationLock = null;
        this.activeNavigationLockTimer = null;
        this.tooltipHideDelay = 100;
        this.tooltipHideTimer = null;
        this.measureEl = null; // legacy DOM measurer (kept as fallback)
        this.truncateCache = new Map();
        this.measureCanvas = null;
        this.measureCtx = null;
        this.showRafId = null;
        this.currentTooltipDot = null;
        // Long-canvas scrollable track (Linked mode)
        this.ui.track = null;
        this.ui.trackContent = null;
        this.scale = 1;
        this.contentHeight = 0;
        this.yPositions = [];
        this.markerScrollPositions = [];
        this.positionsDirty = true;
        this.visibleRange = { start: 0, end: -1 };
        this.firstUserTurnOffset = 0;
        this.contentSpanPx = 1;
        this.usePixelTop = false; // fallback when CSS var positioning is unreliable
        this._cssVarTopSupported = null;
        // Left-side slider (only controls timeline scroll)
        this.ui.slider = null;
        this.ui.sliderHandle = null;
        this.sliderDragging = false;
        this.sliderFadeTimer = null;
        this.sliderFadeDelay = 1000;
        this.sliderAlwaysVisible = false; // show slider persistently when scrollable
        this.onSliderDown = null;
        this.onSliderMove = null;
        this.onSliderUp = null;
        this.markersVersion = 0;
        // Debug perf
        this.debugPerf = false;
        try { this.debugPerf = (localStorage.getItem('chatgptTimelineDebugPerf') === '1'); } catch {}
        this.onVisualViewportResize = null;
        
        this.debouncedRecalculateAndRender = this.debounce(this.recalculateAndRenderMarkers, 350);

        // Summary cache: retain text when ChatGPT virtualizes off-screen elements
        this.summaryCache = new Map();
        // Star/Highlight feature state
        this.starred = new Set();
        this.markerMap = new Map();
        this.conversationId = this.extractConversationIdFromPath(location.pathname);
        this.diagnostics = new DiagnosticsApi.TimelineDiagnosticBuffer({ limit: 120 });
        this.navigationController = new NavigationControllerApi.NavigationSessionController({
            onTransition: ({ previousState, state, session }) => {
                this.savedNavigation?.transition(state, session);
                this.reading?.transition(state, session);
                this.diagnostics.record('navigation-state', {
                    conversationId: session.conversationId,
                    requestId: session.requestId,
                    targetId: session.targetId,
                    targetIndex: session.targetIndex,
                    previousState,
                    state,
                    strategy: session.strategy,
                    reason: session.reason,
                    durationMs: state === 'completed' || state === 'failed' || state === 'cancelled'
                        ? Math.max(0, (session.finishedAt || Date.now()) - session.startedAt)
                        : undefined
                });
            }
        });
        this.pageAdapter = new PageAdapterApi.ChatGPTPageAdapter({
            target: document,
            conversationId: this.conversationId,
            retiredTurns: this.retiredTurns,
            conversationUtils: ConversationUtils
        });
        // Long-press gesture state
        this.longPressDuration = 550; // ms
        this.longPressMoveTolerance = 6; // px
        this.longPressTimer = null;
        this.longPressTriggered = false;
        this.pressStartPos = null;
        this.pressTargetDot = null;
        this.suppressClickUntil = 0;
        this.suppressActiveUntil = 0;
        // Cross-tab sync
        this.onStorage = null;
    }

    perfStart(name) {
        if (!this.debugPerf) return;
        try { performance.mark(`tg-${name}-start`); } catch {}
    }

    perfEnd(name) {
        if (!this.debugPerf) return;
        try {
            performance.mark(`tg-${name}-end`);
            performance.measure(`tg-${name}`, `tg-${name}-start`, `tg-${name}-end`);
            const entries = performance.getEntriesByName(`tg-${name}`).slice(-1)[0];
            if (entries) console.debug(`[TimelinePerf] ${name}: ${Math.round(entries.duration)}ms`);
        } catch {}
    }

    async init() {
        const elementsFound = await this.findCriticalElements();
        if (!elementsFound || this.destroyed || this.conversationId !== this.extractConversationIdFromPath(location.pathname)) return;
        this.pageAdapter.setConversationId(this.conversationId);
        
        this.injectTimelineUI();
        if (this.oneShot) {
            for (const el of [this.ui.timelineBar, this.ui.slider, this.ui.tooltip]) el.style.visibility = 'hidden';
        } else if (globalThis.ChatNavDirectory) {
            this.directory = new globalThis.ChatNavDirectory(this);
            this.reading = new globalThis.ChatNavReadingControls(this);
        }
        if (globalThis.ChatNavPreferences) {
            // Apply the stored motion policy before exposing any indexed click
            // targets, including a one-shot lookup from the saved library.
            await new Promise(ready => {
                this.stopPreferences = globalThis.ChatNavPreferences.observe(prefs => {
                    this.instantJumps = prefs.jumpMotion === 'instant';
                    if (this.directory && this.directory.style !== prefs.axisStyle) {
                        this.directory.setStyle(prefs.axisStyle);
                        this.updateTimelineGeometry();
                        this.syncTimelineTrackToMain();
                        this.updateVirtualRangeAndRender();
                    }
                    this.reading?.setPreferences(prefs);
                    ready();
                });
            });
            if (this.destroyed) return;
        }
        this.setupEventListeners();
        this.setupObservers();
        // Force an immediate first build so dots appear without waiting for mutations
        try {
            this.recalculateAndRenderMarkers();
        } catch {
            this.diagnostics.record('initial-render-failed', {
                conversationId: this.conversationId,
                reason: 'marker-render-exception'
            });
        }
        if (this.oneShot) {
            this.startInitialJumpReadinessWatch();
            return;
        }
        // Load persisted star markers for current conversation
        this.conversationId = this.extractConversationIdFromPath(location.pathname);
        this.loadStars();
        this.stopLibrary = globalThis.ChatNavPage?.observe('star', this.conversationId, (items, removed) => {
            const next = new Set(this.starred);
            for (const item of removed) next.delete(item.id);
            for (const item of items) next.add(item.id);
            if (next.size === this.starred.size && [...next].every(id => this.starred.has(id))) return;
            this.starred = next;
            this.saveStars();
            for (const marker of this.markers) {
                marker.starred = this.starred.has(marker.id);
                marker.dotElement?.classList.toggle('starred', marker.starred);
                marker.dotElement?.setAttribute('aria-pressed', String(marker.starred));
            }
            this.directory?.refresh();
        });
        // After loading stars, sync current markers/dots to reflect star state immediately
        try {
            for (let i = 0; i < this.markers.length; i++) {
                const m = this.markers[i];
                const want = this.starred.has(m.id);
                if (m.starred !== want) {
                    m.starred = want;
                    if (m.dotElement) {
                        try {
                            m.dotElement.classList.toggle('starred', m.starred);
                            m.dotElement.setAttribute('aria-pressed', m.starred ? 'true' : 'false');
                        } catch {}
                    }
                }
            }
        } catch {}
        // Initial rendering will be triggered by observers; avoid duplicate delayed re-render
        this.startInitialJumpReadinessWatch();
    }

    async findCriticalElements() {
        const firstTurn = await this.waitForMountedTurn();
        if (!firstTurn) return false;
        this.conversationContainer = this.pageAdapter.findConversationRoot(document);
        if (!this.conversationContainer) return false;

        this.scrollContainer = this.getScrollableAncestor(this.conversationContainer);
        return this.scrollContainer !== null;
    }
    
    injectTimelineUI() {
        // Idempotent: ensure bar exists, then ensure track + content exist
        let timelineBar = document.querySelector('.chatgpt-timeline-bar');
        if (!timelineBar) {
            timelineBar = document.createElement('div');
            timelineBar.className = 'chatgpt-timeline-bar';
            document.body.appendChild(timelineBar);
        }
        this.ui.timelineBar = timelineBar;
        // Track + content
        let track = this.ui.timelineBar.querySelector('.timeline-track');
        if (!track) {
            track = document.createElement('div');
            track.className = 'timeline-track';
            this.ui.timelineBar.appendChild(track);
        }
        let trackContent = track.querySelector('.timeline-track-content');
        if (!trackContent) {
            trackContent = document.createElement('div');
            trackContent.className = 'timeline-track-content';
            track.appendChild(trackContent);
        }
        this.ui.track = track;
        this.ui.trackContent = trackContent;
        // Ensure external left-side slider exists (outside the bar)
        let slider = document.querySelector('.timeline-left-slider');
        if (!slider) {
            slider = document.createElement('div');
            slider.className = 'timeline-left-slider';
            const handle = document.createElement('div');
            handle.className = 'timeline-left-handle';
            slider.appendChild(handle);
            document.body.appendChild(slider);
        }
        this.ui.slider = slider;
        this.ui.sliderHandle = slider.querySelector('.timeline-left-handle');
        // Visibility will be controlled by updateSlider() based on scrollable state
        if (!this.ui.tooltip) {
            const tip = document.createElement('div');
            tip.className = 'timeline-tooltip';
            tip.setAttribute('role', 'tooltip');
            tip.id = 'chatgpt-timeline-tooltip';
            document.body.appendChild(tip);
            this.ui.tooltip = tip;
            // Hidden measurement node for legacy DOM truncation (fallback)
            if (!this.measureEl) {
                const m = document.createElement('div');
                m.setAttribute('aria-hidden', 'true');
                m.style.position = 'fixed';
                m.style.left = '-9999px';
                m.style.top = '0px';
                m.style.visibility = 'hidden';
                m.style.pointerEvents = 'none';
                const cs = getComputedStyle(tip);
                Object.assign(m.style, {
                    backgroundColor: cs.backgroundColor,
                    color: cs.color,
                    fontFamily: cs.fontFamily,
                    fontSize: cs.fontSize,
                    lineHeight: cs.lineHeight,
                    padding: cs.padding,
                    border: cs.border,
                    borderRadius: cs.borderRadius,
                    whiteSpace: 'normal',
                    wordBreak: 'break-word',
                    maxWidth: 'none',
                    display: 'block',
                    transform: 'none',
                    transition: 'none'
                });
                // Ensure no clamping interferes with measurement
                try { m.style.webkitLineClamp = 'unset'; } catch {}
                document.body.appendChild(m);
                this.measureEl = m;
            }
            // Create canvas for text layout based truncation (primary)
            if (!this.measureCanvas) {
                this.measureCanvas = document.createElement('canvas');
                this.measureCtx = this.measureCanvas.getContext('2d');
            }
        }
    }

    requestConversationIndex() {
        this.pageAdapter.requestConversationIndex();
    }

    scheduleConversationIndex() {
        if (this.destroyed || this.conversationIndexTimer !== null) return;
        const remaining = 350 - (Date.now() - this.lastConversationIndexRequestAt);
        const request = () => {
            this.conversationIndexTimer = null;
            if (this.destroyed) return;
            this.lastConversationIndexRequestAt = Date.now();
            this.requestConversationIndex();
        };
        if (remaining <= 0) request();
        else this.conversationIndexTimer = setTimeout(request, remaining);
    }

    applyConversationIndex(snapshot) {
        if (this.destroyed || this.conversationId !== this.extractConversationIdFromPath(location.pathname)) return;
        const conversationId = String(snapshot?.conversationId || '').trim();
        if (!conversationId || conversationId !== this.conversationId || !Array.isArray(snapshot?.turns)) return;
        let turns = snapshot.turns.map(turn => ({
            id: String(turn?.id || '').trim(),
            summary: this.normalizeText(turn?.summary || '')
        })).filter(turn => turn.id);
        if (!turns.length) return;
        if (!snapshot.complete) {
            turns = ConversationUtils.mergeTurnWindow(this.markers, turns) || turns;
        }
        const navigation = this.navigationController.getCurrent();
        const nextOrder = new Map(turns.map((turn, index) => [turn.id, index]));
        let previousIndex = -1;
        // Revealing history can refresh summaries or expand the same branch.
        // That refresh belongs to the current jump; cancelling it here releases
        // the native key before the target can finish mounting/animating.
        const preservesNavigation = navigation?.conversationId === conversationId
            && nextOrder.has(navigation.targetId)
            && this.markers.length > 0
            && this.markers.every(marker => {
                const index = nextOrder.get(marker.id);
                if (index === undefined || index <= previousIndex) return false;
                previousIndex = index;
                return true;
            });
        if (preservesNavigation) {
            navigation.targetIndex = nextOrder.get(navigation.targetId);
        } else {
            this.cancelSmoothScroll();
            this.cancelVirtualJump({ reason: 'conversation-index-changed' });
        }
        this.completeConversationTurns = turns;
        this.diagnostics.record('conversation-index', {
            conversationId,
            revision: snapshot.revision,
            markerCount: turns.length,
            mountedCount: this.pageAdapter.getMountedUserTurns(this.conversationContainer).length
        });
        for (const turn of turns) {
            if (turn.summary) this.summaryCache.set(turn.id, turn.summary);
        }
        this.recalculateAndRenderMarkers();
    }

    recalculateAndRenderMarkers() {
        if (this.destroyed || this.conversationId !== this.extractConversationIdFromPath(location.pathname)) return;
        this.perfStart('recalc');
        if (!this.conversationContainer || !this.ui.timelineBar || !this.scrollContainer) return;

        const userTurnElements = this.pageAdapter.getMountedUserTurns(this.conversationContainer);
        const hasKnownTurns = this.completeConversationTurns.length > 0;
        const preserveTimelineUi = this.isTimelineUiFrozen();
        // Reset visible window to avoid cleaning with stale indices after rebuild
        if (!preserveTimelineUi) this.visibleRange = { start: 0, end: -1 };
        // If the conversation is transiently empty (branch switching), don't wipe UI immediately
        if (userTurnElements.length === 0 && !hasKnownTurns) {
            if (!this.zeroTurnsTimer) {
                this.zeroTurnsTimer = setTimeout(() => {
                    this.zeroTurnsTimer = null;
                    this.recalculateAndRenderMarkers();
                }, 350);
            }
            return;
        }
        if (this.zeroTurnsTimer) { try { clearTimeout(this.zeroTurnsTimer); } catch {} this.zeroTurnsTimer = null; }
        // Extract React fiber text for virtualized elements before building markers
        const previousMarkersById = new Map(this.markers.map(marker => [marker.id, marker]));
        // A virtual target briefly mounts additional turns. Keep the existing
        // dots in place during that hand-off so the timeline itself does not
        // blink while the page is beginning its controlled scroll.
        if (!preserveTimelineUi) {
            (this.ui.trackContent || this.ui.timelineBar).querySelectorAll('.timeline-dot').forEach(n => n.remove());
        }

        const renderedTurnsById = new Map(userTurnElements.map(el => [this.pageAdapter.getTurnIdFromElement(el), el]));
        let known = this.completeConversationTurns;
        const snapshot = this.pageAdapter.getSnapshot();
        if (!snapshot?.complete) {
            const mounted = [...renderedTurnsById].filter(([id]) => id).map(([id, el]) =>
                ({ id, summary: this.resolveSummary(el) }));
            const previous = known.length ? known : this.markers;
            known = ConversationUtils.mergeTurnWindow(previous, mounted)
                || (snapshot || !mounted.length ? known : mounted);
            // Keep the metadata for recycled rows, never the disconnected DOM.
            this.completeConversationTurns = known.map(({ id, summary }) => ({ id, summary }));
        }
        const turnSources = known.map(({ id, summary }) => ({
            id, summary, element: renderedTurnsById.get(id) || null
        }));
        if (!turnSources.length) return;

        const measurement = this.captureScrollMeasurement();
        const measuredPositions = turnSources.map(turn => turn.element ? this.getElementScrollAnchorTop(turn.element, measurement) : NaN);
        const previousRatiosById = new Map(this.markers.map(marker => [marker.id, marker.baseN ?? marker.n ?? 0]));
        const previousRatios = turnSources.map(turn => previousRatiosById.get(turn.id));
        const markerRatios = snapshot || turnSources.some(turn => !turn.element)
            ? turnSources.map((_, index) => turnSources.length <= 1 ? 0 : index / (turnSources.length - 1))
            : InitialJumpUtils.normalizeMarkerRatios({
                positions: measuredPositions,
                previous: previousRatios,
                preservePreviousOnSkew: previousRatiosById.size > 0
            });

        // Build markers with normalized position along conversation
        this.markerMap.clear();
        this.markers = turnSources.map((turn, index) => {
            let n = markerRatios[index];
            n = Math.max(0, Math.min(1, n));
            const m = {
                id: turn.id,
                index,
                element: turn.element,
                summary: this.normalizeText(turn.summary || (turn.element ? this.resolveSummary(turn.element) : '')),
                n,
                baseN: n,
                dotElement: previousMarkersById.get(turn.id)?.dotElement?.isConnected
                    ? previousMarkersById.get(turn.id).dotElement
                    : null,
                starred: false,
            };
            try { m.starred = this.starred.has(m.id); } catch {}
            this.markerMap.set(m.id, m);
            return m;
        });
        this.refreshMarkerScrollPositions(measuredPositions);
        this.updateIntersectionObserverTargets(userTurnElements);
        // Bump version after markers are rebuilt to invalidate concurrent passes
        this.markersVersion++;
        this.directory?.refresh();

        // Compute geometry and virtualize render. During a virtual jump this
        // work is deferred until the page animation finishes, preventing a
        // track re-centre or dot remount from being visible mid-transition.
        if (!preserveTimelineUi) this.updateTimelineGeometry();
        if (!this.activeTurnId && this.markers.length > 0) {
            this.activeTurnId = this.markers[this.markers.length - 1].id;
        }
        if (!preserveTimelineUi) {
            this.syncTimelineTrackToMain();
            this.updateVirtualRangeAndRender();
        }
        // Ensure active class is applied after dots are created
        this.updateActiveDotUI();
        if (!preserveTimelineUi) this.scheduleScrollSync();
        this.completePendingVirtualJump();
        this.perfEnd('recalc');
    }
    
    setupObservers() {
        this.mutationObserver = new MutationObserver(records => this.handleConversationMutations(records));
        this.observeConversationMutations();
        // Resize: update long-canvas geometry and virtualization
        this.resizeObserver = new ResizeObserver(() => {
            this.updateTimelineGeometry();
            this.syncTimelineTrackToMain();
            this.updateVirtualRangeAndRender();
        });
        // Message offsets remain stable during ordinary scrolling. Images,
        // streamed replies and virtual rows can change them without a scroll.
        this.messageResizeObserver = new ResizeObserver(() => {
            this.positionsDirty = true;
            this.scheduleScrollSync();
        });
        this.messageResizeObserver.observe(this.conversationContainer);
        this.messageResizeObserver.observe(this.scrollContainer);
        if (this.ui.timelineBar) {
            this.resizeObserver.observe(this.ui.timelineBar);
        }

        this.intersectionObserver = new IntersectionObserver(entries => {
            // Maintain which user turns are currently visible
            entries.forEach(entry => {
                const target = entry.target;
                if (entry.isIntersecting) {
                    this.visibleUserTurns.add(target);
                } else {
                    this.visibleUserTurns.delete(target);
                }
            });

            // Defer active state decision to scroll-based computation
            this.scheduleScrollSync();
        }, { 
            root: this.scrollContainer,
            threshold: 0.1,
            rootMargin: "-40% 0px -59% 0px"
        });

        this.updateIntersectionObserverTargets();

        // Observe theme toggles (e.g., html.dark) to refresh geometry immediately
        try {
            if (!this.themeObserver) {
                this.themeObserver = new MutationObserver(() => {
                    this.updateTimelineGeometry();
                    this.syncTimelineTrackToMain();
                    this.updateVirtualRangeAndRender();
                });
            }
            this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        } catch {}
    }

    observeConversationMutations() {
        this.mutationObserver.observe(this.conversationContainer, {
            childList: true, characterData: true, subtree: true, attributes: true,
            attributeFilter: ['data-turn-key', 'data-user-message-bubble', 'data-chatgpt-search-unit-key', 'style', 'class']
        });
    }

    handleConversationMutations(records) {
        if (this.destroyed) return;
        const userSelector = '[data-user-message-bubble], [data-chatgpt-search-unit-key$=":user"]';
        const structureSelector = `[data-turn-key], ${userSelector}`;
        let structureChanged = !this.conversationContainer?.isConnected;
        let userTextChanged = false;
        let layoutChanged = false;
        for (const record of records) {
            const target = record.target?.nodeType === Node.ELEMENT_NODE ? record.target : record.target?.parentElement;
            if (record.attributeName === 'style' || record.attributeName === 'class') {
                // A virtualizer can translate a row without resizing it.
                // Anchor positions change, but the question index stays valid.
                if (!target?.closest('.chatgpt-timeline-bar,.timeline-left-slider,.ct-highlighter-ui,.timeline-tooltip,.timeline-navigation-status')) {
                    const turn = target?.closest('[data-turn-key]');
                    if (!turn || target === turn || target.matches(userSelector)) layoutChanged = true;
                }
                continue;
            }
            if (target?.closest?.(userSelector)) userTextChanged = true;
            if (record.type === 'attributes') structureChanged = true;
            if (record.type !== 'childList') continue;
            for (const node of [...record.addedNodes, ...record.removedNodes]) {
                if (node.nodeType !== Node.ELEMENT_NODE) continue;
                if (node.matches(structureSelector) || node.querySelector(structureSelector)) structureChanged = true;
            }
        }
        if (layoutChanged || structureChanged || userTextChanged) this.positionsDirty = true;
        if (layoutChanged) this.scheduleScrollSync();
        if (structureChanged) {
            try { this.ensureContainersUpToDate(); } catch {}
            this.updateIntersectionObserverTargets();
        }
        // Native reveal targets can mount for only this mutation batch. Never
        // put this hand-off behind ordinary indexing or marker debouncing.
        if (this.pendingVirtualJumpId) this.completePendingVirtualJump();
        if (structureChanged || userTextChanged) {
            this.scheduleConversationIndex();
            this.debouncedRecalculateAndRender();
        }
    }

    // Ensure our conversation/scroll containers are still current after DOM replacements
    ensureContainersUpToDate() {
        if (this.destroyed) return;
        const newConv = this.pageAdapter.findConversationRoot(document);
        if (!newConv) return;
        if (newConv && newConv !== this.conversationContainer) {
            // Rebind observers and listeners to the new conversation root
            this.rebindConversationContainer(newConv);
        }
    }

    rebindConversationContainer(newConv) {
        const nextScrollContainer = this.getScrollableAncestor(newConv);
        if (nextScrollContainer !== this.scrollContainer && this.virtualJumpSession) {
            this.cancelSmoothScroll();
            this.cancelVirtualJump({ reason: 'scroll-container-changed' });
        }
        // Detach old listeners
        if (this.scrollContainer && this.onScroll) {
            try { this.scrollContainer.removeEventListener('scroll', this.onScroll); } catch {}
        }
        try { this.mutationObserver?.disconnect(); } catch {}
        try { this.intersectionObserver?.disconnect(); } catch {}
        this.messageResizeObserver?.disconnect();
        this.messageResizeObserver?.observe(newConv);
        this.messageResizeObserver?.observe(nextScrollContainer);
        this.observedUserTurns.clear();
        this.visibleUserTurns.clear();

        this.conversationContainer = newConv;

        this.scrollContainer = nextScrollContainer;
        // Reattach scroll listener
        this.onScroll = () => {
            this.scheduleScrollSync();
        };
        this.scrollContainer.addEventListener('scroll', this.onScroll, { passive: true });

        // Recreate IntersectionObserver with new root
        this.intersectionObserver = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                const target = entry.target;
                if (entry.isIntersecting) { this.visibleUserTurns.add(target); }
                else { this.visibleUserTurns.delete(target); }
            });
            this.scheduleScrollSync();
        }, { root: this.scrollContainer, threshold: 0.1, rootMargin: "-40% 0px -59% 0px" });
        this.updateIntersectionObserverTargets();

        // Re-observe mutations on the new conversation container
        this.observeConversationMutations();

        this.scheduleConversationIndex();
        // Force a recalc right away to rebuild markers
        this.recalculateAndRenderMarkers();
    }

    updateIntersectionObserverTargets(userTurns = null) {
        if (!this.intersectionObserver || !this.conversationContainer) return;
        const next = new Set(userTurns || this.pageAdapter.getMountedUserTurns(this.conversationContainer));
        for (const el of this.observedUserTurns) {
            if (next.has(el)) continue;
            this.intersectionObserver.unobserve(el);
            this.messageResizeObserver?.unobserve(el);
            this.observedUserTurns.delete(el);
            this.visibleUserTurns.delete(el);
        }
        for (const el of next) {
            if (this.observedUserTurns.has(el)) continue;
            this.intersectionObserver.observe(el);
            this.messageResizeObserver?.observe(el);
            this.observedUserTurns.add(el);
        }
    }

    setupEventListeners() {
        this.onTimelineBarClick = (e) => {
            const dot = e.target.closest('.timeline-dot');
            if (dot) {
                const now = Date.now();
                if (now < (this.suppressClickUntil || 0)) {
                    try { e.preventDefault(); e.stopPropagation(); } catch {}
                    return;
                }
                const targetId = dot.dataset.targetTurnId;
                if (targetId && this.markerMap.has(targetId)) this.queueOrRunTimelineJump(targetId);
            }
        };
        this.ui.timelineBar.addEventListener('click', this.onTimelineBarClick);
        this.pageAdapter.subscribe({
            onSnapshot: snapshot => this.applyConversationIndex(snapshot),
            onRevealResult: detail => this.handleVirtualJumpResult(detail),
            onRevealStabilized: detail => this.handleVirtualJumpStabilized(detail),
            onDiagnostic: detail => this.diagnostics.record(`bridge-${detail.event || 'diagnostic'}`, detail)
        });
        this.onManualVirtualScrollIntent = event => {
            if (!this.virtualJumpSession && !this.isScrolling && !this.activeNavigationLock && this.scrollCorrectionRafId === null) return;
            if (event.target?.closest?.('.ct-directory')) return;
            if ((event.type === 'pointerdown' || event.type === 'touchstart')
                && event.target?.closest?.('.chatgpt-timeline-bar, .timeline-left-slider, .ct-highlighter-ui, .timeline-tooltip')) return;
            if (event?.type === 'keydown' && event.key !== 'Escape') {
                const tag = String(event.target?.tagName || '').toLowerCase();
                if (event.target?.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select') return;
                if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) return;
            }
            const virtualSession = this.virtualJumpSession;
            if (virtualSession && this.activeTurnId === virtualSession.targetId && virtualSession.previousActiveId) {
                this.activeTurnId = virtualSession.previousActiveId;
                this.pendingActiveId = null;
                this.updateActiveDotUI();
            }
            this.cancelSmoothScroll();
            this.cancelVirtualJump({ reason: 'manual-input' });
            this.releaseActiveNavigationLock(null, false);
            this.suppressActiveUntil = 0;
            this.scheduleScrollSync();
        };
        document.addEventListener('wheel', this.onManualVirtualScrollIntent, { capture: true, passive: true });
        document.addEventListener('touchstart', this.onManualVirtualScrollIntent, { capture: true, passive: true });
        document.addEventListener('pointerdown', this.onManualVirtualScrollIntent, { capture: true, passive: true });
        document.addEventListener('keydown', this.onManualVirtualScrollIntent, true);
        this.requestConversationIndex();
        // Long-press gesture on dots (delegated on bar)
        this.onPointerDown = (ev) => {
            const dot = ev.target.closest?.('.timeline-dot');
            if (!dot) return;
            if (typeof ev.button === 'number' && ev.button !== 0) return; // left button only
            this.cancelLongPress();
            this.pressTargetDot = dot;
            this.pressStartPos = { x: ev.clientX, y: ev.clientY };
            try { dot.classList.add('holding'); } catch {}
            this.longPressTriggered = false;
            this.longPressTimer = setTimeout(() => {
                this.longPressTimer = null;
                if (!this.pressTargetDot) return;
                const id = this.pressTargetDot.dataset.targetTurnId;
                this.toggleStar(id);
                this.longPressTriggered = true;
                this.suppressClickUntil = Date.now() + 350;
                // If tooltip is visible for this dot, refresh immediately to reflect ★ prefix change
                try { this.refreshTooltipForDot(this.pressTargetDot); } catch {}
                try { this.pressTargetDot.classList.remove('holding'); } catch {}
            }, this.longPressDuration);
        };
        this.onPointerMove = (ev) => {
            if (!this.pressTargetDot || !this.pressStartPos) return;
            const dx = ev.clientX - this.pressStartPos.x;
            const dy = ev.clientY - this.pressStartPos.y;
            if ((dx * dx + dy * dy) > (this.longPressMoveTolerance * this.longPressMoveTolerance)) {
                this.cancelLongPress();
            }
        };
        this.onPointerUp = () => { this.cancelLongPress(); };
        this.onPointerCancel = () => { this.cancelLongPress(); };
        this.onPointerLeave = (ev) => {
            const dot = ev.target.closest?.('.timeline-dot');
            if (dot && dot === this.pressTargetDot) this.cancelLongPress();
        };
        try {
            this.ui.timelineBar.addEventListener('pointerdown', this.onPointerDown);
            window.addEventListener('pointermove', this.onPointerMove, { passive: true });
            window.addEventListener('pointerup', this.onPointerUp, { passive: true });
            window.addEventListener('pointercancel', this.onPointerCancel, { passive: true });
            this.ui.timelineBar.addEventListener('pointerleave', this.onPointerLeave);
        } catch {}
        // Listen to container scroll to keep marker active state in sync
        this.onScroll = () => {
            this.scheduleScrollSync();
        };
        this.scrollContainer.addEventListener('scroll', this.onScroll, { passive: true });

        // Tooltip interactions (delegated)
        this.onTimelineBarOver = (e) => {
            const dot = e.target.closest('.timeline-dot');
            const fromDot = e.relatedTarget?.closest?.('.timeline-dot');
            if (dot && fromDot === dot) return;
            if (dot) this.showTooltipForDot(dot);
        };
        this.onTimelineBarOut = (e) => {
            const fromDot = e.target.closest('.timeline-dot');
            const toDot = e.relatedTarget?.closest?.('.timeline-dot');
            if (fromDot && !toDot) this.hideTooltip();
        };
        this.onTimelineBarFocusIn = (e) => {
            const dot = e.target.closest('.timeline-dot');
            if (dot?.matches(':focus-visible')) this.showTooltipForDot(dot);
        };
        this.onTimelineBarFocusOut = (e) => {
            const dot = e.target.closest('.timeline-dot');
            if (dot) this.hideTooltip();
        };
        this.ui.timelineBar.addEventListener('mouseover', this.onTimelineBarOver);
        this.ui.timelineBar.addEventListener('mouseout', this.onTimelineBarOut);
        this.ui.timelineBar.addEventListener('focusin', this.onTimelineBarFocusIn);
        this.ui.timelineBar.addEventListener('focusout', this.onTimelineBarFocusOut);

        // Slider visibility on hover (time axis or slider itself) with stable refs
        // Define and persist handlers so we can remove them in destroy()
        this.onBarEnter = () => this.showSlider();
        this.onBarLeave = () => this.hideSliderDeferred();
        this.onSliderEnter = () => this.showSlider();
        this.onSliderLeave = () => this.hideSliderDeferred();
        try {
            this.ui.timelineBar.addEventListener('pointerenter', this.onBarEnter);
            this.ui.timelineBar.addEventListener('pointerleave', this.onBarLeave);
            if (this.ui.slider) {
                this.ui.slider.addEventListener('pointerenter', this.onSliderEnter);
                this.ui.slider.addEventListener('pointerleave', this.onSliderLeave);
            }
        } catch {}

        // Reposition tooltip on resize
        this.onWindowResize = () => {
            if (this.ui.tooltip?.classList.contains('visible')) {
                const activeDot = this.ui.timelineBar.querySelector('.timeline-dot:hover, .timeline-dot:focus-visible');
                if (activeDot) {
                    // Re-run T0->T1 to avoid layout during animation
                    const tip = this.ui.tooltip;
                    tip.classList.remove('visible');
                    let fullText = (activeDot.getAttribute('aria-label') || '').trim();
                    try {
                        const id = activeDot.dataset.targetTurnId;
                        if (id && this.starred.has(id)) fullText = `★ ${fullText}`;
                    } catch {}
                    const p = this.computePlacementInfo(activeDot);
                    const layout = this.truncateToThreeLines(fullText, p.width, true);
                    this.setPreviewText(layout.text, activeDot);
                    this.placeTooltipAt(activeDot, p.placement, p.width, layout.height);
                    if (this.showRafId !== null) {
                        try { cancelAnimationFrame(this.showRafId); } catch {}
                        this.showRafId = null;
                    }
                    this.showRafId = requestAnimationFrame(() => {
                        this.showRafId = null;
                        tip.classList.add('visible');
                    });
                }
            }
            // Update long-canvas geometry and virtualization
            this.updateTimelineGeometry();
            this.syncTimelineTrackToMain();
            this.updateVirtualRangeAndRender();
        };
        window.addEventListener('resize', this.onWindowResize);
        // VisualViewport resize can fire on zoom on some platforms; schedule correction
        if (window.visualViewport) {
            this.onVisualViewportResize = () => {
                this.updateTimelineGeometry();
                this.syncTimelineTrackToMain();
                this.updateVirtualRangeAndRender();
            };
            try { window.visualViewport.addEventListener('resize', this.onVisualViewportResize); } catch {}
        }

        // Scroll wheel on the timeline controls the main scroll container (Linked mode)
        this.onTimelineWheel = (e) => {
            // Prevent page from attempting to scroll anything else
            try { e.preventDefault(); } catch {}
            const delta = e.deltaY || 0;
            this.scrollContainer.scrollTop += delta;
            // Keep markers in sync on next frame
            this.scheduleScrollSync();
            this.showSlider();
        };
        this.ui.timelineBar.addEventListener('wheel', this.onTimelineWheel, { passive: false });

        // Slider drag handlers
        this.onSliderDown = (ev) => {
            if (!this.ui.sliderHandle) return;
            try { this.ui.sliderHandle.setPointerCapture(ev.pointerId); } catch {}
            this.sliderDragging = true;
            this.showSlider();
            this.sliderStartClientY = ev.clientY;
            const rect = this.ui.sliderHandle.getBoundingClientRect();
            this.sliderStartTop = rect.top;
            this.onSliderMove = (e) => this.handleSliderDrag(e);
            this.onSliderUp = (e) => this.endSliderDrag(e);
            window.addEventListener('pointermove', this.onSliderMove);
            window.addEventListener('pointerup', this.onSliderUp, { once: true });
        };
        try { this.ui.sliderHandle?.addEventListener('pointerdown', this.onSliderDown); } catch {}

        // Cross-tab star sync via localStorage 'storage' event
        this.onStorage = (e) => {
            try {
                if (!e || e.storageArea !== localStorage) return;
                const cid = this.conversationId;
                if (!cid) return;
                const expectedKey = `chatgptTimelineStars:${cid}`;
                if (e.key !== expectedKey) return;

                // Parse new star set
                let nextArr = [];
                try { nextArr = JSON.parse(localStorage.getItem(expectedKey) || '[]') || []; } catch { nextArr = []; }
                const nextSet = new Set(nextArr.map(x => String(x)));

                // Fast no-op check: if sizes match and all entries exist, skip
                if (nextSet.size === this.starred.size) {
                    let same = true;
                    for (const id of this.starred) { if (!nextSet.has(id)) { same = false; break; } }
                    if (same) return;
                }

                // Apply to in-memory set
                this.starred = nextSet;

                // Update markers and any visible dots
                for (let i = 0; i < this.markers.length; i++) {
                    const m = this.markers[i];
                    const want = this.starred.has(m.id);
                    if (m.starred !== want) {
                        m.starred = want;
                        if (m.dotElement) {
                            try {
                                m.dotElement.classList.toggle('starred', m.starred);
                                m.dotElement.setAttribute('aria-pressed', m.starred ? 'true' : 'false');
                            } catch {}
                        }
                    }
                }

                // If a tooltip is currently visible over any dot, refresh it to reflect ★
                try {
                    if (this.ui.tooltip?.classList.contains('visible')) {
                        const currentDot = this.ui.timelineBar.querySelector('.timeline-dot:hover, .timeline-dot:focus');
                        if (currentDot) this.refreshTooltipForDot(currentDot);
                    }
                } catch {}
            } catch {}
        };
        try { window.addEventListener('storage', this.onStorage); } catch {}
    }
    
    cancelSmoothScroll() {
        this.navigationController.stopAnimation();
        this.cancelScrollCorrection();
        this.isScrolling = false;
        this.unlockScrollAnchoring();
    }

    cancelScrollCorrection() {
        this.scrollCorrectionSession = (Number(this.scrollCorrectionSession) || 0) + 1;
        if (this.scrollCorrectionRafId !== null) {
            try { cancelAnimationFrame(this.scrollCorrectionRafId); } catch {}
            this.scrollCorrectionRafId = null;
        }
        this.unlockScrollAnchoring();
    }

    cancelInitialJumpReadinessWatch() {
        if (this.initialJumpRafId !== null) {
            try { cancelAnimationFrame(this.initialJumpRafId); } catch {}
            this.initialJumpRafId = null;
        }
    }

    lockScrollAnchoring() {
        if (!this.scrollContainer) return;
        this.scrollAnchoringLockCount = Math.max(0, Number(this.scrollAnchoringLockCount) || 0) + 1;
        if (this.scrollAnchoringLockCount > 1) return;
        try {
            const style = this.scrollContainer.style;
            this.scrollBehaviorBeforeJump = [style.getPropertyValue('scroll-behavior'), style.getPropertyPriority('scroll-behavior')];
            // Our animation already interpolates each frame. A second CSS
            // smooth scroll would restart on every write to scrollTop.
            style.setProperty('scroll-behavior', 'auto', 'important');
            this.scrollAnchoringRestoreValue = this.scrollContainer.style.overflowAnchor || '';
            this.scrollContainer.style.overflowAnchor = InitialJumpUtils.resolveScrollAnchoring({
                active: true,
                fallback: this.scrollAnchoringRestoreValue
            });
        } catch {}
    }

    isElementScrollable(el) {
        if (!el) return false;
        try {
            const style = window.getComputedStyle(el);
            const overflowY = String(style.overflowY || '').toLowerCase();
            const allowed = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
            const isDocument = el === document.scrollingElement || el === document.documentElement || el === document.body;
            if (!allowed && !isDocument) return false;
            if ((el.scrollHeight - el.clientHeight) > 4) return true;
            const previous = el.scrollTop;
            el.scrollTop = previous + 1;
            const changed = el.scrollTop !== previous;
            el.scrollTop = previous;
            return changed;
        } catch {
            return false;
        }
    }

    getScrollableAncestor(startEl) {
        const candidates = [];
        let node = startEl;
        let depth = 0;
        while (node && node !== document.body) {
            if (this.isElementScrollable(node)) {
                candidates.push({
                    element: node,
                    overflow: Math.max(0, (node.scrollHeight || 0) - (node.clientHeight || 0)),
                    isDocument: false,
                    depth
                });
            }
            node = node.parentElement;
            depth++;
        }
        const documentScroll = document.scrollingElement || document.documentElement || document.body;
        if (this.isElementScrollable(documentScroll)) {
            candidates.push({
                element: documentScroll,
                overflow: Math.max(0, (documentScroll.scrollHeight || 0) - (documentScroll.clientHeight || 0)),
                isDocument: true,
                depth: Number.MAX_SAFE_INTEGER
            });
        }
        const best = InitialJumpUtils.pickBestScrollableCandidate(candidates);
        if (best) return best.element;
        // A new chat can fit entirely in its future scrollport.
        for (let el = startEl; el && el !== document.body; el = el.parentElement) {
            if (['auto', 'scroll', 'overlay'].includes(getComputedStyle(el).overflowY)) return el;
        }
        return documentScroll;
    }

    unlockScrollAnchoring() {
        if (!this.scrollContainer) {
            this.scrollAnchoringLockCount = 0;
            this.scrollAnchoringRestoreValue = null;
            return;
        }
        this.scrollAnchoringLockCount = Math.max(0, Number(this.scrollAnchoringLockCount) || 0);
        if (this.scrollAnchoringLockCount === 0) return;
        this.scrollAnchoringLockCount--;
        if (this.scrollAnchoringLockCount > 0) return;
        try {
            if (this.scrollBehaviorBeforeJump) {
                this.scrollContainer.style.setProperty('scroll-behavior', ...this.scrollBehaviorBeforeJump);
                this.scrollBehaviorBeforeJump = null;
            }
            this.scrollContainer.style.overflowAnchor = InitialJumpUtils.resolveScrollAnchoring({
                active: false,
                fallback: this.scrollAnchoringRestoreValue
            });
            if (!this.scrollAnchoringRestoreValue) {
                try { this.scrollContainer.style.removeProperty('overflow-anchor'); } catch {}
            }
        } catch {}
        this.scrollAnchoringRestoreValue = null;
    }

    resolvePendingJumpTarget(pending = this.pendingInitialJump) {
        const targetId = String(pending?.targetId || '').trim();
        if (!targetId || !this.conversationContainer) return null;
        const markerElement = this.markerMap.get(targetId)?.element;
        const turnElement = markerElement?.isConnected
            && this.pageAdapter.getTurnIdFromElement(markerElement) === targetId
            && this.conversationContainer.contains(markerElement)
            ? markerElement
            : this.pageAdapter.getMountedTurn(this.conversationContainer, targetId);
        // A virtual row can retain its key and answer while the user bubble is
        // absent. Its wrapper/answer geometry is not a navigation destination.
        const targetElement = turnElement?.hasAttribute?.('data-turn-key')
            ? this.pageAdapter.getUserTextRoot(turnElement)
            : this.resolveTurnScrollAnchor(turnElement);
        return { targetId, turnElement, targetElement };
    }

    resolveTurnScrollAnchor(turnElement) {
        if (!turnElement) return null;
        const modernUserText = turnElement.hasAttribute?.('data-turn-key')
            ? this.pageAdapter.getUserTextRoot(turnElement) : null;
        if (modernUserText) return modernUserText;
        const textSelectors = [
            '.whitespace-pre-wrap',
            '[dir="auto"]',
            '.markdown',
            'p',
            'pre'
        ];
        let textAnchor = null;
        for (const selector of textSelectors) {
            try {
                const candidates = Array.from(turnElement.querySelectorAll(selector));
                for (const candidate of candidates) {
                    const text = String(candidate.innerText || candidate.textContent || '').replace(/\s+/g, ' ').trim();
                    if (!text) continue;
                    textAnchor = candidate;
                    break;
                }
            } catch {}
            if (textAnchor) break;
        }
        if (!textAnchor) return turnElement;

        let bubbleAnchor = textAnchor;
        let node = textAnchor;
        while (node && node !== turnElement) {
            try {
                const style = getComputedStyle(node);
                const backgroundColor = String(style.backgroundColor || '').trim().toLowerCase();
                const hasBackground = backgroundColor && backgroundColor !== 'rgba(0, 0, 0, 0)' && backgroundColor !== 'transparent';
                const radius = parseFloat(style.borderTopLeftRadius || '0') || 0;
                const hasBorder = (parseFloat(style.borderTopWidth || '0') || 0) > 0;
                const hasPadding = ((parseFloat(style.paddingTop || '0') || 0) + (parseFloat(style.paddingBottom || '0') || 0)) > 0;
                if ((hasBackground || hasBorder) && (radius > 0 || hasPadding)) {
                    bubbleAnchor = node;
                }
            } catch {}
            node = node.parentElement;
        }
        return bubbleAnchor || textAnchor || turnElement;
    }

    captureScrollMeasurement() {
        if (!this.scrollContainer) return null;
        return {
            containerTop: this.scrollContainer === document.scrollingElement ? 0 : this.scrollContainer.getBoundingClientRect().top,
            scrollTop: this.scrollContainer.scrollTop,
            focusOffset: this.getScrollFocusOffset()
        };
    }

    getTargetScrollTop(targetElement, measurement = null) {
        if (!this.scrollContainer || !targetElement) return NaN;
        const metrics = measurement || this.captureScrollMeasurement();
        const targetRect = targetElement.getBoundingClientRect();
        const rawTop = targetRect.top - metrics.containerTop + metrics.scrollTop;
        return InitialJumpUtils.resolveScrollTarget({
            rawTop,
            focusOffset: metrics.focusOffset
        });
    }

    readComputedPixelValue(...values) {
        for (const value of values) {
            const text = String(value || '').trim();
            if (!text) continue;
            const n = parseFloat(text);
            if (Number.isFinite(n)) return n;
        }
        return 0;
    }

    getScrollFocusOffset() {
        if (!this.scrollContainer) return 2;
        try {
            const style = getComputedStyle(this.scrollContainer);
            const containerScrollPaddingTop = this.readComputedPixelValue(
                style.getPropertyValue?.('scroll-padding-top'),
                style.getPropertyValue?.('--sticky-padding-top')
            );
            return InitialJumpUtils.resolveScrollFocusOffset({
                containerScrollPaddingTop,
                fallbackOffset: 2,
                gapOffset: 12
            });
        } catch {
            return 14;
        }
    }

    getActiveReferenceY(scrollTop = this.scrollContainer?.scrollTop || 0) {
        return InitialJumpUtils.resolveActiveReferenceY({
            scrollTop,
            focusOffset: this.getScrollFocusOffset(),
            epsilon: 2
        });
    }

    getElementScrollAnchorTop(targetElement, measurement = null) {
        const anchorElement = this.resolveTurnScrollAnchor(targetElement);
        const top = this.getTargetScrollTop(anchorElement, measurement);
        if (Number.isFinite(top)) return top;
        try { return Number(targetElement?.offsetTop) || 0; } catch { return 0; }
    }

    refreshMarkerScrollPositions(measuredPositions = null) {
        if (!this.markers.length) {
            this.markerScrollPositions = [];
            return this.markerScrollPositions;
        }
        const measurement = measuredPositions ? null : this.captureScrollMeasurement();
        this.positionsDirty = false;
        const measured = measuredPositions || this.markers.map(marker =>
            marker.element?.isConnected ? this.getElementScrollAnchorTop(marker.element, measurement) : NaN);
        const known = [];
        for (let index = 0; index < measured.length; index++) {
            if (Number.isFinite(measured[index])) known.push({ index, position: measured[index] });
        }
        const fallbackGap = Math.max(600, Number(this.scrollContainer?.clientHeight) || 0);
        const firstKnown = known[0];
        const lastKnown = known[known.length - 1];
        const inferredGap = known.length >= 2 && lastKnown.index > firstKnown.index
            ? (lastKnown.position - firstKnown.position) / (lastKnown.index - firstKnown.index)
            : fallbackGap;
        const gap = Number.isFinite(inferredGap) && inferredGap > 1 ? inferredGap : fallbackGap;
        let previous = null;
        let nextIndex = 0;
        const positions = this.markers.map((marker, index) => {
            if (Number.isFinite(measured[index])) {
                previous = known[nextIndex++];
                return measured[index];
            }
            const next = known[nextIndex];
            if (previous && next) {
                const fraction = (index - previous.index) / (next.index - previous.index);
                return previous.position + fraction * (next.position - previous.position);
            }
            if (previous) return previous.position + gap * (index - previous.index);
            if (next) return next.position - gap * (next.index - index);
            return index * gap;
        });
        this.markerScrollPositions = positions;
        const first = positions[0] || 0;
        const last = positions[positions.length - 1] || first;
        this.firstUserTurnOffset = first;
        this.contentSpanPx = Math.max(1, last - first);
        return positions;
    }

    refreshMountedMarkerReferences() {
        this.positionsDirty = true;
        const mounted = new Map(this.pageAdapter.getMountedUserTurns(this.conversationContainer)
            .map(turn => [this.pageAdapter.getTurnIdFromElement(turn), turn]));
        for (const marker of this.markers) marker.element = mounted.get(marker.id) || null;
    }

    captureInitialJumpMetrics() {
        if (!this.scrollContainer) return null;
        const pendingTarget = this.resolvePendingJumpTarget();
        let anchorTop = pendingTarget?.targetElement ? this.getTargetScrollTop(pendingTarget.targetElement) : NaN;
        if (!Number.isFinite(anchorTop)) {
            const probeTarget = this.markers[0]?.element || this.pageAdapter.getFirstMountedUserTurn(this.conversationContainer);
            anchorTop = this.getTargetScrollTop(probeTarget);
        }
        return {
            scrollTop: Number(this.scrollContainer.scrollTop) || 0,
            scrollHeight: Number(this.scrollContainer.scrollHeight) || 0,
            anchorTop: Number.isFinite(anchorTop) ? anchorTop : 0
        };
    }

    markInitialJumpReady(reason = 'stable') {
        if (this.initialJumpReady) return;
        this.initialJumpReady = true;
        this.initialJumpStableFrames = 0;
        this.initialJumpMetrics = null;
        this.initialJumpStartedAt = 0;
        this.initialJumpReadyDeadline = 0;
        this.cancelInitialJumpReadinessWatch();
        if (!this.pendingInitialJump) return;
        const pending = this.resolvePendingJumpTarget();
        this.pendingInitialJump = null;
        if (pending?.targetElement) {
            this.activeTurnId = pending.targetId;
            this.pendingActiveId = null;
            this.updateActiveDotUI();
            this.smoothScrollTo(pending.targetElement, SMOOTH_JUMP_MS, {
                targetId: pending.targetId,
                previousActiveId: pending.previousActiveId
            });
        }
    }

    startInitialJumpReadinessWatch() {
        if (this.initialJumpReady || !this.scrollContainer) return;
        if (!this.initialJumpReadyDeadline) {
            const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            this.initialJumpStartedAt = now;
            this.initialJumpReadyDeadline = now + 1600;
        }
        if (this.initialJumpRafId !== null) return;

        const tick = () => {
            this.initialJumpRafId = null;
            if (this.initialJumpReady || !this.scrollContainer) return;
            const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            const currentMetrics = this.captureInitialJumpMetrics();
            const previousMetrics = this.initialJumpMetrics;
            this.initialJumpMetrics = currentMetrics;
            const readiness = InitialJumpUtils.evaluateInitialJumpReadiness({
                stableFrames: this.initialJumpStableFrames,
                previousScrollTop: previousMetrics?.scrollTop,
                currentScrollTop: currentMetrics?.scrollTop,
                previousScrollHeight: previousMetrics?.scrollHeight,
                currentScrollHeight: currentMetrics?.scrollHeight,
                previousAnchorTop: previousMetrics?.anchorTop,
                currentAnchorTop: currentMetrics?.anchorTop,
                elapsedMs: now - (this.initialJumpStartedAt || now),
                minReadyMs: 250
            });
            this.initialJumpStableFrames = readiness.stableFrames;
            if (readiness.ready) {
                this.markInitialJumpReady('stable-frames');
                return;
            }
            if (now >= this.initialJumpReadyDeadline) {
                this.markInitialJumpReady('deadline');
                return;
            }
            this.initialJumpRafId = requestAnimationFrame(tick);
        };

        this.initialJumpRafId = requestAnimationFrame(tick);
    }

    scheduleVirtualJumpTimer(callback, delay) {
        const timer = setTimeout(() => {
            this.virtualJumpTimers.delete(timer);
            callback();
        }, delay);
        this.virtualJumpTimers.add(timer);
        return timer;
    }

    setNavigationStatus(message = '', session = null, hideAfter = 0) {
        if (this.navigationStatusTimer !== null) {
            clearTimeout(this.navigationStatusTimer);
            this.navigationStatusTimer = null;
        }
        if (message && !this.ui.navigationStatus) {
            const status = document.createElement('div');
            status.className = 'timeline-navigation-status';
            status.setAttribute('role', 'status');
            status.setAttribute('aria-live', 'polite');
            document.body.append(status);
            this.ui.navigationStatus = status;
        }
        if (this.ui.navigationStatus) {
            this.ui.navigationStatus.textContent = message;
            this.ui.navigationStatus.hidden = !message;
            this.positionNavigationStatus();
        }
        if (session) this.ui.timelineBar?.setAttribute('aria-busy', 'true');
        else this.ui.timelineBar?.removeAttribute('aria-busy');
        if (message && hideAfter > 0) {
            this.navigationStatusTimer = setTimeout(() => this.setNavigationStatus(), hideAfter);
        }
    }

    positionNavigationStatus() {
        const { navigationStatus: status, tooltip } = this.ui;
        if (!status || status.hidden) return;
        let offset = 0;
        if (tooltip && this.currentTooltipDot) {
            const gap = 8;
            // Layout offsets ignore the preview animation and the status translation.
            const statusTop = status.offsetTop;
            const statusLeft = status.offsetLeft;
            const statusHeight = status.offsetHeight;
            const previewTop = tooltip.offsetTop;
            const previewLeft = tooltip.offsetLeft;
            const previewBottom = previewTop + tooltip.offsetHeight;
            if (statusLeft < previewLeft + tooltip.offsetWidth
                && previewLeft < statusLeft + status.offsetWidth
                && statusTop < previewBottom + gap
                && previewTop < statusTop + statusHeight + gap) {
                const above = previewTop - statusHeight - gap;
                const below = previewBottom + gap;
                const top = above >= gap ? above : Math.min(below, window.innerHeight - statusHeight - gap);
                offset = top - statusTop;
            }
        }
        status.style.transform = offset ? `translateY(${offset}px)` : '';
    }

    clearVirtualJumpPreparation(session) {
        this.stopVirtualJumpScrollGuard(session);
        if (session?.localRevealRafId != null) {
            cancelAnimationFrame(session.localRevealRafId);
            session.localRevealRafId = null;
        }
        if (session?.progressiveRafId != null) {
            cancelAnimationFrame(session.progressiveRafId);
            session.progressiveRafId = null;
        }
        if (session) session.localReveal = false;
        if (session?.settleRafId != null) {
            try { cancelAnimationFrame(session.settleRafId); } catch {}
            session.settleRafId = null;
        }
        if (session?.handoffRafId != null) {
            try { cancelAnimationFrame(session.handoffRafId); } catch {}
            session.handoffRafId = null;
        }
        for (const timer of this.virtualJumpTimers) {
            try { clearTimeout(timer); } catch {}
        }
        this.virtualJumpTimers.clear();
        this.pendingVirtualJumpId = null;
        if (session?.anchoringLocked) {
            session.anchoringLocked = false;
            this.unlockScrollAnchoring();
        }
    }

    cancelVirtualJump(options = {}) {
        const session = this.virtualJumpSession;
        if (session) this.refreshMountedMarkerReferences();
        this.setNavigationStatus();
        this.clearVirtualJumpPreparation(session);
        if (session && this.navigationController.isCurrent(session)) {
            if (options.outcome === 'failed') {
                this.navigationController.fail(session, options.reason || 'failed');
            } else if (options.outcome === 'completed') {
                this.navigationController.complete(session);
            } else {
                this.navigationController.cancel(session, options.reason || 'cancelled');
            }
        }
        this.virtualJumpSession = null;
        if (!options.keepActiveLock) this.releaseActiveNavigationLock(session, false);
        if (!options.keepTimelineUiFreeze) this.releaseTimelineUiFreeze(session);
        const requestId = String(session?.requestId || '').trim();
        if (requestId) this.pageAdapter.cancelReveal(requestId);
        if (!options.keepActiveSuppression) this.suppressActiveUntil = 0;
    }

    isTimelineUiFrozen() {
        return !!this.timelineUiFreeze?.session;
    }

    freezeTimelineUi(session) {
        if (!session) return;
        if (this.timelineUiFreezeTimer) {
            try { clearTimeout(this.timelineUiFreezeTimer); } catch {}
            this.timelineUiFreezeTimer = null;
        }
        this.timelineUiFreeze = { session };
    }

    releaseTimelineUiFreeze(session, delay = 0) {
        const frozen = this.timelineUiFreeze;
        if (!frozen || (session && frozen.session !== session)) return;
        if (this.timelineUiFreezeTimer) {
            try { clearTimeout(this.timelineUiFreezeTimer); } catch {}
            this.timelineUiFreezeTimer = null;
        }
        const release = () => {
            this.timelineUiFreezeTimer = null;
            if (!this.timelineUiFreeze || (session && this.timelineUiFreeze.session !== session)) return;
            this.timelineUiFreeze = null;
            this.updateTimelineGeometry();
            this.syncTimelineTrackToMain();
            this.updateVirtualRangeAndRender();
            this.updateActiveDotUI();
            this.scheduleScrollSync();
            const requestId = String(session?.requestId || '').trim();
            if (requestId) {
                this.pageAdapter.releaseRevealBlock(requestId);
            }
        };
        if (delay > 0) {
            this.timelineUiFreezeTimer = setTimeout(release, delay);
        } else {
            release();
        }
    }

    beginVirtualJump(targetId) {
        const targetIndex = this.markers.findIndex(marker => marker.id === targetId);
        if (targetIndex < 0) return;
        this.cancelSmoothScroll();
        this.cancelVirtualJump({ reason: 'superseded' });
        // A previous controlled animation may already have handed off its
        // virtual session.  A new click supersedes it immediately instead of
        // leaving its native scroll block alive until a guessed timeout.
        if (this.timelineUiFreeze?.session) {
            this.releaseTimelineUiFreeze(this.timelineUiFreeze.session);
        }
        const localPlan = this.instantJumps ? null : this.getNearbyRevealPlan(targetId, targetIndex);
        const { session } = this.navigationController.start({
            conversationId: this.conversationId,
            targetId,
            targetIndex,
            instant: this.instantJumps,
            strategy: localPlan ? 'nearby-scroll' : 'fiber',
            originScrollTop: Number(this.scrollContainer?.scrollTop) || 0,
            previousActiveId: this.activeTurnId
        });
        this.virtualJumpSession = session;
        this.pendingVirtualJumpId = targetId;
        this.suppressActiveUntil = Number.POSITIVE_INFINITY;
        // Match mounted turns: a click selects its marker immediately.  The
        // page may need a moment to materialize the virtual turn, but that is
        // not a reason to leave the user's selection looking unresponsive.
        this.lockActiveTurnForNavigation(session);
        this.freezeTimelineUi(session);
        // Disable browser anchoring before React changes the virtual-list
        // placeholders.  This is deliberately earlier than the animation.
        this.lockScrollAnchoring();
        session.anchoringLocked = true;
        if (localPlan) {
            this.startNearbyVirtualReveal(session, localPlan);
            return;
        }
        this.startNativeVirtualReveal(session);
    }

    getNearbyRevealPlan(targetId, targetIndex) {
        const container = this.scrollContainer;
        if (!container || container.clientHeight <= 0) return null;
        const viewport = container.getBoundingClientRect();
        const focus = viewport.top + this.getScrollFocusOffset();
        const maxDistance = container.clientHeight * 1.5;
        const targetTurn = this.pageAdapter.getMountedTurn(this.conversationContainer, targetId);
        if (targetTurn) {
            const rect = targetTurn.getBoundingClientRect();
            const delta = rect.top - focus;
            // A nearby keyed shell can guide movement, but never proves arrival.
            if (rect.width > 0 && rect.height > 0 && Math.abs(delta) <= maxDistance) {
                return { direction: Math.sign(delta), maxDistance,
                    anchorId: targetId, anchorEdge: 'start' };
            }
        }
        const previousId = this.markers[targetIndex - 1]?.id;
        const previousTurn = previousId && this.pageAdapter.getMountedTurn(this.conversationContainer, previousId);
        const previousBubble = this.pageAdapter.getUserTextRoot(previousTurn);
        if (previousBubble) {
            const rect = previousTurn.getBoundingClientRect();
            const bubbleRect = previousBubble.getBoundingClientRect();
            const delta = rect.bottom + Math.max(0, bubbleRect.top - rect.top) - focus;
            if (rect.width > 0 && rect.height > 0 && delta > 1
                && rect.top <= focus + container.clientHeight / 2 && rect.bottom >= focus) {
                // The full current turn (question + answer) already supplies a
                // live boundary for its next neighbour. Use it as a provisional
                // destination instead of searching at a viewport-based speed.
                return { direction: 1, maxDistance: Math.max(maxDistance, delta + container.clientHeight),
                    anchorId: previousId, anchorEdge: 'end' };
            }
        }
        const order = new Map(this.markers.map((marker, index) => [marker.id, index]));
        let nearest = null;
        for (const turn of this.pageAdapter.getMountedUserTurns(this.conversationContainer)) {
            const index = order.get(this.pageAdapter.getTurnIdFromElement(turn));
            const rect = turn.getBoundingClientRect();
            if (index === undefined || rect.width <= 0 || rect.height <= 0) continue;
            const distance = Math.max(rect.top - focus, focus - rect.bottom, 0);
            if (!nearest || distance < nearest.distance) nearest = { index, distance };
        }
        // Marker order only chooses a direction. Physical travel and time are
        // bounded, so an adjacent turn after a long answer cannot cause a blind jump.
        if (!nearest || nearest.distance > container.clientHeight / 2
            || Math.abs(targetIndex - nearest.index) > 2 || targetIndex === nearest.index) return null;
        return { direction: Math.sign(targetIndex - nearest.index), maxDistance };
    }

    startNearbyVirtualReveal(session, plan) {
        const container = this.scrollContainer;
        session.localReveal = true;
        const started = performance.now();
        session.motionStartedAt = started;
        let previous = started;
        let previousEased = 0;
        let traveled = 0;
        this.diagnostics.record('nearby-reveal-start', {
            requestId: session.requestId, targetId: session.targetId,
            strategy: session.strategy, scrollTop: container.scrollTop
        });
        const tick = now => {
            session.localRevealRafId = null;
            if (!this.isPendingVirtualReveal(session) || session.completing
                || this.destroyed || this.scrollContainer !== container) return;
            if (this.completePendingVirtualJump()) return;
            if (now - started >= SMOOTH_JUMP_MS + 50 || traveled >= plan.maxDistance) {
                session.localReveal = false;
                this.diagnostics.record('nearby-reveal-fallback', {
                    requestId: session.requestId, targetId: session.targetId,
                    strategy: 'progressive-scroll', reason: 'nearby-budget-exhausted', scrollTop: container.scrollTop
                });
                // Continue from where natural scrolling stopped; never rewind.
                this.startScrollReveal(session, 'nearby-budget-exhausted');
                return;
            }
            const elapsed = Math.max(0, Math.min(32, now - previous));
            previous = now;
            const anchor = plan.anchorId && this.pageAdapter.getMountedTurn(this.conversationContainer, plan.anchorId);
            const rect = anchor?.getBoundingClientRect();
            if (rect?.width > 0 && rect.height > 0) {
                const bubble = this.pageAdapter.getUserTextRoot(anchor);
                const bubbleOffset = bubble ? Math.max(0, bubble.getBoundingClientRect().top - rect.top) : 0;
                const edge = plan.anchorEdge === 'end' ? rect.bottom + bubbleOffset : rect.top;
                const target = this.clampScrollTop(edge - container.getBoundingClientRect().top
                    - this.getScrollFocusOffset() + container.scrollTop);
                const eased = NavigationControllerApi.easeProgress(Math.min(1, (now - started) / SMOOTH_JUMP_MS));
                const before = container.scrollTop;
                container.scrollTop = NavigationControllerApi.interpolateRemaining(before, target, previousEased, eased);
                traveled += Math.abs(container.scrollTop - before);
                previousEased = eased;
                session.localRevealRafId = requestAnimationFrame(tick);
                return;
            }
            const speed = plan.maxDistance / SMOOTH_JUMP_MS;
            const distance = Math.min(plan.maxDistance - traveled,
                speed * elapsed * Math.min(1, (now - started) / 50));
            const before = container.scrollTop;
            container.scrollTop = before + plan.direction * distance;
            traveled += Math.abs(container.scrollTop - before);
            session.localRevealRafId = requestAnimationFrame(tick);
        };
        session.localRevealRafId = requestAnimationFrame(tick);
    }

    startNativeVirtualReveal(session) {
        if (!this.isPendingVirtualReveal(session) || session.completing) return;
        session.strategy = 'virtual-list-key';
        session.nativeRevealRequested = true;
        session.originScrollTop = Number(this.scrollContainer?.scrollTop) || 0;
        this.setNavigationStatus('', session);
        this.startVirtualJumpScrollGuard(session);
        this.pageAdapter.blockRevealScroll({ targetId: session.targetId,
            requestId: session.requestId, sessionId: session.requestId });
        this.requestFiberVirtualJump(session);
    }

    isCurrentVirtualJump(session) {
        return this.navigationController?.isCurrent?.(session) || false;
    }

    holdVirtualJumpOrigin(session) {
        const container = session?.guardContainer;
        if (!session?.guardActive || !container || container !== this.scrollContainer) return;
        const origin = Number(session.originScrollTop) || 0;
        if (Math.abs((Number(container.scrollTop) || 0) - origin) > 0.5) container.scrollTop = origin;
    }

    startVirtualJumpScrollGuard(session) {
        if (!session || !this.scrollContainer) return;
        session.guardContainer = this.scrollContainer;
        session.guardActive = true;
        // rAF alone lets a native write remain visible for one frame.  The
        // scroll listener restores the origin in the same event turn; rAF is
        // retained only as a fallback for non-event scroll mutations.
        session.guardOnScroll = () => this.holdVirtualJumpOrigin(session);
        try { session.guardContainer.addEventListener('scroll', session.guardOnScroll, { passive: true }); } catch {}
        const tick = () => {
            session.guardRafId = null;
            if (!session.guardActive || !this.isCurrentVirtualJump(session)) return;
            this.holdVirtualJumpOrigin(session);
            session.guardRafId = requestAnimationFrame(tick);
        };
        this.holdVirtualJumpOrigin(session);
        session.guardRafId = requestAnimationFrame(tick);
    }

    stopVirtualJumpScrollGuard(session) {
        if (!session) return;
        this.holdVirtualJumpOrigin(session);
        session.guardActive = false;
        if (session.guardContainer && session.guardOnScroll) {
            try { session.guardContainer.removeEventListener('scroll', session.guardOnScroll); } catch {}
        }
        session.guardOnScroll = null;
        if (session.guardRafId != null) {
            try { cancelAnimationFrame(session.guardRafId); } catch {}
            session.guardRafId = null;
        }
        session.guardContainer = null;
    }

    requestFiberVirtualJump(session) {
        if (!this.isCurrentVirtualJump(session) || this.completePendingVirtualJump()) return;
        session.strategy = 'virtual-list-key';
        // Give the native key a head start. An acknowledgement only means the
        // request was accepted. Keep it alive while local scrolling loads history.
        this.scheduleVirtualJumpTimer(() => {
            if (!this.isPendingVirtualReveal(session) || session.progressive || this.completePendingVirtualJump()) return;
            this.startScrollReveal(session, 'key-pending', true);
        }, 200);
        this.pageAdapter.requestReveal({
            targetId: session.targetId,
            targetIndex: session.targetIndex,
            requestId: session.requestId,
            sessionId: session.requestId
        });
    }

    handleVirtualJumpResult(detail) {
        const session = this.virtualJumpSession;
        if (!ConversationUtils?.isMatchingJumpResult?.(session, detail) || !this.isPendingVirtualReveal(session)) return;
        // Replies from the abandoned native request cannot take ownership back.
        if (session.progressive) return;
        this.diagnostics.record('reveal-result', {
            conversationId: detail?.conversationId || this.conversationId,
            requestId: detail?.requestId,
            targetId: detail?.targetId,
            targetIndex: session?.targetIndex,
            strategy: detail?.strategy,
            handled: detail?.handled,
            reason: detail?.reason
        });
        if (detail?.handled) {
            session.strategy = detail.strategy || 'virtual-list-key';
            return;
        }
        this.failVirtualReveal(session, detail?.reason || 'virtual-list-request-failed');
    }

    failVirtualReveal(session, reason = 'reveal-timeout') {
        if (!this.isPendingVirtualReveal(session) || this.completePendingVirtualJump()) return;
        if (!session.progressive && this.startScrollReveal(session, reason)) return;
        session.failureReason = reason;
        this.abortVirtualJump(session);
    }

    startScrollReveal(session, reason, keepKeyRequest = false) {
        const container = this.scrollContainer;
        if (!container || container.clientHeight <= 0 || !this.isPendingVirtualReveal(session)) return false;
        if (session.progressiveRafId != null) cancelAnimationFrame(session.progressiveRafId);
        session.progressiveRafId = null;
        // Release only the failed page request. The extension keeps the same
        // navigation owner, selected target, cancellation hooks and UI freeze.
        for (const timer of this.virtualJumpTimers) clearTimeout(timer);
        this.virtualJumpTimers.clear();
        this.stopVirtualJumpScrollGuard(session);
        session.guardContainer = null;
        if (!keepKeyRequest) this.pageAdapter.cancelReveal(session.requestId);
        session.progressive = true;
        session.strategy = session.instant ? 'instant-seek' : 'progressive-scroll';
        session.progressiveDeadline ||= Date.now() + 45000;
        session.progressiveProgressAt = Date.now();
        this.diagnostics.record(session.instant ? 'instant-seek-start' : 'progressive-reveal-start', {
            conversationId: session.conversationId, requestId: session.requestId,
            targetId: session.targetId, targetIndex: session.targetIndex,
            strategy: session.strategy, reason
        });
        this.seekIndexedTarget(session, container, keepKeyRequest);
        return true;
    }

    measureSeekWindow(index, measurement) {
        const anchors = [];
        // A keyed wrapper can outlive its question bubble. Its geometry is
        // useful for discovery, but cannot confirm arrival.
        for (const row of this.pageAdapter.getAllMountedTurns(this.conversationContainer)) {
            const marker = this.markerMap.get(this.pageAdapter.getTurnIdFromElement(row));
            if (!marker) continue;
            const rect = row.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) anchors.push({
                index: marker.index, height: rect.height,
                top: rect.top - measurement.containerTop + measurement.scrollTop - measurement.focusOffset
            });
        }
        if (!anchors.length) return null;
        anchors.sort((a,b) => a.index - b.index);
        const first = anchors[0], last = anchors.at(-1);
        const after = anchors.findIndex(anchor => anchor.index >= index);
        const exact = after >= 0 && anchors[after].index === index;
        let projected;
        if (exact) {
            projected = anchors[after].top;
        } else {
            // Interpolate between neighbours, or extrapolate from the last
            // two known positions on the loaded side of the target.
            const rightIndex = after < 0 ? anchors.length - 1 : Math.min(anchors.length - 1, Math.max(1, after));
            const left = anchors[Math.max(0, rightIndex - 1)], right = anchors[rightIndex];
            const pitch = right.index > left.index && right.top > left.top
                ? (right.top - left.top) / (right.index - left.index) : Math.max(left.height, this.scrollContainer.clientHeight);
            projected = left.top + (index - left.index) * pitch;
        }
        const distanceToLine = row => Math.max(row.top - measurement.scrollTop, measurement.scrollTop - row.top - row.height, 0);
        const nearest = anchors.reduce((best, row) => distanceToLine(row) < distanceToLine(best) ? row : best);
        return { projected, exact, nearest, firstIndex: first.index, lastIndex: last.index };
    }

    seekIndexedTarget(session, container, keepKeyRequest) {
        const localTimeout = session.nativeRevealRequested || session.instant ? 6000 : 1200;
        const stallTimeout = keepKeyRequest ? 10000 : localTimeout;
        let destination = container.scrollTop;
        let measuredHeight;
        let lastLayout = '';
        let minTop, maxTop;
        let lowerProbe, upperProbe;
        let lastWindow = '';
        let nudgedEdge = false;
        let gapSince = null;
        let edgeSpeed = 0;

        // Both modes use the same measured destination. Instant mode applies
        // each probe directly. Smooth mode approaches it over animation frames.
        const nextProbe = (index, now) => {
            const measurement = this.captureScrollMeasurement();
            const top = measurement.scrollTop;
            const layout = [container.scrollHeight, container.clientHeight, index].join(':');
            const layoutChanged = layout !== lastLayout;
            if (layoutChanged) {
                // Loading a page can shift the entire coordinate system,
                // especially when the scroll container is column-reverse.
                lowerProbe = upperProbe = null;
                minTop = this.clampScrollTop(-Number.MAX_VALUE);
                maxTop = this.clampScrollTop(Number.MAX_VALUE);
                lastLayout = layout;
                nudgedEdge = false;
                gapSince = null;
                edgeSpeed = 0;
            }
            const sample = this.measureSeekWindow(index, measurement);
            if (sample) {
                const { nearest, firstIndex, lastIndex } = sample;
                const signature = [layout, firstIndex, lastIndex, nearest.index].join(':');
                if (signature !== lastWindow) {
                    lastWindow = signature;
                    session.progressiveProgressAt = now;
                    gapSince = null;
                }
                if (nearest.index < index) {
                    const observed = lastIndex < index ? top : Math.min(nearest.top + nearest.height, top);
                    lowerProbe = Math.max(lowerProbe ?? minTop, observed);
                } else if (nearest.index > index) {
                    const observed = firstIndex > index ? top : Math.max(nearest.top, top);
                    upperProbe = Math.min(upperProbe ?? maxTop, observed);
                }
                if (lowerProbe !== null && upperProbe !== null && lowerProbe > upperProbe) {
                    // Placeholder reflow can move both bounds even at an
                    // unchanged total height. Discard their obsolete ordering.
                    lowerProbe = upperProbe = null;
                }
                const lo = lowerProbe ?? minTop, hi = upperProbe ?? maxTop;
                let desired = sample.projected;
                if (!session.instant && sample.exact) {
                    const bubble = this.resolvePendingJumpTarget({ targetId: session.targetId })?.targetElement;
                    if (bubble?.getClientRects().length) desired = this.getTargetScrollTop(bubble);
                }
                if (!sample.exact && ((lowerProbe !== null && desired <= lo + 1) || (upperProbe !== null && desired >= hi - 1))) {
                    // The projection revisits an already excluded interval.
                    // Bisect the remaining interval instead of bouncing between its ends.
                    desired = (lo + hi) / 2;
                }
                const nextTop = Math.max(minTop, Math.min(maxTop, desired));
                // A page boundary is an intermediate stop. Carry the approach
                // speed to the edge to trigger loading without easing to a halt.
                edgeSpeed = !sample.exact && nextTop !== desired
                    ? Math.max(edgeSpeed, Math.abs(nextTop - top) / 90) : 0;
                if (Math.abs(nextTop - top) > 1) {
                    gapSince = null;
                    return nextTop;
                }
                if (!sample.exact && lowerProbe != null && upperProbe != null
                    && firstIndex < index && index < lastIndex) gapSince ??= now;
                if (!nudgedEdge && (top === minTop || top === maxTop) && maxTop > minTop) {
                    // Some pagers listen only for a new scroll at their edge.
                    nudgedEdge = true;
                    return top === minTop ? top + 2 : top - 2;
                }
                return nextTop;
            }
            // A recycled window may contain only spacers. Seed from the index,
            // then wait for real rows before refining the destination.
            return layoutChanged ? minTop + (maxTop - minTop) * index / Math.max(1, this.markers.length - 1) : destination;
        };

        let lastFrame = performance.now();
        let probeAfter = 0;
        const seek = frameTime => {
            session.progressiveRafId = null;
            if (!this.isPendingVirtualReveal(session) || session.completing) return;
            if (this.destroyed || this.conversationId !== this.extractConversationIdFromPath(location.pathname)) return;
            const marker = this.markerMap.get(session.targetId);
            if (this.scrollContainer !== container || !marker) {
                session.failureReason = marker ? 'scroll-container-changed' : 'target-removed-from-index';
                this.abortVirtualJump(session);
                return;
            }
            if (this.completePendingVirtualJump()) return;
            const now = Date.now();
            // Both neighbouring windows have been visited and the intervening
            // row still hasn't appeared. Allow a delayed render or a pending key.
            const gapConfirmed = !session.instant && !keepKeyRequest && gapSince != null && now - gapSince >= 240;
            if (gapConfirmed || now >= session.progressiveDeadline || now - session.progressiveProgressAt >= stallTimeout) {
                if (!session.instant && !session.nativeRevealRequested && now < session.progressiveDeadline) {
                    session.progressive = false;
                    this.startNativeVirtualReveal(session);
                    return;
                }
                if (session.instant) session.failureReason = 'instant-seek-stalled';
                else if (now >= session.progressiveDeadline) session.failureReason = 'progressive-reveal-timeout';
                else if (lowerProbe != null && upperProbe != null) session.failureReason = 'target-skipped-after-native-reveal';
                else session.failureReason = 'progressive-history-stalled';
                this.abortVirtualJump(session);
                return;
            }
            const top = container.scrollTop;
            if (session.instant || frameTime >= probeAfter || container.scrollHeight !== measuredHeight) {
                destination = nextProbe(marker.index, now);
                measuredHeight = container.scrollHeight;
                probeAfter = frameTime + (Math.abs(destination - top) > 1 ? 32 : 100);
            }
            if (session.instant) {
                container.scrollTop = destination;
                this.scheduleVirtualJumpTimer(() => seek(performance.now()), Math.abs(container.scrollTop - top) > 1 ? 32 : 100);
                return;
            }
            const delta = destination - top;
            if (delta) {
                // Scale speed to remaining physical distance. The minimum speed
                // reaches a nearby page edge without an asymptotic slow tail.
                const dt = Math.max(0, Math.min(32, frameTime - lastFrame));
                const step = Math.max(edgeSpeed, Math.abs(delta) / 68, container.clientHeight / 70) * dt;
                container.scrollTop = top + Math.sign(delta) * Math.min(step, Math.abs(delta));
                if (container.scrollTop !== top) session.motionStartedAt ??= frameTime;
            }
            lastFrame = frameTime;
            session.progressiveRafId = requestAnimationFrame(seek);
        };
        seek(lastFrame);
    }

    resumeRevealAfterTargetRecycle(session, container) {
        if (this.destroyed || this.scrollContainer !== container || container.clientHeight <= 0
            || !this.isCurrentVirtualJump(session) || this.virtualJumpSession !== session
            || !this.markerMap.has(session.targetId) || (session.revealRetries || 0) >= 3
            || (session.progressiveDeadline && Date.now() >= session.progressiveDeadline)) return false;
        // Virtualizers may release a temporarily pinned target as scrolling
        // starts. Keep this click's owner and continue from the current viewport.
        const previousState = session.state;
        this.navigationController.returnToReveal(session, { strategy: session.instant ? 'instant-seek' : 'progressive-scroll' });
        session.revealRetries = (session.revealRetries || 0) + 1;
        session.completing = false;
        session.handoffStarted = false;
        // Keep the guard root until startScrollReveal removes its
        // listener; ready-state recovery can still own an active native guard.
        // Transfer the animation's existing anchoring lock to reveal cleanup.
        session.anchoringLocked = true;
        this.pendingVirtualJumpId = session.targetId;
        this.isScrolling = false;
        this.suppressActiveUntil = Number.POSITIVE_INFINITY;
        this.freezeTimelineUi(session);
        this.setNavigationStatus('', session);
        if (session.instant && !session.nativeRevealRequested) {
            this.startNativeVirtualReveal(session);
            return true;
        }
        return this.startScrollReveal(session,
            previousState === 'ready' ? 'handoff-target-recycled' : 'animation-target-recycled');
    }

    handleVirtualJumpStabilized(detail) {
        const session = this.virtualJumpSession;
        if (!ConversationUtils?.isMatchingJumpResult?.(session, detail) || !session?.completing) return;
        if (session.stabilizeTimeout) {
            try { clearTimeout(session.stabilizeTimeout); } catch {}
            this.virtualJumpTimers.delete(session.stabilizeTimeout);
            session.stabilizeTimeout = null;
        }
        this.startVirtualSmoothCompletion(session);
    }

    startVirtualSmoothCompletion(session) {
        if (!this.isPendingVirtualReveal(session) || !session.completing || session.handoffStarted) return;
        if (session.state === 'revealing') this.navigationController.markReady(session);
        session.handoffStarted = true;
        // The target is already mounted and smoothScrollTo re-measures its
        // live position on every frame.  One paint-frame handoff is enough to
        // let the bridge cancel ChatGPT's effect without adding a user-visible
        // 300–400 ms pre-animation pause.
        session.handoffRafId = requestAnimationFrame(() => {
            session.handoffRafId = null;
            if (!this.isCurrentVirtualJump(session)) return;
            this.holdVirtualJumpOrigin(session);
            this.finishVirtualSmoothCompletion(session);
        });
    }

    finishVirtualSmoothCompletion(session) {
        if (!this.isPendingVirtualReveal(session) || session.state !== 'ready') return;
        const targetId = session.targetId;
        const resolved = this.resolvePendingJumpTarget({ targetId });
        if (!resolved?.targetElement) {
            // Native reveal can mount a key for only one frame while the list
            // replaces its placeholders. Losing it during ready->animation is
            // recoverable just like losing it during animation.
            if (this.resumeRevealAfterTargetRecycle(session, this.scrollContainer)) return;
            session.failureReason = 'target-not-mounted';
            return this.abortVirtualJump(session);
        }
        // The navigation session remains current through the animation.  This
        // prevents timers, UI freeze state, and the page bridge from becoming
        // independent owners after the reveal-to-animation handoff.
        this.clearVirtualJumpPreparation(session);
        this.smoothScrollTo(resolved.targetElement, SMOOTH_JUMP_MS, {
            navigationSession: session,
            animationElapsedMs: session.motionStartedAt == null ? 0
                : Math.min(SMOOTH_JUMP_MS - 80, performance.now() - session.motionStartedAt),
            targetId,
            correctAfterAnimation: false,
            syncTimelineCursor: true,
            timelineTargetRatio: this.markerMap.get(targetId)?.baseN ?? this.markerMap.get(targetId)?.n ?? 0,
            onComplete: () => {
                if (this.virtualJumpSession !== session) return;
                this.setNavigationStatus();
                this.virtualJumpSession = null;
                this.suppressActiveUntil = 0;
                this.releaseTimelineUiFreeze(session);
                this.pageAdapter.cancelReveal(session.requestId);
            }
        });
    }

    abortVirtualJump(session) {
        if (!this.isCurrentVirtualJump(session)) return;
        this.diagnostics.record('navigation-abort', {
            conversationId: session.conversationId,
            requestId: session.requestId,
            targetId: session.targetId,
            targetIndex: session.targetIndex,
            strategy: session.strategy,
            reason: session.failureReason || 'target-not-mounted',
            scrollTop: this.scrollContainer?.scrollTop,
            scrollHeight: this.scrollContainer?.scrollHeight
        });
        // A failed search must never claim success at an estimated offset.
        if (this.activeTurnId === session.targetId && session.previousActiveId) {
            this.activeTurnId = session.previousActiveId;
            this.pendingActiveId = null;
            this.updateActiveDotUI();
        }
        this.cancelVirtualJump({ outcome: 'failed', reason: session.failureReason || 'target-not-mounted' });
        this.setNavigationStatus('未能定位这条消息，请刷新页面后重试', null, 4000);
        this.scheduleScrollSync();
    }

    queueOrRunTimelineJump(targetId, options = {}) {
        if (!options.fromReturn) {
            this.reading?.restoreController?.abort();
            this.reading?.capture(targetId);
        }
        const resolved = this.resolvePendingJumpTarget({ targetId });
        if (!resolved || !this.markerMap.has(resolved.targetId)) return;
        this.pendingInitialJump = null;
        if (!resolved.targetElement) {
            this.beginVirtualJump(resolved.targetId);
            return;
        }
        const previousActiveId = this.activeTurnId;
        this.cancelVirtualJump({
            keepTimelineUiFreeze: options.keepTimelineUiFreeze === true
        });
        if (!this.instantJumps && !options.forceTimelineJump && !InitialJumpUtils.shouldRunTimelineJump({
            targetId: resolved.targetId,
            activeTurnId: this.activeTurnId,
            initialJumpReady: this.initialJumpReady
        })) {
            this.pendingInitialJump = null;
            return;
        }
        const deferActiveUpdate = options.controlledVirtualJump === true;
        if (!deferActiveUpdate) {
            this.activeTurnId = resolved.targetId;
            this.pendingActiveId = null;
            this.updateActiveDotUI();
        }
        if (!this.initialJumpReady && !this.instantJumps) {
            this.pendingInitialJump = { targetId, previousActiveId };
            this.startInitialJumpReadinessWatch();
            return;
        }
        this.pendingInitialJump = null;
        this.smoothScrollTo(resolved.targetElement, SMOOTH_JUMP_MS, {
            targetId: resolved.targetId,
            previousActiveId,
            correctAfterAnimation: options.controlledVirtualJump !== true,
            activateTurnId: deferActiveUpdate ? resolved.targetId : '',
            syncTimelineCursor: deferActiveUpdate,
            timelineTargetRatio: deferActiveUpdate
                ? (this.markerMap.get(resolved.targetId)?.baseN ?? this.markerMap.get(resolved.targetId)?.n ?? 0)
                : null,
            onComplete: options.onComplete
        });
    }

    locateTurn(targetId, signal, options = {}) {
        if (signal.aborted || !this.markerMap.has(targetId)) return Promise.resolve(false);
        this.savedNavigation?.finish(false);
        return new Promise(resolve => {
            let requestId;
            const finish = result => {
                if (this.savedNavigation?.finish !== finish) return;
                this.savedNavigation = null;
                clearTimeout(timeout);
                signal.removeEventListener('abort', abort);
                resolve(result);
            };
            const abort = () => finish(false);
            const timeout = setTimeout(abort, 30000);
            this.savedNavigation = {
                finish,
                transition: (state, session) => {
                    if (session.targetId !== targetId) return;
                    if (!requestId && !['cancelled', 'failed', 'completed'].includes(state)) requestId = session.requestId;
                    if (session.requestId !== requestId) return;
                    if (state === 'completed') finish(true);
                    if (state === 'cancelled' || state === 'failed') finish(false);
                }
            };
            signal.addEventListener('abort', abort, { once: true });
            this.queueOrRunTimelineJump(targetId, { ...options, forceTimelineJump: true });
        });
    }

    jumpToTurn(targetId) {
        const resolved = this.resolvePendingJumpTarget({ targetId });
        if (!resolved || !this.markerMap.has(resolved.targetId)) return false;
        this.queueOrRunTimelineJump(targetId);
        return true;
    }

    isPendingVirtualReveal(session = this.virtualJumpSession) {
        return !!session && this.isCurrentVirtualJump(session)
            && session.targetId === this.pendingVirtualJumpId
            && (session.state === 'revealing' || session.state === 'ready');
    }

    completePendingVirtualJump() {
        const session = this.virtualJumpSession;
        if (!this.isPendingVirtualReveal(session)) return false;
        const targetId = String(this.pendingVirtualJumpId || '').trim();
        const resolved = this.resolvePendingJumpTarget({ targetId });
        if (!resolved?.targetElement) return false;
        if (session.localReveal || session.instant) {
            const rect = resolved.targetElement.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return false;
            // A naturally mounted bubble is already a measurable destination,
            // even in overscan. Waiting until it enters the viewport adds an
            // unnecessary search phase before the actual alignment animation.
        }
        if (session.progressive && !session.instant) {
            const rect = resolved.targetElement.getBoundingClientRect();
            const viewport = this.scrollContainer.getBoundingClientRect();
            // A retained, off-screen row is not proof that scrolling has
            // brought the target into the virtualizer's actual render window.
            if (rect.width <= 0 || rect.height <= 0 || rect.bottom < viewport.top
                || rect.top > viewport.top + this.scrollContainer.clientHeight) return false;
        }
        if (!session || session.completing) return true;
        if (session.state === 'revealing') this.navigationController.markReady(session);
        session.completing = true;
        this.holdVirtualJumpOrigin(session);
        this.pageAdapter.stabilizeReveal({
            targetId,
            requestId: session.requestId,
            sessionId: session.requestId
        });
        session.stabilizeTimeout = this.scheduleVirtualJumpTimer(() => {
            session.stabilizeTimeout = null;
            if (this.isCurrentVirtualJump(session)) this.startVirtualSmoothCompletion(session);
        }, 32);
        return true;
    }

    smoothScrollTo(targetElement, duration = SMOOTH_JUMP_MS, options = {}) {
        // A duplicate handoff must not stop the animation that already owns this session.
        if (options.navigationSession && (!this.isCurrentVirtualJump(options.navigationSession)
            || !['revealing', 'ready'].includes(options.navigationSession.state))) return false;
        this.cancelSmoothScroll();
        this.cancelScrollCorrection();
        let navigationSession = options.navigationSession || null;
        if (!navigationSession) {
            const targetId = String(options.targetId
                || this.pageAdapter.getTurnIdFromElement(targetElement)
                || this.activeTurnId
                || '').trim();
            const targetIndex = this.markers.findIndex(marker => marker.id === targetId);
            if (!targetId || targetIndex < 0) return false;
            this.cancelVirtualJump({ reason: 'superseded' });
            navigationSession = this.navigationController.start({
                conversationId: this.conversationId,
                targetId,
                targetIndex,
                instant: this.instantJumps,
                previousActiveId: options.previousActiveId || this.activeTurnId,
                originScrollTop: Number(this.scrollContainer?.scrollTop) || 0,
                strategy: 'mounted-dom'
            }).session;
            this.virtualJumpSession = navigationSession;
            this.navigationController.markReady(navigationSession);
        } else if (navigationSession.state === 'revealing') {
            this.navigationController.markReady(navigationSession);
        }
        this.lockActiveTurnForNavigation(navigationSession);
        this.lockScrollAnchoring();
        const container = this.scrollContainer;
        const resolveAnimationTarget = () => {
            // A virtual row or just its user bubble can be replaced while
            // scrolling. The turn ID owns navigation, not the first DOM node.
            targetElement = this.resolvePendingJumpTarget({
                targetId: navigationSession.targetId
            })?.targetElement || null;
            return targetElement;
        };
        const nowBase = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        this.suppressActiveUntil = nowBase + duration + 1800;
        const timelineTrack = options.syncTimelineCursor ? this.ui.track : null;
        const timelineStart = Number(timelineTrack?.scrollTop) || 0;
        const timelineMax = timelineTrack
            ? Math.max(0, this.contentHeight - (timelineTrack.clientHeight || 0))
            : 0;
        const timelineTarget = timelineTrack
            ? Math.round(Math.max(0, Math.min(1, Number(options.timelineTargetRatio) || 0)) * timelineMax)
            : 0;
        const syncTimelineCursor = (progress) => {
            if (!timelineTrack || this.sliderDragging) return;
            const eased = progress < 0.5
                ? 2 * progress * progress
                : 1 - Math.pow(-2 * progress + 2, 2) / 2;
            const next = progress >= 1
                ? timelineTarget
                : timelineStart + (timelineTarget - timelineStart) * eased;
            if (Math.abs((timelineTrack.scrollTop || 0) - next) > 0.5) timelineTrack.scrollTop = next;
            this.updateSlider();
        };
        const finish = () => {
            // A short resumed animation can finish before the debounced DOM
            // rebuild. Never release active-node suppression with disconnected
            // marker references and fabricated fallback positions.
            this.refreshMountedMarkerReferences();
            this.isScrolling = false;
            if (options.correctAfterAnimation !== false) {
                this.correctScrollPositionNow(targetElement, 6);
                this.beginScrollCorrection(targetElement, {
                    reason: 'timeline-click'
                });
            } else {
                this.suppressActiveUntil = 0;
                this.unlockScrollAnchoring();
                this.scheduleScrollSync();
            }
            const activateTurnId = String(options.activateTurnId || '').trim();
            if (activateTurnId) {
                this.activeTurnId = activateTurnId;
                this.pendingActiveId = null;
                this.updateActiveDotUI();
            }
            this.holdActiveTurnAfterNavigation(navigationSession);
            if (this.virtualJumpSession === navigationSession && !options.navigationSession) {
                this.virtualJumpSession = null;
            }
            try { options.onComplete?.(navigationSession); } catch {}
        };
        const started = this.navigationController.animate(navigationSession, {
            duration: navigationSession.instant ? 0 : duration,
            elapsedMs: options.animationElapsedMs,
            missingTargetGraceMs: 120,
            settleFrames: 3,
            settleTimeoutMs: 1200,
            readStart: () => Number(container?.scrollTop),
            readTarget: () => this.scrollContainer === container
                ? this.getReachableScrollTop(resolveAnimationTarget()) : NaN,
            isValid: () => this.scrollContainer === container && !!resolveAnimationTarget()?.isConnected,
            onInvalid: session => this.resumeRevealAfterTargetRecycle(session, container),
            write: (position, progress) => {
                if (this.scrollContainer !== container) return;
                this.isScrolling = true;
                this.scrollContainer.scrollTop = position;
                syncTimelineCursor(progress);
            },
            onComplete: finish,
            onFailure: failedSession => {
                this.isScrolling = false;
                this.suppressActiveUntil = 0;
                this.unlockScrollAnchoring();
                this.releaseActiveNavigationLock(failedSession, false);
                if (this.activeTurnId === failedSession?.targetId && failedSession?.previousActiveId) {
                    this.activeTurnId = failedSession.previousActiveId;
                    this.pendingActiveId = null;
                    this.updateActiveDotUI();
                }
                if (this.virtualJumpSession === navigationSession) {
                    this.cancelVirtualJump({ reason: failedSession?.reason || 'animation-owner-invalid' });
                }
                this.setNavigationStatus('未能定位这条消息，请刷新页面后重试', null, 4000);
                this.scheduleScrollSync();
            }
        });
        return started;
    }

    correctScrollPositionNow(targetElement, maxWrites = 6) {
        if (!this.scrollContainer || !targetElement) return false;
        const targetId = this.pageAdapter.getTurnIdFromElement(targetElement);
        let wrote = false;
        for (let i = 0; i < maxWrites; i++) {
            if (targetId) targetElement = this.resolvePendingJumpTarget({ targetId })?.targetElement;
            if (!targetElement?.isConnected) break;
            const targetTop = this.getReachableScrollTop(targetElement);
            if (!Number.isFinite(targetTop)) break;
            const delta = targetTop - this.scrollContainer.scrollTop;
            if (Math.abs(delta) <= 1) break;
            this.scrollContainer.scrollTop = targetTop;
            wrote = true;
            try { targetElement.getBoundingClientRect(); } catch {}
        }
        return wrote;
    }

    getReachableScrollTop(targetElement) {
        return this.clampScrollTop(this.getTargetScrollTop(targetElement));
    }

    clampScrollTop(top) {
        if (!Number.isFinite(top) || !this.scrollContainer) return NaN;
        const extent = Math.max(0, this.scrollContainer.scrollHeight - this.scrollContainer.clientHeight);
        const reversed = getComputedStyle(this.scrollContainer).flexDirection === 'column-reverse';
        return reversed ? Math.max(-extent, Math.min(0, top)) : Math.max(0, Math.min(extent, top));
    }

    beginScrollCorrection(targetElement, options = {}) {
        if (!this.scrollContainer || !targetElement) return;
        this.cancelScrollCorrection();
        this.lockScrollAnchoring();
        const session = this.scrollCorrectionSession;
        const wantedTurnId = String(options.wantedTurnId || this.pageAdapter.getTurnIdFromElement(targetElement) || '').trim() || null;
        const nowBase = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        const deadline = nowBase + Math.max(400, Number(options.durationMs) || 1800);
        let stableFrames = 0;
        this.suppressActiveUntil = deadline;

        const tick = () => {
            if (session !== this.scrollCorrectionSession || !this.scrollContainer) return;
            if (wantedTurnId) targetElement = this.resolvePendingJumpTarget({ targetId: wantedTurnId })?.targetElement;
            if (!targetElement?.isConnected) {
                this.scrollCorrectionRafId = null;
                this.suppressActiveUntil = 0;
                this.unlockScrollAnchoring();
                return;
            }
            const targetTop = this.getReachableScrollTop(targetElement);
            if (!Number.isFinite(targetTop)) {
                this.scrollCorrectionRafId = null;
                this.suppressActiveUntil = 0;
                this.unlockScrollAnchoring();
                return;
            }
            const currentTop = this.scrollContainer.scrollTop;
            const delta = targetTop - currentTop;
            const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            const decision = InitialJumpUtils.evaluateScrollCorrection({
                delta,
                stableFrames,
                now,
                deadline
            });
            if (decision.needsWrite) {
                this.scrollContainer.scrollTop = targetTop;
                stableFrames = 0;
            } else {
                stableFrames++;
            }

            if (wantedTurnId) {
                this.activeTurnId = wantedTurnId;
                this.pendingActiveId = null;
                this.updateActiveDotUI();
            }
            const positions = this.refreshMarkerScrollPositions();
            const scrollTop = this.scrollContainer.scrollTop;
            this.syncTimelineTrackToMain({ positions, scrollTop, referenceY: this.getActiveReferenceY(scrollTop) });
            this.updateVirtualRangeAndRender();

            if (decision.shouldContinue) {
                this.scrollCorrectionRafId = requestAnimationFrame(tick);
                return;
            }

            this.scrollCorrectionRafId = null;
            this.suppressActiveUntil = 0;
            this.unlockScrollAnchoring();
            this.scheduleScrollSync();
        };

        this.scrollCorrectionRafId = requestAnimationFrame(tick);
    }
    
    updateActiveDotUI() {
        this.directory?.active();
        this.markers.forEach(marker => {
            marker.dotElement?.classList.toggle('active', marker.id === this.activeTurnId);
        });
    }

    lockActiveTurnForNavigation(session) {
        const targetId = String(session?.targetId || '').trim();
        if (!targetId) return;
        if (this.activeNavigationLockTimer) {
            try { clearTimeout(this.activeNavigationLockTimer); } catch {}
            this.activeNavigationLockTimer = null;
        }
        if (this.activeChangeTimer) {
            try { clearTimeout(this.activeChangeTimer); } catch {}
            this.activeChangeTimer = null;
        }
        this.pendingActiveId = null;
        this.activeNavigationLock = {
            requestId: String(session?.requestId || ''),
            targetId
        };
        this.activeTurnId = targetId;
        this.updateActiveDotUI();
    }

    holdActiveTurnAfterNavigation(session, delay = 450) {
        const lock = this.activeNavigationLock;
        if (!lock || lock.requestId !== String(session?.requestId || '') || lock.targetId !== String(session?.targetId || '')) return;
        if (this.activeNavigationLockTimer) {
            try { clearTimeout(this.activeNavigationLockTimer); } catch {}
        }
        this.activeNavigationLockTimer = setTimeout(() => {
            this.activeNavigationLockTimer = null;
            this.releaseActiveNavigationLock(session);
        }, Math.max(0, Number(delay) || 0));
    }

    releaseActiveNavigationLock(session = null, sync = true) {
        const lock = this.activeNavigationLock;
        if (!lock) return false;
        if (session && (lock.requestId !== String(session.requestId || '') || lock.targetId !== String(session.targetId || ''))) return false;
        if (this.activeNavigationLockTimer) {
            try { clearTimeout(this.activeNavigationLockTimer); } catch {}
            this.activeNavigationLockTimer = null;
        }
        this.activeNavigationLock = null;
        if (sync) this.scheduleScrollSync();
        return true;
    }

    debounce(func, delay) {
        let timeout;
        const debounced = (...args) => {
            clearTimeout(timeout);
            timeout = setTimeout(() => { if (!this.destroyed) func.apply(this, args); }, delay);
        };
        debounced.cancel = () => clearTimeout(timeout);
        return debounced;
    }

    // Read numeric CSS var from the timeline bar element
    getCSSVarNumber(el, name, fallback) {
        const v = getComputedStyle(el).getPropertyValue(name).trim();
        const n = parseFloat(v);
        return Number.isFinite(n) ? n : fallback;
    }

    // Normalize whitespace and trim; remove leading SR-only prefixes like "You said:" / "你说："; no manual ellipsis
    normalizeText(text) {
        try {
            let s = String(text || '').replace(/\s+/g, ' ').trim();
            // Strip only if it appears at the very start
            s = s.replace(/^\s*(you\s*said\s*[:：]?\s*)/i, '');
            s = s.replace(/^\s*((你说|您说|你說|您說)\s*[:：]?\s*)/, '');
            return s;
        } catch {
            return '';
        }
    }

    // Two-tier summary resolution: DOM text → summaryCache (populated by the conversation index)
    resolveSummary(el) {
        const id = this.pageAdapter.getTurnIdFromElement(el);
        // Priority 1: DOM text (most reliable when element is not virtualized)
        const textRoot = this.pageAdapter.getUserTextRoot(el) || el;
        const domText = this.normalizeText(textRoot.textContent || '');
        if (domText) { this.summaryCache.set(id, domText); return domText; }
        // Priority 2: cached value (filled by the conversation index or previous DOM reads)
        return this.summaryCache.get(id) || '';
    }

    getTrackPadding() {
        if (!this.ui.timelineBar) return 12;
        return this.getCSSVarNumber(this.ui.timelineBar, '--timeline-track-padding', 12);
    }

    getMinGap() {
        if (!this.ui.timelineBar) return 12;
        return this.getCSSVarNumber(this.ui.timelineBar, '--timeline-min-gap', 12);
    }

    // Enforce a minimum pixel gap between positions while staying within bounds
    applyMinGap(positions, minTop, maxTop, gap) {
        const n = positions.length;
        if (n === 0) return positions;
        const out = positions.slice();
        // Clamp first and forward pass (monotonic increasing)
        out[0] = Math.max(minTop, Math.min(positions[0], maxTop));
        for (let i = 1; i < n; i++) {
            const minAllowed = out[i - 1] + gap;
            out[i] = Math.max(positions[i], minAllowed);
        }
        // If last exceeds max, backward pass
        if (out[n - 1] > maxTop) {
            out[n - 1] = maxTop;
            for (let i = n - 2; i >= 0; i--) {
                const maxAllowed = out[i + 1] - gap;
                out[i] = Math.min(out[i], maxAllowed);
            }
            // Ensure first still within min
            if (out[0] < minTop) {
                out[0] = minTop;
                for (let i = 1; i < n; i++) {
                    const minAllowed = out[i - 1] + gap;
                    out[i] = Math.max(out[i], minAllowed);
                }
            }
        }
        // Final clamp
        for (let i = 0; i < n; i++) {
            if (out[i] < minTop) out[i] = minTop;
            if (out[i] > maxTop) out[i] = maxTop;
        }
        return out;
    }

    // (Removed) Idle min-gap reapply; ChatGPT keeps min-gap solely in updateTimelineGeometry

    setPreviewText(text, dot) {
        const tip = this.ui.tooltip;
        if (this.directory?.style !== 'ruler') {
            tip.textContent = text;
            tip.setAttribute('role', 'tooltip');
            return;
        }
        tip.setAttribute('role', 'group');
        let button = tip.querySelector('.ct-tip-bookmark');
        if (!button) {
            const label = document.createElement('span');
            button = document.createElement('button');
            button.className = 'ct-tip-bookmark';
            button.type = 'button';
            button.addEventListener('click', () => this.toggleStar(button.dataset.turnId));
            tip.replaceChildren(label, button);
        }
        tip.firstElementChild.textContent = text;
        const id = dot.dataset.targetTurnId;
        const saved = this.starred.has(id);
        button.dataset.turnId = id;
        button.setAttribute('aria-label', saved ? '取消节点收藏' : '收藏节点');
        button.setAttribute('aria-pressed', String(saved));
    }

    showTooltipForDot(dot) {
        if (!this.ui.tooltip) return;
        try { if (this.tooltipHideTimer) { clearTimeout(this.tooltipHideTimer); this.tooltipHideTimer = null; } } catch {}
        // T0: compute + write geometry while hidden
        const tip = this.ui.tooltip;
        const alreadyVisibleForDot = tip.classList.contains('visible') && this.currentTooltipDot === dot;
        if (!alreadyVisibleForDot) tip.classList.remove('visible');
        this.currentTooltipDot = dot;
        let fullText = (dot.getAttribute('aria-label') || '').trim();
        try {
            const id = dot.dataset.targetTurnId;
            if (id && this.starred.has(id)) {
                fullText = `★ ${fullText}`;
            }
        } catch {}
        const p = this.computePlacementInfo(dot);
        const layout = this.truncateToThreeLines(fullText, p.width, true);
        this.setPreviewText(layout.text, dot);
        this.placeTooltipAt(dot, p.placement, p.width, layout.height);
        tip.setAttribute('aria-hidden', 'false');
        if (alreadyVisibleForDot) return;
        // T1: next frame add visible for non-geometric animation only
        if (this.showRafId !== null) {
            try { cancelAnimationFrame(this.showRafId); } catch {}
            this.showRafId = null;
        }
        this.showRafId = requestAnimationFrame(() => {
            this.showRafId = null;
            tip.classList.add('visible');
        });
    }

    hideTooltip(immediate = false) {
        if (!this.ui.tooltip) return;
        const doHide = () => {
            this.tooltipHideTimer = null;
            const dot = this.currentTooltipDot;
            // A pointer click can leave DOM focus on a dot after the mouse leaves.
            if (!immediate && (dot?.matches(':hover, :focus-visible')
                || (this.directory?.style === 'ruler' && this.ui.tooltip.matches(':hover, :focus-within')))) return;
            if (this.showRafId !== null) cancelAnimationFrame(this.showRafId);
            this.showRafId = null;
            this.ui.tooltip.classList.remove('visible');
            this.ui.tooltip.setAttribute('aria-hidden', 'true');
            this.currentTooltipDot = null;
            this.positionNavigationStatus();
        };
        if (this.tooltipHideTimer !== null) clearTimeout(this.tooltipHideTimer);
        if (immediate) return doHide();
        this.tooltipHideTimer = setTimeout(doHide, this.tooltipHideDelay);
    }

    placeTooltipAt(dot, placement, width, height) {
        if (!this.ui.tooltip) return;
        const tip = this.ui.tooltip;
        const dotRect = dot.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const arrowOut = this.getCSSVarNumber(tip, '--timeline-tooltip-arrow-outside', 6);
        const baseGap = this.getCSSVarNumber(tip, '--timeline-tooltip-gap-visual', 12);
        const boxGap = this.getCSSVarNumber(tip, '--timeline-tooltip-gap-box', 8);
        const gap = baseGap + Math.max(0, arrowOut) + Math.max(0, boxGap);
        const viewportPad = 8;

        let left;
        if (placement === 'left') {
            left = Math.round(dotRect.left - gap - width);
            if (left < viewportPad) {
                // Clamp within viewport: switch to right if impossible
                const altLeft = Math.round(dotRect.right + gap);
                if (altLeft + width <= vw - viewportPad) {
                    placement = 'right';
                    left = altLeft;
                } else {
                    // shrink width to fit
                    const fitWidth = Math.max(120, vw - viewportPad - altLeft);
                    left = altLeft;
                    width = fitWidth;
                }
            }
        } else {
            left = Math.round(dotRect.right + gap);
            if (left + width > vw - viewportPad) {
                const altLeft = Math.round(dotRect.left - gap - width);
                if (altLeft >= viewportPad) {
                    placement = 'left';
                    left = altLeft;
                } else {
                    const fitWidth = Math.max(120, vw - viewportPad - left);
                    width = fitWidth;
                }
            }
        }

        let top = Math.round(dotRect.top + dotRect.height / 2 - height / 2);
        top = Math.max(viewportPad, Math.min(vh - height - viewportPad, top));
        tip.style.width = `${Math.floor(width)}px`;
        tip.style.height = `${Math.floor(height)}px`;
        tip.style.left = `${left}px`;
        tip.style.top = `${top}px`;
        tip.setAttribute('data-placement', placement);
        this.positionNavigationStatus();
    }

    // Refresh the currently visible tooltip for a given dot in place (no hide/show flicker)
    refreshTooltipForDot(dot) {
        if (!this.ui?.tooltip || !dot) return;
        const tip = this.ui.tooltip;
        // Only update when tooltip is currently visible
        const isVisible = tip.classList.contains('visible');
        if (!isVisible) return;

        let fullText = (dot.getAttribute('aria-label') || '').trim();
        try {
            const id = dot.dataset.targetTurnId;
            if (id && this.starred.has(id)) fullText = `★ ${fullText}`;
        } catch {}
        const p = this.computePlacementInfo(dot);
        const layout = this.truncateToThreeLines(fullText, p.width, true);
        this.setPreviewText(layout.text, dot);
        this.placeTooltipAt(dot, p.placement, p.width, layout.height);
    }

    // --- Long-canvas geometry and virtualization (Linked mode) ---
    updateTimelineGeometry() {
        if (this.isTimelineUiFrozen()) return;
        if (!this.ui.timelineBar || !this.ui.trackContent) return;
        const H = this.ui.timelineBar.clientHeight || 0;
        const pad = this.getTrackPadding();
        const minGap = this.getMinGap();
        const N = this.markers.length;
        const markerRatios = this.markers.map(marker => marker.baseN ?? marker.n ?? 0);
        const dense = this.directory?.style === 'ruler' || this.directory?.style === 'compact';
        const desired = dense ? H : InitialJumpUtils.calculateTimelineContentHeight({
            viewportHeight: H,
            padding: pad,
            minGap,
            markerRatios
        });
        this.contentHeight = Math.ceil(desired);
        this.scale = (H > 0) ? (this.contentHeight / H) : 1;
        try { this.ui.trackContent.style.height = `${this.contentHeight}px`; } catch {}

        // Precompute desired Y from normalized baseN and enforce min-gap
        const usableC = Math.max(1, this.contentHeight - 2 * pad);
        if (dense) {
            const gap = Math.min(8, usableC / Math.max(1, N - 1));
            this.ui.timelineBar.style.setProperty('--ct-tick-gap', gap + 'px');
            this.yPositions = this.markers.map((_, i) => H / 2 + (i - (N - 1) / 2) * gap);
            this.ui.track.scrollTop = 0;
        } else {
            const desiredY = markerRatios.map(ratio => pad + Math.max(0, Math.min(1, ratio)) * usableC);
            this.yPositions = this.applyMinGap(desiredY, pad, pad + usableC, minGap);
        }
        // Update normalized n for CSS positioning
        for (let i = 0; i < N; i++) {
            const top = this.yPositions[i];
            const n = (top - pad) / usableC;
            this.markers[i].n = Math.max(0, Math.min(1, n));
            if (this.markers[i].dotElement && !this.usePixelTop) {
                try { this.markers[i].dotElement.style.setProperty('--n', String(this.markers[i].n)); } catch {}
            } else if (this.markers[i].dotElement) {
                this.markers[i].dotElement.style.top = top + 'px';
            }
        }
        if (this._cssVarTopSupported === null) {
            this._cssVarTopSupported = this.detectCssVarTopSupport(pad, usableC);
            this.usePixelTop = !this._cssVarTopSupported;
        }
        this.updateSlider();
        // First-time nudge: if content is scrollable, briefly reveal slider
        const barH = this.ui.timelineBar?.clientHeight || 0;
        if (this.contentHeight > barH + 1) {
            this.sliderAlwaysVisible = true;
            this.showSlider();
        } else {
            this.sliderAlwaysVisible = false;
        }
    }

    detectCssVarTopSupport(pad, usableC) {
        try {
            if (!this.ui.trackContent) return false;
            const test = document.createElement('button');
            test.className = 'timeline-dot';
            test.style.visibility = 'hidden';
            test.style.pointerEvents = 'none';
            test.setAttribute('aria-hidden', 'true');
            const expected = pad + 0.5 * usableC;
            test.style.setProperty('--n', '0.5');
            this.ui.trackContent.appendChild(test);
            const cs = getComputedStyle(test);
            const topStr = cs.top || '';
            const px = parseFloat(topStr);
            test.remove();
            if (!Number.isFinite(px)) return false;
            return Math.abs(px - expected) <= 2;
        } catch {
            return false;
        }
    }

    syncTimelineTrackToMain(snapshot = null) {
        if (this.isTimelineUiFrozen()) return;
        if (this.sliderDragging) return; // do not override when user drags slider
        if (!this.ui.track || !this.scrollContainer || !this.contentHeight) return;
        if (this.directory?.style === 'compact') return;
        const scrollTop = snapshot?.scrollTop ?? this.scrollContainer.scrollTop;
        const ref = snapshot?.referenceY ?? this.getActiveReferenceY(scrollTop);
        const livePositions = snapshot?.positions || this.refreshMarkerScrollPositions();
        if (this.directory?.style === 'ruler') {
            this.updateRulerCrest(livePositions, ref);
            return;
        }
        const visualRatios = this.markers.map(marker => marker.baseN ?? marker.n ?? 0);
        const r = InitialJumpUtils.mapLiveReferenceToVisualRatio({
            livePositions,
            visualRatios,
            referenceY: ref
        });
        const maxScroll = Math.max(0, this.contentHeight - (this.ui.track.clientHeight || 0));
        const target = Math.round(r * maxScroll);
        if (Math.abs((this.ui.track.scrollTop || 0) - target) > 1) {
            this.ui.track.scrollTop = target;
        }
    }

    updateVirtualRangeAndRender() {
        if (this.isTimelineUiFrozen()) return;
        const localVersion = this.markersVersion;
        if (!this.ui.track || !this.ui.trackContent || this.markers.length === 0) return;
        const st = this.ui.track.scrollTop || 0;
        const vh = this.ui.track.clientHeight || 0;
        const buffer = Math.max(100, vh);
        const minY = st - buffer;
        const maxY = st + vh + buffer;
        const start = this.lowerBound(this.yPositions, minY);
        const end = Math.max(start - 1, this.upperBound(this.yPositions, maxY));
        if (this.renderedMarkersVersion === localVersion
            && start === this.visibleRange.start && end === this.visibleRange.end) return;

        let prevStart = this.visibleRange.start;
        let prevEnd = this.visibleRange.end;
        const len = this.markers.length;
        // Clamp previous indices into current bounds to avoid undefined access
        if (len > 0) {
            prevStart = Math.max(0, Math.min(prevStart, len - 1));
            prevEnd = Math.max(-1, Math.min(prevEnd, len - 1));
        }
        if (prevEnd >= prevStart) {
            for (let i = prevStart; i < Math.min(start, prevEnd + 1); i++) {
                const m = this.markers[i];
                if (m && m.dotElement) { try { m.dotElement.remove(); } catch {} m.dotElement = null; }
            }
            for (let i = Math.max(end + 1, prevStart); i <= prevEnd; i++) {
                const m = this.markers[i];
                if (m && m.dotElement) { try { m.dotElement.remove(); } catch {} m.dotElement = null; }
            }
        } else {
            (this.ui.trackContent || this.ui.timelineBar).querySelectorAll('.timeline-dot').forEach(n => n.remove());
            this.markers.forEach(m => { m.dotElement = null; });
        }

        const frag = document.createDocumentFragment();
        for (let i = start; i <= end; i++) {
            const marker = this.markers[i];
            if (!marker) continue;
            if (!marker.dotElement) {
                const dot = document.createElement('button');
                dot.className = 'timeline-dot';
                dot.dataset.targetTurnId = marker.id;
                dot.setAttribute('aria-label', marker.summary);
                dot.setAttribute('tabindex', '0');
                dot.setAttribute('type', 'button');
                try { dot.setAttribute('aria-describedby', 'chatgpt-timeline-tooltip'); } catch {}
                try { dot.style.setProperty('--n', String(marker.n || 0)); } catch {}
                if (this.usePixelTop) {
                    dot.style.top = `${Math.round(this.yPositions[i])}px`;
                }
                // Apply active state immediately if this is the active marker
                try { dot.classList.toggle('active', marker.id === this.activeTurnId); } catch {}
                // Apply starred state and aria
                try {
                    dot.classList.toggle('starred', !!marker.starred);
                    dot.setAttribute('aria-pressed', marker.starred ? 'true' : 'false');
                } catch {}
                marker.dotElement = dot;
                frag.appendChild(dot);
            }
        }
        if (localVersion !== this.markersVersion) return; // stale pass, abort
        if (frag.childNodes.length) this.ui.trackContent.appendChild(frag);
        this.visibleRange = { start, end };
        this.renderedMarkersVersion = localVersion;
        if (this.currentTooltipDot && !this.currentTooltipDot.isConnected) this.hideTooltip(true);
        if (this.directory?.style === 'ruler') this.updateRulerCrest(this.markerScrollPositions, this.getActiveReferenceY());
        // keep slider in sync with timeline scroll
        this.updateSlider();
    }

    updateRulerCrest(positions, referenceY) {
        if (!positions.length) return;
        const readingY = referenceY + this.scrollContainer.clientHeight * .45;
        const next = Math.min(this.lowerBound(positions, readingY), positions.length - 1);
        const prev = Math.max(0, next - 1);
        const fraction = Math.max(0, Math.min(1, (readingY - positions[prev]) / Math.max(1, positions[next] - positions[prev])));
        const focus = prev + (next - prev) * fraction;
        const center = Math.round(focus);
        const radius = 4;
        // Only the ticks around the old and new reading positions change.
        for (const dot of this.crestDots || []) dot.style.removeProperty('--ct-crest');
        this.crestDots = [];
        for (let i = Math.max(0, center - radius); i <= Math.min(positions.length - 1, center + radius); i++) {
            const dot = this.markers[i]?.dotElement;
            if (!dot) continue;
            dot.style.setProperty('--ct-crest', Math.exp(-((i - focus) ** 2) / 3).toFixed(3));
            this.crestDots.push(dot);
        }
    }

    lowerBound(arr, x) {
        let lo = 0, hi = arr.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid] < x) lo = mid + 1; else hi = mid;
        }
        return lo;
    }

    upperBound(arr, x) {
        let lo = 0, hi = arr.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid] <= x) lo = mid + 1; else hi = mid;
        }
        return lo - 1;
    }

    // --- Left slider helpers ---
    updateSlider() {
        if (!this.ui.slider || !this.ui.sliderHandle) return;
        if (!this.contentHeight || !this.ui.timelineBar || !this.ui.track) return;
        const barRect = this.ui.timelineBar.getBoundingClientRect();
        const barH = barRect.height || 0;
        const pad = this.getTrackPadding();
        const innerH = Math.max(0, barH - 2 * pad);
        if (this.contentHeight <= barH + 1 || innerH <= 0) {
            this.sliderAlwaysVisible = false;
            try {
                this.ui.slider.classList.remove('visible');
                this.ui.slider.style.opacity = '';
            } catch {}
            return;
        }
        this.sliderAlwaysVisible = true;
        // External slider geometry (short rail centered on inner area)
        const railLen = Math.max(120, Math.min(240, Math.floor(barH * 0.45)));
        const railTop = Math.round(barRect.top + pad + (innerH - railLen) / 2);
        const railLeftGap = 8; // px gap from bar's left edge
        const sliderWidth = 12; // matches CSS
        const left = Math.round(barRect.left >= railLeftGap + sliderWidth ? barRect.left - railLeftGap - sliderWidth : barRect.right + railLeftGap);
        this.ui.slider.style.left = `${left}px`;
        this.ui.slider.style.top = `${railTop}px`;
        this.ui.slider.style.height = `${railLen}px`;

        const handleH = 22; // fixed concise handle
        const maxTop = Math.max(0, railLen - handleH);
        const range = Math.max(1, this.contentHeight - barH);
        const st = this.ui.track.scrollTop || 0;
        const r = Math.max(0, Math.min(1, st / range));
        const top = Math.round(r * maxTop);
        this.ui.sliderHandle.style.height = `${handleH}px`;
        this.ui.sliderHandle.style.top = `${top}px`;
        try {
            this.ui.slider.classList.add('visible');
            this.ui.slider.style.opacity = '';
        } catch {}
    }

    showSlider() {
        if (!this.ui.slider) return;
        this.ui.slider.classList.add('visible');
        if (this.sliderFadeTimer) { try { clearTimeout(this.sliderFadeTimer); } catch {} this.sliderFadeTimer = null; }
        this.updateSlider();
    }

    hideSliderDeferred() {
        if (this.sliderDragging || this.sliderAlwaysVisible) return;
        if (this.sliderFadeTimer) { try { clearTimeout(this.sliderFadeTimer); } catch {} }
        this.sliderFadeTimer = setTimeout(() => {
            this.sliderFadeTimer = null;
            try { this.ui.slider?.classList.remove('visible'); } catch {}
        }, this.sliderFadeDelay);
    }

    handleSliderDrag(e) {
        if (!this.sliderDragging || !this.ui.timelineBar || !this.ui.track) return;
        const barRect = this.ui.timelineBar.getBoundingClientRect();
        const barH = barRect.height || 0;
        const railLen = parseFloat(this.ui.slider.style.height || '0') || Math.max(120, Math.min(240, Math.floor(barH * 0.45)));
        const handleH = this.ui.sliderHandle.getBoundingClientRect().height || 22;
        const maxTop = Math.max(0, railLen - handleH);
        const delta = e.clientY - this.sliderStartClientY;
        let top = Math.max(0, Math.min(maxTop, (this.sliderStartTop + delta) - (parseFloat(this.ui.slider.style.top) || 0)));
        const r = (maxTop > 0) ? (top / maxTop) : 0;
        const range = Math.max(1, this.contentHeight - barH);
        this.ui.track.scrollTop = Math.round(r * range);
        this.updateVirtualRangeAndRender();
        this.showSlider();
        this.updateSlider();
    }

    endSliderDrag(e) {
        this.sliderDragging = false;
        try { window.removeEventListener('pointermove', this.onSliderMove); } catch {}
        this.onSliderMove = null;
        this.onSliderUp = null;
        this.hideSliderDeferred();
    }

    computePlacementInfo(dot) {
        const tip = this.ui.tooltip || document.body;
        const dotRect = dot.getBoundingClientRect();
        const vw = window.innerWidth;
        const arrowOut = this.getCSSVarNumber(tip, '--timeline-tooltip-arrow-outside', 6);
        const baseGap = this.getCSSVarNumber(tip, '--timeline-tooltip-gap-visual', 12);
        const boxGap = this.getCSSVarNumber(tip, '--timeline-tooltip-gap-box', 8);
        const gap = baseGap + Math.max(0, arrowOut) + Math.max(0, boxGap);
        const viewportPad = 8;
        const maxW = this.getCSSVarNumber(tip, '--timeline-tooltip-max', 288);
        const minW = 160;
        const leftAvail = Math.max(0, dotRect.left - gap - viewportPad);
        const rightAvail = Math.max(0, vw - dotRect.right - gap - viewportPad);
        let placement = (rightAvail > leftAvail) ? 'right' : 'left';
        let avail = placement === 'right' ? rightAvail : leftAvail;
        // choose width tier for determinism
        const tiers = [280, 240, 200, 160];
        const hardMax = Math.max(minW, Math.min(maxW, Math.floor(avail)));
        let width = tiers.find(t => t <= hardMax) || Math.max(minW, Math.min(hardMax, 160));
        // if no tier fits (very tight), try switching side
        if (width < minW && placement === 'left' && rightAvail > leftAvail) {
            placement = 'right';
            avail = rightAvail;
            const hardMax2 = Math.max(minW, Math.min(maxW, Math.floor(avail)));
            width = tiers.find(t => t <= hardMax2) || Math.max(120, Math.min(hardMax2, minW));
        } else if (width < minW && placement === 'right' && leftAvail >= rightAvail) {
            placement = 'left';
            avail = leftAvail;
            const hardMax2 = Math.max(minW, Math.min(maxW, Math.floor(avail)));
            width = tiers.find(t => t <= hardMax2) || Math.max(120, Math.min(hardMax2, minW));
        }
        width = Math.max(120, Math.min(width, maxW));
        return { placement, width };
    }

    truncateToThreeLines(text, targetWidth, wantLayout = false) {
        try {
            if (!this.measureEl || !this.ui.tooltip) return wantLayout ? { text, height: 0 } : text;
            const tip = this.ui.tooltip;
            const lineH = this.getCSSVarNumber(tip, '--timeline-tooltip-lh', 18);
            const padY = this.getCSSVarNumber(tip, '--timeline-tooltip-pad-y', 10);
            const borderW = this.getCSSVarNumber(tip, '--timeline-tooltip-border-w', 1);
            const maxH = Math.round(3 * lineH + 2 * padY + 2 * borderW);
            const ell = '…';
            const el = this.measureEl;
            // Measure the same text column, including the ruler bookmark gutter.
            const style = getComputedStyle(tip);
            el.style.boxSizing = style.boxSizing;
            el.style.padding = style.padding;
            el.style.width = `${Math.max(0, Math.floor(targetWidth))}px`;

            // fast path: full text fits within 3 lines
            el.textContent = String(text || '').replace(/\s+/g, ' ').trim();
            let h = el.offsetHeight;
            if (h <= maxH) {
                return wantLayout ? { text: el.textContent, height: h } : el.textContent;
            }

            // binary search longest prefix that fits
            const raw = el.textContent;
            let lo = 0, hi = raw.length, ans = 0;
            while (lo <= hi) {
                const mid = (lo + hi) >> 1;
                el.textContent = raw.slice(0, mid).trimEnd() + ell;
                h = el.offsetHeight;
                if (h <= maxH) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
            }
            const out = (ans >= raw.length) ? raw : (raw.slice(0, ans).trimEnd() + ell);
            el.textContent = out;
            h = el.offsetHeight;
            return wantLayout ? { text: out, height: Math.min(h, maxH) } : out;
        } catch {
            return wantLayout ? { text, height: 0 } : text;
        }
    }

    scheduleScrollSync() {
        if (this.destroyed || this.scrollRafId !== null) return;
        this.scrollRafId = requestAnimationFrame(() => {
            this.scrollRafId = null;
            if (this.destroyed || !this.scrollContainer || this.isTimelineUiFrozen()) return;
            const scrollTop = this.scrollContainer.scrollTop;
            const snapshot = {
                scrollTop,
                referenceY: this.getActiveReferenceY(scrollTop),
                positions: this.positionsDirty ? this.refreshMarkerScrollPositions() : this.markerScrollPositions
            };
            // Sync long-canvas scroll and virtualized dots before computing active
            this.syncTimelineTrackToMain(snapshot);
            this.updateVirtualRangeAndRender();
            this.computeActiveByScroll(snapshot);
            this.updateSlider();
        });
    }

    computeActiveByScroll(snapshot = null) {
        if (!this.scrollContainer || this.markers.length === 0) return;
        if (this.activeNavigationLock) return;
        const nowCheck = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        if (nowCheck < (this.suppressActiveUntil || 0)) return;
        const scrollTop = snapshot?.scrollTop ?? this.scrollContainer.scrollTop;
        const ref = snapshot?.referenceY ?? this.getActiveReferenceY(scrollTop);
        const positions = snapshot?.positions || this.refreshMarkerScrollPositions();
        const activeIndex = InitialJumpUtils.selectActiveIndex({
            positions,
            referenceY: ref
        });
        const activeId = this.markers[activeIndex]?.id || this.markers[0].id;
        if (this.activeTurnId !== activeId) {
            const now = nowCheck;
            const since = now - this.lastActiveChangeTime;
            if (since < this.minActiveChangeInterval) {
                // Coalesce rapid changes during fast scrolling/layout shifts
                this.pendingActiveId = activeId;
                if (!this.activeChangeTimer) {
                    const delay = Math.max(this.minActiveChangeInterval - since, 0);
                    this.activeChangeTimer = setTimeout(() => {
                        this.activeChangeTimer = null;
                        if (this.activeNavigationLock) {
                            this.pendingActiveId = null;
                            return;
                        }
                        if (this.pendingActiveId && this.pendingActiveId !== this.activeTurnId) {
                            this.activeTurnId = this.pendingActiveId;
                            this.updateActiveDotUI();
                            this.lastActiveChangeTime = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
                        }
                        this.pendingActiveId = null;
                    }, delay);
                }
            } else {
                this.activeTurnId = activeId;
                this.updateActiveDotUI();
                this.lastActiveChangeTime = now;
            }
        }
    }

    waitForMountedTurn() {
        return new Promise((resolve) => {
            if (this.destroyed) return resolve(null);
            // React can retain the old view indefinitely. The adapter excludes
            // those nodes; a fresh turn can start without waiting for unmount.
            const findCurrentTurn = () => this.pageAdapter.getFirstMountedTurn(document);
            const element = findCurrentTurn();
            if (element) return resolve(element);
            const finish = el => {
                observer.disconnect();
                this.cancelMountedTurnWait = null;
                resolve(el);
            };
            const observer = new MutationObserver(() => {
                if (this.destroyed || this.conversationId !== this.extractConversationIdFromPath(location.pathname)) return finish(null);
                const el = findCurrentTurn();
                if (el) finish(el);
            });
            this.cancelMountedTurnWait = () => finish(null);
            try { observer.observe(document.body, {
                childList: true, subtree: true, attributes: true,
                attributeFilter: ['data-turn-key', 'hidden', 'style', 'class']
            }); } catch {}
            // The first message may take more than five seconds to commit.
            // destroy() cancels this wait when the route or toggle changes.
        });
    }

    destroy() {
        this.stopLibrary?.();
        this.stopPreferences?.();
        this.reading?.destroy();
        this.directory?.destroy();
        this.savedNavigation?.finish(false);
        this.destroyed = true;
        this.debouncedRecalculateAndRender.cancel();
        if (this.conversationIndexTimer !== null) clearTimeout(this.conversationIndexTimer);
        this.conversationIndexTimer = null;
        this.cancelLongPress();
        if (this.showRafId !== null) cancelAnimationFrame(this.showRafId);
        this.showRafId = null;
        this.cancelMountedTurnWait?.();
        if (this.zeroTurnsTimer) clearTimeout(this.zeroTurnsTimer);
        try { this.themeObserver?.disconnect(); } catch {}
        try { this.mutationObserver?.disconnect(); } catch {}
        try { this.resizeObserver?.disconnect(); } catch {}
        this.messageResizeObserver?.disconnect();
        try { this.intersectionObserver?.disconnect(); } catch {}
        this.pageAdapter.destroy();
        if (this.onManualVirtualScrollIntent) {
            try { document.removeEventListener('wheel', this.onManualVirtualScrollIntent, true); } catch {}
            try { document.removeEventListener('touchstart', this.onManualVirtualScrollIntent, true); } catch {}
            document.removeEventListener('pointerdown', this.onManualVirtualScrollIntent, true);
            try { document.removeEventListener('keydown', this.onManualVirtualScrollIntent, true); } catch {}
            this.onManualVirtualScrollIntent = null;
        }
        this.cancelVirtualJump();
        this.visibleUserTurns.clear();
        this.observedUserTurns.clear();
        if (this.ui.timelineBar && this.onTimelineBarClick) {
            try { this.ui.timelineBar.removeEventListener('click', this.onTimelineBarClick); } catch {}
        }
        try { window.removeEventListener('storage', this.onStorage); } catch {}
        try { this.ui.timelineBar?.removeEventListener('pointerdown', this.onPointerDown); } catch {}
        try { window.removeEventListener('pointermove', this.onPointerMove); } catch {}
        try { window.removeEventListener('pointerup', this.onPointerUp); } catch {}
        try { window.removeEventListener('pointercancel', this.onPointerCancel); } catch {}
        try { this.ui.timelineBar?.removeEventListener('pointerleave', this.onPointerLeave); } catch {}
        if (this.scrollContainer && this.onScroll) {
            try { this.scrollContainer.removeEventListener('scroll', this.onScroll); } catch {}
        }
        if (this.ui.timelineBar) {
            try { this.ui.timelineBar.removeEventListener('mouseover', this.onTimelineBarOver); } catch {}
            try { this.ui.timelineBar.removeEventListener('mouseout', this.onTimelineBarOut); } catch {}
            try { this.ui.timelineBar.removeEventListener('focusin', this.onTimelineBarFocusIn); } catch {}
            try { this.ui.timelineBar.removeEventListener('focusout', this.onTimelineBarFocusOut); } catch {}
            try { this.ui.timelineBar.removeEventListener('wheel', this.onTimelineWheel); } catch {}
            // Remove hover handlers with stable refs
            try { this.ui.timelineBar?.removeEventListener('pointerenter', this.onBarEnter); } catch {}
            try { this.ui.timelineBar?.removeEventListener('pointerleave', this.onBarLeave); } catch {}
            try { this.ui.slider?.removeEventListener('pointerenter', this.onSliderEnter); } catch {}
            try { this.ui.slider?.removeEventListener('pointerleave', this.onSliderLeave); } catch {}
            this.onBarEnter = this.onBarLeave = this.onSliderEnter = this.onSliderLeave = null;
        }
        try { this.ui.sliderHandle?.removeEventListener('pointerdown', this.onSliderDown); } catch {}
        try { window.removeEventListener('pointermove', this.onSliderMove); } catch {}
        if (this.onWindowResize) {
            try { window.removeEventListener('resize', this.onWindowResize); } catch {}
        }
        if (this.onVisualViewportResize && window.visualViewport) {
            try { window.visualViewport.removeEventListener('resize', this.onVisualViewportResize); } catch {}
            this.onVisualViewportResize = null;
        }
        if (this.scrollRafId !== null) {
            try { cancelAnimationFrame(this.scrollRafId); } catch {}
            this.scrollRafId = null;
        }
        this.cancelSmoothScroll();
        this.cancelScrollCorrection();
        this.cancelInitialJumpReadinessWatch();
        try { this.ui.timelineBar?.remove(); } catch {}
        try { this.ui.tooltip?.remove(); } catch {}
        try { this.ui.navigationStatus?.remove(); } catch {}
        try { this.measureEl?.remove(); } catch {}
        // Ensure external left slider is fully removed and not intercepting pointer events
        try {
            if (this.ui.slider) {
                try { this.ui.slider.style.pointerEvents = 'none'; } catch {}
                try { this.ui.slider.remove(); } catch {}
            }
            const straySlider = document.querySelector('.timeline-left-slider');
            if (straySlider) {
                try { straySlider.style.pointerEvents = 'none'; } catch {}
                try { straySlider.remove(); } catch {}
            }
        } catch {}
        this.ui.slider = null;
        this.ui.sliderHandle = null;
        this.ui = { timelineBar: null, tooltip: null };
        this.markers = [];
        this.completeConversationTurns = [];
        this.pendingVirtualJumpId = null;
        this.summaryCache.clear();
        this.markerMap.clear();
        this.truncateCache.clear();
        this.activeTurnId = null;
        this.scrollContainer = null;
        this.conversationContainer = null;
        this.initialJumpMetrics = null;
        this.pendingInitialJump = null;
        this.onTimelineBarClick = null;
        this.onTimelineBarOver = null;
        this.onTimelineBarOut = null;
        this.onTimelineBarFocusIn = null;
        this.onTimelineBarFocusOut = null;
        this.onScroll = null;
        this.onWindowResize = null;
        if (this.activeChangeTimer) {
            try { clearTimeout(this.activeChangeTimer); } catch {}
            this.activeChangeTimer = null;
        }
        this.releaseActiveNavigationLock(null, false);
        if (this.tooltipHideTimer) {
            try { clearTimeout(this.tooltipHideTimer); } catch {}
            this.tooltipHideTimer = null;
        }
        
        if (this.sliderFadeTimer) { try { clearTimeout(this.sliderFadeTimer); } catch {} this.sliderFadeTimer = null; }
        this.pendingActiveId = null;
    }

    // --- Star/Highlight helpers ---
    extractConversationIdFromPath(pathname = location.pathname) {
        return PageAdapterApi.conversationIdFromPath(pathname);
    }

    loadStars() {
        this.starred.clear();
        const cid = this.conversationId;
        if (!cid) return;
        try {
            const raw = localStorage.getItem(`chatgptTimelineStars:${cid}`);
            if (!raw) return;
            const arr = JSON.parse(raw);
            if (Array.isArray(arr)) arr.forEach(id => this.starred.add(String(id)));
        } catch {}
    }

    saveStars() {
        const cid = this.conversationId;
        if (!cid) return;
        try { localStorage.setItem(`chatgptTimelineStars:${cid}`, JSON.stringify(Array.from(this.starred))); } catch {}
    }

    toggleStar(turnId) {
        const id = String(turnId || '');
        if (!id) return;
        if (this.starred.has(id)) this.starred.delete(id); else this.starred.add(id);
        this.saveStars();
        this.directory?.refresh();
        globalThis.ChatNavPage?.publishStar(this, id);
        const m = this.markerMap.get(id);
        if (m) {
            m.starred = this.starred.has(id);
            if (m.dotElement) {
                try {
                    m.dotElement.classList.toggle('starred', m.starred);
                    m.dotElement.setAttribute('aria-pressed', m.starred ? 'true' : 'false');
                } catch {}
                // If tooltip is visible and anchored to this dot, update immediately
                try { this.refreshTooltipForDot(m.dotElement); } catch {}
            }
        }
    }

    cancelLongPress() {
        if (this.longPressTimer) { try { clearTimeout(this.longPressTimer); } catch {} this.longPressTimer = null; }
        if (this.pressTargetDot) { try { this.pressTargetDot.classList.remove('holding'); } catch {} }
        this.pressTargetDot = null;
        this.pressStartPos = null;
        this.longPressTriggered = false;
    }
}


// --- Entry Point and SPA Navigation Handler ---
let timelineManagerInstance = null;
const retiredTurns = new WeakMap();
let currentUrl = location.href;
let initTimerId = null;            // cancellable delayed init
let pageObserver = null;           // page-level MutationObserver (managed)
let routeCheckIntervalId = null;   // lightweight href polling fallback
let routeListenersAttached = false;
let timelineActive = true;         // global on/off
let providerEnabled = true;        // per-provider on/off (chatgpt)

// Accept both /c/<id> and nested routes like /g/.../c/<id>
function isConversationRoute(pathname = location.pathname) {
  return !!PageAdapterApi.conversationIdFromPath(pathname);
}

function attachRouteListenersOnce() {
    if (routeListenersAttached) return;
    routeListenersAttached = true;
    try { window.addEventListener('popstate', handleUrlChange); } catch {}
    try { window.addEventListener('hashchange', handleUrlChange); } catch {}
    try { document.addEventListener('timeline-route-changed', handleUrlChange); } catch {}
    // Lightweight polling fallback for pushState-driven SPA changes
    try {
        routeCheckIntervalId = setInterval(() => {
            if (location.href !== currentUrl) handleUrlChange();
        }, 800);
    } catch {}
}

function detachRouteListeners() {
    if (!routeListenersAttached) return;
    routeListenersAttached = false;
    try { window.removeEventListener('popstate', handleUrlChange); } catch {}
    try { window.removeEventListener('hashchange', handleUrlChange); } catch {}
    try { document.removeEventListener('timeline-route-changed', handleUrlChange); } catch {}
    try { if (routeCheckIntervalId) { clearInterval(routeCheckIntervalId); routeCheckIntervalId = null; } } catch {}
}

function cleanupGlobalObservers() {
    try { pageObserver?.disconnect(); } catch {}
    pageObserver = null;
}

function clearTimelineApi() {
    try { delete globalThis.ChatGPTTimelineAPI; } catch { try { globalThis.ChatGPTTimelineAPI = null; } catch {} }
}

function exposeTimelineApi(instance) {
    try {
        globalThis.ChatGPTTimelineAPI = {
            hasTurn: id => instance.markerMap.has(id),
            locateTurn: (id, signal) => instance.locateTurn(id, signal),
            centerRange: range => {
                const scroller = instance.scrollContainer;
                const rect = scroller === document.scrollingElement ? { top: 0, height: innerHeight } : scroller.getBoundingClientRect();
                const first = range.getClientRects()[0];
                if (first) scroller.scrollTop += first.top + first.height / 2 - rect.top - rect.height / 2;
            },
            finishDetail: () => { instance.cancelScrollCorrection(); instance.unlockScrollAnchoring(); instance.releaseActiveNavigationLock(); },
            jumpToTurn: turnId => {
                try { return !!instance?.jumpToTurn?.(turnId); } catch { return false; }
            },
            getDiagnostics: () => {
                try { return instance?.diagnostics?.list?.() || []; } catch { return []; }
            },
            getState: () => {
                try {
                    const navigation = instance?.navigationController?.getCurrent?.();
                    return {
                        conversationId: String(instance?.conversationId || ''),
                        markerCount: Array.isArray(instance?.markers) ? instance.markers.length : 0,
                        mountedCount: instance?.pageAdapter?.getMountedUserTurns?.(instance?.conversationContainer)?.length || 0,
                        activeTurnId: String(instance?.activeTurnId || ''),
                        navigationState: String(navigation?.state || 'idle'),
                        navigationTargetId: String(navigation?.targetId || '')
                    };
                } catch {
                    return {
                        conversationId: '',
                        markerCount: 0,
                        mountedCount: 0,
                        activeTurnId: '',
                        navigationState: 'unavailable',
                        navigationTargetId: ''
                    };
                }
            }
        };
    } catch {}
}

// A Saved Library jump may briefly need the history loader while the visible rail is off.
if (globalThis.ChatNavPage) globalThis.ChatNavPage.beginLookup = signal => {
    if (signal.aborted) return;
    initializeTimeline(true);
    const owner = timelineManagerInstance;
    signal.addEventListener('abort', () => {
        if (timelineManagerInstance !== owner) return;
        owner.destroy();
        timelineManagerInstance = null;
        clearTimelineApi();
    }, { once: true });
};

function initializeTimeline(oneShot = false) {
    if (timelineManagerInstance) {
        try { timelineManagerInstance.destroy(); } catch {}
        timelineManagerInstance = null;
        clearTimelineApi();
    }
    // Remove any leftover UI before creating a new instance
    try { document.querySelector('.chatgpt-timeline-bar')?.remove(); } catch {}
    try { document.querySelector('.timeline-left-slider')?.remove(); } catch {}
    try { document.getElementById('chatgpt-timeline-tooltip')?.remove(); } catch {}
    timelineManagerInstance = new TimelineManager(retiredTurns);
    timelineManagerInstance.oneShot = oneShot;
    exposeTimelineApi(timelineManagerInstance);
    timelineManagerInstance.init().catch(err => console.error("Timeline initialization failed:", err));
 }

function handleUrlChange() {
    if (location.href === currentUrl) return;
    currentUrl = location.href;

    // Tear down the previous conversation before the new DOM or index arrives.
    const nextId = PageAdapterApi.conversationIdFromPath(location.pathname);
    if (timelineManagerInstance && timelineManagerInstance.conversationId !== nextId) {
        // Retire only DOM nodes owned by the old markers. The new first turn
        // can already be mounted before its final URL is assigned; reading all
        // mounted turns here would accidentally blacklist that new message.
        // Remember ownership rather than permanently blacklisting a node:
        // cached conversations return with the same nodes, and virtual lists
        // can recycle an element under a new turn key. Weak keys do not retain
        // unmounted conversation DOM for the lifetime of this tab.
        for (const marker of timelineManagerInstance.markers) {
            if (marker.element?.isConnected) retiredTurns.set(marker.element, {
                conversationId: timelineManagerInstance.conversationId,
                turnId: marker.id
            });
        }
        timelineManagerInstance.destroy();
        timelineManagerInstance = null;
        clearTimelineApi();
    }

    // Cancel any pending init from previous route
    try { if (initTimerId) { clearTimeout(initTimerId); initTimerId = null; } } catch {}

    if (isConversationRoute() && (timelineActive && providerEnabled)) {
        // Delay slightly to allow DOM to settle; re-check path before init
        initTimerId = setTimeout(() => {
            initTimerId = null;
            if (isConversationRoute() && timelineActive && providerEnabled && !timelineManagerInstance) initializeTimeline();
        }, 300);
    } else {
        if (timelineManagerInstance) {
            try { timelineManagerInstance.destroy(); } catch {}
            timelineManagerInstance = null;
            clearTimelineApi();
        }
        try { document.querySelector('.chatgpt-timeline-bar')?.remove(); } catch {}
        try { document.querySelector('.timeline-left-slider')?.remove(); } catch {}
        try { document.getElementById('chatgpt-timeline-tooltip')?.remove(); } catch {}
        // Keep observing the blank New chat page for the next SPA transition.
    }
}

pageObserver = new MutationObserver(records => {
    handleUrlChange();
    const manager = timelineManagerInstance;
    const root = manager?.conversationContainer;
    if (!root) return;
    // A one-turn conversation can initially bind to that row's wrapper.
    // Subsequent turns may mount beside it while the wrapper stays connected.
    const selector = PageAdapterApi.TURN_SELECTOR;
    if (!root.isConnected || records.some(record => !root.contains(record.target)
        && (record.type === 'attributes' ? record.target.matches(selector)
            : Array.from(record.addedNodes).some(node => node.nodeType === 1
                && (node.matches(selector) || node.querySelector(selector)))))) {
        manager.ensureContainersUpToDate();
    }
});
pageObserver.observe(document.body, { childList: true, subtree: true,
    attributes: true, attributeFilter: ['data-turn-key'] });
attachRouteListenersOnce();
if (isConversationRoute()) initializeTimeline();

// Read initial toggles (new keys only) and react to changes
try {
  if (chrome?.storage?.local) {
    chrome.storage.local.get({ timelineActive: true, timelineProviders: {} }, (res) => {
      try { timelineActive = !!res.timelineActive; } catch { timelineActive = true; }
      try {
        const map = res.timelineProviders || {};
        providerEnabled = (typeof map.chatgpt === 'boolean') ? map.chatgpt : true;
      } catch { providerEnabled = true; }

      const enabled = timelineActive && providerEnabled;
      if (!enabled) {
        if (timelineManagerInstance?.oneShot) return;
        if (timelineManagerInstance) { try { timelineManagerInstance.destroy(); } catch {} timelineManagerInstance = null; clearTimelineApi(); }
        try { document.querySelector('.chatgpt-timeline-bar')?.remove(); } catch {}
        try { document.querySelector('.timeline-left-slider')?.remove(); } catch {}
        try { document.getElementById('chatgpt-timeline-tooltip')?.remove(); } catch {}
      } else {
        if (isConversationRoute() && (!timelineManagerInstance || timelineManagerInstance.oneShot)) {
          initializeTimeline();
        }
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes) return;
      let changed = false;
      if ('timelineActive' in changes) {
        timelineActive = !!changes.timelineActive.newValue;
        changed = true;
      }
      if ('timelineProviders' in changes) {
        try {
          const map = changes.timelineProviders.newValue || {};
          providerEnabled = (typeof map.chatgpt === 'boolean') ? map.chatgpt : true;
          changed = true;
        } catch {}
      }
      if (!changed) return;
      const enabled = timelineActive && providerEnabled;
      if (!enabled) {
        if (timelineManagerInstance) { try { timelineManagerInstance.destroy(); } catch {} timelineManagerInstance = null; clearTimelineApi(); }
        try { document.querySelector('.chatgpt-timeline-bar')?.remove(); } catch {}
        try { document.querySelector('.timeline-left-slider')?.remove(); } catch {}
        try { document.getElementById('chatgpt-timeline-tooltip')?.remove(); } catch {}
      } else {
        if (isConversationRoute() && (!timelineManagerInstance || timelineManagerInstance.oneShot)) {
          initializeTimeline();
        }
      }
    });
  }
} catch {}
