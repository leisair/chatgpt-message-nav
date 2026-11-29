# Navigation stability repair — 2026-11-13

The user reported upward rebound, nearby downward jumps entering history search,
and first-to-last jumps ending at an intermediate position while loading the
current unpacked extension. These reports are not attributed to an old CRX.

Isolated browser regressions reproduced five defects before the repair:

- A superseding click during native-reveal animation reset scrollTop from about
  -440 to the previous reveal origin (0). The stopped guard retained its scroll
  root and cleanup wrote to it again. Only an active guard may restore its origin;
  stopping also clears its root.
- A user bubble absent for 48 ms immediately escalated to progressive history
  search. Animation now holds its position for up to 120 ms while resolving the
  same turn ID again, then uses the existing fallback if the target stays absent.
- A keyed turn containing an answer but no user bubble was accepted as a target.
  Modern navigation now requires the actual user text root, not wrapper geometry.
- Post-animation correction followed a connected element after its turn key was
  recycled, moving from -834 to -3114 in the fixture. Correction now resolves the
  requested turn ID on every frame.
- Virtual navigation completed before a final layout update, leaving a 200 px
  alignment error. Completion now requires three aligned frames against live,
  reachable geometry. One-frame late estimates are ignored; persistent changes
  receive a short easing correction. An unstable layout fails within 1200 ms
  rather than reporting success. Failure displays the existing navigation error.

The trigger for history search is target availability, not the number of markers
between the current and requested turns. Missing-target recovery, manual input,
new-click cancellation and conversation changes retain the existing session owner.

## Verification

`tests/chatgpt-navigation-stability.browser.test.js` covers all five reproductions,
including upward, adjacent downward and skip-one downward remounts, with monotonic
scroll samples and final alignment/resource-release assertions. Controller tests
cover transient layout estimates, bounded failure and cancellation while waiting.
The existing performance regression distinguishes brief remount waiting from
persistent removal that must resume reveal. Existing paged tests cover first/last
jumps through 42 turns with normal and reversed scrollers.

Final validation: `npm test` and `git diff --check` passed. The full suite includes
all new regressions, long-distance recovery, route cleanup and performance checks.

Real ChatGPT acceptance remains pending. Tests use isolated fixtures; no logged-in
browser was operated. Source changes are uncommitted and unpackaged. Reload the
unpacked extension and refresh the conversation before testing the new source.

## Sibling review

Grok checkout verified by remote: `https://github.com/leisair/grok-message-nav.git`.
Reviewed `extension/content-grok.js`, `scrollToMessage` and `cancelJump`.
**not applicable** for the ChatGPT virtual reveal guard, user-bubble discovery,
remount recovery and post-animation DOM correction: Grok has none of those paths.
**pending** for the generic improvement of verifying final live geometry: Grok
uses a fixed destination animation and would need separate Grok layout fixtures
and validation before adapting that behavior. No Grok files were changed.

## Follow-up: target absent when clicking a nearby downward marker

The user confirmed that the initial repair did not resolve adjacent downward
jumps entering history search while upward jumps remained smooth. The first
regressions only removed a target after animation started; they did not cover
absence at click time. The original repair must not be treated as acceptance of
that directional issue.

Inspection confirmed that `beginVirtualJump` immediately invoked native
`scrollToKey` for every absent user bubble, even when normal viewport movement
could mount it. A new isolated regression models previous rows remaining mounted
while the next row mounts only as the viewport approaches. Before this follow-up,
clicking the absent third bubble invoked native reveal (one call); returning to
the mounted second bubble used ordinary animation.

The new `nearby-scroll` phase tries bounded smooth viewport movement before native
reveal. A nearby keyed shell, or a nearby mounted turn within two index positions,
can select the direction. Index proximity is not proof of physical proximity:
movement is limited to 1.5 viewports and 1200 ms. A real user bubble must enter the
viewport before handing off to normal alignment. A shell or estimated offset can
never complete navigation. No history-search status or native scroll request is
needed when this local step succeeds. If it fails, native reveal starts from the
current position under the same request, without returning to the original origin.
Distant requests retain their existing path.

