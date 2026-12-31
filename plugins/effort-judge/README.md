# Effort judge

`locbt.effort-judge` sets the thinking level of each subagent just before it starts. A small model rates how open the task
is and picks `low`, `medium`, `high` or `xhigh`: `low` when the fix is given, `xhigh` when nobody knows the cause.

**The start of each task goes to the judge's provider**: the task's first `solutionSpace:` line, or without one the start
of the task's text, up to 2,000 characters. That may be another provider than the one the subagent runs on. Do not put
secrets there. To send nothing, switch the plugin off, or set a level for the model.

## Which level counts

The first of these:

1. A level you asked for in words, such as "start it on high". The agent hands it on with a line `requestedLevel: high` at
   the start of the task. The judge cannot check that you said it.
2. A level set for the model in the [model list](../models/README.md), also `medium`. A role's level counts too, for
   example `high` for `counsel`. With **Automatic** there, the judge chooses.
3. The judge's choice.
4. `medium`, when the judge fails, gives no readable answer or takes longer than 8 seconds in all. The subagent starts
   anyway.

In the first two cases nothing is sent. The level that the agent itself wrote into the call does not count. When it is
the level of another entry for the same model, it is taken for that entry's, because a call does not name its role.

A few starts are left as they are: a `fork` without a model of its own, which continues the conversation, and a model with
only one level. If there is a model list that cannot be checked in time, the agent's level stays, because the list may
have set it.

## See what was chosen

The result of the agent's script says it for each subagent, for you and for the agent:

```
Thinking levels of the subagents started: login: high, chosen by claude-haiku-5-5; docs: medium, set in the model list.
```

Pi Roam shows it as a warning, because it shows people no other notes.

## Which model judges

`claude-haiku-5-5`, then `gpt-5.6-luna`, whichever the session's agents may use. To choose another one, add the role
`effort-judge` to the model list. Then only that model is asked.

- A model at its limit is left out for ten minutes.
- A provider with an address, headers or models of its own, such as one from `models.json`, works only when the session
  itself runs on the judge's model. Pi Roam gives other plugins no sign-in for it.
- What the judge costs is counted with the call that starts the subagent.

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
| `level.ts` | Levels that a person set, and which models may judge |
| `access.ts` | The model list and the providers, as Pi Roam gives them to a session |
| `spawn.ts`, `worker.ts` | The judge in front of the tool that starts a subagent |
| `prompt.ts` | The agents' text |
