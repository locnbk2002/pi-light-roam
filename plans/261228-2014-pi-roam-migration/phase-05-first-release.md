# Phase 5: First release on the Mac mini

**Goal:** guarded daily work in Roam, with a rehearsed way back.

## Tasks
- [ ] Rehearse install, update and rollback in the laptop's test Pi.
- [ ] Back up the Mac mini's Pi with Roam's backup, or while it is stopped.
- [ ] Update the Pi Roam app from 1.10.0 to the version tested in phase 1, after the backup, and check that your data opens.
- [ ] Put a pinned kit checkout on the Mac mini in a root-owned folder, for example under `/Library/Application Support/Pi/`, and name it as a folder source in the policy file. The skills link points to the same folder. Folder instead of Git: the app has no npm, and Git there could not read the private repository over SSH. Install any npm packages with your own Node first.
- [ ] You run a reviewed script with `sudo` for the policy file and the kit folder: install, update and rollback. **Every kit update needs it**, not only the first install. Rehearse on the laptop, including that a folder owned by you is refused. A broken guard then stops all new sessions, so every update is tried on the laptop first.
- [ ] Repeat the [skill trial](../reports/261229-0016-roam-skill-trial.md) on Roam 1.12 with the real skills link, including an update and a rollback.
- [ ] After every install and update, before work resumes: run the gate probe. "Command not found" means the guards are not active.
- [ ] Session defaults: choose a real OpenAI model, not "Chat Latest" (refused with a ChatGPT sign-in). Then one web search in a session. Codex on the Mac is needed only for the CLI's search script (`vet-codex.mjs` after each update).
- [ ] Check web search from a researcher subagent, and what one search costs of the Plus limits (the trial used 55,000 input tokens, partly from long Codex instructions on the Mac mini).
- [ ] Release the kit **before** the matching `pi-light` change (it removes `advisor` and `counsel` there). Rolling the kit back means rolling `pi-light` back too.
- [ ] You connect your own Claude Max account and remove the "Anthropic Team" provider.
- [ ] Install `locbt.models` and set the model list in Settings: Opus 5.6 first, then GPT-6.2 Sol. Set the same first model in Session defaults, because new sessions start from there.
- [ ] Switch off the agents' terminal tools and prompt templates at Global.
- [ ] Install the pinned kit, verify the guards on macOS, then link the skills. Codex is already connected there; check that a reviewer subagent runs on GPT-6.2 Sol.
- [ ] README: install, update, rollback, and the tested version combination.
- [ ] Kit release check runs both environments' tests, so a fix for one cannot break the other unnoticed.
- [ ] Use it for real work for about a week and log every missing behaviour. Deferred features are reconsidered from that log only.

## Rollback and guard updates in Roam (order matters)
1. Stop every affected conversation **and its subagents**: stopping the main one does not stop them.
2. Switch the guard to a version that refuses every call, then decline every open approval, also in sleeping sessions. Turning the guard off would otherwise run the waiting calls, even later when someone opens the session.
3. List **all** open approvals and waiting calls, page by page. If any remains or cannot be checked, stop here and keep the guard on.
4. Restore the previous pinned version and the previous skill links.
5. Verify the guards before any work continues.

**CLI rollback:** reinstall the kit tag recorded in phase 1.

## Done when
The billing check from phase 1 is repeated with the kit's skills and rules loaded, and Claude still runs on the plan.

One full task (plan, implement, cross-family review, commit) runs in Roam and one in the CLI, on the same kit version, and the rollback was rehearsed with several sleeping sessions and more than one page of approvals.
