# Web search tool in the Roam plugin

## Current state: search through OpenAI's provider (commit `e86f212`)

This replaces the Codex-based Roam tool that the sections below describe. They stay as history.

- **Request:** one request with fixed rules, the question and OpenAI's `web_search`. The payload is written whole by the
  kit, so nothing of the session or of Pi's usual payload goes along. Low effort, 8,000 output tokens where Pi may send a
  limit, 20,000 characters at most in any case, 120 seconds, no retries.
- **Model:** role `web-search` in the `locbt.models` list, then the agent's or session's model, then the first fitting
  model of the list. Only providers of the kinds `openai` and `openai-codex`. Never "Chat Latest". No second model is tried.
- **Session on another vendor's model:** Pi Roam does not put the OpenAI model into `api.models` then. The tool asks the
  provider itself for the model's definition and one request's sign-in, as Pi Roam's own request code does.
- **Limit of that way:** an OpenAI provider with its own configuration (address, headers, models, or kept from
  `models.json`) signs only for models the session runs on. The tool then says so.
- **Another machine:** allowed, because nothing runs there.
- **Crash:** not repeated. The agent reads that the call was interrupted.
- **Check for secrets:** the unchanged `question-check.mjs`, loaded by Node (`createRequire`) because Pi Roam cannot build
  a file with `import.meta` into a plugin. When it does not load, nothing is sent.
- **`scripts/web-search`:** identical to `f591815`.
- **Tests:** typecheck passes; full `pnpm test` passes (4, 354, 624, 1 passes; 17 skips). All searches there go to a
  stand-in on this machine. No real search was run with this version.

---

Agents in Pi Roam now have `locbt__kit__web_search`. It works end to end with a stand-in for Codex, and one real search through the same process script gave a sourced answer in 27 seconds. Typecheck and the full `pnpm test` pass. macOS and a real search from inside a Roam session are not tested.

## What it does

- The only argument is `question`. Unknown arguments are rejected. Home, lock folder and time limit (150 seconds) come from the host.
- The search runs in its own process with a clean environment and no shell. It uses the same lock as `scripts/web-search/web-search.mjs`, so the two never search at once.
- A Stop closes the process's input. The script then ends Codex and its children. SIGKILL follows only if the script is still there after 10 seconds.
- Each failure code gives the script's message and what the agent should do next.
- It runs without a question to a person. The refuse switch stops it.
- `web-search.mjs` and `run-search.mjs` started through bash ask a person; `vet-codex.mjs` asks the owner only.

## Setting the Codex path

It is needed only when Codex is not in a usual place (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, `~/.npm-global/bin`, `~/.bun/bin`, `/usr/bin`, the Codex app). `PATH` is not used. Write `locbt.kit.json` beside Pi Roam's `pi.json` (`~/.config/pi/server/<name>`), or in the device policy's folder, which counts first:

    { "webSearch": { "codex": "/full/path/to/codex" } }

An agent that writes this file has to ask the owner. When the file becomes wrong while Roam runs, the last good value stays.

## After a crash

Roam does not repeat the call. When the worker dies, the search notices and ends Codex. The agent then reads that the call was interrupted and decides whether to ask again. The cut-off search may have counted towards the ChatGPT limit.

## Commits on `feat/roam-web-search`

- `56ac8e9` merge of the script, with its tests in `test:kit`
- `b188316` bash rules for the scripts
- `fed6194` the tool, its setting, reviewed-list entry, tool map, verified tools, README and tests

- `f7f2730` after review: the tool refuses a Codex program that lies, or is reached through a link that lies, in the agent's working folder, `/tmp` or Pi Roam's plugin folders. A process that does not start gives a fixed text without a path, and the README says what the bash rules for the scripts do not catch.
- The full `pnpm test` then passed. One run before it failed in `hosts/roam/approvals/test/waiting-calls.test.ts:204` under load; that test has a timing gap of its own (it passed 4 of 4 runs with and without this change) and was left alone.

## Limits

- Not tested: macOS, the setting in the device policy's folder, and a real search from inside a Roam session (the real one started `run-search.mjs` directly).
- 17 tests were skipped in the full run, none about web search: 11 browser tests that run only on request, 4 that cannot run inside the sandbox, 1 this machine does not allow, 1 that needs the Pi CLI's permission extension.
- The sign-in must be in Codex's own file (its default). A sign-in in the system keyring is not found by the tool.
- If the script itself has to be killed with SIGKILL, it cannot end Codex any more, so Codex could stay behind. No test covers that.
- Roam turns a bare number given as the question into text before the tool sees it. This is harmless.

## Open questions

- Does the owner's Codex on the Mac keep its sign-in in the file or in the keyring? With the keyring the tool would need one more setting.
