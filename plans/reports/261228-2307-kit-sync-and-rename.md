# Rename-aware AgentKit sync, and skills without the `ak-` prefix

**Outcome:** both parts are done, in two commits on `refactor/shared-skill-names`. The sync no longer brings `ak-` names
back, and all 24 skills load under their short names in Pi CLI 1.12.0. Nothing was pushed, released or installed.

| Commit | Content |
|---|---|
| `2a5559f` | Sync: conversion of both upstream builds, dry run, stricter reference check |
| `feb6166` | Rename, read detection, clash check. Reverting it alone works; I tested that |

**One decision to confirm:** I turned `/ak-x` commands in skill text into `/skill:x`, not `/x`. The kit itself registers
`/plan` and `/brainstorm` as mode commands that refuse arguments, and a bare `/debug` belongs to Pi. `/skill:x` is what Pi
registers, so no skill name clashes and none had to change.

## How the conversion works

- `scripts/agentkit-conversion.mjs` converts paths and text. All rules are data in `scripts/agentkit-name-map.json`.
- `sync-agentkit-apply.mjs` converts the old and the new build, then merges. A rename is on both sides, so it is never
  seen as an upstream change.
- Order: skill names (`skillNames`), mentions of skills the kit does not ship (`replace`), then phrases (`wording`).
- Only whole names change. `ak journal create`, `.ak-x`, `--ak-x`, `ak-git-dir`, schema ids such as
  `ak-dogfood.report/v2`, and licence files stay.
- A rule that would change its own output is refused. Two upstream files that land on one kit path stop the sync.
- All results are worked out before the first write, so a dry run or failed merge changes nothing.
- `rewrite-nonshipped-refs.mjs` is gone; the conversion does its work.

**Dry run:** `scripts/sync-agentkit.sh --dry-run [--from v] [--to v]` needs an existing `ak` sign-in. With two builds on
disk, no sign-in is needed: `node scripts/sync-agentkit-apply.mjs <old .pi> <new .pi> --dry-run`.

## How to add a wording rule

1. Add `{ "from": "...", "to": "...", "in": ["skills/"] }` to `wording` in `scripts/agentkit-name-map.json`. `from` is
   literal text and is written with the short names. `in` is optional. Rules run from top to bottom.
2. Run `node scripts/convert-kit.mjs`, which applies the rules to the kit. A test fails if this step is forgotten.

Five small rules are there already, for example "writing new tests is the `test` skill". `skills/team/SKILL.md` and
kit-written extension text are converted by step 2 as well.

## Evidence

| Check | Result |
|---|---|
| Suite before / after part 1 / after part 2 | 213 / 263 / 268 passed, 0 failed; typecheck clean each time |
| Fake upstream in temporary checkouts | Add, change, delete, surviving local edit, reported conflict, second run without changes, dry run equal to the real run |
| Real upstream, 3.2.0-beta.5 to 3.3.0-beta.3 | Works from builds in the local `ak` cache |
| Pi CLI 1.12.0, temporary home, no credentials | 24 skills, both extensions, `route_task` and the routing text present, no extension errors |
| `/skill:` for plan, test, git, docs, debug, fix, team, brainstorm, cook, security | Each expanded to the kit's file; checked in the request sent to a local stand-in model |

- **Real upstream:** these are older builds than the current baseline, so 18 files conflict. The old script gives the same
  18, and the resulting files were identical before the rename. After it, they differ only in my hand edits.
- **Not tested:** the current release. The `ak` sign-in has expired, so the script's own download step ran only against
  the fake `ak`.
- Of the 55 extra tests, 20 are new. The other 35 are existing `journal` tests that the suite never ran; the test pattern
  no longer names skills and now includes them.

**Old sessions and stored state are safe.** The list of skills read is kept in memory and cleared at session start. An old
`skills/ak-cook/SKILL.md` path is simply not counted. A read now counts only if it delivered this kit's own text, so
another project's `plan` skill is not mistaken for ours. Self-improve still recognises the old dogfood name.

**Clash check:** `node scripts/check-skill-names.mjs <folder>...`, with folders in search order. It reads `SKILL.md`
skills, not loose `.md` files. No clashes with `~/.agents/skills`, `~/.pi/agent/skills` or the project skill folders I
found in `~/code`.

## `ak-` names kept on purpose

