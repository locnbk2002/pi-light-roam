# Phase 4: Workflow routing in Roam

**Repository:** `pi-light-kit`. **Goal:** the same stages and authority rules as in the CLI.

## Shared core
- [ ] Move the policy, stage table and policy text into `core/routing`, with named slots for tool names and no host imports. Skill path lookup stays in the adapters: it uses `import.meta.url` and the server's disk today.
- [ ] A test fails if `core/` imports from Pi, Roam or an adapter. The CLI's routing tests pass unchanged.

## Roam adapter
- [ ] Prompt section from the shared text and Roam's tool map, stable between requests to keep the prompt cache.
- [ ] `route` tool in a switchable set, returning a skill path that exists on the session's machine.
- [ ] **Keep request binding.** Knowing who sent a message does not show it is the latest one. Bind each route to the input's entry ID, exact text and trusted author. The native entry ID replaces the CLI's generated ID.
- [ ] Store one grant per conversation: entry ID, person, intent and scope. Check it in `beforeTool` before each gated call; a subagent uses its owner's grant. A widget can speak for a person, so check the entry's kind as well as its author.
- [ ] Deliver the kit's Roam text next to the model list section, which names the reviewer for the running model. No model name in the text.
- [ ] Handle question answers separately. Roam delivers them as their own message type, not as a person's message: link each to its question and proposed action, and check who answered. The worker does not get that name, so use the server part from phase 3.
- [ ] Same behaviours as the CLI: standing permission, an approved task resumes after a subagent result, any new input suspends it.
- [ ] Reviewer model follows the running model (Claude to Sol, GPT to Claude), read from the session.
- [ ] Only the owner's inputs and answers grant high-risk actions. When a widget or several people are involved, always ask the owner.
- [ ] **Prompt templates:** a filled-in template looks exactly like typed words, so it cannot be detected afterwards. Switch templates off in Roam. Typed words count for a high-risk action only with trusted proof that templates were off **when that message was accepted**, stored with the grant. Off now is not enough. For older, queued or recovered messages without that proof, and for standing permissions based on them, it asks the owner about that exact action.
- [ ] Session context (date, plan and report paths, naming) changes only when its content does.

## Done when
Tests cover: an older owner message, a faked sender block in text, two people, subagent and plugin input, accepted and refused questions, a correction during a run, a restart, a template that names a push (it stays blocked until the owner answers), templates switched on or off while a message is queued or before a restart, a typed push request sent with templates verified off (it needs no question), a widget message, and two conversations with different tasks. Live: a question causes no edits, "fix X" does, a subagent result alone authorises nothing.
