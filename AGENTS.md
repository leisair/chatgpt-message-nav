# Maintenance

This repository supports ChatGPT only. Preserve the existing platform features,
storage keys, persisted formats, CSS selectors and internal event/API contracts.
Run `npm test` and `git diff --check` before committing. Tests use isolated
headless fixtures; do not operate a user's logged-in browser unless requested.

For changes to generic navigation interactions or storage logic, inspect the
sibling `grok-message-nav` project and record one result in the change notes:
`synced / not applicable / pending`, with a reason or commit.
Platform-specific DOM, routing and virtualization compatibility fixes are independent.
Do not add a shared core until repeated synchronization work justifies it.
Never commit signing keys, local browser data or generated packages.
Do not package the extension before user acceptance.
Do not create releases, publish tags or submit to an extension store without a request.
Use subagents only with the user's explicit consent for the current task; otherwise
work serially. Isolate worker writes in separate worktrees if delegation is authorized.

The ChatGPT checkout currently retains the local directory name
`chatgpt-conversation-timeline`; identify sibling checkouts by their Git remotes.
