# Where we are (2026-12-30)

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

## Phase 3: built and combined; the final review stopped at the GPT limit on 30 December
Everything is on branch `feat/roam-session-approvals` of `pi-light-kit` at `c5db592` (worktree `~/code/pi-light-kit-session-approvals`): guards, approvals, "Allow in this session", web search, the lockout fix. Full test run and typecheck passed there. The 14 browser tests last ran at `b802926`; the cards have not changed since. Nothing is pushed.

Left to do:
1. The final GPT-6.2 Sol review stopped after 7 minutes without a result. Resume it, telling it that HEAD is now `c5db592` (a session without a project may change its own working folder):
   `~/.pi/agent/sessions/--home-locbt-code-pi-light-kit-session-approvals--/2026-12-30T16-06-02-142Z_54082564-cc7cb48b-1d605f6a-4fb3.jsonl`
   Not yet seen by any reviewer: the simpler xargs rules (`7ab346b`), the merge (`0199322`), `d7f1cc8`, `c5db592`.
2. The rest of the trial in the test Pi. It has the new kit in `.scratch/phase3/pi-light-kit`, needs no new sign-in, but uses the same GPT limit. Seen to work there: the gate self-check, the refused key, one real web search with GPT-6 Luna. Left: answer a real question with "Allow once" and "Allow in this session", take one back. Old question data of the first trial was cleared; a copy of the data from before is `.test-pi/before-phase3` (delete it after the trial).
3. Not possible there: a search from a Claude session. Do it on the Mac mini in phase 5.
4. Then ask the user about release and phase 4.

Worth knowing: a changed question form with the same version makes Pi Roam answer "The request type is unavailable". After the first release, raise the form's version with every change of its fields.

## Lockout fix, for the next kit release (user's decision, 30 December)
A broken `package.json` (merge markers) kept the guard scripts from starting, so every call was refused. Fixed for the CLI on branch `fix/guards-start-with-broken-package-json` (worktree `-guard-start`), reviewed by GPT-6.2 Sol.  The Roam side has its own `sh` launcher in `hosts/roam/guards/guard-process.ts`.

## Web search in Roam: through the OpenAI provider (30 December)
The user asked for a trial, and it worked: see `plans/reports/261230-2205-provider-web-search-trial.md`. Roam's tool uses the provider; the Codex script stays for the CLI. The Codex version of the Roam tool (`f7f2730`) is replaced on `feat/roam-web-search`; its open review points are gone with it.
