# Phase 9: Automatic model fallback

**Repository:** `pi-light-roam`, plugin `locbt.models`. **Goal:** work continues when a provider hits its limit. Until then, Roam's model picker covers manual switching.

## The problem
Roam's `onRunEnd` hook only observes: it is not awaited and does not run again after a crash. Changing the model does not start a new run either. Automatic fallback needs a recovery that survives a restart.

## Tasks
- [ ] Spike first: detect the failure, store the intent to recover, change the model, wait until it applies, then submit Durable's `continue`. Crash the server between each step.
- [ ] Never continue if the failed attempt already produced output or called a tool, as in the CLI.
- [ ] Limited attempts; a newer model choice or a Stop by you always wins; conversations do not affect each other.
- [ ] Decide what a failed subagent does: retry, or report to its parent.
- [ ] Ordered list, default Opus 5.6 then GPT-6.1 Sol; a notice in the chat at each switch.
- [ ] Port the 20% GPT reserve with its tests, using phase 8's usage data.
- [ ] Only if you want Claude rotation and phase 1 showed it works: port account ranking and the 10% reserve, with accounts as native providers. Tokens are not copied from the CLI.

## Done when
Simulated limits switch once, never run a finished tool call again, return to the preferred model after reset, and report clearly when nothing is usable.

## If the spike fails
Ship a one-click "continue on Sol" action instead of unreliable automation.
