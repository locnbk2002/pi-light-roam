# Web search script that uses the Codex command

2026-12-29, branch `feat/web-search-script` in `/home/locbt/code/pi-light-kit-web-search`, four local commits. This report describes the state after the final check; "Review fixes" at the end says what changed.

## Outcome

The script works: **five real searches on Codex 0.180.0 behaved as intended on this laptop**, two of them with the version before the last small fixes. It took about 25 seconds per question.

- **Codex can only search.** With 0.174.0 and 0.180.0, a hostile stand-in model could not read a file, run a command, write files or start an agent. The same attack does read the file when the protection is off.
- **The first request is 68% smaller on 0.180.0:** about 7,770 tokens instead of 24,050.
- `pnpm test`: 354 pass (290 before this work, 64 new), run in the kit's new test sandbox. Typecheck passes. The version before the last small fixes also passed on Node 24.0.0 and 24.24.0; after them, only the tests for the lock, question check and vetting were repeated on 24.0.0.

**Not proven:** anything on macOS, and answer quality beyond these few questions.

**On this laptop, Codex changed from 0.174.0 to 0.180.0 at 20:35.** The user's shell history shows `codex update` and then `codex login` at that time, so this was not my work. I did not touch either.

## Usage

For people:

```bash
echo "What is the current Node.js LTS version?" | scripts/web-search/web-search.mjs --json
scripts/web-search/web-search.mjs "question"      # an argument is visible in the process list
scripts/web-search/vet-codex.mjs                  # check the installed Codex version
```

`--help` lists the options. The defaults: 120 seconds for everything together, 4,000 characters, 8 sources, `~/.codex`, sign-in in a file.

| Exit code | Meaning | Exit code | Meaning |
|---|---|---|---|
| 0 | answered | 7 | timeout |
| 1 | other failure | 8 | no result, or no source |
| 2 | wrong use | 9 | too much output |
| 3 | question refused | 10 | Codex did something a search does not need |
| 4 | Codex not installed | 11 | another search is running |
| 5 | not signed in with ChatGPT | 12 | Codex version not checked |
| 6 | usage limit | 130 | cancelled |

For programs: `searchWeb(question, options)` in `scripts/web-search/search.mjs`. `codexPath` and `home` are required.

Codex from npm works: the script starts the native program that npm's launcher would choose. Launchers of pnpm or a version manager are refused, because they choose the program anew at every start. In that case, name the native program with `--codex`.

## Codex options and why

| Option | Reason |
|---|---|
| `CODEX_EXEC_SERVER_URL=none` with `--ignore-user-config` | Codex then has no place to run commands or touch files. Found in its source code, not in its documentation |
| `--disable` for shell, image viewer, apps, plugins, browser, computer use, agents, hooks, memories and others | Removes the tools. Only names that this version lists, because Codex refuses to start over an unknown one |
| `--sandbox read-only`, `approval_policy="never"` | Second layer. Read-only alone does not stop reading files |
| `web_search="live"` | In 0.174.0, `codex --search exec` has no effect: it searched only OpenAI's stored copy of the web |
| `cli_auth_credentials_store` | The same for the sign-in check and the search. Codex's `auto` is not offered: it would move a renewed sign-in from the file to the keyring |
| `--ephemeral`, `--ignore-rules`, `history.persistence="none"`, `sqlite_home` and `log_dir` in the temporary folder | No session and no question left on disk |
| `project_doc_max_bytes=0`, skills and environment text off | Fewer tokens, nothing about this machine in the prompt |
| `developer_instructions`, `--output-schema` | The untrusted-content rule, and an answer with separate sources |

**Global instructions:** Codex has no setting to leave them out. The script starts Codex under `bwrap` (Linux) or `sandbox-exec` (macOS, untested) with only `AGENTS.md` and `AGENTS.override.md` unreadable. Codex's folder and credentials stay untouched.

## Measurements

First request, counted with OpenAI's public `o200k_base` tokenizer, with this laptop's 52 KB of global instructions:

| | 0.174.0 | 0.180.0 |
|---|---|---|
| Known call from the task | 32,509 | 24,052 |
| Script, global instructions loaded | 22,367 | 19,574 |
| **Script as it runs normally** | **10,561** | **7,768** |

These are estimates, not billed tokens; the prompt has not changed since. A search needs at least two requests, and each repeats this part.

Real searches on 0.180.0, as Codex reported them:

