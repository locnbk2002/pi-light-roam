# Where we are (2026-12-29)

Phases 1 and 2 and the model list are done and accepted by the GPT reviewer.

| Repository | State |
|---|---|
| `pi-light-kit` | Released 0.12.0 (`50d31b4`), pull request 16 |
| `pi-light` | Released 0.20.0 (`43fb705`), pull request 1 |
| `pi-light-roam` | Local `main` only; link script and model list accepted at `8cdb04b`. Installed in phase 5 |

Installed in the Pi CLI on the laptop (archpad) and the Mac mini; both load 24 kit skills. On the Mac mini the kit commits were copied as a Git bundle, because its GitHub sign-in is in the keychain, which is locked over SSH. A normal `pi update` in a terminal there works as before.

**Rollback:** both together: kit `v0.11.0`, and `pi-light` commit `6851a7c` (the version before; it has no tag).

## Next
1. Kit pull request 15 (AgentKit beta.35 to beta.38) was made with the old names and must not be merged. After `ak login`: dry run with the new script, then a new sync, then close 15.
2. Phase 3 (guards), below.

## Phase 3: paused on 29 December
The user paused because the GPT limit was nearly used up. Both workers finished their fixes, and the laptop was shut down at the user's request. Everything after that waits for the user's word. Nothing is pushed.

| Part | Branch and worktree of `pi-light-kit` | State |
|---|---|---|
| Web search command | `feat/web-search-script`, `-web-search` | Accepted at `f591815`; not yet a Roam tool |
| Test sandbox | `feat/test-sandbox`, `-test-sandbox` | Done, merged into the guards branch |
| Guard gate | `feat/roam-guards`, `-roam-guards` | Three rare plugin-code cases fixed at `9e86e6f`; review of `38c9a77..9e86e6f` still to do |
| Approvals | `feat/roam-approvals`, `-roam-approvals` | Review findings fixed at `5a837e6`; second review still to do |

When work continues:
0. The merge also needs `serverStart` for `gateExtension`, and the refusal check before every wrapped tool; see both reports.
1. Send both fixes back to their own GPT-6.2 Sol reviewers.
   - Guards: `~/.pi/agent/sessions/--home-locbt-code-pi-light-kit-roam-guards--/2026-12-29T13-47-18-321Z_2ff1ec98-72116e56-95626299-f2cb.jsonl`
   - Approvals: `~/.pi/agent/sessions/--home-locbt-code-pi-light-kit-roam-approvals--/2026-12-29T15-51-15-130Z_d0f21f31-3109db30-93126865-56a2.jsonl`
2. Merge guards into approvals. Both have a `server.ts`; the approvals need the gate's `basis`, `things` and decision checks; put the approvals tests into the sandboxed `test:roam`.
3. Build "Allow in this session" (see `phase-03-guards.md`).
4. Merge web search and connect it as a Roam tool; add its tests to `test:kit`.
5. Final review of everything together, then ask the user about release and phase 4.

## Lockout fix, for the next kit release (user's decision, 30 December)
A broken `package.json` (merge markers) kept the guard scripts from starting, so every call was refused. Fixed for the CLI on branch `fix/guards-start-with-broken-package-json` (worktree `-guard-start`), reviewed by GPT-6.2 Sol. The Roam side (`hosts/roam/guards/guard-process.ts`) still needs its own version after the merge: `MachineProcesses.start` has no folder option, so a small trusted launcher must start Node in the kit's folder and hand over the real one, and fail closed.

## Web search in Roam: waiting for the user's decision (30 December)
Built with Codex at `f7f2730` (`feat/roam-web-search`), on hold. The user asked why it does not use Roam's OpenAI provider. That looks possible: a plugin tool can send its own request through `api.models` and add OpenAI's search in `onPayload`. Proposed: one real trial in the test Pi. If it works, Roam uses the provider and the Codex script stays for the CLI.
If Codex stays, fix first (review of `f7f2730`): refuse when the program cannot be pinned; check and run the same pinned program with one resolver, npm launcher included; a refusal text without paths.
