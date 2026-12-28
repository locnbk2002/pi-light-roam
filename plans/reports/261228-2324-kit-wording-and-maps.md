# One set of kit texts for the Pi CLI and Pi Roam

**Outcome:** skills, roles and rules now describe tools without naming one host's, and each host has one tool map. All
16 roles live in the kit. In the CLI only the injected rules changed, by about 800 characters; the system prompt is
identical. Nothing was pushed, released or installed.

| Repository, branch | Commit | Content |
|---|---|---|
| kit, `refactor/shared-skill-names` | `f960fdd` | CLI tool map moved out of the shared rules |
| | `a315515` | Neutral wording |
| | `bd26e45` | `advisor` and `counsel` roles |
| | `5aa4092` | Planner: a missing script no longer looks like success |
| | `f5efb29` | Roam tool map and the new tests |
| pi-light, `refactor/shared-roles` | `a2f4e25` | The two roles removed there |

**One rule for the release:** merge the pi-light commit only after a kit with the two roles is released.

## The two maps

| | Pi CLI | Pi Roam |
|---|---|---|
| File | `hosts/cli/ak-engineer-tool-map.md` | `hosts/roam/tool-map.md` |
| How it arrives | `kit-runtime` loads `hosts/cli/`, then `rules/` | The plugin's prompt section (phase 4) calls `roamPromptText()` |
| Kept apart by | Reads only those two folders | The file name does not match `ak-engineer-*.md`, so the CLI's rule loader skips it |

- **For phase 4:** `hosts/roam/prompt-text.ts` is a pure function without host imports. It takes the map, the contents of
  `rules/*.md` and the kit's folder **on the session's machine**, because the map points agents to role files there. It
  throws on a relative path or an unknown slot.
- **Size of the Roam text:** the map is 6,235 characters (about 1,600 tokens). With the four shared rules it is about
  15,600 (about 3,900 tokens).
- **Checked in a running Roam 1.12 test server**, not only in source: tool names and arguments, a spawn with model, level
  and tool list, a follow-up to the same subagent, a question and its closing message, and a background process.

What the running test showed, and the map now says:

- A tool name that is not on offer is dropped without an error.
- `choices` needs at least two answers. From the source: the person can only pick one or decline, with no "Other".

## Changes in the CLI prompt

I compared the full request of a controller session before and after, in the installed CLI 1.12.0 with pi-light, a
temporary folder and a local stand-in model. All 24 skills, their commands and the routing text are present.

| Difference | Reason |
|---|---|
| Rule heading "ak-engineer-delegation.md" is now "ak-engineer-tool-map.md" | It covers more than delegation |
| New: the question tool is `ask_user` | Skills now say "the question tool" |
| New: the browser tool is `browser`, in the user's signed-in profile | Moved out of the skill texts |
| New: `subagents_list`, `cwd`, `subagent_resume`, `subagent_interrupt` | Moved out of the `team` skill |
| Escalation rule no longer names Mythos, herdr or `ask_user` | The map and the role file say it |

The rules on waiting for results, cross-family review and permissions kept their words. The routing text, which holds the
`ask_user` authority rules, is untouched.

## Roles

Within packages, the CLI lets the kit's file win over pi-light's; your own and trusted project files still win over both.
I ran all three combinations and started `counsel` in the first two:

| Kit | pi-light | Result |
|---|---|---|
| New | Old | Works, with the kit's file |
| New | New | Works |
| Old | New | **Refused**, with "ships in pi-light-kit: install or update that package" |

So the last order is safe but not usable: it never starts a wrong agent. pi-light without the kit no longer has these two
roles; its README says so.

## Wording

- 18 new wording rules cover the upstream text. A real sync between two cached upstream builds gives the same 18 files
  and 51 conflicts as before my changes.
- Besides `ask_user`, the roles named Claude Code's task tools (`TaskList`, `SendMessage`), which neither host has, and
  told agents to look for skills in Claude Code's folders. Both are gone.
- `/skill:x` stays. The Roam map explains it, also for when a user types it. I did not test how a real model reacts.

**Hand edits a later sync may conflict with:**

| Area | Files |
|---|---|
| Browser wording | `agents/ui-ux-designer.md`; skill texts in `debug`, `fix`, `test`, `frontend-design` |
| Background work | `cook/references/workflow-steps.md`, `brainstorm/references/advisory-supervision.md` (also its Pi model row) |
| Delegation and ownership | `scout/references/external-scouting.md`, `dogfood/SKILL.md`, `dogfood/references/apply-lanes.md` |
| Rules and roles | `rules/ak-engineer-orchestration-protocol.md`, `agents/planner.md` |

`team/SKILL.md` was also edited by hand, but the sync never merges into it.

## Tests

- Kit: 275 of 275 pass (268 before), typecheck clean.
- pi-light: 613 pass, 1 skipped, 0 fail, typecheck clean. One title test fails when run inside a subagent, also without my
  change, because it reads the parent's title from the environment. With a clean environment it passes.
- A new test fails when a shared text names a host-only tool or folder; seven explained exceptions. Another checks every
  tool and argument in the Roam map against `hosts/roam/verified-tools.json`.

## Gaps in Roam

- **`PI_KIT_HOME` unset:** scripts use `~/.pi/agent/pi-light-kit`, the CLI's folder. That works, also when it does not
  exist. On a machine with both hosts they share these settings.
- **Active plan:** the planner's script needs a CLI session, so it cannot activate a plan. It now fails clearly and the
  planner passes the path by hand.
- **Subagents cannot start subagents.** Roles that say "consult `kongming`" must return the question to the main agent.
- **No browser, web search or fetch tool.** `research` loses the most; the map tells agents to say what they could not
  look up.
- **`advisor`** runs as an interview in the main conversation.
- **Role file headers are not read.** Tool lists therefore depend on the model following the map. A role with only `read`
  and `bash` can still change files through `bash`.
- **The answer to a question does not say who answered.** Phase 4's server part covers this.

## Left as it is

- The routing text (`locbt-workflow.md`, `routing-text.ts`) still names CLI tools. Only the CLI loads it, and phase 4 gives
  it named slots.
- Lines that say they are about Claude Code or Codex, such as "its Claude Code tool allowlist", stay.
- `session-init.cjs` holds a "Use AskUserQuestion" message for compactions, but the CLI never triggers it.

## Open questions

1. Should Roam have its own settings folder, or keep sharing the CLI's? Phase 3 could set `PI_KIT_HOME` for the guards.
2. Is a web search tool needed for Roam's first release? Without one, `research` works only from known addresses.

Status: DONE_WITH_CONCERNS
Summary: Shared texts are host-neutral, each host has one tested tool map, and all roles live in the kit. The CLI's system
prompt is unchanged and its rules grew by about 800 characters.
Concerns/Blockers: Release the kit before merging the pi-light commit, or `counsel` and `advisor` are refused until the kit
is updated. No real model has used the Roam map yet, and no independent review was done.
