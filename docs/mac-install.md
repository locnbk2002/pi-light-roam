# The kit in Pi Roam on the Mac mini

This puts the kit, with the guards and the skills, into your Pi Roam. It goes into a folder that belongs to the system
(root), so no agent can change it and nobody can switch it off. The optional plugins, such as the model list, are not part
of it: Pi fetches them from GitHub, and each has a switch.

- **You:** only you can do this step, because it needs your password, a sign-in or a look at the app.
- **SSH:** somebody can do this for you over SSH, after your yes.

Open **Terminal** on the Mac for the commands. Those with `sudo` ask for your Mac password; nothing appears while you
type it. When a command says `STOPPED`, read the reason and go no further.

**Paste this first in every new Terminal window.** It gives you two short commands that use the app's own programs. If
Pi Roam is not in Applications, stop and ask.

```sh
R="/Applications/Pi Roam.app/Contents/Resources/runtime"
pi_roam() { "$R/node/bin/node" "$R/pi-roam/node_modules/@earendil-works/pi-roam/dist/pi-roam.js" "$@"; }
waiting() { (cd -P ~/.config/pi/skills/kit/.. && "$R/node/bin/node" hosts/roam/approvals/waiting-calls.mjs "$1" "$HOME/Library/Application Support/Pi/pis/default"); }
```

## Two steps used everywhere below

### Stop Pi

1. **You.** Quit the Pi Roam app. When it asks about the Pis, answer **Stop**.
2. **You or SSH.** Run `pi_roam list`. The line `default` must say **stopped**. If it says anything else, go no further.

Do not open the app again until the text says so.

### Back up

**You or SSH, only while Pi is stopped.** Roam 1.12 has no backup button yet, so this copies its data and then reads the
copy to the end:

```sh
DIR=$(mktemp -d ~/pi-backup-$(date +%Y%m%d-%H%M)-XXXXXX) && BACKUP="$DIR/pi.tgz" &&
  { head -n 1 "/Library/Application Support/Pi/pi.json" 2>/dev/null || echo "no kit installed"; } >"$DIR/version.txt" &&
  tar -czf "$BACKUP" -C "$HOME/Library/Application Support" Pi &&
  gzip -t "$BACKUP" && tar -tzf "$BACKUP" >/dev/null && echo "BACKUP IS GOOD: $BACKUP"
```

Go on only if the last line says **BACKUP IS GOOD**. Note the name behind it. Only your account can open the folder. Keep it
private: it holds your chats and sign-ins. If the vault key is in the macOS Keychain, the backup works on this Mac only.

### Restore a backup, only if needed

**You, only while Pi is stopped.** Data goes back only together with the version that wrote it. Pi Roam changes stored data
for a newer version, and an older one then refuses to read it. `version.txt` beside the backup names the kit it belongs
to: bring that version back first (part 6), unless `check` shows that it is installed already. Then put the name of your backup into the first line:

```sh
BACKUP="$HOME/pi-backup-NAME/pi.tgz"
cat "$(dirname "$BACKUP")/version.txt"
gzip -t "$BACKUP" && tar -tzf "$BACKUP" >/dev/null && ASIDE=$(mktemp -d ~/pi-data-aside-XXXXXX) &&
  echo "The data from before goes to $ASIDE" &&
  mv "$HOME/Library/Application Support/Pi" "$ASIDE/" &&
  tar -xzf "$BACKUP" -C "$HOME/Library/Application Support" && echo "RESTORED. The data from before is in $ASIDE"
```

It must end with **RESTORED**. Everything since the backup is then missing in Pi, and is kept in the folder it names. If it
does not end so, leave Pi stopped. Your data is in the folder `Pi` inside the one it named: move it back to
`~/Library/Application Support`, after moving away an unfinished `Pi` there.

## 1. Before the first installation

1. **SSH.** `pi-light-roam` is copied to the Mac, to `~/code/pi-light-roam`, as a Git bundle. The kit is already there.
2. **SSH.** Look whether everything fits. This changes nothing, must end with "Nothing was changed." and show no `NO`:

   ```sh
   cd ~/code/pi-light-roam && bash scripts/mac-install.sh check
   ```

3. **You.** If Pi has the kit from GitHub until now, open **pi-light-kit** in Settings, **Plugins**. When "Added here" or
   "also added here" stands under **Source**, stop and ask: the script cannot see such a source.
