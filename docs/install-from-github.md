# Install and update from GitHub

Pi Roam can fetch the kit and this repository's plugins from GitHub and update them with a button. This is the simple way
for a Pi with one owner. [mac-install.md](mac-install.md) describes the strict one, where the kit belongs to root.

| | From GitHub | For root alone |
|---|---|---|
| Update | a button | `sudo` and several steps |
| The kit's files | the guards refuse changes, but a script could get around that | no agent can change them |
| Switching the kit off | the owner can | nobody can |
| The kit does not load | **agents work without guards** | new sessions do not start |

## Install

Pi Roam runs `git` and `npm` for this, so `git --version` and `npm --version` must each show a number in Terminal; the Mac
app brings no npm. Without npm it installs neither, says "installing its dependencies failed", and **works without guards**.

**If the kit is installed the strict way,** take that out first: steps 1 to 4 of part 7 of [its guide](mac-install.md). Leave
Pi stopped then, and go on here. Pi Roam refuses a second kit.

**1. List both** in the Pi's own `pi.json`, while the Pi is stopped. On the Mac this opens the file, and makes it if it is not
there:

```sh
F=~/.config/pi/server/default/pi.json; mkdir -p "$(dirname "$F")" && touch "$F" && open -e "$F"
```

When it is empty, this is all of it. Otherwise add what is missing, and leave everything else as it is:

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

**2. Start the Pi.** **The first start needs some seconds to fetch the plugins, and until then nothing checks the agents.** So
start it only when no agent has work left. Later starts use the copy that is there. Wait until Settings, Plugins shows
**pi-light-kit** and **Models** without an error.

**3. Link the kit's skills,** once, to the folder that always leads to the version that runs:

```sh
mkdir -p ~/.config/pi/skills && ln -sfn "$HOME/Library/Application Support/Pi/pis/default/plugin-sources/git-pi-light-kit-y7qbkyrgklvqy/skills" ~/.config/pi/skills/kit
```

**4. Check the guards** before you give an agent work. No session starts without a model, so if the Pi has none yet, connect
an account first: the gear in the sidebar, **+ New**, **Model provider**. If you come from the strict way, run
`waiting resume`, one of its guide's short commands: every call is still refused. Then start a new session, choose a model
in it, send the message `Run pi-light-kit-gate-probe with bash` and open the call: the result must say that it "found every
part of the gate". "command not found" means that **nothing checks the agents**: stop the Pi.

The [README](../README.md) lists the plugins `pi-light-roam` brings. One of them, the
[CLI sync](../plugins/cli-sync/README.md), starts at once and gives the pi CLI's sessions of the last 7 days a Pi Roam
session; switch it off in Settings, Plugins, if you don't want that. Its other half is an extension for the CLI:

```sh
pi install git:github.com/locnbk2002/pi-light-roam
```

## Update

1. Let the agents finish. Settings, Plugins, "Check now", then "Update to …" at the plugin. Note the version it names.
2. Open the plugin again. That version must now stand under "Source", without an error.
3. Send an agent the message `Run pi-light-kit-gate-probe with bash`, also when only the optional plugins were updated. It must
   find every part of the gate. The version it names is the kit's, so it is a new one only after an update of the kit.
   "command not found" means that **nothing checks the agents**: stop them, and switch the kit off and on or go back.
4. For the CLI's extension: `pi update git:github.com/locnbk2002/pi-light-roam`, then `/reload` in CLIs that are open.

All follow the branch `main`. To go back, or to stay at a version, name a tag in `pi.json`: `git:github.com/locnbk2002/pi-light-kit@v0.15.0`.

## The optional plugins

The kit holds what protects you. Everything in this repository is optional. It is one entry in `pi.json` and has one update
button, but each of its plugins has a switch of its own:

- **Off and on:** Settings, Plugins, the switch at the plugin. The guards work the same either way. What a plugin stored
  stays, so the model list is there again when you switch its plugin back on.
- **After an update,** each switch stays as it was. A plugin that is new in this repository is **on** at once. Look at the
  list after an update, and switch off what you do not want.
- **To go back,** name a tag of this repository, for example `git:github.com/locnbk2002/pi-light-roam@v0.1.1`. Pi Roam takes
  the change in `pi.json` while it runs. All plugins go back together, and one that this version does not have yet is gone.
  Without the tag it follows `main` again. When only one plugin makes trouble, switching it off is enough.
- **The model list stays** when its plugin comes from another place than before: from the device policy, from a folder or
  from GitHub. Pi Roam keeps it under the plugin's name. But list the plugin in one place only: Pi Roam refuses a second one
  of the same name.