| Search | Time | Input tokens |
|---|---|---|
| Node.js question, your run before the last fixes | 18 s | 25,772 |
| The same with global instructions, your run | not noted | 59,716 |
| Node.js question, final version (3 searches, 23,951 tokens from the cache) | 25.6 s | 33,282 |
| PostgreSQL question, final version | 26.3 s | not shown in text output |

The number of searches that the model makes changes time and tokens from run to run.

## What a hostile page could still cause

- **A wrong or manipulated answer.** Sources that Codex did not report as search results are marked, but a reported source may still not support the answer.
- **Text that tries to steer the calling agent.** It is marked as untrusted, and hidden characters, terminal codes and images are removed. The words themselves remain.
- **More searches or page visits.** Such an address could contain the question, but nothing from this machine.
- **More use of the ChatGPT allowance**, up to the time limit.

Other limits:

- **Secrets:** a secret in ordinary words ("my password is …") is not seen. A field with a value **without quotes** that starts with an everyday word such as "the" or "best" also passes, because "Password: what are the best practices?" must. In quotes, the whole value counts. A question that quotes a field with its colon, such as `What does "password:" mean?`, is refused; without the colon it passes. Some harmless questions with a field and a value are refused; rewording helps.
- **Privacy:** the question goes to OpenAI and from there to web searches, together with Codex's installation id.
- **Forced kill:** SIGKILL on the script leaves Codex running for a while and frees the lock. If Codex is just renewing its sign-in, a new `codex login` can be needed.
- **A child that leaves Codex's process group** is ended on a timeout or cancel, but not after a normal answer. The real Codex left none.
- **Administrator settings** for Codex on the machine (`/etc/codex`) still apply.

## What the guard needs

1. **Ask for `web-search.mjs` and `vet-codex.mjs`, as for `codex`.** They are commands for people: `--codex` chooses which program runs. Agents use the Roam tool, not the command.
2. Allow the Roam tool by its exact name. It checks the question for secrets itself; `questionProblem()` in `question-check.mjs` can serve as a second check.

## What the Roam tool needs

- **Fixed host settings** for `codexPath`, `home`, `codexHome`, `credentialStore`, `environment` and the time limit. Never take them from the model, a project or the environment. The model gives only the question.
- An `AbortSignal`, so that Stop ends Codex. Allow 5 seconds more than the time limit.
- **Show `answer` and titles as plain text**: no Markdown, no HTML, no link previews. Keep `untrusted` and `origin` visible to the agent, for example with `formatResult()`.
- **`lockFolder`** only if Roam has a lasting state folder of its own. Searches wait for each other only when they use the same folder, so the command for people would then no longer wait for Roam's searches. Without it, both use `~/.pi/agent/pi-light-kit/state/web-search/`.
- `busy` means that another search is running: queue searches in the host, or try later.
- Show `not_signed_in` and `unsupported_version` to a person. Do not retry them, nor `usage_limit`.
- The tool map's line "Web search and fetch tools: none" needs replacing. The tool answers questions; it does not fetch a given page.

## Next steps

1. On the Mac, run `vet-codex.mjs` once, then one search, and check for `"globalInstructions": "hidden"`.
2. After each Codex update, the search stops with exit code 12 until a person runs `vet-codex.mjs` and adds the line it prints.
3. If a search ends with exit code 10, the real model used a tool or event that the stand-in did not. That needs a look before the list of allowed events grows.

## Review fixes

### First round

I ran the new tests against the first version: 20 of the 31 tests for the command and module failed there, as did 6 of the 11 for the question check and process ending.

| Decision | What changed |
|---|---|
| 1. Trusted paths | `WEB_SEARCH_CODEX` is gone. The module takes the program, home folder and network variables only from its options, and Codex inherits nothing else. The command has `--codex`, `--codex-home`, `--credential-store` and `--pass-env <name>` |
| 2. Versions | `vetted-codex-versions.json` lists 0.174.0 and 0.180.0. The version is checked first; for any other, nothing more is asked. `vet-codex.mjs` checks a new one in about 2 seconds and prints the line to add |
| 2. Allowed events | Search, reasoning, message, warning, and the `tool_call` tools `exec` and `wait`. Anything else stops the search |
| 3. Before the question | `features list` must succeed, be readable to the last line and have the listed number of features. Only the exact line "Logged in using ChatGPT" with exit code 0 counts |
| 4. Ending | Every process of the group gets 2 seconds to end, also when its parent is gone and also after a normal answer. An aborted signal starts nothing. One search runs at a time (the lock was replaced in the second round) |
| 5. Hiding | Tried on the script's own file only. If an instruction file is a link, nothing is hidden and the search goes on with the warning, as decided |
| 6. Secrets and messages | Credential fields, headers, cookies and options with a value are refused whatever the value looks like. All messages are the script's own words |
| 7. Success | Needs a good end, no failed turn, no cut-off line, exit code 0 and exactly the asked-for form. Each source has `origin`: `search` or `model` |
| 8. Untrusted result | The flag stays, and the module comment says that answer and titles are plain text |

