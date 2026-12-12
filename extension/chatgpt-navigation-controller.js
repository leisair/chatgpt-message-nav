(function (root, factory) {
  const api = factory();
  root.ChatGPTNavigationController = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ACTIVE_STATES = new Set(['revealing', 'ready', 'animating']);
  const TERMINAL_STATES = new Set(['completed', 'cancelled', 'failed']);
  const ALLOWED_TRANSITIONS = Object.freeze({
    revealing: new Set(['ready', 'cancelled', 'failed']),
    ready: new Set(['revealing', 'animating', 'cancelled', 'failed']),
    animating: new Set(['revealing', 'completed', 'cancelled', 'failed'])
  });

  function cleanId(value) {
    return String(value || '').trim();
  }

  function easeProgress(progress) {
    return progress < 0.5 ? 2 * progress * progress
      : 1 - Math.pow(-2 * progress + 2, 2) / 2;
  }

  function interpolateRemaining(current, target, previousEased, eased) {
    const fraction = previousEased >= 1 ? 1
      : Math.max(0, Math.min(1, (eased - previousEased) / (1 - previousEased)));
    return current + (target - current) * fraction;
  }

  class NavigationSessionController {
    constructor(options = {}) {
      this.sequence = 0;
      this.current = null;
      this.now = typeof options.now === 'function' ? options.now : Date.now;
      this.onTransition = typeof options.onTransition === 'function' ? options.onTransition : null;
      this.requestFrame = typeof options.requestFrame === 'function'
        ? options.requestFrame
        : (callback => requestAnimationFrame(callback));
      this.cancelFrame = typeof options.cancelFrame === 'function'
        ? options.cancelFrame
        : (frameId => cancelAnimationFrame(frameId));
      this.animationFrameId = null;
      this.animationFrameToken = 0;
    }

    start(input = {}) {
      const conversationId = cleanId(input.conversationId);
      const targetId = cleanId(input.targetId);
      const targetIndex = Number(input.targetIndex);
      if (!conversationId || !targetId || !Number.isInteger(targetIndex) || targetIndex < 0) {
        throw new TypeError('A navigation session requires a conversation, target, and non-negative target index.');
      }

      const replaced = this.current && ACTIVE_STATES.has(this.current.state)
        ? this.cancel(this.current, 'superseded')
        : null;
      const sequence = ++this.sequence;
      const startedAt = Number(this.now()) || Date.now();
      const session = {
        conversationId,
        requestId: cleanId(input.requestId) || `virtual-jump-${startedAt}-${sequence}`,
        targetId,
        targetIndex,
        instant: input.instant === true,
        previousActiveId: cleanId(input.previousActiveId) || null,
        originScrollTop: Number(input.originScrollTop) || 0,
        strategy: cleanId(input.strategy) || 'fiber',
        state: 'revealing',
        startedAt,
        sequence,
        reason: null
      };
      this.current = session;
      this.emit(null, session.state, session);
      return { session, replaced };
    }

    isCurrent(candidate) {
      if (!this.current || !candidate) return false;
      return cleanId(candidate.conversationId || this.current.conversationId) === this.current.conversationId
        && cleanId(candidate.requestId) === this.current.requestId
        && cleanId(candidate.targetId) === this.current.targetId;
    }

    transition(candidate, nextState, patch = {}) {
      if (!this.isCurrent(candidate)) return null;
      const session = this.current;
      const next = cleanId(nextState);
      if (!ALLOWED_TRANSITIONS[session.state]?.has(next)) {
        throw new Error(`Invalid navigation transition: ${session.state} -> ${next || '(empty)'}`);
      }
      const previous = session.state;
      Object.assign(session, patch, { state: next });
      if (TERMINAL_STATES.has(next)) {
        session.finishedAt = Number(this.now()) || Date.now();
        this.stopAnimation();
      }
      this.emit(previous, next, session);
      if (TERMINAL_STATES.has(next)) this.current = null;
      return session;
    }

    markReady(candidate, patch) {
      if (this.isCurrent(candidate) && this.current.state === 'ready') return this.current;
      return this.transition(candidate, 'ready', patch);
    }

    markAnimating(candidate, patch) {
      if (this.isCurrent(candidate) && this.current.state === 'animating') return this.current;
      return this.transition(candidate, 'animating', patch);
    }

    returnToReveal(candidate, patch) {
      if (!this.isCurrent(candidate) || !['ready', 'animating'].includes(this.current.state)) return null;
      this.stopAnimation();
      return this.transition(candidate, 'revealing', patch);
    }

    complete(candidate, patch) {
      return this.transition(candidate, 'completed', patch);
    }

    cancel(candidate = this.current, reason = 'cancelled') {
      if (!this.isCurrent(candidate)) return null;
      return this.transition(candidate, 'cancelled', { reason: cleanId(reason) || 'cancelled' });
    }

    fail(candidate = this.current, reason = 'failed') {
      if (!this.isCurrent(candidate)) return null;
      return this.transition(candidate, 'failed', { reason: cleanId(reason) || 'failed' });
    }

    getCurrent() {
      return this.current;
    }

    animate(candidate, options = {}) {
      if (!this.isCurrent(candidate)) return false;
      const session = this.current;
      if (session.state === 'revealing') this.markReady(session);
      if (session.state !== 'ready') {
        throw new Error(`Navigation animation requires ready state, received ${session.state}.`);
      }
      const readStart = options.readStart;
      const readTarget = options.readTarget;
      const write = options.write;
      if (typeof readStart !== 'function' || typeof readTarget !== 'function' || typeof write !== 'function') {
        throw new TypeError('Navigation animation requires readStart, readTarget, and write callbacks.');
      }
      const duration = Math.max(0, Number(options.duration) || 0);
      const ease = typeof options.ease === 'function'
        ? options.ease
        : easeProgress;
      const initialElapsed = Math.min(duration, Math.max(0, Number(options.elapsedMs) || 0));
      const startPosition = Number(readStart());
      const firstTarget = Number(readTarget());
      if (!Number.isFinite(startPosition) || !Number.isFinite(firstTarget)) {
        this.fail(session, 'invalid-animation-target');
        options.onFailure?.(session);
        return false;
      }

      this.stopAnimation();
      this.markAnimating(session);
      let startedAt = null;
      let previousEased = ease(duration > 0 ? initialElapsed / duration : 1);
      let lastPosition = startPosition;
      let missingSince = null;
      let settledFrames = 0;
      let settleStartedAt = null;
      let lastSettleTarget = null;
      let correctionStartedAt;
      let correctionFrom;
      const requiredSettleFrames = Math.max(0, Number(options.settleFrames) || 0);
      const frame = currentTime => {
        if (!this.isCurrent(session) || session.state !== 'animating') return;
        const now = Number(currentTime) || 0;
        if (typeof options.isValid === 'function' && !options.isValid(session)) {
          if (missingSince === null) missingSince = now;
          // React can unmount and remount a nearby bubble on separate frames.
          // Hold the current viewport briefly before escalating to history search.
          if (now - missingSince < (Number(options.missingTargetGraceMs) || 0)) {
            settledFrames = 0;
            scheduleFrame();
            return;
          }
          if (options.onInvalid?.(session) === true
            && this.isCurrent(session) && session.state === 'revealing') return;
          if (!this.isCurrent(session)) return;
          const failed = this.fail(session, 'animation-owner-invalid');
          options.onFailure?.(failed);
          return;
        }
        if (missingSince !== null) {
          if (startedAt !== null) startedAt += now - missingSince;
          missingSince = null;
        }
        if (startedAt === null) startedAt = now - initialElapsed;
        const elapsed = Math.max(0, (Number(currentTime) || 0) - startedAt);
        const progress = duration <= 0 ? 1 : Math.min(1, elapsed / duration);
        const liveTarget = Number(readTarget());
        const target = Number.isFinite(liveTarget) ? liveTarget : firstTarget;
        let settlingPosition = null;
        if (progress >= 1 && requiredSettleFrames) {
          if (settleStartedAt === null) settleStartedAt = now;
          const currentPosition = Number(readStart());
          const targetChanged = lastSettleTarget !== null && Math.abs(lastSettleTarget - liveTarget) > 1;
          const aligned = Number.isFinite(liveTarget)
            && Math.abs(currentPosition - liveTarget) <= 1
            && lastSettleTarget !== null && Math.abs(lastSettleTarget - liveTarget) <= 1;
          settledFrames = aligned ? settledFrames + 1 : 0;
          lastSettleTarget = liveTarget;
          if (settledFrames >= requiredSettleFrames) {
            const completed = this.complete(session);
            options.onComplete?.(completed);
            return;
          }
          if (now - settleStartedAt >= Math.max(100, Number(options.settleTimeoutMs) || 1200)) {
            const failed = this.fail(session, 'animation-layout-unstable');
            options.onFailure?.(failed);
            return;
          }
          // Do not chase a one-frame layout estimate with an immediate snap.
          // A persistent late layout change is approached from the current
          // viewport while this same request still owns completion/cancellation.
          if (targetChanged || correctionStartedAt === undefined) {
            correctionStartedAt = now;
            correctionFrom = currentPosition;
          }
          if (targetChanged) {
            scheduleFrame();
            return;
          }
          const correction = Math.min(1, (now - correctionStartedAt) / 80);
          settlingPosition = duration === 0 || Math.abs(target - currentPosition) <= 2 ? target
            : correctionFrom + (target - correctionFrom) * easeProgress(correction);
        }
        const eased = ease(progress);
        const currentPosition = Number(readStart());
        const position = progress >= 1
          ? (settlingPosition ?? target)
          : interpolateRemaining(Number.isFinite(currentPosition) ? currentPosition : lastPosition,
            target, previousEased, eased);
        write(position, progress, session);
        previousEased = eased;
        lastPosition = position;
        options.onProgress?.(progress, session);
        if (progress < 1 || requiredSettleFrames) {
          scheduleFrame();
          return;
        }
        const completed = this.complete(session);
        options.onComplete?.(completed);
      };
      const scheduleFrame = () => {
        const token = ++this.animationFrameToken;
        let frameId = null;
        const callback = currentTime => {
          // A cancelled callback may still be delivered by a host scheduler.
          // Only the callback that owns the current handle can advance or clear it.
          if (this.animationFrameToken !== token || this.animationFrameId !== frameId) return;
          this.animationFrameId = null;
          frame(currentTime);
        };
        frameId = this.requestFrame(callback);
        this.animationFrameId = frameId;
      };
      scheduleFrame();
      return true;
    }

    stopAnimation() {
      const frameId = this.animationFrameId;
      this.animationFrameId = null;
      this.animationFrameToken += 1;
      if (frameId === null) return;
      try { this.cancelFrame(frameId); } catch {}
    }

    emit(previousState, state, session) {
      if (!this.onTransition) return;
      this.onTransition({ previousState, state, session });
    }
  }

  return {
    ACTIVE_STATES,
    easeProgress,
    interpolateRemaining,
    NavigationSessionController
  };
});
