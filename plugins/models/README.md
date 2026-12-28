# Models

`locbt.models` adds a **Model list** to Pi Roam's Settings: an ordered list of models per place. The first is preferred,
the others are fallbacks, and a role such as `counsel` can have a model of its own. Agents are told the list and which
model reviews their work.

It changes no session's model and does not switch models when one reaches its limit. There is no built-in list: without
one, sessions run as before and agents are told to choose a reviewer from another vendor themselves.

## Set the list in Settings

1. Open **Settings** of the place: Global, a project or another workspace.
2. Choose **Model list**. In a place that inherits one, choose **Override here** first to make its own.
3. Under **Add a model**, pick a model. The picker shows what the connected providers offer there. Then set its
   **Thinking** level.
4. The arrows change the order, the bin removes a model.
5. Under **Models for roles**, type a role's name and pick its model.

Changes in Settings are saved at once; an **Override here** is saved with **Make**. The nearest list applies whole:
lists are not merged, and an empty one means "no list here".

A model that is not on offer stays in the list, marked with the reason, and is skipped. It works again when its account
is connected under the same name.

| | People | Agents |
|---|---|---|
| Read the list | Viewer | Viewer |
| Change it, or make one | Editor | Only where a person made them Admin |

## Set Global's list from a file

In the Pi's `pi.json` (`~/.config/pi/server/<name>/pi.json`):

```json
{
  "kinds": {
    "locbt.models.list": {
      "value": {
        "models": [
          { "provider": "Anthropic Team", "model": "claude-opus-5-6", "thinking": "high" },
          { "provider": "openai-codex", "model": "gpt-6.2-sol" }
        ],
        "roles": {
          "counsel": { "provider": "openai-codex", "model": "gpt-6.2-sol", "thinking": "high" }
        }
      }
    }
  }
}
```

- `provider` is a connected provider's name as Settings shows it, its id, or its type (`anthropic`, `openai-codex`). A
  type matches any account of it, the nearest place's first.
- `thinking` is optional. Without it agents choose the level themselves, starting from `medium`.
- A list takes 8 models. `pi-roam config check` says why a value was not applied.
- Pi Roam applies the file when it changes. A later change in Settings stands until then.
- Pi Roam reads such values for Global only. Other places are set in Settings.

## What agents get

One prompt section, `<model-list>`, for agents that can start subagents. Each model is written as the value that
`pi__subagents__tools__spawn` takes. It changes only when the list, the models on offer or the session's model change.

The reviewer is the first model on offer from a vendor known to differ from the running model's. The vendor is read from
the model's id, then from the provider (`vendor.ts`). In doubt, for example with a compatible endpoint's own model names,
the plugin names no reviewer.

## Files

| File | What |
|---|---|
| `contract.ts`, `server.ts` | The kind with its rights, and its stored value |
| `list.ts` | Which values are refused, and the form's changes |
| `offered.ts`, `vendor.ts` | The list against the models on offer; vendors and the reviewer |
| `prompt.ts`, `worker.ts` | The agents' text, and when it is read |
| `web.tsx`, `settings.tsx`, `editor.tsx` | The Settings page |

Automatic fallback can use `onOffer` in `offered.ts`: the usable models in order.
