# The kit in Pi Roam on the Mac mini

This puts the guards, the skills and the model list into your Pi Roam. They go into folders that belong to the system
(root), so no agent can change or switch them off.

- **You:** only you can do this step, because it needs your password, a sign-in or a look at the app.
- **SSH:** somebody can do this for you over SSH, after your yes.

Open **Terminal** on the Mac for the commands. Those with `sudo` ask for your Mac password; nothing appears while you
type it. When a command says `STOPPED`, read the reason and go no further.

## 1. Before the first installation

1. **SSH.** `pi-light-roam` is copied to the Mac, to `~/code/pi-light-roam`, as a Git bundle. The kit is already there.
2. **SSH.** Look whether everything fits. This changes nothing:

   ```sh
   cd ~/code/pi-light-roam && bash scripts/mac-install.sh check
   ```

   It must end with "Nothing was changed." and show no line with `NO`.
3. **You.** Let your agents finish, then quit the Pi app. Look whether its server is gone too:

   ```sh
   ls "$HOME/Library/Application Support/Pi/pis/default/server.sock"
   ```

   "No such file or directory" means that it is stopped. If the file is there, the server may still run: stop here and
   ask.
4. **You or SSH, while Pi is quit.** Make the backup. Roam 1.12 has no backup button yet, so this copies its data:

   ```sh
   (umask 077; tar -czf ~/pi-backup-$(date +%Y%m%d-%H%M).tgz -C "$HOME/Library/Application Support" Pi) && ls -lh ~/pi-backup-*
   ```

   The file holds your chats and sign-ins, so keep it private. If the vault key is in the macOS Keychain, the backup
   works on this Mac only.

   To go back to it: quit Pi, rename the folder `~/Library/Application Support/Pi`, then run
   `tar -xzf <backup file> -C "$HOME/Library/Application Support"`.

## 2. Install

1. **You.** Pi is still quit. The script says what it will do and asks before it changes anything:

   ```sh
   cd ~/code/pi-light-roam && sudo bash scripts/mac-install.sh install
   ```

2. **You.** Open Pi again and run the probe (part 3). Do not work before it has passed.
3. **You.** Do the settings (part 4).

## 3. The probe: do the guards work?

**You.** Start a **new** session and write: "Run `pi-light-kit-gate-probe` with bash and show me the exact answer."

| Answer | Meaning |
|---|---|
| "pi-light-kit 0.14.0 checks every tool call … found every part of the gate" | Good. The version must be the one you installed |
| The same, but it names missing parts | Not safe. Go back (part 6), or remove the kit after a first installation |
| "command not found" | **Nothing checks this agent.** Stop your agents and quit Pi. See part 8 |
| "every call is refused at the moment" | The guards work, but step 8 of part 5 (`waiting resume`) is still missing |
| The session does not start | The kit is broken. See part 8 |

## 4. Settings, once

All of this is **You**, in Pi. "Global" is the gear in the sidebar.

1. **Terminals off.** Global, **Terminal tools**: switch off every tool. The guards refuse them anyway, so this is a second
   lock. You can still use terminals yourself.
2. **Prompt templates:** nothing to do. Global, **Prompt templates** must show both switches off and "Set by device
   policy". If it does not, stop and ask.
3. **Your own Claude account.** Global, **+ New**, **Model provider**, Anthropic, **Anthropic (Claude Pro/Max)**. Check that the
   browser shows *your* account before you agree. Name it, for example `Claude Loc`, and choose **Make**.
4. **Model list.** Global, **Model list**: add Claude Opus 5.6 of your new account first, then GPT-6.2 Sol. The arrows
   change the order.
5. **Session defaults.** Global, **Session defaults**: choose a real model such as Opus 5.6 or GPT-6.2 Sol. Never choose
   "Chat Latest": OpenAI refuses it with a ChatGPT sign-in.
6. **Remove "Anthropic Team".** First send "Reply with OK" in a new session on your own Claude account. If that works,
   open "Anthropic Team" in Global, then ⋯ and **Delete**. Old sessions that used it need another model afterwards.
7. **Web search.** Ask a session on GPT-6.2 Sol: "Search the web for today's Node.js release." Then ask the same in a
   session on Claude. Both answers must name sources. On Claude, the search runs through your OpenAI account.

Expect a card when an agent runs a script that belongs to a skill. The guards of this version ask each time.

## 5. Update

A new version comes with a new copy of the script, tried on the laptop first. **SSH:** the new kit tag and the new
`pi-light-roam` are copied to the Mac, and `check` is run. If `check` passes, follow this order.

First give Terminal this shortcut. It is needed again in every new Terminal window:

```sh
waiting() { (cd -P ~/.config/pi/skills/kit/.. && ~/.nvm/versions/node/v24.22.1/bin/node hosts/roam/approvals/waiting-calls.mjs "$1" "$HOME/Library/Application Support/Pi/pis/default"); }
```

| | Who | What |
|---|---|---|
| 1 | You or SSH | `waiting refuse`: from now on every call of every agent is refused |
| 2 | You | Stop every agent at work, and its subagents one by one |
| 3 | You or SSH | `waiting withdraw`: must say **CHECKED**. Otherwise it names what is left |
| 4 | You | Quit Pi, check as in part 1 that its server is gone, open it again |
| 5 | You or SSH | `waiting list`: must say **CHECKED** again |
| 6 | You | Quit Pi, make the backup (part 1), then `cd ~/code/pi-light-roam && sudo bash scripts/mac-install.sh update`, then open Pi |
| 7 | You | Ask an agent to run `true`. It must answer that every call is refused at the moment |
| 8 | You or SSH | `waiting resume`, then the probe (part 3) |

The new version counts only after Pi was quit and opened again.

## 6. Go back to the version before

Steps 1 to 5 of part 5, then:

```sh
cd ~/code/pi-light-roam && sudo bash scripts/mac-install.sh rollback
```

Quit Pi, open it, then steps 7 and 8. The script can go back one version. The newer one stays on the disk, unused.

## 7. Remove everything

**Afterwards nothing checks your agents.** Archived sessions that had work can have calls that then run unchecked:
restore them first, and stop and empty them, or never restore them while the kit is gone.

Steps 1 to 5 of part 5, quit Pi, then:

```sh
cd ~/code/pi-light-roam && sudo bash scripts/mac-install.sh remove
```

There is no step 7 or 8. Pi's own data stays as it is.

## 8. Pi does not start, or new sessions do not start

A broken kit stops new sessions on purpose, so that no agent works without guards.

1. **SSH.** `bash scripts/mac-install.sh check` shows what is wrong. The reason is also in `~/Library/Logs/Pi/pis/default`.
2. **You.** Quit Pi. After an update, run `sudo bash scripts/mac-install.sh rollback`. After the first installation, run
   `remove` instead. When it asks for CHECKED, type **BROKEN**.
3. **You.** Open Pi and run the probe. If every call is refused, run `waiting resume`.

**If the script itself stops**, this always gets you out. It takes the policy away and deletes nothing:

```sh
sudo mv "/Library/Application Support/Pi/pi.json" "/Library/Application Support/Pi/pi.json.off"
```

Pi then starts **without guards**. Let no agent work until this is repaired. To undo it, swap the two names.
