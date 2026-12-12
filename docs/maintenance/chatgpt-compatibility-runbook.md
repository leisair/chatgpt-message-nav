# ChatGPT Compatibility Runbook

This runbook is for failures caused by ChatGPT page or virtual-list changes. It keeps diagnosis scoped to the broken compatibility boundary and prevents speculative fixes from spreading into timeline rendering and animation.

## Required checks

Run the full deterministic suite before and after every ChatGPT compatibility change:

```powershell
powershell -ExecutionPolicy Bypass -File tests/run-all-tests.ps1
```

The suite includes unit/contract tests, a modern Chromium navigation fixture, and assistant highlighter fixtures. The navigation fixture starts with only its final two turns in both the DOM and native list, then exercises full indexing, native history hydration, negative column-reverse scrolling, and cancellation. Highlighter tests also cover editing, copying, erasing, restoration, and panel layout.

## Supported page structure (3.3.2)

- Combined turns use `data-turn-key`; user anchors are `data-user-message-bubble` or search units ending in `:user`. At the user's request, legacy `data-turn-id` pages and their dedicated navigation/highlighting paths were removed in 3.3.2.
- Assistant role headings are siblings of the answer, inside a search unit ending in `:assistant`. Do not treat the heading as the answer wrapper.
- `/backend-api/conversations/<id>` responses contain a paged active-branch `messages` array. When incomplete, the bridge separately reads the full `/backend-api/conversation/<id>` mapping with the original request credentials. Original responses are unchanged.
- For unmounted modern targets, hold the native `scrollToKey` request with a null scroll anchor while the extension owns animation. If the target is also absent from native entries, an empty native conversation search first hydrates history. Discover the search adapter by its domain and conversation context, not compiler slot numbers; do not call its `ensureVisible` navigation method.
- Abort history and key requests on cancellation. Allow up to ten seconds for direct history loading. If native reveal fails or times out, continue the same navigation by scrolling through real viewports to trigger the site's own history loader. Stop after six seconds without progress or 45 seconds overall. No legacy React callback or native Prompt button fallback runs.

Roxy smoke evidence during this repair: the modern page displayed both menus, indexed 16 user turns from a native list initially containing five, and completed a mounted-target animation. The final history-hydration path is covered by the browser fixture; a final Roxy run was not completed because the user closed Roxy and requested offline completion.

Also run:

```powershell
Get-ChildItem extension -Filter '*.js' | ForEach-Object { node --check $_.FullName }
node -e "JSON.parse(require('fs').readFileSync('extension/manifest.json','utf8'))"
git diff --check
```

## Runtime diagnostics

In Chrome DevTools, select the extension content-script execution context and run:

```js
ChatGPTTimelineAPI.getDiagnostics()
```

The bounded buffer contains IDs, counts, strategies, state transitions, timing, and reason codes. It intentionally excludes summaries and conversation text.

For a compact text-free snapshot, use:

```js
ChatGPTTimelineAPI.getState()
```

It reports the conversation ID, complete marker count, mounted-turn count, active turn, and current navigation state/target. Use `markerCount` for completeness; the number of currently rendered `.timeline-dot` elements may be smaller because the timeline UI virtualizes its own dots.

The expected successful sequence is:

```text
conversation-index
navigation-state: revealing
reveal-result
navigation-state: ready
navigation-state: animating
navigation-state: completed
```

## Symptom routing

### Timeline is absent

Inspect adapter discovery first:

- Does the route contain a valid `/c/<conversationId>` segment?
- Does `ChatGPTPageAdapter.findConversationRoot()` find all mounted turns?
- Did ChatGPT replace the scroll container after initialization?

Do not change timeline geometry or animation code for this symptom.

### Only the final few markers appear

Inspect the complete-index path:

- Is `conversation-index` present in diagnostics?
- Does its `markerCount` equal the current branch's user-turn count?
- Does the MAIN-world fetch bridge still recognize the conversation response?
- Is the response a full `mapping`/`current_node` branch or a paged `messages`/`page_info` response?

DOM-mounted counts are not evidence of the complete conversation size.

### All markers appear but an older marker cannot navigate

Inspect reveal strategy and reason:

- `virtual-list-api-unavailable`: the current conversation's virtual list or history search adapter could not be found.
- `virtual-list-request-failed`: the current native reveal or history load failed.
- `target-not-mounted` or `reveal-timeout`: a handler ran but did not materialize the requested turn.
- `progressive-history-stalled` or `progressive-reveal-timeout`: automatic viewport loading could not reach the target within its progress/time bounds.
- `conversation-mismatch`: a stale route/session attempted to affect the current page.

Keep compatibility changes inside `chatgpt-conversation-utils.js`, `chatgpt-page-adapter.js`, or `fiber-bridge-chatgpt.js`. Do not add page-specific conditions to the timeline renderer.

### Marker activates but page does not animate

Inspect navigation states:

- Missing `ready`: the target never became a valid mounted anchor.
- Missing `animating`: the reveal-to-animation handoff failed.
- `animation-owner-invalid`: the target or scroll container was replaced before completion.
- `cancelled/manual-input`: user input correctly cancelled extension ownership.

