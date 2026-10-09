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
- Abort history and key requests on cancellation. Allow up to ten seconds for history loading, then restore the previous active marker on failure. No legacy React callback or native Prompt button fallback runs.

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

Record `scrollTop` and `scrollHeight` during `revealing`. The visible origin must remain fixed until `animating` begins. Verify that:

- the MAIN-world native scroll block was installed before invoking ChatGPT's reveal handler;
- the block captured the actual scrollable ancestor rather than a class-name guess;
- no proportional fallback or correction loop writes during virtual reveal;
- the block is released only after animation completion or cancellation.

Do not treat a stable `scrollTop` as proof when `scrollHeight` is changing visibly; verify in a foreground tab.

## Foreground live smoke test

Use a long conversation where only a subset of turns is mounted. Verify:

1. Marker count equals all user turns on the active branch.
2. First, middle, and last markers activate immediately.
3. Each target performs one continuous 600 ms page/timeline animation.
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
