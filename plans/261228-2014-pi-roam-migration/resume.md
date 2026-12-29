# Where we are (2026-12-29)

Phases 1 and 2 and the model list are built and accepted by the GPT reviewer. Everything is in local commits; nothing is pushed or released.

| Repository | Branch, folder | State |
|---|---|---|
| `pi-light-roam` | `main` | Link script, model list: accepted at `8cdb04b` |
| `pi-light-kit` | `refactor/shared-skill-names`, `~/code/pi-light-kit-shared-skills` | Accepted at `3d84d06` |
| `pi-light` | `feat/gpt-6-2-sol`, `~/code/pi-light-gpt-6-2` | Accepted at `1026c54` |
| `pi-light` | `refactor/shared-roles`, `~/code/pi-light-shared-roles` | Accepted at `a2f4e25`; merge only after the kit release |

## Next
1. Release, only when the user says so: kit first, then `pi-light` (both branches), then update this laptop and check that the 24 skills, `counsel` and `advisor` load.
2. Phase 3 (guards), when the user says so.

## Waiting for the user
- Release both and update the laptop?
- Which Claude account in Roam: "Anthropic Team" or their own Max?
- Must entries in the model list's file name the exact account? Recommended: yes. As built, a vendor name matches any account of it.