Mounted and virtual targets must both use `NavigationSessionController.animate()`; do not introduce a second RAF loop.

### Page or scrollbar flashes

Record `scrollTop`, `scrollHeight` and the navigation strategy during `revealing`.
The native `virtual-list-key` strategy holds the origin until animation. The
`progressive-scroll` fallback intentionally moves through real viewports while
the site loads history, then aligns the mounted target. Verify that:

- the MAIN-world native scroll block was installed before invoking ChatGPT's reveal handler;
- the block captured the actual scrollable ancestor rather than a class-name guess;
- no guessed proportional offset is reported as a successful target;
- the block is released only after animation completion or cancellation.

Do not treat a stable `scrollTop` as proof when `scrollHeight` is changing visibly; verify in a foreground tab.

## Foreground live smoke test

Use a long conversation where only a subset of turns is mounted. Verify:

1. Marker count equals all user turns on the active branch.
2. First, middle, and last markers activate immediately.
3. In smooth mode, mounted targets glide for about 280 ms. Distant targets move through the loaded history and flow into final alignment. In instant mode, check that a mounted target aligns in one write.
4. Rapid clicks finish at the last clicked marker.
5. Wheel, touch, and navigation keys cancel cleanly.
6. Branch and conversation changes do not retain old markers or requests.
7. Test a target absent from native entries so history hydration is exercised, then cancel a pending history request.

Background tabs may verify mounting, state, and cleanup, but cannot prove animation quality because browsers throttle animation frames.

## Change discipline

- Reproduce first and save diagnostics before editing.
- Name the failed boundary and reason code.
- Add or update a deterministic regression before changing behavior.
- Change one ownership layer only.
- Do not declare completion from unit tests or background state alone.
- Complete the foreground smoke test before release.

## 2026-11-03: long-conversation navigation regression

Offline reproduction starts with 22 indexed turns and only the final six DOM
turns mounted. Two independent failures were reproduced against the original
navigation code:

- A history/summary index refresh cancelled its own pending reveal with
  `conversation-index-changed`, before animation could begin.
- Replacing the target user bubble during animation failed with
  `animation-owner-invalid`. A connected row recycled to another turn could
  also leave navigation using the wrong cached anchor.

Navigation now survives index updates that retain every previous turn in order
and still include the target. Removed/reordered branches continue to cancel.
Animation resolves the current anchor by turn ID and checks cached row identity
and conversation-root containment before using it.

`tests/chatgpt-recycled-navigation.browser.test.js` covers history hydration,
summary refresh, bubble and whole-row replacement, connected row recycling,
index expansion without restarting animation, incompatible branch cancellation,
and manual cancellation. This is offline regression evidence. The reported
Roxy conversation has **not** been verified with the updated source; live
acceptance and release remain separate.

## 2026-11-04: automatic history loading candidate (3.3.7)

Native reveal failure now starts a bounded viewport search under the original
navigation session. Users click the final target once; the extension moves
toward it, lets the site's own scrolling/history behavior mount successive
windows, and completes only after locating the actual target by ID. Loading
and failure status is shown beside the timeline. Wheel/touch/navigation keys,
new clicks, route changes and destruction cancel pending movement.

The page adapter retains complete branch metadata when an ordered partial
window of known IDs arrives. New or reordered branch IDs still replace the
snapshot, rather than silently inheriting stale history.

`chatgpt-progressive-navigation.browser.test.js` uses a page with **no private
React APIs**, only six mounted rows, 42 indexed turns and scrolling-triggered
history pages. It covers one-click navigation to both ends, normal and reversed
coordinates, a native request that accepts but never mounts, late native
failures, partial-window index refreshes, superseding clicks, manual/route
cancellation and a blocked history loader. Existing native navigation remains
the fast path. This candidate still requires acceptance in the reported Roxy
conversation; offline tests do not prove live site compatibility.

At the initial candidate packaging stage, the full `tests/run-all-tests.ps1`
suite and `git diff --check` passed. Those candidate archives contained 22 files,
verified byte-for-byte against the source at that time; CRX3 signature
verification passed using the existing key
and extension ID `nbpleifolenlnghompfcheflncodlfoj`.

- CRX: `dist/chatgpt-conversation-timeline-3.3.7.crx`, SHA-256
  `354a323b6dc3176ca6e584cb9dfbf3510b9515963a54fd72d8ff18239cf26757`.
- ZIP: `dist/chatgpt-conversation-timeline-3.3.7.zip`, SHA-256
  `df7c0ef75bd2c61a20e90e83b36e483f7d095104d208dc8c14707288bbe56f13`.

The 3.3.6 archives are retained. No automatic installation, Git commit, push or
public release was performed.

### Subsequent bidirectional recovery (source only; packaging on hold)

The user accepted that the first upward jump could work, but reported that
later jumps failed in either direction until page refresh. They explicitly
requested that packaging wait until their acceptance is complete.

