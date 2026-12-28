# Phase 4: Workflow routing in Roam

**Repository:** `pi-light-kit`. **Goal:** the same stages and authority rules as in the CLI.

## Shared core
- [ ] Move the policy, stage table and policy text into `core/routing`, with named slots for tool names and no host imports. Skill path lookup stays in the adapters: it uses `import.meta.url` and the server's disk today.
- [ ] A test fails if `core/` imports from Pi, Roam or an adapter. The CLI's routing tests pass unchanged.

## Roam adapter
- [ ] Prompt section from the shared text and Roam's tool map, stable between requests to keep the prompt cache.
- [ ] `route` tool in a switchable set, returning a skill path that exists on the session's machine.
- [ ] **Keep request binding.** Knowing who sent a message does not show it is the latest one. Bind each route to the input's entry ID, exact text and trusted author. The native entry ID replaces the CLI's generated ID.
- [ ] Handle question answers separately. Roam delivers them as their own message type, not as a person's message: link each to its question and proposed action, and check who answered.
- [ ] Same behaviours as the CLI: standing permission, an approved task resumes after a subagent result, any new input suspends it.
- [ ] Reviewer model follows the running model (Claude to Sol, GPT to Claude), read from the session.
- [ ] Only the owner's inputs and answers grant high-risk actions.
- [ ] Session context (date, plan and report paths, naming) changes only when its content does.

## Done when
Tests cover: an older owner message, a faked sender block in text, two people, subagent and plugin input, accepted and refused questions, a correction during a run, a restart, and two conversations with different tasks. Live: a question causes no edits, "fix X" does, a subagent result alone authorises nothing.
