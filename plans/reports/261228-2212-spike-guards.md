# Spikes: guard helper, gate, approval wake

**Outcome:** the kit's guard scripts can be reused unchanged, and one hook does cover `bash` everywhere. Two things must
change in phase 3. The gate has to cover more than four tools, and the guard plugin has to be installed as a
**device-policy source**. Installed the normal way, it fails open: when its worker code is broken, new sessions run
without any gate, and an agent can switch it off itself.

| Question | Answer | What it means |
|---|---|---|
| Can the unchanged scripts run through `MachineProcesses` and give the CLI's answers? | **YES** | 31 cases, 4 ways of running them, 0 differences |
| Is the added time acceptable? | **YES**, no worse than today | About 0.5 s per `bash` call, like the CLI on the same busy laptop; 0.13 s with processes started ahead |
| Does a missing, crashed, hanging or garbage helper block the call? | **YES**, except in-process | 18 of 18 faults blocked; running the scripts inside the helper let a broken guard through |
| Does one hook see and block `bash` directly, from a script and in a subagent? | **YES** | All four combinations tried |
| Is a gate on `read`, `write`, `edit`, `bash` enough? | **NO** | Terminals, `mcp.json`, plugin tools and later hooks get past it |
| Does a parked call survive a restart? | **YES** | Also when the session's worker had stopped |
| Is it checked again when it wakes? | **PARTLY** | The gate runs again, but Roam's recipe misses a moved folder |
| Is a parked call safe when the plugin is disabled or removed? | **NO** | It runs with no answer |
| Is it safe when the plugin is updated? | **PARTLY** | A good update keeps it parked; a broken one releases it at the next worker start |
| Do "no", decline and Stop prevent the run? | **YES** | Also after a late "yes" and a restart |

Everything below was run against Roam 1.12.0 with `testServer`, real session workers and the scripted model, unless
marked "read only". Code is in `.scratch/guards/`; `./run.sh <test>` repeats a test and `out/` holds the results.

## 1. Guard helper

**Comparison** (`test/compare.test.ts`, `out/compare-*.txt`). The CLI side is the kit's real bridge
(`createAgentKitHookBridge` in `index.ts`) on a stand-in `pi` object, not a full CLI session. Kit commit `27b46a4`.
Verdict, block text, warning and rewritten arguments matched for allow, block, warn, `APPROVED:` rewrite, repeat counting
and a 1 MB write.

**Added time for one `bash` call, four guards** (`out/timing.txt`, 60 calls each, first call left out for the Roam rows).
The laptop was busy (load 6 to 12 on 8 threads), so compare the rows with each other rather than reading them as absolute.

| Way | Median | p95 | Kept in memory per session and folder |
|---|---|---|---|
| CLI today | 560 ms | 770 ms | - |
| One process per guard and call | 491 ms | 818 ms | nothing |
| Long-lived helper that starts a process per guard | 452 ms | 726 ms | about 30 MB |
| Long-lived helper with one process per guard started ahead | 128 ms | 245 ms | about 105 MB |
| Long-lived helper running the scripts inside itself | 11 ms | 23 ms | about 42 MB |

- A long-lived helper alone saves almost nothing: starting Node is the cost. A `write` runs one guard, so about a quarter.
- **Recommendation:** start with one process per guard, as the CLI does. Move to processes started ahead if the delay
  annoys; mind the memory on the Mac mini. Those processes read their settings before the call arrives, so a changed
  kit setting takes effect one call late (read only).
- **Do not run the scripts inside the helper.** They fail open by design and rely on `security-sentinel.cjs` in their own
  process. With one guard's library broken, that call ran (`out/failures.txt`, "known hole").

**Failures** (`test/failures.test.ts`, `out/failures.txt`). Blocked in every case: script, helper, Node or scripts folder
missing; exit 1; throw; kill; hang; garbage with exit 0; endless output; answer with another call's ID; answer without a
verdict; one guard's library broken. The next healthy call worked again. My gate blocks for all four guards, while the plan
lets context-firewall allow.

**What the adapter must translate or add:**

| Topic | CLI | Roam | If missed |
|---|---|---|---|
| Tool names | Bridge sends `Bash`, `Read`, `Write`, `Edit` | Tools are `bash`, `read`, `write`, `edit` | `rm -rf ~` sent as `bash` is **allowed** silently (`out/raw-scripts.txt`) |
| Arguments | `path`, `offset`, `limit`, `content`, `edits`, `command`, `timeout` | Same names (schemas compared) | - |
| Broken destructive guard | Runs without the sentinel and allows | Needs the sentinel for this guard too | Exit 0 instead of 70 |
| Unreadable JSON | Scripts allow it, even with the sentinel | Adapter must validate first | Allowed |
| Environment | Bridge builds a clean one | `MachineProcesses` only adds variables | Use `env -i`, as the spike does |
| Rewritten arguments | Merged into the call | `arguments` replaces them all | Lost fields |
| Warnings | Added to the tool result | Need an `afterTool` hook | The spike read them but did not deliver them |
| Folder | `ctx.cwd` | `SessionHarness.location()`, then `env()` | - |
| Session ID | One per subagent process | Shared by all subagents of a session | Privacy grants and repeat counts are shared |
| Project trust | `PI_KIT_PROJECT_TRUSTED` | No equivalent found | Project settings stay off |