4. **You.** Let your agents finish. Then **stop Pi** and **back up**, as above. Skip this if Pi was never opened on this Mac.
5. **You or SSH.** Pi is stopped. Name the optional plugins in Pi's own file. This opens it, and makes it if it is not there:

   ```sh
   F=~/.config/pi/server/default/pi.json; mkdir -p "$(dirname "$F")" && touch "$F" && open -e "$F"
   ```

   When it is empty, this is all of it:

   ```json
   { "plugins": { "sources": ["git:github.com/locnbk2002/pi-light-roam"] } }
   ```

   Otherwise add that entry to the list `sources`, if it is not there yet, and take the one with `pi-light-kit` out.
   Leave everything else as it is. Pi fetches the plugins when it opens, and all of them are on at once. This needs `git` and
   `npm` on the Mac: `git --version` and `npm --version` must each show a number. What the plugins are, and how to switch
   single ones off, update them and go back, is in [install-from-github.md](install-from-github.md); none of it needs `sudo`.

## 2. Install

1. **You.** Pi is still stopped. The script says what it will do and asks before it changes anything:

   ```sh
   cd ~/code/pi-light-roam && sudo bash scripts/mac-install.sh install
   ```

2. **You.** Open Pi and connect **your own Claude account**, because no session starts without a model. "Global" is the gear in
   the sidebar: there **+ New**, **Model provider**, Anthropic, **Anthropic (Claude Pro/Max)**. Check that the browser shows
   *your* account before you agree. Name it, for example `Claude Loc`, and choose **Make**.
3. **You.** Run the probe (part 3), with a model of this account. Do no other work before it has passed.
4. **You.** Wait until Settings, **Plugins** shows **Models** without an error. Then do the settings (part 4).

## 3. The probe: do the guards work?

**You.** This is a chat message in the Pi Roam app, not a Terminal command: Terminal only says "command not found". Start a
**new** session, choose a model in it, and write: "Run `pi-light-kit-gate-probe` with bash." Then open the `bash` call in the
chat and read the result **there**. What the agent writes about it does not count, because an agent can be wrong. If there is
no such call, ask again.

| Result of the call | Meaning |
|---|---|
| "pi-light-kit 0.15.0 checks every tool call … found every part of the gate" | Good. The version must be the one you installed |
| The same, but it names missing parts | Not safe. Stop Pi, then part 8 |
| "command not found" | **Nothing checks this agent.** Stop Pi, then part 8 |
| "every call is refused at the moment" | The guards work, but `waiting resume` from part 5 is still missing |
| The session does not start, although a model is chosen | The kit is broken. Stop Pi, then part 8 |

## 4. Settings, once

All of this is **You**, in Pi. "Global" is the gear in the sidebar.

1. **Terminals off.** Global, **Terminal tools**: switch off every tool. The guards refuse them anyway, so this is a second
   lock. You can still use terminals yourself.
2. **Prompt templates:** nothing to do. Global, **Prompt templates** must show both switches off and "Set by device
   policy". If it does not, stop and ask.
3. **Model list.** Global, **Model list**: add Claude Opus 5.6 of your new account first, then GPT-6.2 Sol. The arrows
   change the order.
4. **Session defaults.** Global, **Session defaults**: choose a real model such as Opus 5.6 or GPT-6.2 Sol. Never choose
   "Chat Latest": OpenAI refuses it with a ChatGPT sign-in.
5. **Remove "Anthropic Team".** First send "Reply with OK" in a new session on your own Claude account. If that works,
   open "Anthropic Team" in Global, then ⋯ and **Delete**. Old sessions that used it need another model afterwards.
6. **Web search.** Ask a session on GPT-6.2 Sol: "Search the web for today's Node.js release." Then ask the same in a
   session on Claude. Both answers must name sources. On Claude, the search runs through your OpenAI account.

7. **Skill scripts.** Ask a session: "Run `node ~/.config/pi/skills/kit/docs-seeker/scripts/detect-topic.js "How does DNS
   work?"` with bash." It must run **without a card** and show `isTopicSpecific`. A card is not dangerous, but tell us: this
   was tried on Linux only.

## 5. Update

A new version comes with a new copy of the script, tried on the laptop first. **SSH:** the new kit tag and the new
`pi-light-roam` are copied to the Mac, and `check` is run. If it shows no `NO`, follow this order:

