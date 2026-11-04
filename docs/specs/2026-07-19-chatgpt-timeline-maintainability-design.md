> 历史记录：本文描述拆分前的状态。当前范围与维护规则见 [平台拆分说明](../maintenance/project-split.md)。

# ChatGPT Timeline Maintainability Design

## Context

ChatGPT now virtualizes conversation turns. A long conversation may expose only a small mounted DOM window even though the timeline must represent every user turn. The current implementation recovered the complete index and added virtual-turn navigation, but the behavior is distributed across a large content-script manager, a MAIN-world React bridge, timers, observers, and several direct scroll writers. Fixes to one stage can therefore regress marker rendering, page scrolling, animation, active state, or cleanup.

This design preserves the complete feature set. A reduced or native-only navigation mode is not considered completion.

## Goals

- Always render one timeline marker for every user turn on the active conversation branch.
- Make mounted and unmounted markers reach the correct user turn.
- Preserve the established interaction contract: immediate active-marker feedback followed by one coordinated 600 ms page/timeline animation.
- Prevent stale requests, route changes, manual input, DOM replacement, or React remounts from corrupting navigation state.
- Contain ChatGPT-specific DOM, network, React Fiber, hook, and memo-cache knowledge behind explicit interfaces.
- Make failures diagnosable without recording or exporting conversation text.
- Provide automated regression evidence for the virtualized behavior that caused the original failure.

## Non-Goals

- Redesigning the timeline appearance, star markers, highlighting, or provider settings.
- Rewriting the Gemini, DeepSeek, and Grok integrations during the ChatGPT stabilization phase.
- Treating partial marker lists, failed unmounted navigation, or animation removal as acceptable fallbacks.
- Depending solely on a live ChatGPT account for repeatable regression testing.

## Required User Behavior

For a conversation with five user turns while only the last two are mounted:

1. The timeline displays all five markers in branch order.
2. Clicking any marker immediately makes that marker active.
3. A mounted target begins the normal 600 ms animation immediately.
4. An unmounted target is revealed without exposing ChatGPT's internal jump, then enters the same 600 ms animation.
5. The page and timeline indicator use the same animation progress.
6. Only the newest click may complete; a failed request restores the previous active marker.
7. Manual wheel, touch, or navigation-key input cancels extension-owned navigation cleanly.
8. Conversation/branch changes cannot reuse an index or pending request from the previous route.

## Architecture

### Timeline core

Owns marker rendering, timeline geometry, tooltip/star state, and active-marker presentation. It consumes provider-neutral turns and navigation progress. It does not inspect ChatGPT selectors, network payloads, or React internals.

### Navigation controller

Owns exactly one navigation session and is the only component permitted to animate the conversation scroll position. Its states are:

`idle -> revealing -> ready -> animating -> completed`

Any active state may transition to `cancelled` or `failed`. Every asynchronous callback carries the session identifier and is ignored after cancellation.

The controller performs these actions in order:

1. Save the previous active marker and set the clicked marker active immediately.
2. Ask the provider adapter for a mounted anchor.
3. If absent, request that the adapter reveal the turn while preserving the visible scroll origin.
4. Once a valid anchor exists, start exactly one 600 ms animation.
5. Release provider-specific reveal ownership only after the animation completion callback.
6. On failure, restore the previous marker and release every observer, timer, blocker, and forced-render request.

### ChatGPT adapter

Provides:

```js
getSnapshot()
getMountedAnchor(turnId)
revealTurn(turnId, { sessionId, signal })
observe(onChange)
getScrollContainer()
destroy()
```

It owns route parsing, current-branch indexing, mounted-turn discovery, scroll-container discovery, and coordination with the MAIN-world bridge. It never renders markers or runs the 600 ms animation.

### ChatGPT MAIN-world bridge

Contains all private compatibility logic:

- passive conversation-response indexing;
- native Prompt discovery/invocation when applicable;
- React root, prop, hook, and compiler memo-cache inspection;
- temporary suppression of ChatGPT-owned scrolling during a reveal request;
- explicit result/cancellation events.

The bridge must report a structured result for every request. It must restore patched browser methods when the final owning request is released, including failure and page teardown.

## Data and Internal Interfaces

The normalized snapshot is:

```js
{
  conversationId,
  revision,
  turns: [{ id, order, summary }]
}
```

The adapter/bridge protocol uses request-scoped events containing at least:

```js
{
  conversationId,
  sessionId,
  targetId,
  targetIndex,
  strategy,
  handled,
  reason
}
```

Events with a mismatched conversation, session, or target are inert. Conversation text is allowed only in the in-memory snapshot needed for tooltips; diagnostics contain IDs/counts/timing/strategy but no text.

## Error Handling and Diagnostics

Expected compatibility failures return explicit reason codes such as:

- `conversation-index-unavailable`
- `scroll-container-replaced`
- `native-prompt-mismatch`
- `fiber-handler-unavailable`
- `target-not-mounted`
- `reveal-timeout`
- `session-cancelled`

Boundary failures are recorded in a bounded in-memory diagnostic buffer. Empty catches are permitted only for best-effort cleanup after the primary outcome is already known. Core navigation and adapter boundaries must not silently swallow failure.

## Migration

The migration is incremental and must keep current behavior runnable after every phase:

1. Characterize current behavior with tests and ensure every existing test file is executed.
2. Add a pure navigation-session model and tests without changing page behavior.
3. Route the existing virtual-jump callbacks through the controller, then remove duplicate timers and scroll writers.
4. Extract ChatGPT page discovery/indexing into the adapter.
5. Reduce the MAIN-world bridge to the structured compatibility protocol.
6. Add the browser virtual-list fixture and end-to-end regression suite.
7. Only after ChatGPT is stable, separately design extraction of shared timeline UI for other providers.

No old path is removed until its replacement proves the same required behavior.

## Verification

### Unit and contract tests

- Branch reconstruction and complete user-turn indexing.
- Prompt ordering and mismatch rejection.
- Fiber prop/hook/memo-cache discovery with bounded traversal.
- State transitions, stale-session rejection, cancellation, failure restoration, and cleanup.
- Exactly one animation start per successful navigation.
- Every test file under `tests/` is included by the test runner.

### Browser fixture

A local deterministic page simulates variable-height virtual turns, delayed reveal, container replacement, scroll-height changes, rapid clicks, failure, and route teardown. It verifies mounted and unmounted navigation through the real content-script/controller boundary.

### Live smoke test

On a foreground ChatGPT tab, verify short and long conversations, first/middle/last markers, branch changes, rapid clicks, manual cancellation, native Prompt present/absent states, immediate active feedback, one page animation, synchronized timeline motion, and absence of stale cleanup effects.

Background-tab state checks may verify mounting and cleanup, but they cannot prove foreground animation quality.

## Completion Criteria

The work is complete only when the full required behavior passes unit, browser-fixture, and foreground live verification. A partial marker list, native-only instant jump, disabled unmounted marker, or unverified visual path does not satisfy completion.
