# pi-light-roam

[Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) plugins for the pi-light workflow.

| Path | What |
|---|---|
| [`plugins/models`](plugins/models/README.md) | `locbt.models`: an ordered model list per place, told to the agents |
| [`plugins/cli-sync`](plugins/cli-sync/README.md) | `locbt.cli-sync`: sessions of the pi CLI and Pi Roam in step, both ways. With an extension for the CLI |
| [`plugins/web-search`](plugins/web-search/README.md) | `locbt.web-search`: a web search for agents, beside the kit from 0.16.0 on |
| [`plugins/git-graph`](plugins/git-graph/README.md) | `locbt.git-graph`: the history of a session's repository as a graph beside the chat |
| [`plugins/effort-judge`](plugins/effort-judge/README.md) | `locbt.effort-judge`: a small model sets the thinking level of each subagent |
| [`plugins/session-title`](plugins/session-title/README.md) | `locbt.session-title`: a small model names sessions and keeps their titles current |
| [`plugins/pull-requests`](plugins/pull-requests/README.md) | `locbt.pull-requests`: GitHub pull requests and GitLab merge requests beside the chat, an inbox of them, and a watch that wakes the agent |
| `scripts/test-pi.sh` | A throwaway Pi on `127.0.0.1:8810`, separate from your own Pi |
| `scripts/link-skills.mjs` | Links the pi-light kit's skills into Pi Roam |
| `scripts/mac-install.sh` | Installs the kit on the Mac mini, for root alone. Guide: [docs/mac-install.md](docs/mac-install.md) |

Roam only finds plugins listed under `chord.plugins` in `package.json`; a new folder must be added there.

## Work on it

Needs Linux with Landlock, util-linux 2.40 or newer (`setpriv`) and Node 26.15.1 or newer in `/usr/bin`.

```sh
npm ci
npm run check                            # TypeScript and `pi-roam plugin check`
npm test                                 # real servers and session workers with stand-in models; no sign-in
npm test -- sync web-search              # only the files with one of these in their path
npm run test:page                        # the Settings page; needs Chrome or Chromium, or CHROMIUM_BIN=<its path>

scripts/test-pi.sh start                 # also: stop, status, restart
scripts/test-pi.sh pi login --link       # a single-use owner link, valid 10 minutes
scripts/test-pi.sh pi apply              # load your edits
scripts/test-pi.sh pi plugin list        # any other pi-roam command
```

Tests never use a real model: a scripted one or a small server on this machine answers. `scripts/test/no-network.mjs` is
loaded into the Node processes of a run (tests, servers, session workers, the CLI) and refuses a connection to anywhere
else, so a mistake fails instead of reaching a provider. It is no sandbox: a browser or another program is not held back.
`scripts/test/run.mjs` starts the longest files first and as many at once as the memory has room for; give a container 5 GB
or more for a fast run. Two slow files also run several cases at a time (`AT_ONCE`), each with a server or a small system
of its own.

In tests, load a plugin by its own folder, not by this repository: Pi Roam builds no plugin that uses a built-in plugin's
contract from a repository whose `node_modules` hold the running Pi Roam.

The test Pi keeps everything in `.test-pi/` (ignored by Git) and cannot open your real home folder. To reset it, stop it
and delete that folder.

## Install from GitHub

Pi Roam fetches and updates the kit and these plugins itself: [docs/install-from-github.md](docs/install-from-github.md).
The kit is what protects you. Every plugin here is optional and has a switch of its own.

Pi Roam runs `npm install` in its copy, without the development packages. So that copy holds no Pi Roam in `node_modules`,
and the rule above about them does not matter there.

## Install the kit on the Mac mini, for root alone

The owner's guide is [docs/mac-install.md](docs/mac-install.md). Only the kit is in the device policy, because Pi Roam lets
nobody switch off a plugin from there; these plugins still come from GitHub. For a new version, change the pins at the top
of `scripts/mac-install.sh` (`KIT_TAG`, `KIT_COMMIT`) and run the tests.

They install, update, roll back and remove on a small system of their own, where files really belong to root, without any
right on this machine. That needs `unshare` with user namespaces, npm beside Node, and the history of this repository. The
last ones start Pi Roam with the real kit from `../pi-light-kit`, or from `PI_LIGHT_KIT=<checkout>`, and also let it fetch
both repositories from local copies, as if from GitHub. Without a checkout of the kit they are skipped. Tested together:
kit 0.15.0 and Pi Roam 1.12.0.

## Link the kit's skills

On the Mac mini the install script does this.

```sh
node scripts/link-skills.mjs --kit <kit checkout>            # shows what it would do
node scripts/link-skills.mjs --kit <kit checkout> --apply    # also to update or roll back: name the other checkout
node scripts/link-skills.mjs --remove
```

This makes one link, `~/.config/pi/skills/kit`, to the kit's `skills` folder. It replaces or removes only its own link.
Run it as yourself, not with `sudo`: the kit may belong to root and be read-only.

- It covers sessions that work on this machine only. A session on another machine needs the kit and the link there.
- Keep the checkout where it is; Pi Roam's own `plugin-copies` folders are refused because it deletes old versions.
- When updating, link the new checkout before you delete the old one. A link whose target is gone cannot be recognised as
  the script's own, so it is left alone until you confirm it: `--remove --kit <old kit path>`, then `--apply` again.
- `XDG_CONFIG_HOME` does not move this folder: Pi Roam 1.12 always reads skills from `~/.config/pi/skills`.
- Two skills of one name: Roam lists only one. The script warns about those in the same skills folder, not about
  project skills or `~/.agents/skills`.
