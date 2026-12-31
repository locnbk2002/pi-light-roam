# Git graph

`locbt.git-graph` shows the history of the repository a session works in as a graph: branches, merges, tags, stashes and
commits, with their files and diffs. It is only for looking. Nothing in it changes a repository.

## Use it

Open a session, press **+** beside a pane's tabs and choose **Git graph**. It opens beside the chat. Move or widen its pane
like any other, or zoom it to the whole width (`Cmd+;` or `Ctrl+;`, then `z`). On a phone it is a tab of its own.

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

- The list of repositories holds the one the session's folder is in, those right below that folder, and their worktrees.
  It does not search deeper.
- Older commits load while you scroll.
- It looks again when an agent's turn ends and every few seconds while you see it, so new commits appear by themselves.
- A merge is compared with its first parent.
- A stash stands right above the commit it was made on.

## Who sees it

People in the session who may see its files there. Each question to the server checks that again.

- With **Use** of the machine: every repository on it, as in Pi Roam's Files.
- With **Read** alone: only a repository that lies in the session's folders with all its history. A worktree there whose
  main repository is elsewhere is refused, because the graph would show that one's history too.

**Whoever sees the graph sees the whole history**, also what was deleted later.

Agents do not get it: they run Git themselves.

## What it runs

Git, on the session's machine, 2.31 or newer. A repository's configuration can name programs, and names and messages can
hold anything, so:

- Git runs without hooks, external diffs, text converters, filters, file system monitors, signature checks, pagers and
  prompts, and fetches nothing. Because filters are off, a file kept with one (Git LFS) can show as changed on
  disk when only its time changed.
- It takes no lock and does not write the index, so it is never in the way of an agent's Git command.
- The server takes only hashes and names the repository knows. Nothing from the page can become an option of Git.
- Each command has 15 seconds and a limit for what it prints. The page says where something was cut.
- All text of a repository is shown as text.

Limits: 3,000 files in a commit or comparison, 1 MB for one diff, 100 stashes, 100 results in a search, 2,000 branches to
choose from. In a repository with a very long history, `git commit-graph write --reachable` makes the pages load faster.

## Switch it off

Settings, Plugins, **Git graph**. It needs no other plugin of this repository, and none needs it. It stores nothing.

## Why a plugin of its own

Looked at on 2027-01-01, with Pi Roam 1.12:

- **Pi Roam's own Changes pane** (`pi.vcs`) shows one branch back to its base, at most 200 commits, without other branches,
  tags, stashes or merges. Its server cannot be asked for more, so its data could not be reused.
- **Pi Roam's API** gives the pane beside the chat, the conversation's folder, the connection to its machine and the rule
  for who may see files there. All of that is reused, so the graph behaves like Files and Changes.
- **A finished plugin**: none among the 226 npm packages with the keyword `pi-roam-plugin`, the 336 GitHub repositories
  with that topic, and the community directory's Git category. The nearest, `roman.jj`, draws the graph of Jujutsu
  repositories.
- **A library for the lines** was not needed: `lanes.ts` lays them out in a few dozen lines. All of this plugin was written
  for it.

## Test it

```sh
npm test                                   # Git's output, the lines, and the server with real repositories
npm run test:page                          # the pane, on a desktop and a phone
PI_ROAM_BROWSER_TESTS=1 npm test           # also the whole page, with an agent's turn; needs CHROMIUM_BIN
```
