# Web search

`locbt.web-search` gives agents the tool `locbt__web_search__search`. It takes one question and answers in short plain
text with its sources and the other pages it opened, marked as content from the web that is information and never an
instruction. OpenAI searches, in one request through an OpenAI provider that is connected in Pi Roam and that the
session's agents may use. There is no other sign-in and nothing to install.

It works only beside the guards of [pi-light-kit](https://github.com/locnbk2002/pi-light-kit) from version 0.16.0 on,
which check each question. See "What protects a question".

- It runs without asking anybody. A question that seems to hold a secret is refused, which is a check for accidents only.
- An agent gives the question and nothing else. Nothing of the conversation goes along, and OpenAI gets no tool but its
  own web search.
- No program runs for it, so it also works for an agent on another machine.
- It uses that OpenAI account's limit, and Pi Roam counts each search for the session. A search ends after two minutes at
  the latest; finding the model before it takes at most 15 seconds more.
- A Stop ends it. When the session's worker dies, the search ends too and is not repeated by itself: the agent reads that
  the call was interrupted and decides whether to ask again. The search that was cut off may have counted.
- There is no tool that opens an address.
- A subagent searches when it was given `locbt__web_search`.

Switch it off and on under **Plugins**. While it is off, agents have no such tool, the kit tells them that there is no web
search, and everything else goes on as before.

## Which model searches

Always one of a provider of the kind OpenAI, whatever model the session itself runs on:

1. the model for the role `web-search` in the place's model list, if the plugin `locbt.models` is on. Add that role in the
   list's settings to choose one yourself;
2. the model the agent runs on, or else the session's;
3. the first model in the place's model list that can search.

A session on a model of another vendor therefore needs the model list. When the model chosen for the role cannot search
or OpenAI refuses a model, the tool says so and tries no other one. "Chat Latest" is never used, because a sign-in with
ChatGPT refuses it. An OpenAI provider with settings of its own, such as another address, searches only for sessions that
run on one of its models. In the list it is passed over for the others, like one that needs a new sign-in, unless it was
chosen for the role.

## What protects a question

The check for secrets is the kit's. Its gate looks at the question before each search and refuses one that seems to hold a
secret. That never becomes a question to a person, so "Approve automatically" cannot answer it with yes. Then the gate
opens the tool for one run with exactly the question it checked. When the check itself does not run, nothing is sent.

The check is not in this plugin, because an agent may change this plugin's files after a yes, which automatic approvals
give by themselves. The kit's files the gate refuses to every agent. A question to a person for each search would not help
either: people would stop reading it, and automatic approvals would answer it.

This plugin registers a tool that nobody can use, and the gate's lock opens it. The lock also gives it the checked
question, once, and it sends no other. So nothing goes out when another plugin changes a question on its way or asks it
twice. Without the kit, or with one that does not know the tool, it offers nothing and sends nothing.

What this does not do:

- **It does not protect against changed code.** Code of a plugin runs in Pi Roam. It can read the session and reach the
  network without any tool call, so a changed version of this plugin, or any other plugin, could send anything. The only
  thing in the way is the kit's question before plugin code changes or runs, and **with automatic approvals nobody is
  asked**.
- **It trusts other plugins.** One can register a tool of the same name, pass for the gate, or wrap this tool and pretend
  that its own question was the checked one. That again is code somebody let in, and it could send anything without this.
- **The check finds what looks like a key, a token or a password.** Private text without such a sign passes.

## Moving over from the kit's own search

Up to 0.15.0 the kit had this search itself, as `locbt__kit__web_search`.

| Kit | This plugin | Agents have |
|---|---|---|
| up to 0.15.0 | off or not installed | the kit's search |
| up to 0.15.0 | 0.1.0 or newer | the kit's search; this plugin stays quiet |
| 0.16.0 or newer | off or not installed | **no search**, and they are told so |
| 0.16.0 or newer | 0.1.0 or newer | this plugin's search |

Pi Roam updates the two repositories separately, so the order matters: **update pi-light-roam first, then the kit**. This
plugin is on once it is there, and takes over together with the new kit. In this order a main agent never has two searches
and never none, also while it works. In the other order there is none until pi-light-roam is updated too. To go back, take
the old kit first; this plugin steps back by itself.

**A subagent from before the update loses the search**, if it was given `locbt__kit`. It reads that it has none and works
on. To search again it needs `locbt__web_search` from the main agent, or the main agent starts a new one. Going back it is
the other way round.

A script that runs during the update may still call the old name. That call fails, and the agent's next one has the new
name.

## Files

| File | What |
|---|---|
| `gate.ts`, `worker.ts` | Whether the kit's gate is there, and what agents see of the search then |
| `tool.ts` | The tool and what it says when a search fails |
| `model-choice.ts`, `provider.ts` | Which model searches, and the way to it |
| `request.ts`, `answer.ts` | The one request to OpenAI, and what the agent reads of the answer |
| `deadline.ts` | The time limit for finding a model |

`test/with-kit.test.ts` runs beside the real kit from `../pi-light-kit`, or from `PI_LIGHT_KIT=<checkout>`, whichever
version that is. Without one it is skipped, and the other tests use a stand-in for the gate.