`tests/chatgpt-nearby-reveal.browser.test.js` covers initially absent adjacent and
skip-one downward targets, the mounted upward return, monotonic movement without
overshooting, manual cancellation, superseding clicks, route teardown, bounded
fallback and distant navigation. It runs against normal and reversed scrollers.
The nearby cases make zero native reveal calls. This reproduces a code-path
failure consistent with the report; the actual affected ChatGPT page has not been
inspected, and real-page acceptance remains pending.

Follow-up validation: the full `npm test` suite and `git diff --check` passed,
including the existing 42-turn bidirectional history and performance regressions.

Sibling status for this follow-up: **not applicable**. The change is confined to
ChatGPT's virtual-row reveal lifecycle; Grok has no equivalent native reveal path.

## Authorized live diagnosis and ready-handoff recovery

Connected via the Roxy page-specific CDP socket only after matching both the full
user-specified URL and title. The extension context reported 3.3.11 and the nearby
reveal implementation. No message text, cookies or credentials were read. No live
methods were replaced and no repair patch was injected. The page was returned to
the bottom and the CDP connection closed after diagnosis.

The retained diagnostic window contained four failed requests, all with
`target-not-mounted` after `ready`; none of those failures was a final alignment
timeout. A first attempted jump happened while the tab was hidden and is excluded
from foreground timing conclusions. After bringing only the authorized tab to the
front, the second-to-third and third-to-fourth jumps completed. Fourth-to-fifth
then reproduced `ready -> failed / target-not-mounted` in 1504 ms. During that
request the scroll height fell from 23188 to 3128 px and the scroll position was
clamped to the shortened list's bottom. The target appeared only transiently
before the animation handoff. Preserving a numeric scrollTop cannot preserve the
viewport when native key reveal changes the scrollable extent this drastically.

Private, ignored evidence: `test-results/live-navigation-baseline-2026-11-13.json`
and `test-results/live-navigation-traces-2026-11-13.json`. These contain numeric
geometry, marker IDs/order and navigation events, not conversation prose.

This evidence changes the diagnosis: do not attribute these recorded failures to
the newly added final alignment deadline. The primary confirmed failure is target
loss between native reveal readiness and animation, plus unnecessary native-key
escalation after a short local probe.

Local repair:

- Exhausting the nearby probe now continues natural progressive scrolling rather
  than immediately calling native key reveal. Progressive movement uses bounded
  per-frame steps instead of abrupt 0.8-viewport writes every 120 ms. A native
  request is reserved for a stalled natural search that has not already tried it,
  or crossing the target's order interval without mounting it. The latter avoids
  oscillating between two retained neighbours.
- A target lost in `ready`, as well as during animation, returns the same request
  to reveal. Up to three recoveries share the original 45-second progressive
  deadline, instead of failing immediately at handoff or after one recycle.
- Cleanup cancels the additional frame handle. Final success still requires a
  live user bubble and verified alignment; estimates cannot report completion.

`chatgpt-reveal-handoff.browser.test.js` reproduces list shrinkage and two target
losses before animation, for both scroll directions. It verifies same-request
recovery and release of native requests, anchoring locks, timers and UI freeze.
The nearby fixture also covers an adjacent target beyond 1.5 viewports with zero
native reveal calls. These are local fixture checks; the live page has not yet
loaded or accepted this new repair. No packaging or commit was performed.

Sibling result: **not applicable** for the ChatGPT ready/reveal state machine and
native-list collapse. Grok has no corresponding key-reveal lifecycle.

Final local validation for this repair: full `npm test` and `git diff --check`
passed, including the handoff listener-cleanup assertions and 42-turn history
navigation in both scroll-container directions. Live acceptance is still pending.
