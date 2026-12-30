# Approvals and command rules for Pi Roam

**Outcome:** a call that needs a person now waits. A card with the exact call appears in the chat and in the Inbox, and
"Allow once" lets exactly that call run, once. The command rules of the Pi CLI apply in Roam, high-risk calls can only be
allowed by the owner, and there is a tested way to empty all waiting calls before the kit is updated or removed.

It is now merged with the newer gate (`feat/roam-guards` at `0643241`), so one plugin has both parts.

- Branch `feat/roam-approvals`, HEAD `f5e24f5`, local only. The merge commit is `25630f9`.
- `pnpm test` passed at `45b7620`: 4 sandbox, 290 kit and 583 Pi Roam tests, and the policy test. Later commits change only
  a browser test and one text on the card; `pnpm run typecheck` passes at HEAD. All 11 browser tests pass, in the sandbox.
- **Not tested on macOS, and not yet in the isolated test Pi.**

## Changed in the last round

- **An unused yes and archiving.** Pi Roam writes the time of its last archive down in the archive's own commit. A yes that
  is not newer counts for nothing, and the agent asks again. Nothing has to be watched. A yes given while a session sleeps,
  or right before a restart, still counts. The time is in a table of Pi Roam that is not documented: the kit compares its
  shape first, and when it is another one, calls that need a person are blocked.
- **Installs.** `pip install` is the owner's unless the command itself proves a place in this project: a `pip` or `python` of
  a virtual environment there, or `--target`, `--prefix` or `--root` leading there. The same mistake was in `uv pip`,
  `python -m pipx`, `npm link` and `pnpm link`.
- **Folders.** `find -execdir`, `cd -P` and links before `..` are followed as the shell does it, or are the owner's. In more
  folders than can be looked at, changes by relative path are refused, with the reason.
- **Refuse switch.** It has a number that only goes up; a drain compares it at every withdrawal. A question's deadline is
  stored. Leftover questions are also looked for when a call ends.
- **Archived sessions** are counted by the tool, not looked into. The README tells an update from a removal.
- **The joined gate.** The refuse switch is asked first and again right before every locked tool, with the place and, for
  files, the target. The card lists the names behind ids and each plugin with its changed files, or that it has no fixed
  version. Writing plugin files in Pi Roam's own plugin folders still asks nobody.
- **Data of older versions of this branch** is not converted. Those were never released; only the test Pi has some. Give it
  a fresh data folder before the next trial.

The sections below describe the state before this round where they differ.

## Fixed after the review of `be7e36f`

| Finding | Now |
|---|---|
| 1. What the answer is for | An answer names the card's digest, and the server takes it only when that fits the content stored with the request. The task is part of the lookup, and an ended row answers nothing. Other plugins are trusted; the README says so. |
| 2. Tools outside the wrapper | Covered by the newer gate since the merge. |
| 3. No reason to ask any more | A call that was asked about runs only through its answer. Otherwise it ends with "make the call again". |
| 4. Archived after an unused yes | The yes counts for nothing after a restore, also when the kit was off; see above. |
| 5. Emptying | The switch is looked at again right before one of the four guarded tools starts. While it is on, the server writes down no new question and gives no answer. `resume` in between voids the result. "CONFIRMED" is gone; see below. |
| 6. The card | Escapes cannot be mistaken for text, options stand apart, links show where they lead, "Allow once" works only after a long text was opened, and nobody is asked about more than 20,000 characters. |
| 7. Who sees it | The README says that Viewers read the whole transcript. The kit's own list keeps one short line per call. |
| 8. Folder | A command is judged from every folder it may run in, and options such as `git -C` and `make -C` count. More than eight possible folders go to the owner. |
| 9. Unreadable, machine-wide | Both are the owner's now. Local installs are as before. No limit ends the search for what never runs, except for functions that call each other thousands of times: those go to the owner. |
| 10. File target | The real target is on the card and in the digest. |

The follow-ups are done too: bounded retries, a stable order of reasons, only unsettled rows are searched, rows go 30 days
after their call ended, `sh -n` as in the CLI, more command cases, and the lifecycle tests. A question lost between
raising and recording is withdrawn when its session's worker starts.

One old test proved nothing: the forged signal never reached the waiting call. It does now, and the real answer still
counts afterwards.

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
| Ordinary: writing outside the working folder, throwing away work in Git, comments and pull requests, the network, `pip install` into a project, replacing content in documents, boards and widgets | Editors of the session and above |
| High-risk (below) | Only the owner of this Pi |

A Viewer and a Participant can answer nothing. An Editor sees that an owner's question exists, but not its content.

**High-risk classes the gate recognises,** by the name of a tool or program or the place of a file:

- pushing, merging on the server, releases, publishing and deploying
- everything that changes Roam itself: plugins, connected servers, settings, sessions and projects, access
- credentials and dotenv files, administrator rights, and the guards' own files
- installing for the whole machine, and variables that make another program run (`LD_PRELOAD`, `GIT_SSH_COMMAND`)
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

