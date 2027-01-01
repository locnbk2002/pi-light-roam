# Model fallback

`locbt.model-fallback` keeps the work going when a model account reaches its usage limit. The session changes to the next
model of the [model list](../models/README.md), continues, and returns to its own model after the reset. A line in the chat
names both models and the reset time.

It has no models of its own: without a model list there is nothing to change to, and it says so. To switch it off, use
**Settings**, **Plugins**.

## What happens at a limit

1. The failed request is recognised as a limit by the provider's words: a rate limit, a used-up quota or usage limit, or no
   credit left. A network error, an overloaded provider, a wrong sign-in and a full context are not limits.
2. The next model is the first one of the list that the session's agents may use and that is not at a limit itself. The
   session's own model comes first in that order. A list entry without a thinking level keeps the session's.
3. The session changes to it, and the work continues from where it stopped. Finished tool calls stay finished: their results
   are in the conversation, and only the failed request is made again.

**When the failed answer had already begun**, with text or a tool call, nothing continues by itself. The chat shows a button
to continue with the next model. It also shows the button when the limit hit the summary of
a long conversation instead of an answer, or when the failure is older than 15 minutes, for example because the
computer was off in between.

Each model is tried once per limit, and once for the same piece of work until one answers, so that short limits can't take
turns for ever. When none is left, the chat says so with the earliest reset that is known. When nobody
says when a limit ends, the model is left alone for 10 minutes.

A model you choose, a message you send and Stop always win, also while the change is under way. One gap is left: if you
choose a model while the plugin is setting its own, usually a few milliseconds, the plugin's can win, because Pi Roam has no change of
the model that checks what it replaces.

A message that was already waiting behind the failed run is not lost: the next model reads it at once, with the rest.

## The way back

Before a message starts a new turn, the session returns to the model you had chosen, once its limit is over and its usage is
below the limit again. It never changes during a turn, and not while another
conversation of the session is working. If you chose another model in the meantime, that one stays.

## GPT reserve

From 80 % of the 5-hour or weekly window on, a ChatGPT account counts as used up for the automatic choice, as in the Pi CLI.
It is still used when no other model is left. Your own choice of a GPT model is never changed because of the reserve.

The numbers come from the plugin `locbt.usage`. Without it, or while its numbers are old, usage is unknown and blocks
nothing. A limit that a provider reports always counts.

## Subagents

A subagent is not restarted. Beside Pi Roam's own report of the failure, the agent that sent it the work is told when the
limit resets and which model to use next, and decides itself. What a person wrote to a subagent is reported to nobody.

## After a restart

What is to be done is stored before the failure is, and each step is looked up again from there. The continuation and the
end of the stored plan are one commit, so the work continues once or not at all. What is left
after 15 minutes waits for the button. One case is lost: a limit during the compaction before a request, when the worker
ends in the same moment.

## Files

| File | What |
|---|---|
| `limits.ts` | What is a limit, when it ends, and whether an answer had begun |
| `choose.ts` | The order of the models, the next one, and the reserve |
| `recovery.ts` | The steps from a limit to the work going on, and the way back |
| `worker.ts` | Does the steps in a session's worker |
| `access.ts` | The model list, the models on offer, and the change of the model |
| `usage.ts` | The one link to the plugin `locbt.usage` |
| `contract.ts`, `messages.ts`, `web.tsx` | The line in the chat and its button |