| | Who | What |
|---|---|---|
| 1 | You or SSH | `waiting refuse`: from now on every call of every agent is refused |
| 2 | You | Stop every agent at work, and its subagents one by one |
| 3 | You or SSH | `waiting withdraw`: must say **CHECKED**. Otherwise it names what is left |
| 4 | You | **Stop Pi** (above), then open it again |
| 5 | You or SSH | `waiting list`: must say **CHECKED** again |
| 6 | You | **Stop Pi**, **back up**, then `cd ~/code/pi-light-roam && sudo bash scripts/mac-install.sh update` |
| 7 | You | Open Pi. In a new session, ask for the command `true` with bash. The **result of the call** must say that every call is refused at the moment |
| 8 | You or SSH | `waiting resume`, then the probe (part 3) with the new version number |

**When the model list was still installed together with the kit** (the version `check` shows has `-models-` in its name),
`update` takes it out. So after step 6, before you open Pi, do step 5 of part 1. Your list is there again when Pi has
fetched the plugins.

**If the script was interrupted** (install, update, rollback or remove), leave Pi stopped and run `check`. When it speaks of
another run, it also names the command that clears this. Then compare the installed version it shows:

- It is the one you wanted, and there is no `NO`: the work was finished. Do not run the command again.
- Anything else: run the same command again.

After an interrupted `remove`, always run `remove` again until it says "Done" or "nothing is installed".

## 6. Go back to the version before

**First look at the version before it**, which `check` shows. When it has `-models-` in its name, it brings the model list
itself, and Pi does not start with two of them. So take the other one out while Pi still runs:

1. **You or SSH.** Take the entry with `pi-light-roam` out of the file from step 5 of part 1, and save it.
2. **You.** In Settings, **Plugins**, **Models** must now be gone. If it is still there, it was also added on that page: open
   it and choose **Remove** under **Source**. The script cannot see this. Go on only when **Models** is gone.

Then do steps 1 to 5 of part 5, **stop Pi**, **back up**, and:

```sh
cd ~/code/pi-light-roam && sudo bash scripts/mac-install.sh rollback
```

Open Pi and do steps 7 and 8. The probe must name the older version. The script can go back one version. The newer one
stays on the disk, unused.

If sessions now fail with "the store has version …, newer than the code's …", the update had changed stored data. **Stop
Pi** and restore the backup from just before the update.

## 7. Remove everything

**Afterwards nothing checks your agents.** So nothing may be left that could go on by itself:

1. Do step 1 of part 5, `waiting refuse`. It comes first, because a restored session goes on with its work at once.
2. Restore every archived session that had work. One you do not restore and empty now must **never** be restored while the
   kit is gone.
3. Do steps 2 and 3 of part 5. In every session, also **delete the messages that are still queued**.
4. Do steps 4 and 5 of part 5, **stop Pi** and **back up**. Then:

   ```sh
   cd ~/code/pi-light-roam && sudo bash scripts/mac-install.sh remove
   ```

5. Open Pi. Your data stays as it is. **If you change over to the kit from GitHub, do not open it yet:** go on with
   [install-from-github.md](install-from-github.md).

## 8. Pi does not start, new sessions do not start, or the probe fails

A broken kit stops new sessions on purpose, so that no agent works without guards. **Stop Pi** first and leave it stopped.
**SSH:** `bash scripts/mac-install.sh check` shows what is wrong. More is in `~/Library/Logs/Pi/pis/default`.

### After an update: go back

1. **You.** **Back up**, then run `sudo bash scripts/mac-install.sh rollback`. When it asks for CHECKED, type **BROKEN**.
   When the version before has `-models-` in its name, look at part 6 first. If Pi cannot open for its step 2, do only its
   step 1.
2. **You.** Open Pi. If it does not start and says that `locbt.models` "is also claimed", run the script with `update`, type
   **BROKEN**, and ask for help. If calls are refused, run `waiting resume`.
3. **You.** Run the probe. It must pass and name the older version. For "newer than the code's", see part 6.

### Taking the kit out: this repairs nothing

This only switches the guards off. **Pi goes on with waiting work by itself as soon as it opens**, and then nothing checks it.

- **Directly after the first installation, when no agent has worked with the kit yet:** taking it out is the same as before
  the installation. Run `sudo bash scripts/mac-install.sh remove`, type **BROKEN**, and open Pi.
- **Once agents have worked with the kit:** leave Pi stopped until a working version is installed. Ask for help.

If the script itself stops, this takes only the policy away, by hand. It deletes nothing, keeps every earlier saved policy,
and the same warning holds:

```sh
SAVED=$(sudo mktemp -d "/Library/Application Support/Pi/saved-policy-XXXXXX") &&
  sudo mv "/Library/Application Support/Pi/pi.json" "$SAVED/" && echo "SAVED in $SAVED"
```

To put it back, while Pi is stopped, move `pi.json` from the folder it named back to `/Library/Application Support/Pi`.
