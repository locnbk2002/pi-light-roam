# Phase 8: Titles and usage

**Goal:** session titles, and usage data that phase 9 can rely on.

## Tasks
- [ ] Review and pin `narumiruna.auto-title`: it retitles on topic change and keeps your own names. It uses the conversation's model for up to one extra request per reply, not Haiku, so check the cost.
- [ ] Review usage plugins: `estebanforge.quotas` (Claude and Codex) and `fbraza/amp-for-pi`. Confirm credentials go only to the provider.
- [ ] Define the usage data phase 9 needs: account, window, percent used, reset time, time read, and what missing or old data means. Use a plugin's contract if it provides this; otherwise write a small reader.

## Done when
A new session gets a title, a manual name stays, and both providers' 5-hour and weekly usage match the CLI's `/usage`.
