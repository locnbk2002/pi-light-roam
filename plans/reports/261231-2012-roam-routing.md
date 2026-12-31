# Workflow routing in Pi Roam

Phase 4 of `plans/261228-2014-pi-roam-migration`. Worktree `/home/locbt/code/pi-light-kit-roam-routing`, branch `feat/roam-routing`, six local commits `1f5ea65` to `e2b9a75`, not pushed. The last one narrows what typed words allow, after the review and the controller's decisions.

**Result:** the code is finished and the full test run passes. The live trial with a real model, done before the last commit, worked: a question changed nothing, "fix X" was fixed and committed, `push main` ran once without a card, and the Settings page is fine. The trial has not been repeated with the narrower rules.

## What an owner notices

- Agents in Pi Roam read the same workflow as in the Pi CLI and call `locbt__kit__routing__route` before they start on a request. The tool is a switch in Settings, "Workflow".
- If the owner types only `push main`, `push feat/login to origin`, `squash and merge PR 12` or the exact command, that one call runs without a question. Its result says that it ran this way.
- Everything less plain shows the card: "fix it, then push main", an option the words do not name (also `-u`), a bare "deploy", an older message, a message that joins a turn under way, and anything that comes in after it.
- Only the main agent can use the words, itself, in the folder the session worked in when the message came. Subagents always ask.
- An answer to an agent's question never replaces the card, whatever it says.
- **The first minute of a new or sleeping session asks.** Templates have to be known as off for a minute, and nothing is known before the session's worker runs. A worker stops after about five idle minutes. So `push main` typed as the first message after a break shows the card.

## Design

- `core/routing` holds the policy, the stages and the texts for both hosts. Each host fills in its own tool names. The CLI's texts are byte-identical to before, and its routing tests pass; one of them now names the new place of the workflow file.
- **Binding:** `hosts/roam/routing/authority.ts` reads the run's inputs, the queue and the newest input in one commit. A request counts only if Pi Roam's own record says that a person typed it in this conversation. There is one task per conversation. A new message suspends it until the agent routes that message and says that the task stays.
- **Permission:** one call of the main agent, in the run that the message started, while it is that run's only input and nothing waits. It is looked up before the question. It is used up after the last look at folder and file, directly before the look whether calls are refused, and the start. A call that then fails has used it. There is no second gate.
- **Proof about templates:** when Pi Roam accepts a message, the kit stores a note with the message's ID and the session's folder, if templates were known to be off for a minute without a break. Unknown, loading or changed switches start the minute again. The claim removes the note in its own transaction, apart from the route, so routing the message again brings nothing back.
- **Prompt:** four sections. Only the last, short one, with the request ID, changes with a message.

## Enforced in code

- Which message can be routed: the newest one, by ID and exact text, typed by a person.
- What words can allow: push, merge, release, publish, deploy and credentials, and only from the owner. Changes to Pi Roam, access rights, administrator rights and unknown programs ask each time.
- What the guards refuse stays refused.
- No words count when anything else came into the run or waits, in a later turn, after a stop, after something was archived, or with the Workflow switch off, also when the message was routed before.

## Only text

- Whether a message is a question or work is the agent's judgement, as in the CLI. Nothing stops an edit that nobody asked for.
- The order of the stages, the choice of a reviewer from the model list, and saying so when no independent reviewer exists.

## Limits

- Git's own configuration (`remote.<name>.push`, `push.followTags`) and a tag with the branch's name can change what a push does. The README says so; the kit does not look.
- Another plugin that rewrites messages while they are sent would not be noticed. Code in Pi Roam is trusted.
- An agent with a terminal on the server's machine could ask for an owner sign-in link. This was known before; phase 5 switches those tools off.

## What the last commit removed

- The path for answers to an agent's question: `ownerAnswered`, `answerAllows`, the list of used answers, their tests and texts.
- Words for subagents, for later turns and after an answer, and the scan of the history they needed.
- `-u` and `--set-upstream` as part of a plain "push".
- The symlink `extensions/workflow-routing/locbt-workflow.md`. The CLI reads `core/routing/workflow.md` directly, and `npm pack` contains that file.
- In the texts for Roam: standing permissions and compaction summaries for high-risk actions, and the route in the tool map that subagents also read. The CLI's texts are byte-identical to before.

`hosts/roam/routing` went from 563 to 542 lines of code, with one new small file for reading the switches. Its tests grew from 483 to 665 lines.

## A changed behaviour outside the routing

When the kit is switched off while a call waits for an answer, that call is now refused after about ten seconds. Before, it ran unchecked. I saw this in three of three probe runs and did not trace the cause inside Pi Roam; it began with the switchable tool. New calls still run unchecked while the kit is off, so the steps in the README stay necessary. The README calls this observed, not promised.

## Tests

- Typecheck passes. The repository has no lint script.
- Full `pnpm test`: 1,089 passed, 0 failed, 20 skipped. The skipped ones are 14 browser tests that run only on request, 4 sandbox tests that cannot run inside the sandbox, 1 that needs the CLI's permission extension and 1 that needs folders owned by root.
- New tests cover: routing the same message again, two calls at once, a failed call, a subagent, a report that joins the run or starts a later one, a stop, the Workflow switch after a route, another folder, and the template switch in a session that had templates on for ten minutes (with a clock the test sets).
- The code of the last commit was written before these tests, although tests first was asked for. To check them, five rules were broken one at a time. Four were noticed at once; for the fifth (another input in the run) a test was added that notices it.
- Two checks have no test that fails without them: that the message is the run's first entry, and the order of the claim after the last look at folder and file.

## Next steps

1. Have the last commit reviewed again.
2. Repeat the live `push main`, once in a session that has been open for more than a minute and once as the first message after a break.

## Open questions

- Is the card in the first minute of a new or sleeping session acceptable? It follows from counting only from when templates are known to be off. Avoiding it would need a time kept on Pi Roam's server.
