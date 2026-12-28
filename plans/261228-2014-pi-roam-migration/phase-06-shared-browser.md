# Phase 6: Shared Linux machine and browser

**Goal:** a Linux machine, separate from your macOS account, where shared projects run, with a browser that people and agents use together.

## Where it runs (decide first)

The Mac mini has 16 GB, already swaps 9.5 GB, and Docker may use up to 7.7 GB.

| Option | Trade-off |
|---|---|
| **Small separate Linux server (recommended)** | About 8 GB of memory is a sensible start; monthly cost; best separation from your Mac |
| VM on the Mac mini | No extra cost; needs Docker's limit cut to about 4 GB and other apps closed, and would still be slow |

Roam stays on the Mac mini in both cases and reaches the Linux machine as an SSH host.

## Why Linux
- `bscott.browser` (MIT, 0.2.0) fits UI review: everyone sees the same live page, picks an element, comments, and sends a marked screenshot to the agent. Roles say who may watch and who may drive. It **refuses macOS** and needs Linux with systemd.
- `rolandkakonyi.browser` and `beowulf.browser` run on This device, but only in private sessions, so they do not suit several people.
- On its own machine, other people's agents work away from your home folder, keys and other projects.

## Tasks
- [ ] Create the machine; for a VM, with no shared Mac folders. The plugin caps all its browsers at two fifths of the machine's memory, 6 GB at most.
- [ ] Give it its own user, and only the keys it needs. Install Node 20 or newer and Chromium for its chip.
- [ ] Add it to Roam as an SSH host and set shared projects to work there.
- [ ] Install the pinned kit on it: Roam looks for skills, and the guard helper runs, on the session's machine.
- [ ] Review the browser plugin's source, pin it, and test it with Roam 1.12 (it is developed against 1.11).
- [ ] Try it first with a VM on the laptop's test Pi.
- [ ] Map "use the browser" in the kit's Roam tool map to this plugin's tools.

## Working on a UI
1. The agent runs the dev server on the Linux machine. The browser there opens `localhost` directly, so nothing is exposed.
2. Everyone watches the same page in Roam, at phone, tablet or desktop size.
3. Someone selects an element and comments; the agent changes the code and shows the result.

## Limits
- One shared page size and one shared set of sign-ins per browser: use test accounts.
- No uploads or downloads yet.
- To test in a person's own Safari or Chrome, use a preview deployment. Roam cannot forward ports from an SSH host.

## Done when
From the laptop, a second test account can watch and comment on a dev server running on the Linux machine; the agent makes the change and returns a screenshot; guards and skills work there; and a session there cannot read files in your macOS account.
