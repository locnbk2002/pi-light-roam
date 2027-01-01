# Auto-continue

`locbt.auto-continue` lets a session go on by itself after a usage limit stopped it. It waits for the reset and then starts a
new turn that tells the agent what happened. The chat says when, with the buttons **Continue now** and **Do not continue**.

It works alone: then a session only waits, and never changes its model. Beside
[`locbt.model-fallback`](../model-fallback/README.md) another model comes first, and this plugin waits only when none was left.

The switch is the plugin itself, in **Settings**, **Plugins**: on, sessions wait for the reset; off, they stay stopped. It does
not touch the change of models.

## When it waits

- After a rate limit or a usage limit that resets by itself. Not after a wrong sign-in, used-up credit, a full context, an
  overloaded provider or a network error.
- Not when the failed answer had already begun, with text or a tool call. Then you decide.
- Not for a subagent. Its parent hears of the failure, continues and decides.

It looks 20 seconds after the failure, so that a change of the model comes first.

## When it goes on

- One to three minutes after the reset. Each session has its own delay, so that those of one account do not start at once.
- The reset comes from the provider's answer, else from the plugin `locbt.usage`. When neither knows it, the session tries after
  30 minutes, then after one, two and four hours.
- When the model change found no usable model and another model is free earlier, it looks then whether the model change went
  back to the session's first model. If it did not, the session waits for the reset of its own model.
- Before it goes on, it reads the usage again, which costs no request to a model. While a window is still used up, it waits for
  that reset.
- After four tries without one answer of a model, it gives up. The chat says so, and a question in the Inbox lets you go on.

A message, another model and **Stop** end the waiting. So does the button **Do not continue**.
A message that was queued before the limit does not: the agent gets it first when the work goes on.

## Exactly once

The waiting is a durable task of Pi Roam. It survives a restart and a sleep of the computer: when the time has passed meanwhile,
the session goes on soon after the start. The message that lets the work go on, and the end of the task, are one commit that
also checks that nobody did anything since. Finished tool calls are not made again; their results are in the conversation, and
the agent is told to look at what is done.

- The session's worker stays up while it waits, which is Pi Roam's own rule for a sleeping task.
- An archived session does not go on. When you restore one that was still waiting, its waiting goes on too, and a time that has
  passed counts as now.
- When Pi Roam stops in the moment between a failure and the start of the waiting, the session waits only if it is opened again
  within 15 minutes.
- A limit that stops the summary of a long conversation, and not an answer, leaves the session stopped: Pi Roam does not tell
  there which model was asked.

## Files

| File | What |
|---|---|
| `limits.ts` | What is a limit that resets, and when |
| `rules.ts` | When to go on, whether it still may, and when to give up |
| `worker.ts` | The durable task that waits |
| `fallback.ts`, `usage.ts` | The links to `locbt.model-fallback` and `locbt.usage` |
| `contract.ts`, `messages.ts`, `web.tsx`, `server.ts` | The line in the chat, its buttons, and the question in the Inbox |
