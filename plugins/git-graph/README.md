# Git graph

`locbt.git-graph` shows the history of the repository a session works in as a graph: branches, merges, tags, stashes and
commits, with their files and diffs. It is only for looking. Nothing in it changes a repository.

## Use it

Open a session, press **+** beside a pane's tabs and choose **Git graph**. It opens beside the chat. Move or widen its
pane like any other, or zoom it to the whole width (`Cmd+;` or `Ctrl+;`, then `z`). On a phone it is a tab of its own.

| To | Do |
|---|---|
| See a commit | Click it: its whole message and changed files. Click a file for its diff |
| See uncommitted changes | Click the top row. It is there only while something is changed |
| Compare two commits, or one with the uncommitted changes | Open one, **Compare with…**, pick the other. Or Shift-click the other |
| Show only some branches | **All branches**, then tick them |
| Find a commit | The magnifier: part of its message or author, its hash, or the name of a branch or tag |
| Go to HEAD | The pin |
| Copy a hash or a name | The copy button in the commit's details, or beside the current branch |
| Look at another repository or worktree | The list at the top. It shows only where there is more than one |

- With the keyboard, the arrow keys move through the commits, Enter or Space opens the one you are at, and Shift+Enter
  compares it with the open one.
- The list of repositories holds the one the session's folder is in, those right below that folder, and their worktrees.
  It does not search deeper, and stops after 100 repositories, 10,000 entries of the folder or 10 seconds.
- Older commits load while you scroll. **Go to HEAD**, and going to a parent or a commit you found, reads at most 20,000
  older commits at once. You can cancel it, or go again to read on.
- It looks again when an agent's turn ends and every few seconds, but only while you see it. New commits and new edits
  appear by themselves.
- At most 12 lines are drawn apart. A row with more says how many, for example **+3**.
- A merge is compared with its first parent.
- A stash stands right above the commit it was made on.

## Who sees it

People in the session who may see its files there. Each question to the server checks that again.

- With **Use** of the machine: every repository on it, as in Pi Roam's Files.
- With **Read** alone: only a repository that lies in the session's folders with all its history. One that keeps history
  elsewhere is refused, because the graph would show that too: a worktree of a repository outside, one that borrows
  commits from outside (Git's alternates), or one with a link in its Git folder that leads outside. They also see only
  commits the graph has, not one taken back since.

**Whoever sees the graph sees the whole history**, also what was deleted later. When someone loses the right, the graph
goes from their page at the next look, within seconds.

Agents do not get it: they run Git themselves.

## What it runs

Git, on the session's machine, 2.32 or newer. A repository's configuration can name programs, and names and messages can
hold anything, so:

- For each question the server makes a small Git folder of its own, and removes it after the answer. In there are only
  the server's own configuration, the branches as they were at that moment, and the repository's lists of ignored files,
  attributes and sparse folders. Files on disk are read only from there, so Git sees no filter that the repository or
  your own Git configuration names, also not one added in that moment.
- These folders are in `~/.cache/pi-git-graph` on that machine, which only your account can open. It has to be a real
  folder of your account: with a link in its place the graph says so and stops. One that a stopped server left behind
  goes at a later question, once it is ten minutes old. Only a folder with the server's own kind of name and the file it
  puts in there is removed.
- Git is started by its whole path: the first one in `PATH` that is not in the repository or in a folder the session
  works in, also not through a link. With none left, the graph says that Git is not installed.
- Git gets no environment from Pi Roam but the place of your own settings (`HOME`, `XDG_CONFIG_HOME`). Variables such
  as `GIT_DIR` or `GIT_CONFIG_COUNT` do not reach it. Its `PATH` is `/usr/bin:/bin`, so it finds no program of yours or
  the repository's.
- A diff is about one file and the name it had before, never about what a folder of that name holds on the other side. A
  file that moved to a place below its own old name, or up into its folder's place, shows as new in there.
- A link is shown as the path it leads to, never as what is there. When a file, or a folder above it, becomes a link out
  of the repository while its diff is read, the diff is refused.
- Because filters are off, a file kept with one (Git LFS) can show as changed on disk when only its time changed.
- Git runs without hooks, external diffs, text converters, file system monitors, signature checks, pagers and prompts,
  and fetches nothing.
- It takes no lock and does not write the index, so it is never in the way of an agent's Git command.
- The server takes only hashes and names the repository knows. Nothing from the page can become an option of Git.
- Each command has 15 seconds and a limit for what it prints. The page says where something was cut.
- All text of a repository is shown as text. A character you could not see, such as one that turns the writing
  direction, has a sign in its place, for example `⟨U+202E⟩`. Copying gives the original.

What this does not cover:

- Git itself is not locked in. A program that runs under the same account could change the server's Git folder while a
  question is answered, or the `git` that `PATH` leads to. It could change that account's files directly too, so this
  gives it nothing new.
- For people with Read alone, the server checks before and after each answer where the repository and the links in its
  Git folder lead. Not noticed are: a program on the machine that swaps something and swaps it back within one answer, a
  link in place of a single file among the loose objects, and hard links and mounts. Of a submodule whose history is
  outside, the hash of its commit is shown, but nothing else. A repository with more than 50,000 files in the folders it
  checks is refused.
- It needs `/bin/sh`, `/bin/mkdir` and `/bin/chmod` on the machine, so it does not run on Windows, nor on a Linux that
  keeps them elsewhere, such as NixOS. A `git` that is a script and needs more than `/usr/bin` and `/bin` does not work.
- In a linked worktree, a `git` that lies in the main checkout is passed over only when the session works there too.

Limits: 3,000 files in a commit or comparison, 1 MB for one diff, 100 stashes, 100 results in a search, 2,000 branches
to choose from. In a repository with a very long history, `git commit-graph write --reachable` makes the pages load
faster.

## Switch it off

Settings, Plugins, **Git graph**. It needs no other plugin of this repository, and none needs it. It stores nothing.

## Why a plugin of its own

Looked at on 2027-01-01, with Pi Roam 1.12:

- **Pi Roam's own Changes pane** (`pi.vcs`) shows one branch back to its base, at most 200 commits, without other
  branches, tags, stashes or merges. Its server cannot be asked for more, so its data could not be reused.
- **Pi Roam's API** gives the pane beside the chat, the conversation's folder, the connection to its machine and the
  rule for who may see files there. All of that is reused, so the graph behaves like Files and Changes.
- **A finished plugin**: none among the 226 npm packages with the keyword `pi-roam-plugin`, the 336 GitHub repositories
  with that topic, and the community directory's Git category. The nearest, `roman.jj`, draws the graph of Jujutsu
  repositories.
- **A library for the lines** was not needed: `lanes.ts` lays them out in a few dozen lines. All of this plugin was
  written for it.

## Test it

```sh
npm test                                   # Git's output, the lines, and the server with real repositories
npm run test:page                          # the pane, on a desktop and a phone
PI_ROAM_BROWSER_TESTS=1 npm test           # also the whole page, with an agent's turn; needs CHROMIUM_BIN
```
