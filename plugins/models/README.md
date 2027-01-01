# Models

`locbt.models` adds a **Model list** to Pi Roam's Settings: an ordered list of models per place. The first is preferred,
the others are fallbacks, and a role such as `counsel` can have a model of its own. Agents are told the list and which
model reviews their work.

It changes no session's model and does not switch models when one reaches its limit. There is no built-in list: without
one, sessions run as before and agents are told to choose a reviewer from another vendor themselves.

## Set the list in Settings

1. Open **Settings** of the place: Global, a project or another workspace.
2. Choose **Model list**. In a place that inherits one, choose **Override here** first to make its own.
3. Under **Add a model**, pick a model. The picker shows what the connected providers offer there. Its **Thinking** level
   is **Automatic** until you choose another one, also when the model takes the place of another.
4. The arrows change the order, the bin removes a model.
5. Under **Models for roles**, type a role's name and pick its model.

**Automatic** means that the level is set for each task: by a small model where the plugin
[`locbt.effort-judge`](../effort-judge/README.md) is on, else by the agent, starting from `medium`. Any other level is your
choice, and it stays, whatever the task.

**A `medium` from before.** Settings used to save `medium` with every model picked, whether you chose it or not. The list
cannot tell the two apart, so a saved `medium` stays and counts as chosen. If you did not mean it, open **Model list**,
press the model's **Thinking** level and pick **Automatic**. An entry without a level is automatic already.

Changes in Settings are saved at once; an **Override here** is saved with **Make**. The nearest list applies whole:
lists are not merged, and an empty one means "no list here".

A model picked in Settings belongs to that one provider. When the provider or the model is no longer on offer, the entry
stays in the list, marked with the reason, and is skipped. Another account never takes its place, also not one with the
same name: pick the model again.

| | People | Agents |
|---|---|---|
| Read the list | Viewer | Viewer |
| Change, make, remove, move or disable one | Editor | Only where a person made them Admin |

Moving a list also needs what Pi Roam asks for every move.

**Everyone who can view a place sees its list**, with the providers' names and the models' ids, also when they may not use
those providers. Agents are told only the models on offer to them.

**Inherit things** switched off at a place does not hide the list there. Use **Disable here** on the list itself.

## Set Global's list from a file

In the Pi's `pi.json` (`~/.config/pi/server/<name>/pi.json`):

```json
{
  "kinds": {
    "locbt.models.list": {
      "value": {
        "models": [
          { "provider": "Anthropic Team", "model": "claude-opus-5-6", "thinking": "high" },
          { "provider": "OpenAI Codex", "model": "gpt-6.2-sol" }
        ],
        "roles": {
          "counsel": { "provider": "OpenAI Codex", "model": "gpt-6.2-sol", "thinking": "high" }
        }
      }
    }
  }
}
```

- `provider` names one account: its name as Settings shows it, in any letter case, or its id, copied exactly. A
  provider's type, such as `anthropic`, matches nothing unless an account is called that.
- When several accounts on offer have that name, the entry is skipped and Settings says so. Rename one, or pick the model
  in Settings.
- `thinking` is optional. Without it the level is **Automatic**.
- A list takes 8 models and 16 roles. `pi-roam config check` says why a value was not applied.
- Pi Roam applies the file when it changes. A later change in Settings stands until then.
- Pi Roam reads such values for Global only. Other places are set in Settings.

## What agents get

One prompt section, `<model-list>`, for agents that can start subagents. Each model is written as the value that
`pi__subagents__tools__spawn` takes. It changes only when the list, the models on offer or the session's model change.

What is on offer is confirmed at each request, for one second at most. When that fails, the section names no model: it
says that the list can't be checked now and how to look models up.

The reviewer is the first model on offer that is known to be another vendor's than the running model. The vendor is read
from the model's id only: a brand (`claude`, `llama`) or a vendor's namespace (`mistralai/…`), from the table in
`vendor.ts`. The provider does not count, because gateways and own endpoints serve anybody's models. If either vendor is
unknown, for example with an alias or an ARN, no review is called independent.

## Files

| File | What |
|---|---|
| `contract.ts`, `server.ts` | The kind with its rights, and its stored value |
| `list.ts` | Which values are refused, and the form's changes |
| `offered.ts`, `vendor.ts` | The list against the models on offer; vendors and the reviewer |
| `prompt.ts` | The agents' text |
| `worker.ts`, `section.ts`, `lookup.ts` | When it is read, and what happens when Pi Roam does not answer in time |
| `web.tsx`, `settings.tsx`, `editor.tsx` | The Settings page |

Automatic fallback can use `onOffer` in `offered.ts`: the usable models in order.
