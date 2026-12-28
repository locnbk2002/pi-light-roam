# Phase 1: Foundation and spikes

**Repository:** `pi-light-roam`. **Goal:** a place to test, and answers to the unknowns that could change later phases.

## Tasks
- [x] `git init`; private repository; layout `plugins/models` and `scripts/`. List plugins under `chord.plugins` in `package.json`: folders alone are not discovered.
- [x] Install `@earendil-works/pi-roam@1.12.0` and start a separate Pi on the laptop with its own data directory, config home and port.
- [x] Record the known-good versions of the CLI, `pi-light` and the kit; tag the kit (tags already existed).
- [x] Record the Mac mini's state (table in [plan.md](./plan.md)): Roam 1.10.0, no npm in the app, no access to the private kit over SSH.
- [x] OpenAI sign-in: you connected Codex in the live Roam on the Mac mini. The test Pi needs none; reviews during development run from the CLI.

## Spikes (throwaway code; each ends with a written yes or no)
- [x] **One repository, two hosts:** a copy of the kit with a root `plugin.json` passes `pi-roam plugin check` and loads in Roam, and the CLI still loads it. Roam's build rejects `__dirname`, `__filename` and `import.meta`, which the hook scripts and `routing-text.ts` use.
- [x] **Install:** Roam accepts the kit's `package.json` from a private Git source or a folder.
- [x] **Guard helper:** a worker starts the kit's existing hook scripts on the session's machine through `MachineProcesses`, passes the same JSON and reads the same answer. Measure the added time per call.
- [x] **Gate:** a `beforeTool` hook covers `bash` called directly, from a code mode script and in a subagent.
- [x] **Approval wake:** a parked call survives a restart, and is checked again when it wakes.
- [x] **Authority:** the worker can read an input's entry ID, exact text and author, and can link a question's answer to its question and the person who answered.
- [x] **Skill links:** linked skills are listed with their expected origin, and `../other-skill/` references and scripts work through the link.
- [ ] **Two logins and billing:** two Anthropic providers can live at Global; note how the native sign-in is billed compared with `claude-bridge`. Stop and report if it draws on extra usage.

## Done when
`spikes.md` holds all eight answers, and later phases are adjusted for any "no".
