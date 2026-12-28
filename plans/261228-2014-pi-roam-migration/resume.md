# Where we stopped (2026-12-29, about 01:00)

Paused at the user's request after the model list was built. Say "continue" to go on.

## State (local commits only; nothing pushed or released)
| Repository | Branch, folder | State |
|---|---|---|
| `pi-light-roam` | `main` | Skills link script (reviewed), model list `b0751a2` (**not reviewed**) |
| `pi-light-kit` | `refactor/shared-skill-names`, `~/code/pi-light-kit-shared-skills` | Reviewed up to `348e592`; `79dabd3` and `c92e9da` (Roam text) **not reviewed** |
| `pi-light` | `feat/gpt-6-2-sol`, `~/code/pi-light-gpt-6-2` | GPT-6.2 Sol as default; independent of the kit; **not reviewed** |
| `pi-light` | `refactor/shared-roles`, `~/code/pi-light-shared-roles` | Reviewed; merge only after the kit release |

## Next
1. Check the model list (code, screenshots in `.scratch/model-list/`, rerun the tests), then a review by the GPT reviewer and fixes. Worker report: [model list](../reports/261229-0028-roam-model-list.md).
2. Update phases 4, 5 and 9: the reviewer and fallback come from the model list, not from fixed names; set the list and Session defaults in phase 5.
3. Release, only if the user approves: kit first, then `pi-light`, then update this laptop.
4. Phase 3 (guards), when the user says so.

## Waiting for the user
- Release both and update the laptop?
- Which Claude account in Roam: "Anthropic Team" or their own Max?
- In the list's file, may a vendor name match any account of that vendor (as built)? Recommended: name the account, because of the two Claude accounts.
