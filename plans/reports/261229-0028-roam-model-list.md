# A model list for Pi Roam

**Outcome:** the `locbt.models` plugin now gives Pi Roam an ordered model list per place, edited in Settings with Roam's
own model picker. Agents are told the preferred model, the fallbacks, the models for roles, and who reviews their work.
No list is built in, and nothing switches models by itself. All tests pass, and I tried it in the isolated test Pi, which
is stopped again. Nothing was pushed, released or installed, and no other model has reviewed the work yet.

| Repository | Commit | Content |
|---|---|---|
| pi-light-roam, `main` | `e600da2` | The test Pi loads each plugin from its own folder |
| | `b0751a2` | The model list |
| kit, `refactor/shared-skill-names` | `c92e9da` | The Roam text refers to the list and names no model |

## How a person sets the list

1. Open **Settings** of the place (Global, a project or another workspace) and choose **Model list**.
2. In a place that inherits a list, choose **Override here**. It starts as a copy; **Make** saves it.
3. Under **Add a model**, pick a model that the connected providers offer there, then its **Thinking** level.
4. The arrows change the order; the bin removes a model.
5. Under **Models for roles**, type a role's name, for example `counsel`, and pick its model.

Global's list can also come from the Pi's `pi.json`, which Roam applies when the file changes:

```json
{ "kinds": { "locbt.models.list": { "value": {
  "models": [
    { "provider": "Anthropic Team", "model": "claude-opus-5-6", "thinking": "high" },
    { "provider": "OpenAI Codex", "model": "gpt-6.2-sol" }
  ],
  "roles": { "counsel": { "provider": "OpenAI Codex", "model": "gpt-6.2-sol", "thinking": "high" } }
} } } }
```

`provider` is a provider's name in Settings, its id, or its type (`anthropic`, `openai-codex`). A type matches any account
of it, so one Global list can work for people who each have their own account.

## What agents see

From a real request in the test Pi, with stand-in models. The session ran on a model from "studio":

```text
<model-list>
The models a person chose for this place. Pass a value below as `model` to `pi__subagents__tools__spawn`.
- Preferred: {"provider":"7dcbb627-d0aa-57bd-89ab-07249f3978ac","model":"gpt-stand-in","thinking":"medium"} ("GPT stand-in" from "workshop"; no level set: judge it yourself)
- Fallback 1: {"provider":"a34fac9c-aee8-5f69-9de4-7285a4cd3d25","model":"claude-stand-in","thinking":"high"} ("Claude stand-in" from "studio")
- Role `counsel`: {"provider":"a34fac9c-aee8-5f69-9de4-7285a4cd3d25","model":"claude-stand-in","thinking":"high"} ("Claude stand-in" from "studio"). Not known to be another vendor's than yours: no independent review
- Reviewer of your work: {"provider":"7dcbb627-d0aa-57bd-89ab-07249f3978ac","model":"gpt-stand-in","thinking":"medium"} ("GPT stand-in" from "workshop"; no level set: judge it yourself). Vendor: openai; yours is anthropic.
Nothing switches models by itself: when a subagent's model is at its limit or fails, start it with the next one.
</model-list>
```

Without a list, the section says so and tells the agent to pick a reviewer of another vendor from the models on offer.
Subagents do not get the section, because they cannot start subagents.

## Decisions

- **Places:** the nearest list applies whole; lists are not merged. An empty nearer list means "no list here".
- **Rights:** the same as Roam's session defaults. People change a list from Editor on, agents only where a person made
  them Admin. A session's own agents can read it. If two people change it at once, the later one is told and nothing is lost.
- **Matching:** Settings saves the provider's id and name. If the provider is gone, only an account with the same name
  replaces it, never another account of that vendor.
- **Not on offer:** the entry stays in the list with the reason in red, and agents never see it.
- **Vendor:** read from the model's id, then from the provider. In doubt there is no reviewer. This is stricter than
  pi-light: a local endpoint with names like `my-model` is never called independent. A role model can be set for such cases.
- **Vendor words in code:** `vendor.ts` holds pi-light's ported patterns (such as `claude` and `gpt`). They only tell vendors
  apart. It is the one place in the plugin's code with such names.
- **Kit rule:** the list's role model wins, then the role file's model if on offer, then the preferred model, then the
  agent's own. For reviews of its own work, a role model of the same vendor is passed over for the reviewer line.

## Limits

- **New sessions do not start on the first entry.** Roam's Session defaults hold their own model, and nothing links the two.
  Copying the value would be a workaround, so I left it out. Set the same model in **Session defaults**.
- **The file sets Global's list only.** Roam 1.12 offers no file values for other places.
- **Settings always saves a thinking level,** because Roam's picker has no "none". Only the file can leave it open.
- **The kit's Roam text is not delivered by a plugin yet** (routing phase). The section itself works without it.
- The plugin asks Roam for the offered models at each request, inside the same machine. I did not measure this with a very
  large catalogue such as OpenRouter's.
- It needs Roam 1.12; I did not try 1.10, which the live Pi still runs.

## Evidence

| Check | Result |
|---|---|
| `npm test` | 50 of 50. Real server and session workers: list from the file, nearest place, changed list, changed session model, unchanged text otherwise, missing entries, empty list, and a subagent started with the reviewer's value as given |
| `npm run test:page` (new) | 5 of 5 in a real page: add, move, remove, missing entries, duplicates, roles, read-only view |
| `npm run check` | Passes, with one warning: the contract is not exported to other plugins, which nothing needs |
| Kit: `pnpm test`, typecheck | 290 of 290 (289 before); clean. The new test fails if the Roam text names a model |
| Test Pi | Made a list in Settings, changed it by file, overrode it in a project, removed a provider, restarted twice: all kept. An invalid file value was refused with its reason in `config check` |

