# Where we are (2026-12-31)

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

## Phase 3: built, combined and tried and accepted (31 December)
Everything is on branch `feat/roam-session-approvals` of `pi-light-kit` at `1056aaf` (worktree `~/code/pi-light-kit-session-approvals`): guards, approvals, "Allow in this session", web search, the lockout fix. Full test run and typecheck pass. Nothing is pushed.

- **Trial in the test Pi, passed:** gate self-check, refused key, web search, `touch` without a question in a session without a project, "Allow once", "Allow in this session" (two more runs without a question), "Take back" (asks again), an owner's question without the session button, "Refuse".
- **Final GPT-6.2 Sol review:** the whole branch is ready to land. One finding was kept on purpose: the CLI script sends Codex's own global instructions where it cannot hide them, with a warning.
- **Left for phase 5 on the Mac mini:** a search from a Claude session.
- **Released on 31 December** as `pi-light-kit` 0.13.0 (`2738ab6`, pull request 17, tag `v0.13.0`) with the user's yes. Installed in the CLI on the laptop and the Mac mini (there again as a Git bundle, because its keychain is locked over SSH; a real `bash` call passed the guards with the OpenAI model). Rollback of this step alone: kit `v0.12.0`.
- **Phase 4** (user's yes): built on local branch `feat/roam-routing` (worktree `~/code/pi-light-kit-roam-routing`), accepted by GPT-6.2 Sol at `ff72b7c` (a comment corrected after it). The owner's typed words count only for the main agent, in the turn of that message, in the session's folder, for one call; everything else shows the card, also an answer to an agent's question and the first minute of a session. Live trials in the test Pi passed: question, "fix X", typed "push main to origin" without a card, a differing command with the card and refused, Settings page. The first-minute card was not seen live on its own; tests cover it.  **Released on 31 December** as `pi-light-kit` 0.14.0 (`be197f1`, pull request 18, tag `v0.14.0`) and installed in the CLI on both machines. Rollback of this step alone: kit `v0.13.0`.
- **Phase 5:** the user allowed preparing it on the laptop (scripts and rehearsal). **Prepared and accepted by GPT-6.2 Sol** at `d807592`: `scripts/mac-install.sh` (check, install, update, rollback, remove) and the owner's guide `docs/mac-install.md`; report `plans/reports/261231-2255-mac-install-preparation.md`. The user allowed two more things: (1) a kit fix so that skill scripts do not ask each time, on local branch `feat/roam-skill-scripts` (worktree `~/code/pi-light-kit-skill-scripts`), release only after a new yes; (2) `pi-light-roam` copied to `~/code/pi-light-roam` on the Mac and `check` run: done, every line `ok`, Command Line Tools are there, the app's own `list` works (`default  running  8799`). **Released on 1 January** as `pi-light-kit` 0.14.1 (`9462fa4`, pull request 19, tag `v0.14.1`), installed in the CLI on both machines; reviewed by GPT-6.2 Sol. The pins are raised, tested with the real kit and copied to the Mac. **Installed on the Mac on 1 January, 02:00; the gate probe passed in a real session (0.14.1, every part found).** Seen in Settings: templates locked by the policy, providers Anthropic Max and OpenAI Codex, Session defaults on Opus 5.6 (Anthropic Max). **Still open, by the user:** model list is empty, terminal tools (not seen), two web searches, the skill script check. The guide should say that the probe is a chat message, not a Terminal command. Earlier note: after the kit release, raise the pins in `scripts/mac-install.sh`, copy it to the Mac again, then the user follows `docs/mac-install.md`. Any change of Pi Roam on the Mac mini needs a new yes. Seen there on 31 December, read only: the Roam app is already 1.12.0; no policy file, no `~/.config/pi`, one Pi named `default`.

Worth knowing: a changed question form with the same version makes Pi Roam answer "The request type is unavailable". After the first release, raise the form's version with every change of its fields.

## Lockout fix, for the next kit release (user's decision, 30 December)
A broken `package.json` (merge markers) kept the guard scripts from starting, so every call was refused. Fixed for the CLI on branch `fix/guards-start-with-broken-package-json` (worktree `-guard-start`), reviewed by GPT-6.2 Sol.  The Roam side has its own `sh` launcher in `hosts/roam/guards/guard-process.ts`.

## Web search in Roam: through the OpenAI provider (30 December)
The user asked for a trial, and it worked: see `plans/reports/261230-2205-provider-web-search-trial.md`. Roam's tool uses the provider; the Codex script stays for the CLI. The Codex version of the Roam tool (`f7f2730`) is replaced on `feat/roam-web-search`; its open review points are gone with it.
