# Phase 1 answers

Tested on 2026-12-28 with Pi Roam 1.12.0 and kit 0.11.0 on the laptop, with a scripted model. Nothing ran on macOS or against a real model. Spike code is throwaway, in `.scratch/` (not in Git).

| Spike | Answer | What it changes | Evidence |
|---|---|---|---|
| One repository, two hosts | **Yes** | `plugin.json` at the kit's root; `routing-text.ts` needs a small split | [kit](../reports/261228-2212-spike-kit.md) |
| Install | **Yes, as a folder**; Git needs npm | Pinned folder on the Mac mini | [kit](../reports/261228-2212-spike-kit.md) |
| Skill links | **Yes** | One link to the whole skills folder | [kit](../reports/261228-2212-spike-kit.md) |
| Guard helper | **Yes** | One process per guard; never inside the helper | [guards](../reports/261228-2212-spike-guards.md) |
| Gate | **`bash`: yes. Four tools only: no** | The gate covers every tool | [guards](../reports/261228-2212-spike-guards.md) |
| Approval wake | **Partly** | Bind approvals to folder and machine; drain before turning the guard off | [guards](../reports/261228-2212-spike-guards.md) |
| Authority | **Yes**; who answered a question needs a server part | Adds a server part to phase 4 | [authority](../reports/261228-2212-spike-authority.md) |
| Two logins and billing | **Two logins: yes. Billing: open** | One Claude account; you check billing in live Roam | [accounts](../reports/261228-2212-spike-accounts.md) |

## Most important finding
A normally installed guard plugin **fails open**: if its code breaks, or an agent switches it off, sessions run without guards. Installed through a root-owned policy file, an agent could not switch it off, and sessions did not start with a broken guard.

## Still open
- Billing of Claude Max in Roam: compare the usage page before and after one normal piece of work.
- You sign in to OpenAI where Sol reviews should run.
- macOS: the policy file, the folder install and the guard scripts need their own check in phase 5.

## Found in the kit (separate from this plan)
- `privacy-checker.cjs:450`: a command word such as `constructor` may hit a built-in object property. Inferred, not reproduced; it blocks rather than allows.
