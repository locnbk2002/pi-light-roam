# Session titles

`locbt.session-title` names sessions. Pi Roam calls a session by the first 100 characters of its first message. A small
model replaces that with a title of 3 to 7 words, in the language of the message, and changes it when the topic changes.

**What was asked goes to the small model's provider**: the first message, up to 4,000 characters. For a later look it is the
title, the start of the first message, the last three messages and the latest compaction summary, each cut. That may be
another provider than the one the session runs on. To send nothing, switch the plugin off in **Settings**, **Plugins**.

## When

- At the first message, beside the agent's work. Nothing waits for the title.
- At the third message, then at every eighth after the last look, and after a compaction when at least two messages came
  since the last look. The model then says whether the main topic changed. If not, the title stays.
- Messages of people, of other sessions' agents and of plugins count. Reports of the session's own subagents do not.
- A session from before the plugin gets its title at its next message, if it still has its first message as its name.

When no model answers within 15 seconds in all, the name stays, and the next look is at the times above.

## Names that stay

A name is replaced only while it is the one Pi Roam made of the first message, or the last title from here. Any other name
was chosen by a person, an agent or the pi CLI. It stays, and nothing of that session is sent, neither for a name given at
the start nor for a later one. A session whose first message has no text keeps its name too.

If you rename the session in the same moment in which the title arrives, the title can still win, because Pi Roam has no
rename that checks the name it replaces.

With the [CLI sync](../cli-sync/README.md) a title from here also reaches the CLI. There pi-light takes it for a name you
chose and leaves it. The other way round, a title pi-light gave in the CLI stays here.

## Which model

`claude-haiku-5-5`, then `gpt-5.6-luna`, whichever the session's agents may use. Each is asked through the account the
session runs on, then through the nearest other one. To choose another model, add the role `session-title` to the
[model list](../models/README.md). Then only that model of that account is asked, always without thinking.

- A provider with an address, headers or models of its own, such as one from `models.json`, works only when the session
  itself runs on the title's model. Pi Roam gives other plugins no sign-in for it.
- What a title costs is added to the session under the small model.

## Compared with the Pi CLI

`rules.ts` is a copy of the prompts and the times in `extensions/workflow/session-title.ts` of the repository `pi-light`,
because Pi Roam loads a plugin from its own repository without installing packages. `test/rules.test.ts` keeps the copies
together. Always change both.

Two parts of the CLI's feature are left out because they have no place here: names of subagents, which Pi Roam's agents
give themselves, and names of herdr tabs.

## Files

| File | What |
|---|---|
| `rules.ts` | The prompts, which replies count, and when the title is looked at |
| `models.ts` | Which models are asked, one after another within the time limit |
| `access.ts` | The model list and the providers, as Pi Roam gives them to a session |
| `worker.ts` | Looks at the main conversation before each request |
| `contract.ts`, `server.ts` | Compares and sets the session's name |
