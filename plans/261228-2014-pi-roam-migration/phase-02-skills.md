# Phase 2: Skills, rules and roles for both environments

**Repository:** `pi-light-kit`, plus a link script in `pi-light-roam`. **Goal:** one set of texts that works in the CLI and in Roam.

## 1. Make the AgentKit sync understand the rename (before renaming)
Today the sync merges raw upstream files into the kit, has no dry run, and would bring `ak-` names back.
- [ ] Add a deterministic conversion (names, then host-neutral wording) applied to **both** the old and the new upstream tree before the three-way merge.
- [ ] Update the name map, the reference validator (it only recognises `ak-...`), test globs and fixtures.
- [ ] Prove it with a sync in a disposable checkout: upstream add, change, delete, a local edit, and a second run that changes nothing.

## 2. Remove the `ak-` prefix (one separate, revertible release)
- [ ] Folders, frontmatter, cross-references, rules, agents, stage table, and the pattern that detects a skill read. Leave the `ak` command and other non-skill `ak` names alone.
- [ ] Check short names (`plan`, `test`, `git`, `docs`) against other installed skills. In Roam a project skill of the same name wins, and only the first skill of a name is listed. Add a check that reports clashes.

## 3. Neutral wording and tool maps
- [ ] Say "ask the user", "start a subagent", "the kit's config folder". About 28 `ask_user` and 33 `PI_KIT_HOME` mentions need checking.
- [ ] One tool map per environment. In Roam: `pi__subagents__tools__spawn` and `pi__things__workspace__ask`, whose answer arrives later as a message.
- [ ] In Roam, rules arrive through the plugin's prompt section, so no `AGENTS.md` is overwritten.
- [ ] One file per role, including `advisor` and `counsel`, which move from `pi-light`. The Roam map tells the parent to name role file, model, thinking level and tool allowlist, and holds the effort rubric.

## 4. Links in Roam
- [ ] `scripts/link-skills.mjs --dry-run|--apply` makes one link, `~/.config/pi/skills/kit`, to the whole skills folder: `../other-skill/` references need all skills linked. It removes only its own link.
- [ ] Link to a stable, pinned kit checkout. Roam keeps Git installs in per-version folders and deletes old ones, so links into them would break.
- [ ] The link points straight at a fixed folder. Roam does not notice when a link in the middle of the path is swapped.
- [ ] Support sessions on the Mac mini itself first; on another machine say clearly that the kit is not installed there.

## Done when
- CLI: the kit's suite passes and the renamed skills work in a normal session.
- Roam: all 24 skills come from the expected kit revision; plan, cook and code-review run on a sample repository with a reviewer subagent.
- Links survive a kit update and a rollback, and other skills are untouched.
