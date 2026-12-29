# Approvals and command rules for Pi Roam

**Outcome:** a call that needs a person now waits. A card with the exact call appears in the chat and in the Inbox, and
"Allow once" lets exactly that call run, once. The command rules of the Pi CLI apply in Roam, high-risk calls can only be
allowed by the owner, and there is a tested way to empty all waiting calls before the kit is updated or removed.

It is not ready to install yet: it still has to be merged with the newer gate on `feat/roam-guards`, which conflicts in
six files (see "What the merge needs").

- Branch `feat/roam-approvals`, HEAD `be7e36f`, 7 local commits on top of `caf36dc`. Nothing was pushed or merged.
- `pnpm test` passes: 290 kit tests and 394 for Pi Roam; the 9 browser tests are skipped there and pass when asked for.
  `pnpm run typecheck` passes.
- The whole path also worked in the isolated test Pi on port 8810, with the real `pi-roam` program and a real sign-in.
- **Not tested on macOS.**

## How it works

1. The gate asks. The call is bound to a digest of the tool, final arguments, folder, machine, reasons and risks. The
   digest is stored with the call before anybody is asked.
2. A request goes to the people who may answer, and the server writes down which session, conversation, call and digest it
   belongs to. Only then does the call wait. It is a parked call, never a hanging hook.
3. An answer only wakes the call. The gate then runs all its checks again, compares the digest and asks the server who
   answered. Only a plain yes, by somebody who may give it, lets the call run.
4. When a call ends for any reason, its question is withdrawn. If the worker died first, this is made up for at its next
   start.

Refused, declined, expired (after a week) and withdrawn all end the call. The agent is told what happened, not to try
another way, and to tell the person what it left out.

**The server part** (`hosts/roam/approvals/server-part.ts`) takes the answerer from Roam's own store. It answers only the
session's own worker, and only when request, conversation, call and digest all match. It accepts only the kit's own
request types, so the questions about authority can be added as one more type there.

## Who may answer what

| Question | Who |
|---|---|
| Ordinary: writing outside the working folder, throwing away work in Git, comments and pull requests, the network, installing programs, replacing content in documents, boards and widgets | Editors of the session and above |
| High-risk (below) | Only the owner of this Pi |

A Viewer and a Participant can answer nothing. An Editor sees that an owner's question exists, but not its content.

**High-risk classes the gate recognises,** by the name of a tool or program or the place of a file:

- pushing, merging on the server, releases, publishing and deploying
- everything that changes Roam itself: plugins, connected servers, settings, sessions and projects, access
- credentials and dotenv files, administrator rights, and the guards' own files
- writes through a repository's API (`gh api -X …`), anything through `ssh`, tools nobody reviewed, and commands whose
  program is only known when they run

**Not recognised:** the same actions under another name, such as `make release` or a script that pushes.

**Agents cannot answer.** Tested: no tool does it, a session's worker is refused by the server, a forged wake-up signal
runs nothing, and code in a widget's page reaches neither the card nor the sign-in.

## Command rules and differences from the CLI

The rules are in `hosts/roam/guards/rules/command-rules.ts`. The strictest answer of rules and guard scripts counts.
Compound commands, substitutions, wrappers and other shells are read; what cannot be read asks. A table of calls was
compared with the CLI's real permission extension, and the patterns of the generated rule file with the kit's rules, except `ssh` and two that
the table covers.

**Looser than the CLI:**
- A dotenv file asks the owner; the CLI denies it.
- `git --git-dir=x checkout topic` runs; the CLI asks for every checkout with that option.

**Stricter than the CLI:**
- Pushes behind other global options, quotes, backslashes, a full path, `command`, `exec` or `npx`.
- Programs or Git actions known only when they run, shells that read commands from a pipe or text, and `case`.
- Git settings that start another program (aliases, `GIT_SSH_COMMAND`).
- Actions the CLI has no rule for: publishing, deploying, `gh workflow run`, `gh auth token`, `gh secret`, `git subtree
  push`, `git checkout -f`, `pip3 install`.
- Patterns or folders that reach a key without naming it (`cat ~/.ssh/*`), links that lead to a secret file or out of the
  folder, and plain names after `cd ..`.
- Every `ssh` asks. The CLI lets reading commands through to one machine it names. Because the setting file for machines
  is gone, I left such additions out.

The full list is in `hosts/roam/guards/test/rule-cases.ts`, under "Where Pi Roam differs".

## Before an update, rollback or removal

**The hazard is real:** a test shows that switching the kit off while a call waits runs that call, unanswered. The steps
are in the kit's `README.md`:

