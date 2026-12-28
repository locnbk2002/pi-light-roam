# Spike preparation: two Claude logins and billing

**Outcome:** two Claude logins work technically in Roam. **I recommend not signing in to Claude in Roam with a subscription.** Roam's Claude sign-in presents itself to Anthropic as Claude Code, and Anthropic's help page (modified 2026-12-16) prohibits third-party tools that do this. Use a Claude API key in Roam instead: Max, Ultra and Team plans now include monthly API credits. The ChatGPT sign-in is different: OpenAI supports it and lists Pi by name.

Other people using agents on your personal Claude or ChatGPT sign-in (phase 7) conflicts with both companies' terms.

Nobody signed in. Billing on your real accounts is therefore still unknown.

## Answers

| Question | Answer | How I know |
|---|---|---|
| Can two Anthropic providers live at Global, each with its own credential? | **YES** | Ran it with synthetic keys |
| Can they have separate names? | **YES** | Ran it: "Claude personal", "Claude work" |
| Can a conversation move between them, keeping its history? | **YES**, between turns | Ran it. Moving during a run is documented; I did not run it |
| Can a plugin worker select one? | **YES** | Ran it: worker code listed both and switched |
| Does Roam's Claude sign-in identify itself as Roam? | **NO**, as Claude Code | Captured the requests |
| Is it billed to the plan or to paid extra usage? | **UNKNOWN** | Sources disagree; needs your test |
| Do the terms allow the Claude sign-in in Roam? | **NO**, as I read them | Read only |
| Do the terms allow the ChatGPT sign-in in Roam? | **YES**, for you alone | Read only; the request identity was captured |
| May other people use your personal sign-ins through a shared agent? | **NO**, as I read them | Read only |

## What this means for the plan

Ranked options for Claude in Roam:

| Option | Account risk | Cost | Other people | Work |
|---|---|---|---|---|
| **1. API key, using the plan's monthly API credits** | Low | Max $100, Ultra $200 a month included, then paid | Fits the terms best | None: Roam offers "Anthropic API key" |
| 2. GPT-6.1 Sol as Roam's main model, Claude stays in the CLI | Low for you alone | ChatGPT plan limits | Not on your sign-in | None |
| 3. Claude Agent SDK as a Roam provider | Medium: Anthropic points tool builders to API keys | Plan limits today | No | High, unproven |
| 4. Roam's native Claude sign-in | **High** | Unknown | No | None |

- **Phase 1:** decide whether to run the Claude half of the test at all. The OpenAI half can go ahead.
- **Phase 7:** the decision "shared projects use your own model accounts" needs to change. Use API keys with a spending limit, or let each person bring their own account.
- **Phase 8:** Roam's `afterResponse` hook gets the message, not the response headers. Claude's usage headers are therefore not available there.
- **Phase 9:** rotation is technically possible, but I would drop it for subscription logins. If you keep it, record the Roam provider ID yourself: a stored answer says only `provider: "anthropic"`, not which login.

## 1. Two logins in one Pi

I ran `.scratch/accounts/spike/test/two-accounts.test.ts` on a temporary Roam server. Both providers pointed at a fake Anthropic on loopback.

- Both appeared at Global with their own names and 18 models each.
- The worker switched the main conversation from one to the other. The second request used the second key and contained the first question and first answer.
- The worker used `SessionModels.list` and the agent's `setModel` (`spike/worker.ts`).
- Deleting one provider removed it from the session's list. The docs say its stored credential goes with it; I did not confirm that on disk.
- A simulated "out of extra usage" refusal produced one request, no retry, and a visible error.

Limits: the keys went in through the API key form, not the browser sign-in. They had the subscription token's prefix, which selects the same request code. An `anthropic` entry in `models.json` is one entry per name, so the second login must be made in the app.

Roam's docs name two logins of one provider as a supported case (`pi-roam/plugins/providers/contract.ts`, `ProviderRows`).

## 2. Claude: identity, billing and terms

### What Roam sends

Captured from Roam 1.12 with a subscription-type token:

| Field | Value |
|---|---|
| `user-agent` | `claude-cli/2.1.322` |
| `x-app` | `cli` |
| `anthropic-beta` | `claude-code-20250219,oauth-2025-04-20` |
| First system text | "You are Claude Code, Anthropic's official CLI for Claude." |

Source: `pi-ai/dist/api/anthropic-messages.js:50`, `:925-937` and `:1054-1061`. Roam's docs say every request names Pi Roam (`pi-roam/docs/harness.md:621`); that is not true for this sign-in.