Screenshots are in `.scratch/model-list/` (`07-list.png`, `08-gone.png`, `08-gone-phone.png`, `13b-override.png`).

## Also changed or found

- **Roam's plugin builder** refuses a plugin that uses a built-in plugin's contract when the repository's `node_modules`
  holds the running Pi. The test Pi and the tests therefore load `plugins/models` itself. An installed Pi keeps its own
  copy elsewhere, so this should not affect the Mac mini.
- `node_modules` here had been changed by pnpm. I reinstalled it with `npm ci`. That was not the cause of the problem above.
- The page tests need a browser. Playwright's Chromium on this laptop is incomplete, so I used Brave, headless, with
  throwaway profiles.
- The test Pi keeps one test project, one session and the test lists. Its config files are as before.
- `phase-04-routing.md` and `phase-09-models.md` still name fixed models; I did not edit them.

## Open questions

1. Should a vendor's name in the file match any account of it, as now, or should people have to name the account?
2. Is it right that a same-vendor role model is passed over when the agent's own work is reviewed?

Status: DONE_WITH_CONCERNS
Summary: Pi Roam has an ordered model list per place, editable in Settings and by file, and agents are told it together
with their reviewer. The kit's Roam text names no model any more.
Concerns/Blockers: No independent review yet. Only stand-in models were used, and the live Pi needs Roam 1.12 first. New
sessions still start on the model in Session defaults.

# Review fixes

**Outcome:** all seven findings are fixed as decided, with tests. This section replaces what is said above about matching,
vendors, the agents' text and rights. Commits: pi-light-roam `8ea59cd`, kit `3d84d06`. Not pushed.

| Finding | Now |
|---|---|
| An Editor agent could remove a list | Removing, moving and disabling a list need Admin for agents, Editor for people. Tested with the workspace's real operations; before the fix an Editor agent's remove succeeded |
| Independence claimed from gateway names | A vendor comes from the model's id only: a brand or a vendor's namespace. Aliases, ARNs and ids that name two vendors are unknown, and unknown is never independent |
| Raw text in the prompt | Vendor names come only from the plugin's own table. Ids are escaped data. Model and account names are gone from the text |
| Slow or failing lookup | It has one second, then ends. Readiness never waits for it. Unconfirmed offers give a text that names no model. An empty list asks for nothing |
| Settings picks rebound by name | A pick stays with its provider id. If that provider is gone, the entry is skipped until someone picks again |
| Who sees the list | README: everyone who can view the place. Agents are told only models on offer to them |
| Number of roles | 16, on make, change and file import, with a message |

**The provider is never used as evidence,** although the decision allowed it for providers that serve only their own models.
In Pi's catalogue even Mistral and MiniMax also serve DeepSeek, and any built-in provider can point at another address.
Nearly every model of the large vendors has its brand in the id. The few without it, such as `chat-latest` or `k3`, get no
reviewer.

**Large catalogue:** with 503 models (120 KB) in a real session worker, ten lookups took 2 to 5 ms each.

**What agents see now** (ids shortened):

```text
- Preferred: {"provider":"a34f…","model":"claude-stand-in","thinking":"high"}
- Fallback 1: {"provider":"7dcb…","model":"gpt-stand-in","thinking":"medium"} (no level set: judge it yourself)
- Reviewer of your work: {"provider":"7dcb…","model":"gpt-stand-in","thinking":"medium"} (no level set: judge it yourself; vendor: openai; yours: anthropic)
```

**Behaviour to know**

- Switching off **Inherit things** at a place no longer hides the list there; Roam does this for every kind protected this
  way. **Disable here** on the list still works. It is in the README.
- While offers cannot be confirmed, the section's text changes, so the provider's prompt cache is missed for those requests.
- If providers take longer than a second to load after a start, the first request may get the "can't be checked" text.

| Check | Result |
|---|---|
| `npm test` | 62 of 62 |
| `npm run test:page` | 6 of 6 |
| `npm run check` | Passes, with the same export warning |
| Kit `pnpm test`, typecheck | 290 of 290; clean |
| Test Pi | The page shows a skipped entry and a model of unknown vendor correctly (`.scratch/model-list/16-unknown-vendor.png`); stopped again |

The "provider removed while another loads" case is tested at the section with a stand-in for Roam's list. The removal alone
is tested with a real server and worker. The stray `pnpm-lock.yaml` is deleted, and `node_modules` is reinstalled with
`npm ci`.

Status: DONE
Summary: All review findings are fixed and tested. Agents below Admin cannot change which list applies through these
operations, and no review is called independent unless both vendors are known.
Concerns/Blockers: The fixes themselves have not been reviewed by another model yet.

# Exact accounts in the file

The user decided the first open question above: an entry in `pi.json` must name the exact account. This replaces what is
said above about a provider's type.

- `provider` matches only an account's id or its name as Settings shows it. Case and outer spaces do not matter, as before.
  A type such as `anthropic` matches nothing, unless an account is called that.
- If several accounts on offer have the name, the entry is skipped, also when only one of them has the model.
- Settings gives the reason: no account of that name, with the hint to name it as shown in Settings, or several accounts
  of that name.
- Picks made in Settings stay with their provider id, also when another account has the same name.

One consequence: a Global list from the file fits other people only if their accounts have the same names. Otherwise they
make their own list with **Override here**.

`npm test` 65 of 65, `npm run test:page` 7 of 7, `npm run check` passes with the same export warning. The tests for a type
alone and for a shared name failed before the change; exact names and pinned ids already worked. Not pushed.

Status: DONE
Summary: Entries from the file match one exact account or are skipped with a reason in Settings.