- **Why `exec` is allowed:** in Codex's reports it is not a shell but its JavaScript cell, without files or network. The current models can call the search only from there. `wait` continues a cell whose search takes longer than 30 seconds. A real shell command appears as `command_execution` and stops the search.
- **The vetting command was itself tested** by weakening the protection on purpose. It reported every case in which something got through: a command run, a file read, files written, unknown tools offered, or only stored web pages searched. It also refuses to pass a version when its attack does not work without the protection. This showed that my first attack was too weak, and I corrected it. It does not notice when only `CODEX_EXEC_SERVER_URL` is lost, because the other layers still hold.
- **Also found and fixed:** a leftover timer that kept every run half a second longer than needed.

### Second round

I ran the new tests against the version before: 16 of 60 failed there, at least one for each defect except the lock. For the lock I replayed the sequence of the review: two callers held it at once. With the new lock, only one does.

| Defect | What changed |
|---|---|
| Program path resolved at every start | The path is resolved once to the real file, which is used for every start, also under `bwrap` and `sandbox-exec`. If its device, inode, size or modification time differs before any start, the search stops |
| Two callers could get the lock | It is now SQLite's exclusive lock on an empty file, moved in the third round, through Node's built-in `node:sqlite`. The system frees it when the process ends, also after `kill -9`, so there is nothing to recover. The empty file stays |
| Vetting could pass after an early stop | Every attempt whose output Codex sends back must be seen, the last call must have been fetched, and the run must end properly after exactly one turn. A model that I stalled on purpose now gives "did NOT pass" |
| Quoted passphrases | The whole quoted value is read. Only placeholders that fill the whole value pass, such as `<your password>` or `***`. The kit's own pattern still refuses some harmless ones, such as `password: "${DB_PASSWORD}"` |
| Deadline | One monotonic deadline from the call to the end, including the lock and the hiding trial, which no longer blocks the host and can be cancelled. Without time left, nothing starts |
| One turn | A second start or a second end is a failure, and so is an end without a start |
| `/article` and `/article/` | They count as different, as do addresses with other parameters. Only the part after `#` is ignored |

- **A warning on early Node 24:** Node 24.0.0 prints one when `node:sqlite` loads. The script keeps back only that message, while loading.
- **A tiny gap remains** between the last look at the program file and its start. An update would have to rewrite that very file in this moment.

### Third round

Each new test failed on the version before.

| Finding | What changed |
|---|---|
| An apostrophe earlier in the question let a quoted credential pass | It happened when the value began with a space or punctuation. Now only the text after the field counts: a quote there begins a value that goes on to its closing quote, or to the end. The command test shows that nothing starts |
| Lock file in a folder that cleaners empty | It is now `~/.pi/agent/pi-light-kit/state/web-search/lock.sqlite`, where the kit keeps its state on every platform, or in the caller's `lockFolder`. A comment says that deleting it during a search splits the lock |
| The last probe of the vetting had no visible answer | Codex ends the turn after a local shell call that stands alone. It is now sent together with another call, and Codex must answer it. Both versions answer "aborted", and nothing ran |
| npm's launcher without its platform package | The program in the launcher's own `vendor/` folder is used, as the launcher does. Tested with a copy of that folder layout, not with a real installation |

No push, release, sign-in or configuration change was made. Test programs, processes and temporary files are removed.

## Unresolved question

Is the Mac's Codex sign-in a copy of the laptop's? If so, the two invalidate each other when they renew, and each machine needs its own `codex login`.

Status: DONE_WITH_CONCERNS

Summary: The four findings of the final check are fixed. 354 tests and the typecheck pass, and the real 0.174.0 and 0.180.0 pass the stricter vetting.

Concerns/Blockers: macOS is untested, above all the hiding with `sandbox-exec` and the lock.
