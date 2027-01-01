# Ask user

`locbt.ask-user` gives agents a better way to ask you something than Pi Roam's own `pi__things__workspace__ask`. Under every
list of options stands **Something else**, where you answer in your own words.

Pi Roam's own tool has one question, options without an explanation, one pick, and no other answer: its server refuses
anything that is not one of the options. So this plugin brings a kind of request of its own.

| | Pi Roam's own | This plugin | Claude Code's `AskUserQuestion` |
|---|---|---|---|
| Questions in one go | 1 | 1 to 4 | 1 to 4 |
| Options | 2 to 10 | 2 to 10, each with a description | 2 to 4, each with a description |
| An answer in your own words | only without options | always | always ("Other") |
| Several picks | no | yes | yes |
| A question without options | yes | yes | no |
| Previews of an option | no | no | yes |
| The agent | goes on, gets a message | goes on, gets a message | waits |

The questions show in the conversation and in the Inbox. Somebody who may answer in the session can answer or decline, once
for all questions. What you have not sent yet stays while the page is open.

## For agents

- `locbt__ask_user__ask({ questions, why?, to? })` returns a receipt at once: `{ request, status }`.
- When somebody answered or declined, the conversation gets the message `Request status update (JSON)` with `request` and
  `status`. Pi Roam puts no answer of a plugin's request in it.
- `locbt__ask_user__answer({ request })` returns `{ status, text? }`. `text` holds the answer: the words alone for one
  question, `header: answer` for each of several. Several picks are a list, and indented lines belong to the line above
  them. An agent can read only what its own session asked; the server checks that.
- `pi__things__workspace__withdraw({ request })` takes the questions back.

The guards of [pi-light-kit](https://github.com/locnbk2002/pi-light-kit) have to know both tools. An older kit asks you to
approve each of their calls, unless approvals are automatic, and tells agents to use Pi Roam's own tool.

Switch it off and on under **Plugins**. While it is off, agents have Pi Roam's own tool only, and questions that are still
open cannot be answered until it is on again.

## Files

| File | What |
|---|---|
| `contract.ts` | The request's form, and how a session's worker asks for the answer |
| `answer.ts` | From picks and words to the text the agent reads |
| `worker.ts`, `server.ts` | The two tools, and the answers from Pi Roam's store |
| `form.tsx`, `drafts.ts`, `web.tsx` | The form in the conversation and the Inbox, and what is not sent yet |
