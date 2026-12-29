# Phase 2: Skills, rules and roles for both environments

**Repository:** `pi-light-kit`, plus a link script in `pi-light-roam`. **Goal:** one set of texts that works in the CLI and in Roam.

## 1. Make the AgentKit sync understand the rename (before renaming)
Today the sync merges raw upstream files into the kit, has no dry run, and would bring `ak-` names back.
- [x] Add a deterministic conversion (names, then host-neutral wording) applied to **both** the old and the new upstream tree before the three-way merge.
- [x] Update the name map, the reference validator (it only recognises `ak-...`), test globs and fixtures.
- [x] Prove it with a sync in a disposable checkout: upstream add, change, delete, a local edit, and a second run that changes nothing.

## 2. Remove the `ak-` prefix (one separate, revertible release)
- [x] Folders, frontmatter, cross-references, rules, agents, stage table, and the pattern that detects a skill read. Leave the `ak` command and other non-skill `ak` names alone.
- [x] Check short names (`plan`, `test`, `git`, `docs`) against other installed skills. In Roam a project skill of the same name wins, and only the first skill of a name is listed. Add a check that reports clashes.

## 3. Neutral wording and tool maps
- [x] Say "ask the user", "start a subagent", "the kit's config folder". About 28 `ask_user` and 33 `PI_KIT_HOME` mentions need checking.
- [x] One tool map per environment. In Roam: `pi__subagents__tools__spawn` and `pi__things__workspace__ask`, whose answer arrives later as a message.
- [x] In Roam, rules arrive through the plugin's prompt section, so no `AGENTS.md` is overwritten.
- [x] One file per role, including `advisor` and `counsel`, which move from `pi-light`. The Roam map tells the parent to name role file, model, thinking level and tool allowlist, and holds the effort rubric.

## 4. Links in Roam
- [x] `scripts/link-skills.mjs --dry-run|--apply` makes one link, `~/.config/pi/skills/kit`, to the whole skills folder: `../other-skill/` references need all skills linked. It removes only its own link.
- [x] Link to a stable, pinned kit checkout. Roam keeps Git installs in per-version folders and deletes old ones, so links into them would break.
- [x] The link points straight at a fixed folder. Roam does not notice when a link in the middle of the path is swapped.
- [x] Support sessions on the Mac mini itself first; on another machine say clearly that the kit is not installed there.

## Result (2026-12-29)
Built on local branches and accepted by GPT-6.1 Sol after three review rounds; released as kit 0.12.0 and `pi-light` 0.20.0. Reports: [sync and rename](../reports/261228-2307-kit-sync-and-rename.md), [link script](../reports/261228-2307-link-skills.md), [wording and maps](../reports/261228-2324-kit-wording-and-maps.md), [trial with real models](../reports/261229-0016-roam-skill-trial.md).
- Skills are called with `/skill:plan`; the commands `/plan` and `/brainstorm` are separate and unchanged.
- Branches: kit `refactor/shared-skill-names`; `pi-light` `refactor/shared-roles` (only after the kit release) and `feat/gpt-6-2-sol` (independent).
- Left for phase 5: the real link, its update and rollback on macOS, and Roam 1.12.
- Before the next AgentKit sync: `ak login`, then a dry run.

## Done when
- CLI: the kit's suite passes and the renamed skills work in a normal session.
- Roam: all 24 skills come from the expected kit revision; plan, cook and code-review run on a sample repository with a reviewer subagent.
- Links survive a kit update and a rollback, and other skills are untouched.
