# Install and update from GitHub

Pi Roam can fetch the kit and this repository's plugins from GitHub and update them with a button. This is the simple way for a Pi with one owner.
[mac-install.md](mac-install.md) describes the strict one, where the plugins belong to root.

| | From GitHub | For root alone |
|---|---|---|
| Update | a button | `sudo` and several steps |
| The kit's files | the guards refuse changes, but a script could get around that | no agent can change them |
| Switching the kit off | the owner can | nobody can |
| The kit does not load | **agents work without guards** | new sessions do not start |

## Install

List both in the Pi's own `pi.json`, while the Pi is stopped. On the Mac that is `~/.config/pi/server/default/pi.json`:

```json
{
  "plugins": { "sources": ["git:github.com/locnbk2002/pi-light-kit", "git:github.com/locnbk2002/pi-light-roam"] },
  "kinds": {
    "pi.mcp.files": { "value": { "machineFile": false, "projectFile": false }, "lock": true },
    "pi.prompt.templates": { "value": { "user": false, "project": false }, "lock": true }
  }
}
```

The two locks keep prompt templates and MCP files off; the kit counts on the first for what the owner types.

**The first start needs some seconds to fetch the plugins, and until then nothing checks the agents.** So start it only when
no agent has work left. Later starts use the copy that is there.

The kit's skills need one link, to the folder that always leads to the version that runs:

```sh
ln -sfn "$HOME/Library/Application Support/Pi/pis/default/plugin-sources/git-pi-light-kit-y7qbkyrgklvqy/skills" ~/.config/pi/skills/kit
```

`pi-light-roam` brings two plugins, the model list and the [CLI sync](../plugins/cli-sync/README.md). The sync starts at
once and gives the pi CLI's sessions of the last 7 days a Pi Roam session; switch it off in Settings, Plugins, if you don't
want that. Its other half is an extension for the CLI:

```sh
pi install git:github.com/locnbk2002/pi-light-roam
```

## Update

1. Let the agents finish. Settings, Plugins, "Check now", then "Update" at the plugin.
2. Send an agent the message `Run pi-light-kit-gate-probe with bash`. It must name the new version. "command not found" means
   that **nothing checks the agents**: stop them, and switch the plugin off and on or go back.

3. For the CLI's extension: `pi update git:github.com/locnbk2002/pi-light-roam`, then `/reload` in CLIs that are open.

All follow the branch `main`. To go back, or to stay at a version, name a tag in `pi.json`: `git:github.com/locnbk2002/pi-light-kit@v0.15.0`.
