# Skill trial in the live Pi Roam on the Mac mini

**Result: plan, cook and code review worked with real models** on 2026-12-29, in Roam 1.10.0, from a throwaway project folder. Kit revision `b6ca638`, Claude Opus 5.6 at medium (provider "Anthropic Team"), reviewer on OpenAI Codex. No plugin, setting or sign-in was changed, and the folder is deleted.

| Step | What happened |
|---|---|
| Skills | All 24 were listed under their short names, plus `graphify` and `security-audit` from `~/.agents/skills` |
| `/skill:plan --fast` | Claude understood it although it is no command in Roam, read the skill, and changed no code |
| Question | Asked with `pi__things__workspace__ask` and two choices, ended its turn, and continued after the answer |
| `/skill:cook <plan>` | Implemented the plan with tests; nothing was committed, as asked |
| Review | A subagent on another vendor's model found two valid issues; the fixes went back to the same reviewer, which confirmed them |
| Result | The agent and the reviewer each reported 12 of 12 tests passing. The controller read the final code and saw that nothing was committed; its own test run printed no result before the folder was deleted |

## To carry into later phases
- **`node` is not on the PATH of Roam's shell on the Mac mini** (it comes from nvm). The guards and the web search script must start Node, and `codex`, by a full path. Kit scripts that call `node` need it too.
- **The reviewer was GPT-6.2 Sol, not GPT-6.1 Sol.** The tool map only asks for another vendor. The Roam text must name the reviewer model.
- **A subagent asked to have only `read` and `bash` also got `codemode` and three messaging tools.** The gate must cover subagents' code mode, as planned.

## Limits
- The Roam instructions came from the project's `AGENTS.md`; later the plugin delivers them.
- One small task, on Roam 1.10.0. Repeat after the update to 1.12 in phase 5. Update and rollback of the real skills link on macOS are also checked there.