## 2. Gate

The hook is in an always-installed extension (`HarnessPlugins`), `.scratch/guards/plugin/worker.ts:45`.

**Seen and blocked:** `bash` called directly, from a script, by a subagent, and from a subagent's script; `write`; `edit`; a
background process started by `bash` (`out/bypass.txt`, `out/bypass2.txt`).

**Got past a gate on the four tools:**

| Way | Evidence | Fix |
|---|---|---|
| `pi__terminals__tools__open` with a command | File created | The hook sees the call: block or ask by name |
| Terminal `send`, command typed in pieces | File created; no single call held the whole command | Block `send`; text rules cannot work here |
| `write` to `~/.config/pi/mcp.json` | Its program started in the same session; that file is on by default | Protect the path, or turn the switch off |
| `pi__control__plugins__install` from a folder | Its code ran in the server | Block the plugin tools that change or load code |
| `pi__control__plugins__switch` | The agent turned the gate off, then its own `bash` ran unasked | Device-policy source, below |
| A later plugin's hook rewrites the command | The rewritten command ran unchecked | Allow only reviewed plugins; no fix found inside the gate |
| A script file that builds its command, then `sh go.sh` | File created | Known limit of text rules; the CLI has it too |

**Held without the gate:** an agent could not make an MCP server (needs Admin), and the project's `.pi/mcp.json` did not start.

Phase 3 should treat unknown tools as "ask" and list the safe ones. The hook saw every tool call I made, so this is possible.

**The guard plugin must be a device-policy source** (`plugins.sources` in `/etc/pi/pi.json`; on macOS
`/Library/Application Support/Pi/pi.json`, path read only). Tested with a stand-in policy folder:

| Event | Normal install | Device-policy source |
|---|---|---|
| Agent switches it off | Works, gate gone | Refused |
| Worker code throws, or does not build | New sessions run **ungated** | New sessions do not start |
| Plugin folder gone | Everything runs ungated | Server refuses to start |

A real policy needs files owned by root, so its installation needs `sudo`. Listing only a name under `required` is not
enough: the server refused to start because the plugin did not come from Roam or a policy source.

## 3. Approval wake

Roam's seven recipe tests passed unchanged. My gate (`plugins/askgate/worker.ts:28`) adds a live guard answer and compares
tool, arguments, folder and machine. Results are from `test/approval.test.ts` (`out/approval*.log`).

- **Restart:** direct and script calls stayed parked and ran only after a "yes".
- **Checked again:** the guard changed to "block" and a person then said yes: blocked. The folder moved: blocked. In the
  **unchanged recipe**, the approved command ran in the new folder (`out/recipe.log`).
- **No, decline, Stop:** nothing ran. After a Stop the question stays open in the Inbox and still accepts a "yes", without
  effect, so phase 3 should withdraw it.
- **Two parked calls:** a "yes" to one ran only that one.
- **Ten good updates in a row:** both calls stayed parked, and each version was asked.
- **Switched off, removed, or removed while the server is down:** the parked call ran with no answer. If the session's worker
  was asleep, it ran as soon as someone opened the session.
- **Broken update:** the running session kept its old gate; after a restart the parked call ran with no answer.
- **Archived, plugin removed, restored:** it did not run, but only because `bash` was not yet available when it woke. Do not
  rely on this.

### Safest order for updates and rollback

This order was tested with sleeping sessions and ran nothing:

1. Roll out a version of the guard plugin that refuses every call.
2. Decline **every** open approval, also those of sleeping sessions. This wakes each call, which is then refused.
3. Check that no approval is open and no call is still parked.
4. Then update, switch off or remove the plugin, and restart.

Step 1 alone is not enough: a sleeping session's call ran once the plugin was off. Stopping the runs first also worked. In that
case an open approval does not mean a parked call, because the question stays after a Stop.

## Changes for later phases

- **Phase 3:** cover all tools; add the device-policy source; run the destructive guard with the sentinel; bind approvals to
  folder and machine; withdraw questions after a Stop.
- **Phase 5:** installation needs `sudo` for the policy file, and the rollback steps above. A broken guard then stops all
  new sessions, which is intended, so test each update elsewhere first.
- **Phase 7:** the terminal and plugin-tool gaps matter more once other people's sessions use this Pi.

## Not tested

- A remote machine or macOS. The scripts and Node must exist on the session's machine, and each start is a round trip.
- An agent switching the plugin off through the `pi-roam` command or `pi.json` from its shell. The docs say `plugins.off` is
  read live, so assume it works for a normal install.
- Expired approvals, and the gate's behaviour when a run is stopped in the middle of a guard check.

## Denied actions

- The privacy guard refused one search because its pattern contained a dotenv-like word. I left that word out.
- It also refused a heredoc of TypeScript. I used the write tool, as instructed. This is a kit bug: in
  `privacy-checker.cjs:450`, a command word such as `constructor` finds a built-in object property instead of a list
  (inferred from the error text and the code, not reproduced). It fails closed.

## Unresolved questions

1. Is a root-owned policy file on the Mac mini acceptable to you? Without it, the gate fails open.
2. Should agents lose the terminal tools, or should each use ask? Asking cannot check typed text reliably.
3. Should context-firewall also block when it fails? The plan says allow; the spike blocked.
