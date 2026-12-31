# Workflow routing in Pi Roam

Phase 4 of `plans/261228-2014-pi-roam-migration`. Worktree `/home/locbt/code/pi-light-kit-roam-routing`, branch `feat/roam-routing`, five local commits `1f5ea65` to `57823b7`, not pushed.

**Result:** the code is finished and the full test run passes. The live checks in "Done when" are open, because they need a real Pi and a real model.

## What an owner notices

- Agents in Pi Roam read the same workflow as in the Pi CLI and call `locbt__kit__routing__route` before they start on a request. The tool is a switch in Settings, "Workflow".
- If the owner types only `push main`, `push feat/login to origin`, `squash and merge PR 12` or the exact command, that one call runs without a question. Its result says that it ran this way.
- Everything less plain still asks: "fix it, then push main", an option the words do not name, a bare "deploy", an older message, a second person in the run.
- A bare "Yes" to an agent's question does not allow a push. The answer itself has to name it ("Yes, push main to origin"). The tool map tells agents to word choices that way.
- For the first minute after prompt templates are switched off, or after a running session loads a new version of the kit, typed words do not count yet and the owner is asked.

## Design

- `core/routing` holds the policy, the stages and the texts for both hosts. Each host fills in its own tool names. The CLI's texts are byte-identical to before, and its routing tests pass unchanged.
- **Binding:** `hosts/roam/routing/authority.ts` reads the run's inputs, the queue and the newest input in one commit. A request counts only if Pi Roam's own record says that a person typed it in this conversation. There is one task per conversation. A new message suspends it until the agent routes that message and says that the task stays.
- **Permission:** it is one call, looked up before the question and again directly before the call, and then used up. It goes through the existing gate and approvals; there is no second gate.
- **Proof about templates:** when Pi Roam accepts a message, the kit stores a note if templates were off for this session and had been for 60 seconds (Pi Roam gives filling in a template ten seconds at most). It cannot be added later. No note means that the owner is asked.
- **Prompt:** four sections. Only the last, short one, with the request ID, changes with a message.

## Enforced in code

- Which message can be routed: the newest one, by ID and exact text, typed by a person.
- What words can allow: push, merge, release, publish, deploy and credentials, and only from the owner. Changes to Pi Roam, access rights, administrator rights and unknown programs ask each time.
- What the guards refuse stays refused.
- No words count when several people, a widget, a plugin or another session have a part in the run, when a newer message waits, after a stop, or after something was archived.

## Only text

- Whether a message is a question or work is the agent's judgement, as in the CLI. Nothing stops an edit that nobody asked for.
- The order of the stages, the choice of a reviewer from the model list, and saying so when no independent reviewer exists.

## Limits

- Pi Roam does not let the kit read the text of a settled question. That is why a bare "Yes" allows nothing.
- Another plugin that rewrites messages while they are sent would not be noticed. Code in Pi Roam is trusted.
- An agent with a terminal on the server's machine could ask for an owner sign-in link. This was known before; phase 5 switches those tools off.
- `extensions/workflow-routing/locbt-workflow.md` is now a symlink into `core/routing`. That works for an installation from Git. `npm pack` leaves symlinks out, so the file has to be a real one before anybody publishes the kit to npm.

## A changed behaviour outside the routing

When the kit is switched off while a call waits for an answer, that call is now refused after about ten seconds. Before, it ran unchecked. I saw this in three of three probe runs and did not trace the cause inside Pi Roam; it began with the switchable tool. New calls still run unchecked while the kit is off, so the steps in the README stay necessary. The test that recorded the old behaviour now records the new one.

## Tests

- Typecheck passes. The repository has no lint script.
- Full `pnpm test`: 1,079 passed, 0 failed, 20 skipped. The skipped ones are 14 browser tests that run only on request, 4 sandbox tests that cannot run inside the sandbox, 1 that needs the CLI's permission extension and 1 that needs folders owned by root.
- An earlier full run had 18 failures: 17 came from a test helper that looked for the old line in `worker.ts`, and 1 was the changed behaviour above.
- The new Settings page was not looked at in a browser.

## Next steps

1. Review the branch.
2. After phase 5 switched off templates and terminal tools, check on a real Pi: a question causes no edits, "fix X" does, a subagent's result alone allows nothing.
3. Look at Settings, "Workflow", in a browser.

## Open questions

- Is it acceptable that a bare "Yes" to an agent's own question still leads to the approval card? Changing that needs Pi Roam to let the kit read a settled question.
