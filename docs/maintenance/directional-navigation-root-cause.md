# Directional navigation latency — 2026-11-13–14

## Question and measurement

The preceding repairs addressed failures and eventual arrival, but did not remove
the persistent difference between adjacent upward and downward navigation. Test
acceptance must distinguish click response, time to materialize the target, time
to begin exact alignment, total duration, and viewport-relative reversals.

Only the user-authorized Roxy tab was connected through its page-specific CDP
socket, after checking its exact title and URL. The page had loaded the preceding
natural-scroll/handoff repair. No runtime repair patch was injected. The recorded
starting scrollTop was restored and the connection closed after four paired
jumps. Private ignored evidence: `test-results/live-direction-pairs-2026-11-13.json`.
No conversation prose was collected.

| Same pair | Target mounted at click | First sampled movement | Exact alignment starts | Total |
| --- | --- | --- | --- | --- |
| 6 to 5, pass 1 | yes | 28 ms | 28 ms | 866 ms |
| 5 to 6, pass 1 | no | 45 ms | 1419 ms | 2032 ms |
| 6 to 5, pass 2 | yes | 33 ms | 33 ms | 733 ms |
| 5 to 6, pass 2 | no | 35 ms | 1408 ms | 2025 ms |

These are sampled observations, not precise input-event benchmarks. The second
pair traversed approximately the same 2326 px in opposite directions. Downward
navigation reached 100 px of movement in 156–159 ms versus 106–113 ms upward.
Thus this capture shows a slow initial motion and longer search/alignment phases,
not a multi-hundred-millisecond synchronous click-handler calculation.

## Three causes, checked separately

1. **Wrong comparison model and insufficient tests.** Marker adjacency was treated
   as equivalent to DOM availability. The previous bubble remained mounted while
   the next bubble was absent. Existing tests emphasized final alignment and
   short mid-animation recycling, not equal-distance opposite-direction timing.
   Reading native `getEntryGeometry` confirmed that absent rows do have geometry,
   but those ranges change with compressed placeholders. They are not immutable
   full-message offsets and must not be used as proof of arrival.

2. **Different motion policies plus an unnecessary handoff gate.** The mounted
   branch ran a 600 ms animation immediately. The absent branch used viewport-speed
   probing, then progressive search, then a fresh 600 ms animation. The real target
   bubble appeared at 792–804 ms, around y=1496–1498, but the viewport gate delayed
   alignment until about 1400 ms. Both the slow probe and the extra animation were
   extension behavior, not an unavoidable consequence of virtualization.

3. **An invalid absolute-coordinate invariant.** Live placeholder changes moved
   measured target coordinates by several thousand pixels during navigation. The
   old interpolation kept the original absolute starting scrollTop while updating
   only the target, mixing different coordinate origins. A deterministic test
   shifts both current and target coordinates by 4000 px without changing their
   relative distance; old code overshot the target by 375 px. Reaching the correct
   final offset did not detect that intermediate error.

## Local repair

- A currently mounted full turn provides a measured boundary for the immediately
  following question. Its bottom plus its measured user-bubble inset serves only
  as a provisional motion destination, remeasured every frame. This does not pin
  native rows, retain user messages, or cache absolute offsets across layouts.
- Use the ordinary 600 ms motion curve for that measured approach. Once a real
  bubble naturally mounts in overscan, continue exact alignment immediately,
  carrying elapsed animation time into the same curve. Do not wait for viewport
  entry or restart a full 600 ms segment. If discovery was slow, retain at least
  120 ms for final alignment. Unknown geometry keeps the bounded search fallback.
- Interpolate the remaining fraction of the easing curve from the current
  scrollTop toward the current target. Stable layouts preserve the existing curve;
  layout-origin shifts no longer turn into artificial overshoot. A provisional
  destination still cannot complete a request: the real user bubble and final
  alignment checks remain mandatory.
- Refresh mounted marker references on completion/cancellation. Shorter handoffs
  exposed a latent dependency on the 350 ms debounced DOM rebuild: all cached
  elements could be disconnected, making active-node detection substitute
  fabricated offsets and select the first marker after a manual cancellation.
  The existing modern-list cancellation regression caught this deterministically.

## Regression evidence

`chatgpt-direction-latency.browser.test.js` models the same long row and asymmetric
mounting for both directions. Before this repair: down 2119 ms, up 627 ms; the new
equal-distance timing assertion failed. After the repair: normal-scroller down
629 ms/up 626 ms; reversed-scroller down 633 ms/up 624 ms. First 8 px of movement
occurred in about 29–33 ms for either direction. Native reveal calls remained zero.
These are isolated fixture measurements, not acceptance of the live candidate.

`chatgpt-navigation-controller.test.js` reproduces the coordinate-origin shift and
checks that the intermediate position stays between the current viewport and the
target, with the expected remaining easing progress. Old code failed at 3625 px;
the corrected position is 4125 px for a 4000 px target.
An additional controller test verifies that handing off at 300 ms continues the
remaining 300 ms of the curve, without restarting it or jumping at handoff.

Final validation: `npm test` passed (exit 0), including the paired-direction,
manual cancellation, repeated target-loss handoff, long-history, recycled-row,
and performance regressions. The final full-suite paired timings were 631/622 ms
(normal) and 632/621 ms (reversed). `git diff --check` passed; Git emitted only
existing line-ending conversion warnings. Full local output is retained in the
ignored `test-results/direction-root-cause-suite.log`.

## Sibling review and acceptance

Verified `../grok-message-nav` by remote `https://github.com/leisair/grok-message-nav.git`
and inspected `scrollToMessage`/`cancelJump`. **not applicable** for ChatGPT's
overscan materialization and full-turn boundary probing. **pending** for the generic
remaining-distance interpolation: Grok has a separate fixed-endpoint animation
and requires its own layout-change regression before applying that behavior.

The current live tab has not loaded this candidate. Preserve that distinction in
reporting; do not claim the actual directional issue is accepted from fixture
timings alone. No commit, package or publication was performed.
