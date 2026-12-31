---
title: Bring pi-light to Pi Roam with pi-light-kit as the shared core
status: pending
created: 2026-12-28
---
# Bring pi-light to Pi Roam with pi-light-kit as the shared core

## Outcome

Your workflow (stage routing, the kit's skills, roles, guards, model fallback, cross-family review) works in Pi Roam 1.12 on the Mac mini and in the Pi CLI, from one shared core. The CLI setup keeps working throughout.

## Repositories

| Repository | Role | Contains |
|---|---|---|
| `pi-light-kit` | Shared core; both a Pi CLI package and a Pi Roam plugin | Skills, rules, roles, guards, routing |
| `pi-light` | CLI only | herdr subagents, model fallback, CLI browser bridge, setup |
| `pi-light-roam` | Roam only (this repository) | Model fallback, setup |

`pi-light-kit` and `pi-light-roam` are installed side by side in Roam. Nothing is copied between them. `thurstonsand/pi-permissions` already ships a CLI extension and a Roam plugin from one repository this way.

## What decides the approach

- **Roam does not load Pi CLI extensions.** It loads plugins: `plugin.json`, `plugin.ts` and `server.ts` / `worker.ts` / `web.tsx`.
- **Roam already has much of what pi-light builds:** subagents, panes, Inbox, ask-a-person, git review, model picker, handoff.
- **Roam's skill list reads folders only** (`~/.config/pi/skills`, `~/.agents/skills` and project folders), not plugins. The kit's skills need linking there.
- **Your live Pi was clean on 2026-12-28:** built-in plugins only, with Claude Max and, since that evening, Codex connected.
- **Turning off a guard plugin in Roam runs any call that was waiting for approval.** Updates and rollback must stop all work first.

## Disposition

| Today | In Roam | Where | Action |
|---|---|---|---|
| Kit skills (24) | Linked skill folders | kit | Neutral wording, shared |
| Kit rules (5), agents (14) | Instructions, role files | kit | Shared, one tool map per environment |
| `advisor`, `counsel` | Role files | kit | Move to the kit as the only editable source |
| `route_task`, stage policy | Roam adapter | kit | Shared core, new adapter |
| Privacy, scout, destructive, context-firewall | Roam adapter | kit | Same guard scripts, new adapter |
| `pi-permission-system` rules | Approval gate | kit | Build from Roam's `rc-approvals` recipe, or adopt a plugin |
| Model fallback, GPT reserve | `locbt.models` | roam | Port |
| Browser bridge | `bscott.browser` on a separate Linux machine | Roam install | Adopt; laptop bridge stays CLI only |
| Subagent effort judge | Thinking level on spawn | kit | Rubric text |
| Session titles, `/usage` | Community plugins | Roam install | Adopt |
| `ask_user`, herdr parts, `/git-graph`, statusline, compaction capture, session handoff | Native | - | Not ported |
| Behavior linter, host pressure, self-improve, notifications | - | - | Deferred until missed |

## Phases

| Phase | Name | Repository | Depends on | Status |
|---|---|---|---|---|
| 1 | [Foundation and spikes](./phase-01-foundation.md) | roam | - | Done |
| 2 | [Skills, rules and roles for both](./phase-02-skills.md) | kit | 1 | Done; released in kit 0.12.0 |
| 3 | [Guards and approvals in Roam](./phase-03-guards.md) | kit | 1 | Released in 0.13.0 |
| 4 | [Workflow routing in Roam](./phase-04-routing.md) | kit | 2, 3 | Built and accepted, not released |
| 5 | [First release on the Mac mini](./phase-05-first-release.md) | all | 2-4 | Pending |
| 6 | [Shared Linux machine and browser](./phase-06-shared-browser.md) | Roam install | 5 | Pending |
| 7 | [Add people](./phase-07-people.md) | Roam setup | 4, 6 | Pending |
| 8 | [Titles and usage](./phase-08-titles-usage.md) | roam | 5 | Pending |
| 9 | [Automatic model fallback](./phase-09-models.md) | roam | 5, 8 | Pending |

**Milestone 1 (phases 1-5):** guarded daily work for you, with manual Claude/Sol switching. **Milestone 2 (6-7):** a few people change and review UI together. **Milestone 3 (8-9):** automation. Milestone 3 does not depend on milestone 2.

## Rules for every phase

- **The CLI must not break.** Kit work happens on a branch; the kit's full test suite passes before each merge. Your installed kit updates only when you update it.
- Develop against a separate throwaway Pi on the laptop. Installing on the Mac mini is a separate step you approve.
- Both the kit and this repository stay private: the kit's skills are marked proprietary.
- Plugins run on the server with access to all of the Pi's data. Read and pin every community plugin first.
- Each phase ends with its checks passing and a cross-family review.
- Record every tested combination: Pi CLI, `pi-light`, kit, Roam and `pi-light-roam` versions. Install pinned revisions only.

## Decided

- `pi-light-kit` is the shared core for both environments, and the only place skills, guards and routing are edited.
- The `ak-` prefix is removed in `pi-light-kit`, for both environments.
- Roam agents use a shared, hosted browser shown inside Roam, not each person's local browser.
- A few people will join, mainly to change and review UI. Nobody is invited before phase 7 is done.
- Agents may change Roam itself when you ask for it, with your approval for each change. Only the guards stay out of their reach.
- The guards load from a root-owned policy file on the Mac mini. The kit folder there must be root's too, so each kit update needs `sudo`.
- Prompt templates are off in Roam: a filled-in template cannot be told from your own words.
- Agents' terminal tools are off in Roam; `bash` stays, and people can still open terminals.
- **Web search:** Codex's own search, through the official `codex` command in `bash` with your ChatGPT sign-in. No Exa or Brave. Tried on the Mac mini on 2026-12-29: one search with its source in 13 seconds.
- GPT-6.2 Sol is the reviewer and fallback, instead of GPT-6.1 Sol. In Roam this comes from a model list in Settings (`locbt.models`), not from names in code; in the CLI it is `pi-light`'s default and can be replaced in its config file.
- You keep the Claude Max subscription sign-in in Roam, for your own use, knowing the account and billing risk in the [accounts report](../reports/261228-2212-spike-accounts.md). Roam uses that Max account; the "Anthropic Team" provider connected there now is replaced by it in phase 5 (you sign in).
- In a file, every entry of the model list names the exact account; a vendor's name alone matches nothing.
- Each person uses their own model account in their own workspace. In your sessions, other people are Viewers only. (Replaces sharing your accounts.)
- Other people reach Roam through Cloudflare WARP and sign in with Roam's invite links. No Cloudflare Tunnel or access rule.

## Decisions needed

| Question | Recommendation |
|---|---|
| Approvals: build our own, or adopt `g335g.approvals`? | Build a small one from Roam's recipe |
| Claude account rotation in Roam? | No: one Claude account; fallbacks come from the model list |
| Mac mini installs: agent over SSH, or you? | You run reviewed commands |
| Where does the Linux machine for shared work run? | A small separate Linux server; the Mac mini is short of memory (see phase 6) |
| Which host name for HTTPS? | A name on your personal domain (WARP stays the company's); Roam's sign-in does not work over plain HTTP |

The approvals question is needed before or during phase 3. Phase 1's answers are in [spikes.md](./spikes.md).

## Mac mini, checked over SSH on 2026-12-28 (read only)

| Item | Found | Effect |
|---|---|---|
| Hardware | M4, 16 GB, 153 GB free, macOS 26.7.3 | Memory is the limit |
| Memory use | 9.5 GB of swap used; Docker may take up to 7.7 GB | A second VM would not fit comfortably |
| Pi Roam | Desktop app **1.10.0**, own Node 26.15.1 | Update to 1.12 before phase 5 |
| npm | Not in the app; your own Node 24 has it | Install plugins from prepared folders |
| Private Git | Reading `pi-light-kit` failed in an SSH session | Fix access, or copy a pinned checkout |
| Pi CLI | 1.12.0 | - |
| Cloudflare WARP | Enrolled in `cassohq`, disconnected by hand; the laptop reaches the Mac through its own WARP | No Cloudflare change planned |
| `~/.config/pi` | Does not exist | Skill links start clean |

## Review

Counsel (GPT-6.1 Sol) reviewed the earlier version; its findings are summarised in [the report](../reports/261228-2122-counsel-roam-plan.md) and included here.
