# Foundation: the test Pi and where to find things

**Outcome:** the repository, the `locbt.models` plugin and an isolated test Pi on `127.0.0.1:8810` work. Seven of the
eight spikes can run without a model sign-in. No spike was done here.

## Using the test Pi

| Command | What it does |
|---|---|
| `scripts/test-pi.sh start`, `stop`, `restart`, `status` | `start` and `stop` can be repeated safely; `status` exits 1 when it is not running |
| `scripts/test-pi.sh pi login --link` | Prints a single-use owner link, valid 10 minutes. It is a secret: never put it in a file or reply |
| `scripts/test-pi.sh pi apply` | Loads edited plugins |
| `scripts/test-pi.sh pi plugin list`, `pi config check` | Any other `pi-roam` command works the same way |

- State is in `.test-pi/home` (its home folder) and `.test-pi/tmp`. The log is
  `.test-pi/home/.local/state/pi/pis/roam-test/logs/server.log`.
- If something else listens on 8810, `start` names it and stops. It never picks another port.
- `stop` finds its server through the socket in the test Pi's own data folder, so it cannot stop another Pi.
- `plugin list` says `on` even for a plugin whose worker code throws. Prove worker code with `npm test`.
- `npm test` runs outside the wall below. Roam's `testServer` gives it a temporary home and data folder of its own.

## Isolation

| Roam looks in | In the test Pi |
|---|---|
| `$XDG_CONFIG_HOME/pi` or `~/.config/pi` (config, plugins) | `.test-pi/home/.config/pi` |
| `~/.config/pi/{skills,prompts,AGENTS.md,mcp.json}`, `~/.agents/skills` | the same paths in `.test-pi/home` |
| `~/.local/share/pi`, `~/.local/state/pi`, `~/.cache/pi`, or their `XDG_*` folders | the same paths in `.test-pi/home` |
| `~/.ssh`, `$TMPDIR` | `.test-pi/home/.ssh`, `.test-pi/tmp` |
| `/etc/pi` (device policy; no variable moves it) | the real one, which does not exist on this laptop |

Roam 1.12 does not use `~/.pi` for its own files. The environment is built from nothing, so no `PI_*`, `XDG_*` or key
variable gets in. Landlock then enforces the file access in the kernel for the server and all its children.

Evidence, from 2026-12-28:

- Inside the wall, listing `~`, `~/.pi`, `~/.agents/skills`, `~/.config`, `~/.ssh`, `~/.local/share`, both sibling
  repositories, `/tmp` and `/run/user/1000` failed with `EACCES`. So did creating anything in the real home folder,
  `/tmp` or this repository.
- The running server was asked to install `~/code/pi-light-kit` and was refused with the same `EACCES`.
- The server's `HOME` and `TMPDIR` point into `.test-pi`, and its open files outside the system folders are all there.
- After several starts, `~/.config/pi`, `~/.local/share/pi`, `~/.local/state/pi` and `~/.cache/pi` still do not exist.

Limits: this guards against accidents, not hostile code. The network is shared, so 8799 is reachable from inside.

What this means for spikes:

- **Copy the kit into `.scratch/`** (ignored by Git, readable from inside) or `.test-pi/home/` (also writable). A link to
  `~/code/pi-light-kit` cannot be read.
- **Git sources over SSH** should fail inside, because your SSH keys are hidden. I did not test this.
- **`pi plugin install` refuses this repository,** because the running Pi's built-in plugins are in its `node_modules`.
  The script links it into the Pi's own plugin folder instead. A copy of the kit does not have this problem.
- **A session in `.test-pi/home` is inside this Git repository,** so the project skill search walks up to its root. Use
  a folder with its own `git init` for tests of project skills.

## Where the docs and types are

Paths are under `node_modules/@earendil-works/`. The docs are long: search by heading.

| Topic | Docs | Types and source |
|---|---|---|
| Plugin format | `pi-roam/docs/writing-plugins.md`; `pi-roam/docs/plugins.md` §1 | `pi-roam/schemas/pi-roam-plugin.schema.json`; `pi-roam/examples/hello/` |
| `beforeTool` hooks | `pi-roam/docs/harness.md` "Hooks while held"; `pi-roam/docs/recipes.md` "I want a gate on my kind's tool" | `pi-durable/dist/harness/types.d.ts` (`ToolHooks`, `ToolHookCall`: `parent` marks a nested call) |
| `MachineProcesses` | `pi-roam/docs/harness.md` "Models and environments" | `pi-roam/plugins/environments/contract.worker.ts`; used in `pi-roam/plugins/mcp/file-server.ts` |
| Parked calls, approvals | `pi-roam/docs/recipes.md` "I want a person to approve an agent's tool call"; `pi-roam/docs/target-api.md` §12 | `pi-roam/docs/recipes/rc-approvals/`; `pi-roam/src/api/v1/worker/request-raise.ts` |
| Questions and who answered | `pi-roam/docs/target-api.md` §13 | `pi-roam/dist/src/things/request-question.d.ts`, `request-contract.d.ts` beside it |
| Input entries in the worker | `pi-roam/docs/sessions.md` "The transcript" | `pi-roam/plugins/harness/contract.ts` (`INPUT_ENTRY`, `InputAuthor`); `entries()` in `pi-durable/dist/harness/types.d.ts` |
| Skill folders | `pi-roam/docs/pi-roam.md` | `pi-roam/plugins/prompt/skills-found.ts` |
| `onRunEnd` | - | `pi-durable/dist/harness/types.d.ts` (`RunEndApi`) |
| Test helpers | `pi-roam/docs/testing.md` "What runs where"; `pi-roam/docs/recipes.md` "I want to test an agent tool" | `pi-roam/dist/src/api/v1/testing/test-harness.d.ts`, `test-server.d.ts` beside it |

## A model without credentials

- **In tests:** `TEST_MODEL_PROVIDER` from `@earendil-works/pi-roam/v1/testing`, with `testHarness` or `testServer` and
  `testModelProvider`. `callAnswer` scripts a tool call, including a `codemode` one. Copy
  `plugins/models/test/worker.test.ts`.
- **Proof that it covers approvals:** all 7 end-to-end tests of Roam's `rc-approvals` recipe passed inside the wall.
  They cover asking, declining, and a parked call answered after a server restart.
- **In the running test Pi:** the test provider only loads in test servers. Use a `models.json` in
  `.test-pi/home/.config/pi/server/roam-test/` that points at a local fake endpoint. Roam accepted such an entry with a
  dummy key; I did not run a session on it.

## Which spikes need a real sign-in

| Spike | Real model sign-in? |
|---|---|
| One repository, two hosts | No |
| Install | No; the private Git part needs GitHub access |
| Guard helper | No |
| Gate | No |
| Approval wake | No; start from `rc-approvals` |
| Authority | No |
| Skill links | No |
| Two logins and billing | **Yes:** two Anthropic sign-ins |

The separate phase 1 task of running Sol reviews in the test Pi also needs your OpenAI sign-in.
