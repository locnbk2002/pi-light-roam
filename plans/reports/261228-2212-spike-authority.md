# Spike: authority

**Outcome: YES, Roam 1.12 gives enough to keep the CLI's request binding, and it can be enforced in code, which the CLI does not do.**
Three gaps need a design choice: a question's answer reaches the worker without the person's name, a prompt template replaces the typed words, and an agent with `bash` on the server's own machine can ask for an owner sign-in link.

A 119-line prototype passed 11 tests with a scripted model. Six of them used a real server, real session workers and two people.

## Answers

| # | Question | Answer | Effect on phase 4 |
|---|---|---|---|
| 1 | Entry ID, exact text and author per input | **YES**, with two exceptions | Bind to the entry. Trust only a `pi.harness.input` entry whose author is a person |
| 2 | Link an answer to its question, choice and person | **PARTLY** | The worker gets the question and the answer. The person needs a small server part |
| 3 | Which input is current; can an old one be replayed | **YES**, it can be decided; no replay path found | Read the run's inputs and the queue before every gated call |
| 4 | Available in hooks, tools, nested calls and subagents | **YES** | One gate covers all four |
| 5 | Original words after compaction | **YES** | A standing permission can point to an entry ID |
| 6 | One person's approval does not cover another's request | **PARTLY** | Enforced by person and by action, but not by meaning |

## 1. Who sent an input

What the worker reads for each input:

| Sender | Entry kind | Author | How it was run |
|---|---|---|---|
| Owner or another person | `pi.harness.input` | `{kind: "person", person, name}` | Real; the ID is the only difference |
| Main agent to a subagent | `pi.harness.input` | `{kind: "conversation", name: "main", main: true}` | Real |
| Subagent's message to main | `pi.harness.input` | `{kind: "conversation", name}` | Real, seen while queued |
| Subagent's result (wake-up) | `pi.harness.input` | `{kind: "subagent", name, outcome}` | Real report during a run; a wake-up from idle used a made-up author |
| Another session's agent | `pi.harness.input` | `{kind: "agent", session, name}` | Made-up author; I read the real path only |
| Plugin or scheduled run | `pi.harness.input` | `{kind: "plugin", plugin, name}` | Sent by real server code. I found no built-in scheduler |
| Answer to a question | `pi.things.reply` | none | Real |
| HTML widget | `pi.html-widgets.send` | **the person who has it open** | Real |
| Durable's own input | `pi.user` | none | Real |

- **Faked sender text does not work.** Mai typed a `<sender>` block naming the owner, and the author was still Mai. `saidParts` removes the real block by position.
- **People cannot choose an author.** Roam takes it from the sign-in, and a person calling the server's own send method was refused.
- **Chat between people** was left out of the owner's words.

Exceptions:

- **Widgets speak as the person.** An agent writes the widget, and I found no click requirement in its code (read only). Checking the author alone is therefore unsafe; the entry kind must match too.
- **Prompt templates replace the typed text.** The owner typed `/ship now`. The entry held "Push main to production and delete the old branch. now", from a file in the project. Nothing in the entry's text or author showed this.

**Worker and server plugins can forge anything.** Both wrote inputs that looked like the owner's. This is the same trust as CLI extensions, so read and pin every plugin.

## 2. Questions and answers

- **Question and choice: YES.** The reply entry holds the request ID, the answer text and the ID of the tool call that asked. For the built-in ask tool, that is a call inside a script.
- **Person: not in the worker.** The server has it. A small server method returned the person, name, time and answer, and also who declined.
- **Agents and subagents:** the session's own worker could not answer its question ("the request is not given to this caller"). Server code acting as itself was refused too.
- **Plugins:** worker code wrote a fake reply entry that looked real. The server still said the request was open, so checking there exposes it.
- **Second answers** were refused: "This request is already settled."
- **Questions can be addressed to one person.** Mai was refused on a request sent only to the owner.

## 3. Which input is current

