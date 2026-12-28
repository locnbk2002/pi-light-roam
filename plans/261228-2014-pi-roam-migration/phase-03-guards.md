# Phase 3: Guards and approvals in Roam

**Repository:** `pi-light-kit`. **Goal:** protection equal to today's before agents do real work in Roam, without touching how the CLI is guarded.

## Approach
Run the kit's **existing** guard scripts from Roam, as a helper process on the session's machine. The CLI already runs them this way, so both environments share the same files from day one and the CLI needs no rewrite. A full in-process core stays possible later, if the measured delay matters.

Why not extract everything first: the scripts read project policies, follow links, keep approvals and count repeats on disk, and they return more than allow, ask or block (context-firewall also warns and rewrites the command). Moving all that at once would put the daily CLI at risk.

## Tasks
- [ ] Roam plugin files at the kit's root, `pi-roam-plugin` keyword, Roam as an optional peer limited to tested versions, and a separate TypeScript config.
- [ ] Always-installed worker extension: `beforeTool` on `read`, `write`, `edit`, `bash`, calling one helper that runs the guards in today's order.
- [ ] Carry every answer through: allow, warning, rewritten arguments, ask, block.
- [ ] Privacy "ask" parks the call and shows a card in the chat and Inbox; approval covers that exact call once. The CLI keeps its `APPROVED:` flow.
- [ ] After an approval, check again: arguments, folder, machine and policy may have changed.
- [ ] Time limits as today (5 seconds per guard, 10 in total). If the helper fails or times out: privacy, scout and destructive block; context-firewall allows.
- [ ] Command approvals from Roam's `rc-approvals` recipe, unless a reviewed plugin passes the same tests. Rewrite the permission rules by hand: today the last match wins, there the strictest wins.
- [ ] Rules need Admin to change. High-risk approvals accept only the owner, enforced on the server, not in prompt text.
- [ ] Behaviour changes, such as ignoring a protected name that only appears in a regex or heredoc, are a separate change for both environments.

## Done when
- One set of guard cases gives the same verdicts, warnings and rewrites in the CLI and in Roam, apart from listed differences.
- In Roam: reading a dotenv file asks, deleting the home folder is denied, `git push` asks, `ls` runs. Each is tried directly, from code mode and in a subagent.
- Restart, refusal, changed arguments and very large inputs never run an unapproved call. The CLI suite still passes.

## Risk
Pattern rules prevent accidents; they are not a sandbox.