### Your CLI compared

`claude-bridge` 0.13.4 starts the real Claude Code through Anthropic's Agent SDK, and pi-light gives it one account's token per request. Claude Code then identifies itself, normally as `sdk-ts`. I read this in the source and the bridge's own notes; I did not run it.

The bridge's README also describes an optional `CLAUDE_CODE_ENTRYPOINT` override that hides the SDK label. I did not check whether you use it, because it would be in a credential file. Its own notes advise against it.

### Billing: the sources disagree

| Source | Says |
|---|---|
| [Agent SDK help page](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), update of 2026-06-15, page modified 2026-10-30 | "Claude Agent SDK, claude -p, and third-party app usage still draw from your subscription limits." |
| [Login help page](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account), modified 2026-12-16 | Anthropic "reserves the right to draw use of such third-party tools from usage credits rather than subscription limits." |
| Pi CLI 1.12 warning (`interactive-mode.js:173`) | "Third-party harness usage draws from extra usage and is billed per token, not your Claude plan limits." |
| Roam 1.12 | Shows "Signed in · subscription". I found no extra-usage warning in its docs, plugins or source |
| `claude-bridge` notes (`diag/EXTRA-USAGE-400.md`) | Some system prompts were billed as extra usage with only 15-16% of the 5-hour limit used. With extra usage off, the same prompts were refused with error 400 |

The last row matters most: **the wording of the system prompt can decide the billing.** One passing test in Roam would not cover later prompts that include the kit's rules and skills.

### Terms: what they say

