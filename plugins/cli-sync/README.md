# CLI sync

`locbt.cli-sync` keeps the sessions of the pi CLI and Pi Roam in step on this device, both ways and by itself, so you can
go on in either one. Needs Pi Roam and the pi CLI 1.12.

It has two halves: the Pi Roam plugin, which does the syncing, and an extension for the CLI (`cli/roam-sync.ts`). The
extension makes an **open** CLI load the turns Pi Roam added, and tells Pi Roam when you go back with `/tree`. A CLI
started later reads the file anyway.

## Install

The plugin comes with this repository as a plugin source; see
[docs/install-from-github.md](../../docs/install-from-github.md). It can be switched off by itself in Settings, Plugins. The
extension is installed in the CLI:

```sh
pi install git:github.com/locnbk2002/pi-light-roam
```

Restart CLIs that are already open, or run `/reload` in them.

## What it does

- **From the CLI to Pi Roam:** a CLI session used in the last 7 days gets a Pi Roam session. An older one gets one once
  you use it again. Sessions without an answer and sessions whose folder is gone get none.
- **Main sessions only.** The sessions of pi-light's subagents get none; what a subagent reported stands in its main
  session.
- **Grouped by folder**, as in the CLI: a session goes into the project you have for its folder or for one above it. When
  there is none, the plugin makes one for that folder, Private and named after it. It makes none for a folder in the
  system's place for temporary files: without a project of yours, those sessions go to Global. Move a session, and it
  stays where you put it.
- **A folder in the sidebar shows its 5 newest sessions** and the one you have open. "Show 3 more" below them shows the
  others, "Show less" hides them again; this device remembers it for each folder. Global always shows all of its own.
- **Coming from 0.1.0,** which put sessions without a project into Global: at the first start those move into the
  projects the plugin makes then, also one you had moved to Global yourself. The plugin never moves them into a project
  that was there before, whose people could read them then. Move those, and archived ones, yourself.
- **It is made Private**, also in a shared project, as it holds what your terminal showed, tool results included. People
  with Viewer or Editor there don't see it until you share it. **Admins of the project do**, as they do every Private
  session: don't use this in a project whose Admins may not read your CLI sessions.
- **From Pi Roam to the CLI:** a session that works in a folder on this device gets a CLI session file with its first
  answer. Find it with `pi --resume` in that folder.
- **Turns cross when they are done.** A CLI turn that was broken off crosses after 15 minutes without a change.
- **Names** cross both ways, a new one from Pi Roam within about 30 seconds. When both changed, the CLI's stands.

## When both sides went on

Nothing is overwritten: the plugin only adds lines to a CLI file. Turns of both sides are put one after the other, and
the CLI's own line before that stays reachable in `/tree`. Going back in the CLI (`/tree`) makes Pi Roam's agent go on
from that point too; its transcript still shows what was left, with the branch you went to repeated below.

Don't prompt both at the same moment: both turns are kept, but neither agent knew of the other's while it worked. A
compaction by a CLI that hadn't loaded Pi Roam's turns is shown in Pi Roam, but doesn't change what its agent reads.

## Limits

- Only the main conversation is synced, and only on the device Pi Roam runs on.
- Each side keeps its own model: their provider names differ.
- The CLI's folder is `~/.pi/agent/sessions`; another `PI_CODING_AGENT_DIR` or `--session-dir` is not followed, and
  links in it are skipped.
- Archived Pi Roam sessions are not synced until you restore them. A session removed in Pi Roam, or a CLI file you
  deleted, is not made again.
- Going back with `/tree` needs the extension to be noticed reliably. Without it, Pi Roam sees it only over turns that
  were asked in the CLI, and not after turns of both sides were put together.
- Keep a session open in one CLI at a time: of two that write at once, a turn of one can stay in its CLI file alone.
- When the disk is full, a write can be cut short. The plugin takes the part it wrote off again at once and tries later,
  but a CLI line written in that very instant can be lost.
- If Pi Roam is killed in the instant between making a session for a CLI one and noting it, an empty session stays and a
  second one is made. No turn is lost: remove the empty one.
- The first start reads the CLI sessions of the last 7 days, two at a time.
