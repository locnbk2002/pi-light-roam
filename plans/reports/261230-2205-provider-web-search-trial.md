# Trial: web search through Pi Roam's OpenAI provider

30 December 2026, test Pi on the laptop (Pi Roam 1.12.0), the user's own "Sign in with ChatGPT". One search, from an agent's tool call in a real session.

**Outcome: it works.** Pi Roam uses this way; the Codex script stays for the CLI.

| | Provider in Pi Roam | Codex script |
|---|---|---|
| Time | 10.6 s | 18 to 27 s |
| Tokens | 12,985 (3,840 cached) | about 25,800 |
| Opened pages and all found pages | Yes | Yes |
| Citations with title and address | Yes | Addresses in the answer |
| What the model can do | Only `web_search`; the request holds no other tool | Codex, locked down |
| Setup | None beyond the connected provider | Codex installed, signed in, each version checked |

The question was the newest Node.js release and the LTS version. The answer named v26.15.1 (17 December 2026) and cited nodejs.org; it opened the release page.

## How
`api.models.complete(model, context, options)` in a plugin tool, provider kind `openai-responses`:
- `onPayload` adds `instructions`, `tools: [{ type: 'web_search', search_context_size: 'low' }]`, `tool_choice: 'required'` and `include: ['web_search_call.action.sources']`.
- `onProviderStreamEvent` shows each `web_search_call` (search with its sources, `open_page` with its address) and the message's `url_citation` annotations.

Trial code: `.scratch/provider-search/plugin/worker.ts` (not committed).

## Found on the way
Pi Roam's default model for OpenAI, "Chat Latest", is refused with a ChatGPT sign-in ("not supported when using Codex with a ChatGPT account"). A session needs a real model, such as GPT-6.2 Sol: set it in Session defaults. The search tool must not pick it either.
