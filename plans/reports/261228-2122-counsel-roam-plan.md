# Counsel on the Pi Roam plan

**Reviewer:** the `counsel` agent on GPT-6.1 Sol (plan written by Claude Opus 5.6). Source review only; nothing was run or installed.

**Verdict:** the shared-kit architecture is supported by Roam's source, but the plan needed changes before implementation.

| Finding | Checked by the plan's author | Result in the plan |
|---|---|---|
| Sender identity does not replace request binding; question answers are a separate message type | Confirmed in source | Phase 4 keeps binding |
| `onRunEnd` plus `setModel` is not a reliable fallback | Confirmed in source | Phase 9 starts with a crash-tested spike |
| Guards return more than allow, ask or block, and use the disk heavily | Confirmed for context-firewall | Phase 3 runs the existing scripts first |
| Roam's build rejects `__dirname`, `__filename`, `import.meta` | Confirmed in source | Phase 1 spike, phase 3 helper |
| Several plugins in one repository need `chord.plugins` | Confirmed in docs | Phase 1 |
| Links into Roam's installed copies can break on update | Partly checked | Phase 2 links to a pinned checkout |
| The sync script would undo the rename and has no dry run | Confirmed in source | Phase 2 fixes the sync first |
| Browser work also changes the `pi-light` add-on | Fixed address confirmed | No longer applies: the browser moved off the laptop (phase 6) |
| Turning off a guard runs waiting calls | Confirmed in docs | Phase 5 rollback order |
| Deliver a guarded slice before automation | Judgement | Two milestones |

**Not verified:** the Mac mini's versions and Git access, billing of the native Claude login, two Claude logins at once, and every community plugin.
