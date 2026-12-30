# "Allow in this session", and guards that start beside a broken package.json

Both parts work and are committed on `feat/roam-session-approvals` (local, not pushed).

## Commits

- `3a66ced` merges the CLI fix.
- `1e26575` starts Pi Roam's guards while a project's `package.json` is broken.
- The commit on top of it, `feat(roam): allow an ordinary call for the whole session, and take it back`.

## Broken package.json

A required guard now starts through a fixed `sh` text that goes to the kit's folder. The folder and the program are its
arguments. The real folder goes along in `PI_KIT_HOOK_CWD`, unchanged. If the kit's folder, the preload or the real
folder is missing, or the real folder is no full path, the call is blocked. The optional guard against large output starts
as before.

## How it is decided what a yes covers

- It is offered only when the kit's own rules alone ask, and without any risk. Whatever the guard scripts ask, and
  whatever concerns plugins, `pi.json` or other tools, is still asked each time.
- **Command:** a digest of all arguments, the machine, and the folder by its name and its real place. If its question
  could not name every place it writes to (more than three), nothing is offered.
- **`write` and `edit`:** the real folder of the target and below. Which folders are never offered is in
  `hosts/roam/guards/session-cover.ts`. `read` is supported too, but today it has no ordinary question.
- **Kinds of reasons:** each must have been in the question. For a command, every place outside the working folder is a
  kind of its own, so a link that is turned asks again.
- **Record:** the server keeps it, made from the person's answer to exactly the card that was shown. A worker can only ask
  "is this call covered?".
- It is looked up after all checks and again directly before the run. Taken back in between, the call does not run; that
  includes the first call.

## The list

It is a view of the session: "+" beside the tabs, then "Allowed in this session". Pi Roam's coding app shows plugin items
in the header only when another app places the session, so a chip there would not be seen. The view works the same on
phone and desktop and needs no layout of its own.

## Tests

- Typecheck passes.
- `pnpm test` ran once in full: 4 sandbox and 294 kit tests passed, and of the Pi Roam tests 606 passed and 1 failed. That
  test replaces a line of source text that had changed. After its repair it passed by itself; the full run was not
  repeated. One test, for a removed session, was added later and passes. The policy test passes.
- All 13 browser tests pass (Brave, desktop and phone).
- Pictures: `.scratch/approvals/shots/session-*.png` (question for a command and for a folder, answered card, list).

## Limits

- Archiving anything in this Pi ends every such yes, not only the archived session's. Pi Roam tells plugins only when the
  last archive was. The card and the README say so.
- A removal of the kit is noticed by Pi Roam's count of plugin applies, and the removal steps in the README end
  everything as well. It is not noticed when Pi Roam is stopped, started without the kit, stopped again and started with
  it, without any apply in between.
- If a person loses the role and gets it back before any call or look at the list, their yes still holds.
- A folder with a `.pi` folder, a dotenv file or a guard settings file directly in it is not offered. Below an offered
  folder such files ask for themselves.
- Pi Roam 1.12 cannot copy a whole session, so that was tested with another session. A subagent was tested as covered.
- Not tested on macOS or in the isolated test Pi.

## Questions

1. Is it acceptable that archiving anything ends all of them? Telling sessions apart would need a watcher on each session.

## Addition: after the review

The branch now contains `feat/roam-approvals` (`b40a710`), and the review's points are fixed. Where this differs from the
text above, this counts.

- **Order right before a run:** plugin code and protected folders, the refuse switch, the session yes, then only this
  machine's folder and file.
- **Which yes:** a call runs by the one answer that allowed it. Taken back, also during the last lookup, it does not run,
  and a second yes that matches does not save it.
- **Folder of a command:** compared by its real place right before the run and after the question, also for "Allow once".
- **Folder rules:** they count at every use, for each folder from the file up to the allowed one, and when the answer
  arrives. A yes counts again once the secret or settings file is gone.
- **At most 100** per session. After that the card offers only "Allow once" and says why.
- **The list** looks again when it opens, on focus and when an entry comes or goes.
- **The card** has two sentences and "More"; the buttons stand in one row at 390 px.
- **A question lasts a day**, not a week, because a waiting call keeps its session's worker running.
- **Operands:** known text that `xargs` or `parallel` turns into operands counts as part of the command. For unknown
  text see the last line.
- **`pi.json`:** allowed changes of one file run one after another within a session, so the second is refused as changed.
- **Sweep:** a question that cannot be read no longer stops the others.

Limits: two sessions that change the same `pi.json` in the same instant are told apart only by the look right before the
change. Between the last look and the start, a take-back or a turned link is not seen. Not tested on macOS or in the isolated test Pi.

Tests at `HEAD`: `pnpm test` passes (4 sandbox, 294 kit, 639 Pi Roam, 1 policy); all 14 browser tests pass. New pictures:
`session-question-more-*`, `session-full-phone`; the other `session-*` ones are renewed.

Later simplified: names given to `xargs` or `parallel` are only judged as operands, however they are placed; unknown ones ask the command's own question, so `rg -l x | xargs sed -i …` is ordinary and can be allowed for the session (`pnpm test` passes, 641 Pi Roam tests).