- [Login help page](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account), modified 2026-12-16: "Use of third-party tools that misrepresent their identity to Anthropic's servers, attempt to route third-party traffic against subscription limits, or otherwise violate applicable terms or policies is prohibited and such use may be enforced against."
- The same page: Anthropic "may at its discretion allow paid subscribers who have enabled usage credits to use certain third-party tools". It calls API keys "the preferred way".
- [Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance), read 2026-12-28, undated: "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." It may enforce this "without prior notice".
- [Consumer Terms](https://www.anthropic.com/legal/consumer-terms), effective 2025-10-08: "You also may not make your Account available to anyone else." Anthropic may suspend or terminate access without notice for a breach.
- [Usage Policy](https://www.anthropic.com/legal/aup), effective 2026-12-08, prohibits creating "multiple accounts, to avoid detection, circumvent product guardrails".

### My interpretation

- Roam's native sign-in matches "misrepresent their identity". The user of the tool is exposed, not only its developer.
- Phase 7 on a personal Claude account matches "make your Account available to anyone else", even if nobody sees the password.
- Having a work and a personal account is fine: [Claude Code documents it](https://code.claude.com/docs/en/authentication). I found no rule that names rotation between two paid accounts. Rotating to stretch limits is a grey area.
- `claude-bridge` is lower risk than Roam's sign-in because it runs real Claude Code. The same legal page still describes plan sign-in as being for "ordinary use of Claude Code and other native Anthropic applications".
- If one account belongs to a Team or Enterprise plan, the Commercial Terms and that organization's admin apply.

### The API key route

Max includes $100 and Ultra $200 of [monthly API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) (modified 2026-12-18). Pro and Enterprise do not. They cover the Claude API, and "usage is never charged to your Claude plan". When they run out, requests stop unless the organization has bought credits or auto-reload. The [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) (effective 2025-06-17) allow API use to power products for your own users.

## 3. ChatGPT sign-in for GPT-6.1 Sol

| | "OpenAI" | "OpenAI Codex" |
|---|---|---|
| Sign-in | Sign in with ChatGPT, registered as "Pi" | Older Codex sign-in |
| Sent to | `api.openai.com` | `chatgpt.com/backend-api` |
| Identity captured | `pi/1.12.0` | `pi/1.12.0`, `originator: pi` |
| Has `gpt-6.1-sol` | Yes | Yes |

**Use "OpenAI".** Pi's own docs call the Codex sign-in superseded (`pi-ai/README.md:1990`).

- [OpenAI's page](https://learn.chatgpt.com/docs/sign-in-with-chatgpt), read 2026-12-28, lists Pi under "Open-source integrations". It says "App usage counts toward your existing plan limits."
- That page shows usage per app, lets you set a weekly limit per app, and has a Disconnect button.
- After the included limits, [available credits let you continue](https://learn.chatgpt.com/docs/pricing). Paid use is possible if you hold credits.
- Sharing: "You may not share your account credentials or make your account available to anyone else" ([Terms of Use](https://openai.com/policies/row-terms-of-use/), effective 2026-01-01). The [sharing policy](https://help.openai.com/en/articles/10471989-openai-account-sharing-policy) says someone else "should sign up for their own account".
- OpenAI also offers [monthly API credits](https://developers.openai.com/api/docs/guides/chatgpt-api-credits.md) for Pro and Business plans.

## 4. Your steps

I checked the menu path up to the sign-in button on a temporary Pi. I did not see the screens after it.

### Part A: OpenAI

1. In a terminal in this repository, run `scripts/test-pi.sh pi login --link`. Open the link in the browser on this laptop. Do not paste it anywhere.
2. Open <https://chatgpt.com/settings/usage>. Note the 5-hour and weekly percentages and any credit balance.
3. In the test Pi, open Global's Settings. Choose **New here**, **Model provider**, **OpenAI**, then the ChatGPT sign-in, not the API key. Allow plan use, then choose **Make**.
4. Open the new provider's settings and turn off **Keep cache warm**, so no extra request is sent.
5. Make a new session. Pick GPT-6.1 Sol under OpenAI, with the lowest thinking level. Send `Reply with OK.`
6. Reload the usage page. **Good:** Pi appears among the connected apps and the credit balance is unchanged. **Stop** if the balance fell.

### Part B: Claude, only if you accept the account risk above

Do this with one account first. Continue to the second only if the first passes.

1. Pause other Claude work on this account, so it does not change the numbers.
2. Open <https://claude.ai/settings/usage> in a browser signed in to this account. Note the 5-hour and weekly percentages, the usage-credit spend and balance, and whether usage credits are on.
3. **Turn usage credits off.** A request that needs paid usage should then be refused instead of charged.
4. In Global's Settings, choose **New here**, **Model provider**, **Anthropic**. Use the pencil to name it `Claude personal` or `Claude work`. Choose **Anthropic (Claude Pro/Max)**. Check that the browser shows the right account before you approve, then choose **Make**.
5. Turn off **Keep cache warm** in that provider's settings.
6. Make a new session. Pick Claude Haiku 4.5 under that provider, thinking off. Send `Reply with OK.` once.
7. Reload the usage page and compare:

| Result | Meaning |
|---|---|
| "OK", and credit spend unchanged | This prompt ran on the plan. It says nothing about longer prompts |
| Error 400 "out of extra usage", or any request for usage credits | **NO:** Roam's sign-in needs paid usage |
| Credit spend rose | **NO:** it was charged |

A tiny prompt may not move the percentages. The credit setting and the error are the real signal.

**Stop at once, and do not retry or turn credits on, if** you see that error, credit spend rises, or Anthropic shows any warning about the account or third-party tools. Then go to Part C.

For the second account, use a separate browser profile, or sign out of claude.ai first. Otherwise the browser may approve the same account twice.

### Part C: remove the logins

1. In Global, open each provider's menu and choose **Delete…**. This removes it from the test Pi only.
2. **OpenAI:** in ChatGPT, open **Settings > Security and login > Sign in with ChatGPT**, select Pi, and choose **Disconnect**.
3. **Claude:** look in the claude.ai account settings for a list of authorized apps or sessions, and remove the newest one. I found no Anthropic page that documents this step. "Log out of all devices", if offered, may also sign out your CLI.
4. Set usage credits back to how they were.

Keep the OpenAI login if you want Sol reviews in the test Pi.

## Limits of this work

- No real account was used, so real billing, the browser sign-in and token renewal are untested.
- I read public pages on 2026-12-28. This is my reading of the terms, not legal advice.
- The two OpenAI requests came from Roam's model library directly, not from a Roam session.
- Everything I started has stopped. The shared test Pi was not restarted. The page check used a headless Brave with its own temporary profile.

Files, all in `.scratch/accounts/` (not in Git): `spike/` (plugin and two tests), `openai-identity.mjs`, `shots/`, `web/` (saved pages).

## Unresolved questions

1. Will you accept the account risk of Part B, or use an API key for Claude in Roam? I recommend the API key.
2. Which plans are the two Claude accounts on? This decides the monthly API credits and which terms apply.
3. For phase 7: API keys with a spending limit, or each person's own account?
4. Do you use the `CLAUDE_CODE_ENTRYPOINT` override in the CLI? If so, I would remove it.