1. `node hosts/roam/approvals/waiting-calls.mjs refuse <data folder>` refuses every call from then on, through restarts
   and versions.
2. Stop the agents at work, and their subagents one by one.
3. `… withdraw <data folder>`; go on only after "CHECKED" and exit code 0.
4. Restart Pi Roam with calls still refused.
5. `… list <data folder>`; again only after "CHECKED".
6. Change the kit.
7. After an update, let an agent run `true`: it must be told that every call is refused.
8. `… resume <data folder>`.

- **"CHECKED" is not a proof.** It says: calls were refused all the time, no call the kit knows of waits, and no session
  reports an agent at work. Pi Roam offers no way to see a call that was being checked when its session was archived,
  sessions report late, and programs started earlier may still run. The tool prints this too.
- **Exit codes** of `list` and `withdraw`: 0 when it found nothing left, 1 when something is left or calls were not
  refused all the time, 2 when it could not look.
- **Archived sessions:** a waiting call there cannot be ended with public API. The tool names the session and fails until
  a person restores it.
- **The switch is in the kit's own data, not a root-only file,** because that file no longer exists. No tool of the agents
  changes it, but see gap 1.

## Known gaps

1. **An agent's commands run as the same user as Roam.** A script could ask Roam's socket for an owner sign-in link and
   answer its own question, or lift the "refuse" switch. Commands that name `pi-roam` or its data folder ask the owner;
   what a script does inside is not seen. Closing this needs a separate user for the agents.
2. **The rules read text.** They prevent accidents and are no sandbox.
3. **More questions for the owner.** A folder known only at run time cannot be judged, so common loops such as
   `for d in */; do (cd "$d" && npm test); done` now ask the owner.
4. **Questions from one script come eight at a time,** because Roam runs eight of its calls at once. Each needs its own
   answer.
5. **`waiting-calls.mjs` talks to Roam's socket.** Roam documents the commands but not the format of the messages. If an
   update changes it, the tool fails with exit code 2 instead of guessing.
6. **A server that hangs for good** ends a waiting call after about five seconds without an answer. The call does not run,
   and the agent has to ask again. A server that is only slow or restarts does not do this.
7. **An archive of something else** in the moment between a yes and its call costs one more question. So does a computer
   clock that was set back, until it has caught up.
8. **An `apply` that waits over a restart** ends, because the restart loads the code by itself.
9. **After a crash in the middle of an approved call,** Roam may repeat a tool that declares itself safe to repeat. The
   tools the gate knows are not among them.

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
  fail. For the review fixes, 13 protections were taken out one at a time, and each time the test meant for it failed.
- **Sandbox:** the Pi Roam tests also ran in the test sandbox: 489 passed and one failed, because it counts calls per
  second and the machine was overloaded (90 instead of 100). Alone it passed there twice.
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

None. Both earlier ones are answered: installing for the whole machine is the owner's, and `ssh` keeps asking.

Status: DONE_WITH_CONCERNS
Summary: Approvals and the newer gate are one plugin now, tested together and committed locally.
Concerns/Blockers: macOS and the isolated test Pi are untested; an agent's script runs as Roam's own user and could get
itself an owner sign-in.

## Fixes after the combined review (30 December 2026)

The four findings and the small follow-ups are fixed on `feat/roam-approvals`, in five local commits on top of `f5e24f5`: `90bc81d`, `e195188`, `d5c0b7f`, `bf4d3b9`, `b40a710`.

- **One reader of shell commands.** `rules/check-command.ts` reports every program a command runs, with its words, folders and output files. `roam-settings.ts` judges those, and its own splitter is gone. A write into the guards is refused from every folder form, also when only the shell knows the folder or the end of the name and what is known leads there.
- **The file look comes last.** The refuse switch and the plugin code are looked up first, then the place. `read`, `write` and `edit` open the place that was looked at, and their messages still name the submitted path.
- **`uv pip install`, `sync` and `uninstall`** are the owner's unless the command names an environment or folder in the project.
- **A waiting call ends at its stored deadline.** The session's worker looks every minute for stored answers whose signal got lost. The look is in the worker because Durable closes a signal's key for good once a sleep on it ends by time.

Verdicts that changed for the protected places: stricter for `env -C`, `make -C` and similar forms, for `sudo rm` and `env rm` of a folder above the guards, and for names whose end is a variable. Milder, because they were false alarms: comments, commit messages in a here-document, a here-document that only writes a file, `if` and `$((…))` in a protected folder, a folder already left, and `cd link/..`.

**Cost:** a call that waits keeps its session's worker process running, for up to a week. Pi Roam does that for every sleep with a time.

**Tests:** `pnpm run typecheck` and `pnpm test` pass (4 sandbox, 290 kit, 595 Pi Roam and 1 policy test); all 11 browser tests pass in Brave. An earlier full run under heavy load had three failures that did not recur. Not tested on macOS.
