# Pull requests

`locbt.pull-requests` shows GitHub pull requests and GitLab merge requests in Pi Roam, and lets a person act on them. It
uses the sign-ins of `gh` and `glab` on the session's machine, so github.com, GitHub Enterprise, gitlab.com and GitLabs of
one's own all work, with no app to register and no address for webhooks.

## Use it

Sign in on the machine once, for each host: `gh auth login`, `glab auth login`. Push the branch as usual.

- **In a session:** the chip below the message field shows the pull request of the branch and the one thing to know about
  it. A press opens the pane, also in the "+" menu as *Pull request*: checks, review threads, comments, and whether it can be
  merged. Without one, the pane has a form to create it. It pushes nothing.
- **Several repositories:** the session's folder may hold them instead of being one. The pane finds repositories and
  worktrees down to four folders below it (two below the home folder) and follows the one worked in last. Pick another one in
  its list, and it stays there.
- **Requests:** the pane's second tab lists the repository's pull requests, whatever branch is checked out: open ones, those that
  wait for your review, yours in any state, and merged ones. One opens in the pane.
- **Pipelines:** the third tab lists GitHub workflow runs or GitLab pipelines of the branch, of the default branch or of all. A
  run opens its jobs, a job the end of its log. What failed can run again, and what runs can be stopped; both ask first. A
  check of a pull request opens its log too.
- **Changed files:** a pull request's second view. Press a line's number to comment on it. Comments wait in the page until you
  send them as one review, with a text and a verdict: comment, approve or, on GitHub, ask for changes. Reloading the page loses
  a review that was not sent.
- **Act:** comment, reply, resolve, approve, merge. Approving and merging ask first and are for the commit you see: when
  there is a newer one, the host refuses a merge.
- **Ask the agent to fix it:** sends a failed check or a thread to the session's agent, as a message of yours. What others
  wrote is in it as a quotation.
- **Wake the agent on new comments and failed checks:** a switch for each pull request and session. See below.
- **Inbox:** the tile *Pull requests* on Home lists your open ones and those that wait for your review, for every account on
  This device. Only for the owner.

With several `gh` accounts on a host, the one with the most rights in the repository is used. The pane shows which, and lets
you pick another one.

## The watch

It looks every minute, and wakes the agent for

- new comments of people with a right in the repository, and of apps. Not your own, nor those of strangers, who may write in
  a public repository;
- failed checks, once none runs any more.

The agent is told only how much is new and for which pull request, and reads the rest itself with `gh` or `glab`. The chat
shows people who commented and which checks failed. Everybody who can read the session sees that, also without the right to
use the machine.

A watch ends when the pull request is merged or closed, and when the person who turned it on may no longer use the machine or
write to the agent. After 20 messages it stops until somebody turns it on again, so an agent whose fixes keep failing does not
go on for ever.

## Who may do what

A person in the session with **Use** of the machine: they could run `gh` there in a terminal. Each call checks that again.
Everything happens as the account of the machine, also for a guest: on the host it looks as if its owner did it. Agents get no
tool from this plugin.

The plugin stores which pull requests are watched, what of them was told (ids) and which account you picked. No token reaches
the server, the page or an agent: `gh` and `glab` read their own. What hosts send is shown as text.

## Limits

- Programs must be installed on the machine and not in the folder a session works in, nor elsewhere in its repository.
- The newest 100 threads and comments of a GitHub pull request, 50 in a thread, and 100 checks, and 2,000 threads with comments and 2,000 jobs of a
  GitLab one. The pane says when there is more.
- The newest 50 pull requests and 30 runs of a list, the last 256 KB of a log, 500 changed files on GitHub, and no changes of a
  file above 200,000 characters or after 3 million in all.
- GitHub has a job's log only once the job ended, and stops only a whole run. Manual jobs of GitLab start on its own page.
- GitLab takes a review's comments one by one. If it stops on the way, the pane keeps what was not sent and says so. When a
  host gave no answer, nothing is sent again until you say whether that part arrived.
- GitLab approves only if the host's own rules offer it. `rebase` is the host's setting there, not a choice here.
- Proxy settings of the machine pass through the server, also a password in them.
- No webhooks: news takes up to a minute.

## Work on it

| File | What |
|---|---|
| `contract.ts` | what the page may ask, and what it gets |
| `server.ts` | who may ask, which account, and how the branch is found |
| `run.ts`, `accounts.ts`, `repository.ts` | the programs, their sign-ins, and the repository |
| `github.ts`, `gitlab.ts` | one adapter for each kind of host (`host.ts`) |
| `watch.ts`, `news.ts`, `store.ts` | the watch, what is news, and what is kept |
| `log.ts`, `patch.ts` | a log as text, and a file's changes as numbered lines; tested in `test/` |
| `web.tsx` | the page's parts: `pane.tsx` with its tabs (`create.tsx`, `requests.tsx`, `pipelines.tsx`), `request.tsx`, `files.tsx`, `log-view.tsx`, `chip.tsx`, `inbox.tsx` |
