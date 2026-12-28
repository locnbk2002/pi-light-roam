# Phase 5: First release on the Mac mini

**Goal:** guarded daily work in Roam, with a rehearsed way back.

## Tasks
- [ ] Rehearse install, update and rollback in the laptop's test Pi.
- [ ] Back up the Mac mini's Pi with Roam's backup, or while it is stopped.
- [ ] Update the Pi Roam app from 1.10.0 to the version tested in phase 1, after the backup, and check that your data opens.
- [ ] Put a pinned kit checkout on the Mac mini and install it as a folder source: the app has no npm, and Git there could not read the private repository over SSH. Install any npm packages with your own Node first.
- [ ] You create the policy file for the guard plugin with `sudo`. A broken guard then stops all new sessions, so every update is tried on the laptop first.
- [ ] Switch off the agents' terminal tools at Global.
- [ ] Install the pinned kit, verify the guards on macOS, then link the skills. You sign in to OpenAI for Sol reviews.
- [ ] README: install, update, rollback, and the tested version combination.
- [ ] Kit release check runs both environments' tests, so a fix for one cannot break the other unnoticed.
- [ ] Use it for real work for about a week and log every missing behaviour. Deferred features are reconsidered from that log only.

## Rollback and guard updates in Roam (order matters)
1. Stop every affected conversation **and its subagents**: stopping the main one does not stop them.
2. Switch the guard to a version that refuses every call, then decline every open approval, also in sleeping sessions. Turning the guard off would otherwise run the waiting calls, even later when someone opens the session.
3. Check that no approval is open and no call is waiting.
4. Restore the previous pinned version and the previous skill links.
5. Verify the guards before any work continues.

**CLI rollback:** reinstall the kit tag recorded in phase 1.

## Done when
The billing check from phase 1 is repeated with the kit's skills and rules loaded, and Claude still runs on the plan.

One full task (plan, implement, cross-family review, commit) runs in Roam and one in the CLI, on the same kit version, and the rollback was rehearsed.
