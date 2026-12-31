# Scripts of the kit's skills run without a card

**Outcome:** fixed and committed locally as `5f3ed12` on `feat/roam-skill-scripts`. Nothing was pushed or released.
In a real session, with a kit that really belongs to root, node, python and bash scripts of the skills now run without a card
or a refusal: by the link, by the real path, after `cd` into the skill's folder, and as `../other-skill/scripts/x.cjs`.
This was checked in `/opt/pi-light-kit` and below `/Library/Application Support/Pi/…` with its space, on Linux. It was not run on a Mac.

## Cause
There were two causes. The first real-session run against the old guards showed both before anything was changed.

1. **The card came from the permission rules** (`rules/check.ts`), not from `roam-settings.ts`. For every program that is not a known
   reader, each path in its words counts as a file it may write. The script's own path lies outside the working folder, so
   the card said "can write to …". `roam-settings.ts` asked too for some forms: a script started directly, one behind `timeout`, and `cd` first.
2. **The refusal on the Mac came from `roam-settings.ts`.** The kit is below the device policy's folder. A path with a space is also
   searched as text for protected folders, and that search found the policy's folder without seeing that the path leads into `skills`.

Running plugins (`readLive`) were not a cause: the kit is left out of that list, and no answer named it.

## Fix
- `rules/check-command.ts` now says which single word names the script that runs, also behind `timeout`, `env` and the like.
- If that word leads into the `skills` of the kit the guards run from, both checks leave out this one word. The same path a second time in the command still counts.
- A `cd` into the kit's skills is left out only when every interpreter in the command runs such a script.
- In a skill's folder, a plain argument such as `info` no longer counts as a file there. Existing files and words with a `/` still do.

**Only for a kit of root's.** The script and every folder above it must belong to root, with no write permission for group or others. That is a
short look at the disk. A user-owned kit keeps today's card, because any program the agent starts could have changed the script before.
A development kit in your home folder therefore still asks.

## What still asks or is refused
| Form | Why |
|---|---|
| `cd <skill> && …` with an argument that has a `/`: `--backup-dir ./backups`, `--path ./my-monorepo`, `test-results/results.json`, "How does TCP/IP work?" | The word is a path inside the kit. From the project, with the script's full path, the relative paths are fine. |
| `cd <skill>; node scripts/x` | With `;` the `cd` may have failed. With `&&` it runs. |
| `cd ~/.config/pi/skills && node kit/…` | That folder is the user's, not the kit's. |
| `skill=<path>; node "$skill/scripts/x"` | The path is only known when the command runs. |
| `node -r`, `-e`, `--eval` and other options before the script | The next word may not be the script. `--no-warnings`, `--test`, `-u`, `-B` and `-x` are fine; `bash -x` asks as before. |
| `env A=1 node <script>`, `NODE_OPTIONS=…` | They ask for any script. By the Mac's real path they were refused and now ask. |
| `--worktree-root ../trees` | It writes outside the project. |
| `find-polluter.sh '.git' …` | The scout guard blocks `.git`, as in the CLI. This is not a card and did not change. |

The other forms I tried from the skills' instructions run without a card. I did not try `init-playwright.js`, `nextjs_init.py`, `fetch-docs.js`,
`plan-diff-shards.mjs` and `review-checkout.sh remove`; some scripts were run only with `--help` or `--dry-run`.

**One result differs from before:** on the Mac, `node <real path> … > <kit>/skills/x`, or `> x` after `cd` there, was refused because of the
script's path. The script no longer counts, so the redirection alone decides, and it asks. The write would fail, because root owns the folder.

## Tests
- New: `installed-skills.ts` and `skill-commands.ts`, started through `root-policy.sh` from `device-policy.test.ts`. Real sessions make about 170 calls for each
  of the two places, and three for a user-owned kit. They cover writing, moving, deleting, `chmod` and copying into the kit, files outside `skills`,
  `..` and links that lead out, a folder that only looks like the kit, the user's own skills, `$X`, and a script others may write.
- The new test fails with the old guards and passes with the new ones.
- `pnpm run typecheck` passes. The full `pnpm test` passes: 1,092 passed, 0 failed, 21 skipped. The new test is skipped in the sandbox and runs in `test:policy`, where it takes about 90 seconds.
- The tests that compare the rules with the CLI pass unchanged, and no CLI guard was edited.

## Worth knowing
Several skills say `node scripts/worktree.cjs …`. After `cd` into the skill's folder this runs without a card, but the script then works on
the kit's folder and answers "Not in a git repository". Agents should stay in the project and use the script's full path. I did not change the skills.

Status: DONE_WITH_CONCERNS
Summary: Scripts in the skills of a root-owned kit run without a card or refusal, by link, real path and after `cd`; other uses of these paths ask or are refused as before, but for the redirection above.
Concerns: Not tried on a real Mac. One redirection into the Mac kit's skills now asks instead of being refused.