| Name | Reason |
|---|---|
| `rules/ak-engineer-*.md` | A contract: `isOwnedRuleFileName` in `kit-runtime/index.ts` loads only this pattern, also from a project's `.pi/rules` |
| `ak-prefs-client.cjs` | Upstream file name, not a skill |
| `<!-- pi-light-kit: ak-optional -->` | Marks steps that use the optional `ak` command |
| `--ak-render` | Upstream flag that the text says is unsupported |
| `ak-security-scan` | Old command listed in the security skill's compatibility table |
| `ak-dogfood.report/v2` | Schema id of a report format |
| `ak-dogfood`, `/ak-cook` in code and tests | Old names recognised or rejected on purpose |
| `ak-wt-*`, `ak-journal-*`, `ak-commit-scope-`, `ak-code-review-shards-`, `ak-playwright-`, `ak-test-eval-`, `ak-engineer-ts` | Temporary folder and fixture names in tests |
| `ak-legacy`, `ak-gone` and similar in `validate-skill-crossrefs.py` | Self-test samples |
| `ak-ui-styling` in `NOTICE.txt` | Licence text |
| Two tracked `.pyc` files | Compiled files with an old path inside; harmless |
| Name map, conversion and sync tests | Upstream names are their input |

## What changes for you when switching

- `/skill:ak-plan` and the like stop working: Pi sends them to the model as plain text. Use `/skill:plan`.
- Old plans and notes that say `/ak-cook <plan>` need `/skill:cook <plan>`.
- Typing `/plan` or `/brainstorm` still switches the mode; it does not run the skill.
- In the CLI, a skill of the same name in `~/.pi/agent/skills` or a trusted project's `.pi/skills` replaces the kit's.
  I confirmed both.
- Your own files or scripts that point to `skills/ak-*` need the new path.

## Open questions

1. Is `/skill:x` right for the shared text? Roam has no such command; there it reads as a plain hint. A wording rule can
   change it later.
2. Can you run `ak login` and then a dry run before the next real sync? That would cover the untested download step.

Status: DONE_WITH_CONCERNS
Summary: The sync converts both upstream builds to the kit's names before merging, and the 24 skills use short names in a
separate commit that can be reverted alone. All tests pass and the CLI loads everything under the new names.
Concerns/Blockers: The current upstream release could not be tested because the `ak` sign-in has expired. Please confirm
`/skill:x` as the command form in skill text.

## Review fixes

The fixes are in `b6ca638` and, after the second review, `348e592`. This section replaces what the report says above about
which names are converted and about failed writes.

**1. Names that are not skill references stay.**
- Addresses are left alone. They are recognised by shape: a scheme, or a host followed by a path. There is no list of
  domain endings any more. Relative paths such as `skills/ak-plan/SKILL.md` still change. The reference check uses the
  same pattern.
- In code and fenced blocks, only clear references change: commands, paths into a skill, fields and constants that hold a
  skill, "the ak-x skill", log tags and comments. A plain name such as `"ak-test"` stays.
- In prose, plain names and code spans that start with the name still change.
- The reference check fails on any other `ak-` name that is left over and not on its allow list.

**2. Hidden changes are reported by position.** Every converted line keeps the upstream text it came from. Where the merge
takes a line as unchanged but its upstream text differs, the line is listed under "Upstream changes hidden by the
conversion" and the sync exits 2. This replaced the earlier comparison of unordered lines. Lines that moved and changed are
listed too; unclear cases are reported. Two exceptions remain:
- `ak:x` became `ak-x`, and both spellings give the same kit line.
- Upstream now has the kit's exact words, and the kit still has that line in that place.

**3. A run that stops says exactly what it wrote.** The report lists the paths applied and not applied, warns that the
failing file may be incomplete, and gives the `git restore` command. If the report file cannot be written either, the whole
report goes to stderr. The wrapper no longer stores errors in a temporary file first. It exits 1 and keeps the old baseline.
There is no automatic rollback.

| Check | Result |
|---|---|
| New tests before the second fix | 5 failed, as intended: addresses, swapped and moved lines, the kit-text exception, and both failure cases |
| Neighbouring cases now tested | Swap with and without a visible edit, reuse, deletion of the other use, move with a change, shift by an insertion, duplicates; plain moves, copies and deletions stay quiet |
| Random check, 2,500 files | All 94 files with a section that changed only in hidden ways were listed; no unchanged file was |
| Suite and typecheck | 289 passed (baseline 282), 0 failed; typecheck clean |
| Kit equals its own conversion; reference check | Both pass |
| Sync of 3.2.0-beta.5 to 3.3.0-beta.3 before and after | Identical files and identical report |
| Other cached version jumps | No hidden changes reported, so no noise |
| Conversion of seven cached upstream builds before and after | No differences in 13,071 files |

**Remaining limits**
- In prose, a plain package name such as `npm install ak-plan` outside a code span is still taken for the skill.
- A relative path whose first folder looks like a host, for example `my.project/skills/ak-plan`, is left alone, and the
  reference check does not flag it. No such path exists in the kit or the cached builds.

Status: DONE
Summary: Hidden upstream changes are now found by position, addresses are recognised by shape, and no failure loses the list
of written files. All 289 tests pass.
Concerns/Blockers: none new. The open questions above still stand.
