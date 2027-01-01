# Usage

`locbt.usage` shows how much of the Claude and ChatGPT subscriptions a session may use is used up: the 5-hour and the
weekly limit, each with the time it starts again, and a weekly limit of a single model where the provider reports one.
Other plugins can read the same numbers.

## Use it

Below a session's message field stands, for example, **5 h 31 % · week 28 %**: the account of the model this
conversation runs on. A press opens **Usage** beside the chat with every account the session's agents may use. It is
also in the **+** menu beside a pane's tabs. On a phone it is a tab of its own.

Each account says when its numbers were read. **Read again** reads them now.

| It says | That means |
|---|---|
| Out of date | The numbers could not be read again for 12 minutes or more. They are those of the time shown |
| Usage unknown | Nothing could be read. The line below says why. It is always so for the provider **OpenAI** with a ChatGPT sign-in; **OpenAI Codex** can be read |
| This account reports no usage | It signs in with an API key, or belongs to another provider |
| Not reported | The provider's answer has no such limit |
| Started again since | The limit's reset is over since the numbers were read, so the percentage is no longer true |

A number that is missing is never shown as 0 %.

## How it reads

- An account is read every 5 minutes while somebody looks at a session that may use it, once for all sessions together.
  After a failure it waits 10 minutes, then longer, up to an hour, or as long as the provider asks.
- **Read again** reads at most every 20 seconds, and not while a provider that refused is given its pause.
- No model is asked, so reading costs nothing of the limits.
- The numbers are in the server's memory only. They are read anew after a restart.
- The two addresses are the ones that Claude Code and the Codex CLI read for their own usage views. The providers do not
  document them, so they may change. The plugin then says that the answer was not understood.

## Who sees it

Whoever is let in on a session's agent sees the accounts that agent may use, and no others.

A sign-in goes only to the provider it belongs to. It is asked of Pi Roam for each reading and is in no log, no page and
no agent. An account whose provider is set up in Pi Roam with an address of its own is not read.

## For other plugins

[`contract.ts`](contract.ts) says what each value means. A session's worker and server code get it with
`ctx.get(SessionUsage, { session })`. Write the form down in your own plugin instead of importing it, and wait for it
with a deadline: this plugin may be missing or switched off.