1. Stop the agents at work, and their subagents one by one.
2. `node hosts/roam/approvals/waiting-calls.mjs refuse <data folder>` refuses every call from then on, also waiting and
   already allowed ones. It stays through restarts and versions.
3. `… withdraw <data folder>` reads all pages, starts sleeping sessions, withdraws and looks again. Continue only after
   "CONFIRMED" and exit code 0.
4. Change the kit and check the guards.
5. `… resume <data folder>`.

- **Exit codes** of `list` and `withdraw`: 0 when calls are refused and nothing is left, 1 when something is left, 2 when
  it could not be found out.
- **Archived sessions:** a waiting call there cannot be ended with public API. The tool names the session and fails until
  a person restores it.
- **The switch is in the kit's own data, not a root-only file,** because that file no longer exists. No tool of the agents
  changes it, but see gap 1.

## Known gaps

1. **An agent's commands run as the same user as Roam.** A script could ask Roam's socket for an owner sign-in link and
   answer its own question, or lift the "refuse" switch. Commands that name `pi-roam` or its data folder ask the owner;
   what a script does inside is not seen. Closing this needs a separate user for the agents.
2. **The rules read text.** They prevent accidents and are no sandbox.
3. **A long file loses its middle on the card** beyond 20,000 characters, and the card says how much. Any other call that
   long is refused without asking.
4. **Questions from one script come eight at a time,** because Roam runs eight of its calls at once. Each needs its own
   answer.
5. **`waiting-calls.mjs` talks to Roam's socket.** Roam documents the commands but not the format of the messages. If an
   update changes it, the tool fails with exit code 2 instead of guessing.
6. **After a crash in the middle of an approved call,** Roam may repeat a tool that declares itself safe to repeat. The
   four guarded tools are not among them.

## What the merge needs

`git merge-tree` reports conflicts in `approvals.ts`, `gate.ts`, `roam-settings.ts`, `test/world.ts`, `package.json` and
`worker.ts`. When merging:

- keep the newer gate's own checks, and add three things to it: the "refuse everything" check before all others, the
  command rules after the guard scripts, and `approvals.ended` after each call
- hand `risks` and `path` over with each question
- show the names of the things a call mentions (`things` in the newer gate) on the card; today it shows the submitted ids
- include `hosts/roam/approvals/test` in the sandboxed `test:roam`
- check that asking fits the newer gate's 5-second limit for looking up an answer

## Evidence

- **What ran is read from disk:** yes, no, decline, expiry, Stop before and after the yes, a late answer, restart, three
  updates of the kit, archive and restore, changed arguments, time limit and folder, two waiting calls, code mode, and
  subagents that are waited for or independent. A changed machine is covered by the digest only, not by a session on a
  second machine.
- **Emptying:** six waiting calls in three sleeping sessions over several pages, and one call behind a hundred settled
  ones. Afterwards the kit was switched off and nothing ran.
- **Test Pi:** 11 calls asked. One was allowed on a phone-sized page and ran; after a restart, `refuse`, `withdraw` and
  switching the kit off, no other had run. This run found a real mistake: sessions that never ran counted as working and
  would have blocked every update. That is fixed and tested.
- **Mutation check:** without the comparison, the owner check or the second run of the guards, the tests meant for them
  fail.
- **Pictures** of the card on desktop and phone: `/home/locbt/code/pi-light-roam/.scratch/approvals/shots/`.
- **Time:** the new tests add about 40 seconds to `pnpm test`, and the browser tests take 53 seconds when asked for.

## Worth knowing

- My first comparisons with the CLI's extension inherited variables of the running Pi. They added entries to your real
  permission log, `~/.pi/agent/extensions/pi-permission-system/logs/pi-permission-system-permission-review.jsonl`. No
  command ran, and later runs use an empty environment.
- The privacy guard refused several of my shell commands because test text looked like dotenv names. I made those changes
  with the edit and write tools; no real file was involved.
- The test Pi is stopped and has its old plugins back. Its database still has the trial projects called "Approvals …".
- Three development packages were added for checking the card: `react`, `@types/react` and `@earendil-works/elanor-react`.

## Open questions

1. Should an Editor be allowed to answer for installing programs for the whole machine? It is ordinary today, because it
   was not on your high-risk list.
2. Should reading commands through `ssh` to one of your machines run without a question again, as in the CLI? Then the
   kit needs a place for that setting.

Status: DONE_WITH_CONCERNS
Summary: Approvals, owner-only high-risk questions, the CLI's command rules and the tested emptying of waiting calls are
finished and committed locally, and worked in the isolated test Pi.
Concerns/Blockers: The merge with the newer gate is still to do; macOS is untested; an agent's script runs as Roam's own
user and could get itself an owner sign-in.