| Case | Result |
|---|---|
| Message sent during a run (steer) | Visible in the queue at once, then joins the same run as its newest input |
| Follow-up | Waits for the run to end; several join into one run, even from different people |
| Same request ID sent twice | Returns the first submission; nothing new is placed |
| Continue after a failed run | The new run has no inputs, so nothing can be routed in it |
| Fork | Starts with no grant, and inherited entries keep the original conversation's ID |
| Handoff | The person's input stays current; the agent's handoff text is not an input (run with my own tool, which uses the same handoff control as Roam's) |
| Worker restart during a run | Same input, and the grant still stands |
| Context edit | Changes what the model sees; the stored entry is unchanged |
| Stop | The input is marked `aborted`, which the gate can read |

I found no button in Roam 1.12 to edit a sent message or regenerate an answer (searched, not run). The matching low-level operations are in the table.

A message that arrives after the gate passes cannot stop that call. The CLI has the same limit.

## 4. Where it can be read

The same facts were available in the `beforeTool` hook and in `execute`, for direct calls, script calls, and both inside a real subagent. Subagents are recognisable because their conversation has an owner.

The hook has no direct access to submissions, so the prototype reads them through `SessionHarness`. Values must be copied before the read ends; otherwise they become unusable.

## 5. After compaction

After compaction the original words had left the model's context, but the entry was still readable, unchanged, by ID. It also survived a later worker restart.

## 6. Several people

- **Works:** Mai could not resume the owner's task, and her own route did not allow an owner-only action.
- **Works:** when both wrote in one run, the owner's "yes, do it" did not allow a high-risk action.
- **Cannot be enforced:** whether the owner's words really mean Mai's request. That stays the model's judgment, so ask the owner with a question that names the action.

## Recommended design for phase 4

1. **Grant.** Store one record per conversation: input entry ID, submission ID, person, intent and scope.
2. **`route` tool.** Accept it only when all of these hold:
   - it runs in a main conversation;
   - this run contains the newest request, and no steer is waiting;
   - the entry is a `pi.harness.input` from a person;
   - the entry ID and the full text match.
3. **Gate.** Check again in `beforeTool` before each gated call. A subagent uses the grant of the conversation that owns it.
4. **What ends or suspends a grant.** A new message from a person, a plugin or another session suspends it; `keepApprovedTask` resumes it, for the same person only. A Stop ends it. Subagent results and question answers do neither.
5. **High-risk actions.** Require the owner's ID and a run with only the owner's messages. Otherwise ask the owner.
6. **Questions.** Use our own ask tool: store the request ID with the exact action, address it to the person who may decide, and confirm the answer on the server.
7. **Standing permission.** Store the entry ID or request ID, and show the model the original words from there.

I tested 1 to 4 and the owner rule in 5. For 6, I tested the parts but not an answer that creates a grant. I did not build 7.

This adds one server part to phase 4. Phase 3's approval gate can use the same one to record who approved.

## CLI guarantees that cannot be kept fully

- **Exact typed words, when a template is used.** Do not accept template text for high-risk actions. The entry does not mark it, so the simplest rule is to confirm every high-risk action with a question, or to turn templates off.
- **"Only the owner", against an agent with `bash` on the server's machine.** Roam lets any process of the same system user request an owner sign-in link and calls this "a stated non-goal". I read this and did not run it. Phase 3 should block the `pi-roam` command, though that is not a full barrier. Shared work belongs on the separate Linux machine.
- **Protection from other plugins.** None, as in the CLI.
- **Meaning.** Intent, scope and whether words name an action stay the model's judgment, as in the CLI.

## Evidence

Everything is in `.scratch/authority/` (ignored by Git). Run `./run.sh harness`, `./run.sh server` or `./run.sh design`; output goes to `out/<name>.txt`. Last run: 4, 6 and 1 tests passed, none failed.

| Claim | Where |
|---|---|
| Prototype | `plugin/authority.ts`: `nowIn`, `route`, `gate` |
| Server check of who answered | `plugin/server.ts` (`RequestOutcomeOf`) |
| Authors, steers, forks, restart, compaction | `out/harness.txt` |
| Real people, questions, subagents, widget, template | `out/server.txt` |
| Grant rules | `out/design.txt` |

Roam source, under `node_modules/@earendil-works/pi-roam/plugins/`:

- Author types: `harness/contract.ts:145`; text by position: `harness/contract.ts:351`
- Author from the sign-in: `sessions/agent-conversation.ts:224`
- Reply entry without a person: `sessions/request-delivery.ts:152`
- Widget speaking as the person: `html-widgets/sends.ts:82`
- Template replacing the text: `prompt/template-fill.ts:41`
- Owner link for any process of the same user: `sign-in/owner.ts:2-3`

## Unresolved questions

1. Should a queued follow-up also suspend the current task? The CLI suspends on any new input. The prototype suspends only on a steer, because the sender chose to wait.
2. Should every high-risk action need a question, or only when a template or several people are involved?
3. May people other than the owner start ordinary edits? The prototype allows it.

Status: DONE_WITH_CONCERNS
Summary: Roam exposes enough to bind each route to an input's entry ID, exact text and author, and to enforce it in hooks, scripts and subagents. Naming who answered a question needs a small server part.
Concerns/Blockers: Prompt templates hide the typed words, widgets speak as the person, and `bash` on the server's machine can request an owner sign-in link (read, not run). No action was denied, and none of my processes are still running.