Live diagnostics from the current Roxy test conversation (11 indexed turns)
showed the first progressive jump completing, followed by native reveals that
mounted the target briefly and failed during animation with
`animation-owner-invalid` after roughly 200 ms. The idle page had zero retained
anchoring locks. This was not evidence of a stuck scrolling lock.

The controller can now return the **same request** from animation to reveal
once when its target is recycled, releasing the native request and continuing
through real viewports. Progressive completion requires the actual user bubble
to reach the viewport. Once that bubble exists, its measured position also
controls the final step direction and distance; this avoids oscillation when
the viewport is inside a long answer but the user bubble is above it.

Live validation temporarily replaced the affected prototype methods and
controller in the existing page through its local debugging interface. The
replacement method source was checked against local source. Six consecutive
jumps (2nd, last, 2nd, last, first, last) completed without refresh, including
manual return to the bottom before another upward jump. Each final alignment
error was about 0.4 px, with zero pending reveal timers/anchoring locks and no
remaining timeline freeze. No messages or stored user data were edited. This
proves the tested runtime path, not acceptance of a newly installed package.

Regressions now cover both a retained bottom row recycled on downward scrolling
and a transient native reveal recycled as animation begins, for normal and
reversed scrollers. The current source includes these changes; the existing
3.3.7 CRX/ZIP archives **do not** and have not been rebuilt. Version remains
3.3.7 during source acceptance. Rebuild only after user acceptance.

After the recovery change, the full `tests/run-all-tests.ps1` suite passed again,
including the new same-owner recovery and bidirectional recycling scenarios.

### Accepted packaging: 3.3.8 (2026-11-04)

The user confirmed acceptance and authorized packaging. Version 3.3.8
distinguishes the accepted bidirectional recovery from the earlier 3.3.7
candidate. Only version metadata changed after the passing full regression;
project validation, JavaScript syntax and `git diff --check` passed again.

Both archives contain 22 files matching the accepted `extension` source.
The CRX3 signature and existing extension ID were verified.

- CRX: `dist/chatgpt-conversation-timeline-3.3.8.crx`, SHA-256
  `156482fb6c951c23cce4d5fea1472abbe3f89bd945762e3a936b70630b769a85`.
- ZIP: `dist/chatgpt-conversation-timeline-3.3.8.zip`, SHA-256
  `118300ad8a8fea5daeaa63f0d98b562b68973bf207943c859a3768f4da432b02`.

Cleanup moved six obsolete files to the Windows Recycle Bin: the extracted
performance baseline, two temporary profiling/packaging scripts, and the old
3.3.7 CRX/ZIP and candidate verification JSON. The 3.3.6 rollback archives,
signing key, development dependencies, maintained regression tests and four
live/performance evidence files remain. Source is uncommitted; no push or
automatic installation was performed. Installation of the newly packaged
archives has not been separately tested.

### Navigation status and marker previews

The ChatGPT navigation status moves away from an overlapping marker preview.
The paged conversation fixture clicks the last timeline marker from the top
and checks that the status and preview have separate bounds during the reveal.
Grok synchronization is **not applicable** because the Grok timeline has no
separate navigation status overlay.

Marker previews dismiss when the pointer leaves a clicked dot, including during
history loading. Keyboard focus still opens a preview. Removing its anchor
during marker virtualization also dismisses it. The paged fixture verifies
pointer dismissal on upward and downward jumps and preview on Tab focus.
Grok synchronization is **pending** because its tooltip still treats pointer
focus as a reason to keep the preview visible. This change is in the ChatGPT
checkout.

### New chats and interrupted searches (2026-11-23)

The timeline waits for the first turn on an empty conversation route, accepts empty and true user-bubble attributes, and expands its observed root if later turns mount in sibling wrappers. After an unsuccessful native reveal, crossing a missing target's position in the message order ends the search. Rolling the wheel over a marker or pressing Escape cancels an active jump.

Grok parity: pending for Escape. The sibling already cancels on wheel input over the timeline. ChatGPT's turn discovery and virtual-list fallback are platform-specific.

### Reading layout

Run `node tests/reading-layout.browser.test.js` with the unpacked extension.
Check that nested thread columns take the selected percentage once, new and
existing chats use the separate composer width, and wrapped answers give all three rail styles the
correct active question. The transcript container
(`[data-thread-user-message-navigation-content]`) owns the width even when
an action row below a reply also uses the native width variable. Set different
widths, resize the pane and reload. Each column should stay centered and
keep its own percentage. Older `readingLayout` objects without
`composerWidthPercent` initialize both widths from `widthPercent`.
For wide tables, check that `[data-markdown-table] > [data-horizontal-scroll]`
stays inside the reply, scrolls to both end columns, and stops overflowing
when the table fits. On a live page, check sidebar and Canvas resizing and the
current assistant markdown selectors. Disable other width overrides when
isolating a conflict.

Grok synchronization is **not applicable**. The sibling `leisair/grok-message-nav`
reads its switches directly and has no reading layout settings or
ChatGPT thread markup. The optional defaults argument leaves navigation
preferences unchanged. No shared navigation behavior or storage keys changed.
