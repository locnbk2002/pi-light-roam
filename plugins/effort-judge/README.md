# Effort judge

`locbt.effort-judge` sets the thinking level of each subagent just before it starts. A small model rates how open the task
is and picks `low`, `medium`, `high` or `xhigh`: `low` when the fix is given, `xhigh` when nobody knows the cause.

**The start of each task goes to the judge's provider**: the task's first `solutionSpace:` line, or without one the start
of the task's text, up to 2,000 characters. That may be another provider than the one the subagent runs on. Do not put
secrets there. To send nothing, switch the plugin off, or set a level for the model.

## Which level counts

The first of these:

1. A level set in the [model list](../models/README.md), also `medium`. Nothing in the task's text changes it. The entry of
   the subagent's role counts, for example `counsel`, else the model's own entry.
2. A level asked for in the call, with a line `requestedLevel: high` at the start of the task, `xhigh` at most. Agents
   write it when you ask for a level in words. The judge cannot check that you did, so the result says "asked for in the
   call".
3. The judge's choice, where the list says **Automatic** or does not have the model. On a model that lacks `xhigh` it and a
   level asked for in the call become the next lower level, and never `max`.
4. `medium`, when the judge fails, gives no readable answer or takes longer than 8 seconds in all. The subagent starts
   anyway, also when Pi Roam does not say in time which models there are. Then only the levels of this one model are asked
   for, so that it never runs at `max`. When they stay unknown too, a model that has only `low` and `max` runs at `max`,
   because Pi Roam moves a level that a model lacks up.

In the first two cases nothing is sent. The level that the agent itself wrote into the call does not count.

A call does not show the subagent's role, so agents add a line `role: counsel` at the start of the task. Only without that
line, a level in the call that is also set for some role with the same model stays, and the result says why: a missing
judgement is better than one in place of your choice.

A few starts are left as they are:

- a `fork` without a model of its own, which continues the conversation;
- a model with only one level;
- a start for which the model list may have set a level, but the list or the account it names cannot be read in time.

An entry of the list that Settings skips, such as one with a name that two accounts have, does not count here either.

## See what was chosen

The result of the agent's script says it for each subagent, for you and for the agent:

```
Thinking levels of the subagents started: login: high, chosen by claude-haiku-5-5; docs: medium, set in the model list.
```

It is the level the model really runs at. When the model lacks the level that was set, both are named. Pi Roam shows the
line as a warning, because it shows people no other notes.

## Which model judges

`claude-haiku-5-5`, then `gpt-5.6-luna`, whichever the session's agents may use. Each is asked through the account the
session runs on, then through the nearest other one. To choose another model, add the role `effort-judge` to the model list.
Then only that model of that account is asked.

- A model at its limit is left out for ten minutes.
- A provider with an address, headers or models of its own, such as one from `models.json`, works only when the session
  itself runs on the judge's model. Pi Roam gives other plugins no sign-in for it.
- What the judge costs is added to the conversation under the judge's model as soon as it answers, also when the start is
  stopped afterwards.

## When Pi Roam restarts

The judge takes up to 8 seconds, and a restart can come in between. Without the kit the start then goes on. Beside the kit
it may end instead, also when a person had already approved it: the gate's checks do not outlast a restart. Then no
subagent starts, and the script ends with "did not run" or "blocked", so that the agent can make the call again.

A start that had already begun is never repeated. The script says what came of it: that the subagent is there, or that none
was started and the agent can make the call again. Only when Pi Roam does not say which within 3 seconds, the script says
that the start may have partially run. After a restart the line with the levels names only subagents whose start ended
after it.

## Switch it off

In **Settings**, **Plugins**. Subagents then start at the level the agent writes into the call, by the rules of the
pi-light kit where that is installed. The judge needs neither the kit nor the model list.

## Together with the pi-light kit

The kit's gate lets a call run only with exactly the arguments it checked. So the judge changes no call. It takes the
checked call and makes a new one with the chosen level, which passes every check again. This holds in any order of the
plugins, also where approvals are automatic. The gate asks no question for starting a subagent. If it did, it would ask
twice, and the second question would show the chosen level.

| Kit | Judge | Who chooses the level where the list says Automatic |
|---|---|---|
| 0.15.0 | on | the judge. The kit still tells agents to judge it themselves; what they pass does not count |
| 0.15.0 | off | the agent, by the kit's rules |
| newer | on | the judge, and the kit's text says so |
| newer | off | the agent, by the same rules |

## The same rules as in the Pi CLI

`rules.ts` is a copy of the rules and the prompt in `extensions/workflow/effort-judge.ts` of the repository `pi-light`. They
do not exist once for both, because Pi Roam loads a plugin from its own repository without installing packages, and
the CLI's file belongs to a package for another host.

`test/rules.test.ts` keeps the copies together. A digest fails when the prompt changes here. With a checkout of `pi-light`
beside this repository, or in `PI_LIGHT`, the test also compares both files. Always change both.

## Files

| File | What |
|---|---|
| `rules.ts` | What is read of a task, the prompt, and which replies count |
| `judge.ts` | One model after another within the time limit |
| `level.ts` | Levels set in the model list or asked for in the call, and which models may judge |
| `access.ts` | The model list and the providers, as Pi Roam gives them to a session |
| `spawn.ts`, `worker.ts` | The judge in front of the tool that starts a subagent |
| `prompt.ts` | The agents' text |
