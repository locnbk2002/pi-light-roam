# Phase 3: Guards and approvals in Roam

**Built and accepted by GPT-6.2 Sol at `1056aaf` (`feat/roam-session-approvals`), 31 December; not released.** The list below is the original plan; what was built, with its limits, is in the kit's README. Proving it on the Mac mini (root-owned policy file, gate probe) is part of phase 5.

**Repository:** `pi-light-kit`. **Goal:** protection equal to today's before agents do real work in Roam, without touching how the CLI is guarded.

## Approach
Run the kit's **existing** guard scripts from Roam, as separate processes on the session's machine. The CLI already runs them this way, so both environments share the same files from day one and the CLI needs no rewrite. A full in-process core stays possible later, if the measured delay matters.

Why not extract everything first: the scripts read project policies, follow links, keep approvals and count repeats on disk, and they return more than allow, ask or block (context-firewall also warns and rewrites the command). Moving all that at once would put the daily CLI at risk.

## Tasks
- [ ] Roam plugin files at the kit's root, with separate entry files that never import code using `import.meta` or `__dirname`, `pi-roam-plugin` keyword, Roam as an optional peer limited to tested versions, and a separate TypeScript config.
- [ ] A load test in the kit's checks: `plugin check` passes plugins that then fail to load.
- [ ] Worker extension with `beforeTool` on **every** tool. Guards run for `read`, `write`, `edit` and `bash`; a reviewed list of harmless tools passes; anything else asks.
- [ ] Agents' terminal tools are off: the gate refuses them outright, whatever Roam's own switch says.
- [ ] Start Node by a full path: Roam's shell on the Mac mini has no `node` on its PATH.
- [ ] Connect the search as a Roam tool with fixed host settings (program path, home, time limit); agents give only the question. Update the tool map. The command itself asks at the gate.
- [x] **Web search script** in the kit (branch `feat/web-search-script`, accepted at `f591815`; [report](../reports/261229-1953-web-search-script.md)): takes one question, runs `codex --search exec` in an empty folder, read-only, without saving the session, with shell access off if Codex allows it, and returns the answer with sources. Check the question for secrets first. The gate allows this script, not `codex` in general. Page text is data, never permission. Update the Roam tool map, which now says there is no web search.
- [ ] Agents can change Roam itself (plugins, settings, sessions, access, connected servers), as you ask them to: each such call asks you first and shows exactly what was submitted. Known limit: some tools work out names only while they run. Only the guards themselves and agents' terminals stay out of reach, also after a yes. Writing a plugin must stay practical: ask when its code starts to run, not for every file.
- [ ] Treat as high risk: writing Roam's own config (such as `mcp.json`) and the `pi-roam` command.
- [ ] Start one process per guard, in today's order, with the CLI's tool names (`Bash`, not `bash`: otherwise `rm -rf ~` is allowed), validated JSON, a clean environment and `security-sentinel.cjs`. Never run the scripts inside a shared helper: a broken guard then allows.
- [ ] Load the plugin through a root-owned policy file (`/etc/pi/pi.json` on Linux, `/Library/Application Support/Pi/pi.json` on macOS), so agents cannot switch it off and a broken guard stops new sessions. **The kit folder it names, and every folder above it, must be root's too:** a checkout in your home folder is refused. The spike's test helper also trusted the test user, so repeat this with the real ownership rules.
- [ ] Small server part that records who answered a question. It answers only for a request made by the same session, conversation and call for the same action, and returns only what is needed. Phase 4 uses it too. The spike's version accepts any request: do not reuse it.
- [ ] Carry every answer through: allow, warning, rewritten arguments, ask, block.
- [ ] Privacy "ask" parks the call and shows a card in the chat and Inbox; approval covers that exact call once, in that folder and on that machine. A Stop withdraws the question. The CLI keeps its `APPROVED:` flow.
- [ ] **"Allow in this session"** beside "Allow once", for ordinary questions only (user's decision, 29 December). Owner-only questions keep "Allow once".
  - The card says before the press what it covers. A command: exactly the same text in the same folder on the same machine. `write` and `edit`: files in the same real folder and below it, links followed; not offered for `/`, the home folder itself or folders that hold settings or secrets. Other tools: not offered.
  - Every check still runs on every call. A new reason, a refused target or anything high-risk asks or blocks as before.
  - Kept in the server's record with the person who gave it. It covers the session's subagents too, and the card says so. It ends when the session is archived or removed, when it is taken back, when that person may no longer answer, and with the refuse-everything switch. A copied session starts without it.
  - The answered card shows "Allowed in this session" with "Take back". Test: another command, folder, session or reason asks again; taking it back counts for the very next call.
- [ ] After an approval, check again: arguments, folder, machine and policy may have changed.
- [ ] Run each call in the folder and machine that were checked. Roam looks them up again after the check, so a move in between could change them: use the checked environment, or refuse when it differs.
- [ ] Time limits as today (5 seconds per guard, 10 in total). If the helper fails or times out: privacy, scout and destructive block; context-firewall allows.
- [ ] Command approvals from Roam's `rc-approvals` recipe, unless a reviewed plugin passes the same tests. Rewrite the permission rules by hand: today the last match wins, there the strictest wins.
- [ ] Rules need Admin to change. High-risk approvals accept only the owner, enforced on the server, not in prompt text.
- [ ] The kit's tests run in a sandbox (`scripts/test-sandbox.sh`): the whole machine, home folder included, is read-only and there is no network. Merge it into the guard and approval branches.
- [ ] First release: agents work only on the machine Pi Roam runs on; other machines are blocked.
- [ ] Behaviour changes, such as ignoring a protected name that only appears in a regex or heredoc, are a separate change for both environments.

## Done when
- One set of guard cases gives the same verdicts, warnings and rewrites in the CLI and in Roam, apart from listed differences.
- In Roam: reading a dotenv file asks, deleting the home folder is denied, `git push` asks, `ls` runs. Each is tried directly, from code mode and in a subagent.
- A move to another folder or machine, before the approval or between check and run, never runs the call in an unchecked place. Tests look at the real destination.
- A session cannot read another session's answers.
- Subagents that run independently (not waited for) are gated too.
- Tests assert what ran and what did not; the spike tests only logged it, so they are not reused as they are.
- An agent cannot open or type into a terminal, also when Roam's own switch is on.
- A broken, removed or switched-off guard never leaves a session running without guards.
- Restart, refusal, changed arguments and very large inputs never run an unapproved call. The CLI suite still passes.

## Risk
Pattern rules prevent accidents; they are not a sandbox. A script that builds its command can pass them, as in the CLI, and another plugin's hook could change a command after the check: install reviewed plugins only.
