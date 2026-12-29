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
2. Phase 3 (guards), when the user says so.

## Waiting for the user
- Which Claude account in Roam: "Anthropic Team" or their own Max?
- Must entries in the model list's file name the exact account? Recommended: yes. As built, a vendor name matches any account of it.
