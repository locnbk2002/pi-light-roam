# Phase 7: Add people

**Goal:** a few people work on UI in Roam without reaching your Mac, your other projects or your personal sign-ins.

## Decide first
- [x] **Model accounts:** each person uses their own account, in their own workspace. A session uses the accounts available to it, whoever sends the message.
- [x] **Your sessions:** other people are Viewers only. To change something, they work in their own workspace on the same Git repository.
- [ ] **Which accounts:** ChatGPT/Codex sign-in, or an API key. A Claude subscription sign-in in Roam carries an account risk (see the [accounts report](../reports/261228-2212-spike-accounts.md)); each person must know this and that their sign-in is stored on the Mac mini.
- [x] **Access:** other people use Cloudflare WARP. Your SSH tunnel stays for you only.
- [x] **Sign-in:** Roam's own invite links decide who gets in. No Cloudflare Tunnel and no Cloudflare access rule.

## Access through WARP
From the laptop, WARP already routes to the Mac mini (`192.168.1.62`), so no Cloudflare change is planned.

**HTTPS is still needed, for a technical reason:** Roam treats every address except the Mac's own `localhost` as HTTPS and marks its sign-in cookie HTTPS-only. Browsers drop such a cookie on a plain `http://` page, so an invite link would not keep anyone signed in.

- [ ] Confirm that one invited person's WARP reaches the Mac mini. If not, the `cassohq` admin must allow it.
- [ ] Reserve a fixed local address for the Mac mini.
- [ ] Add a host name on your personal domain, pointing at that address. The domain and the company's WARP team can be in different accounts: one gives the name, the other the route. If the DNS is at Cloudflare, use "DNS only", not proxied: Cloudflare's proxy cannot reach a private address.
- [ ] Check that the name resolves with the company's WARP on. Its DNS filter may block unknown domains or names with private addresses; if so, the company admin must allow the name.
- [ ] Tell the company admin that this name is used over WARP: the lookups can appear in the company's logs.
- [ ] Run Caddy on the Mac mini: HTTPS on that name, forwarded to `127.0.0.1:8799`. Get the certificate with a DNS check, since the address is private. That needs a DNS token limited to this one domain, which you create and store on the Mac mini. Roam keeps listening on the Mac only.
- [ ] Add the name to Roam's Public address, so invite links use it.
- [ ] Send one-use invites with an expiry. Anyone who gets an unused link can join with it.
- [ ] Check live updates and long sessions through Caddy, also on a phone with WARP.

Everyone on the local network or the team's WARP who can reach the Mac mini will see Roam's sign-in page. Only invited people get past it.

## Tasks
- [ ] Move your model sign-ins from Global into your own workspace: a sign-in at Global reaches everyone's agents.
- [ ] One private workspace per person, where they are Admin so they can sign in. Never invite anyone at Global.
- [ ] Setup check in `pi-light-roam`: warn when a model sign-in is at Global, or when someone other than you is above Viewer in your workspace.
- [ ] Agents in other people's workspaces have no Work on This device; they work only on the Linux machine.
- [ ] Browser: each person drives and comments in a browser in their own workspace. Check what a Viewer of your session can do in its browser; expect watching only.
- [ ] Optional: one shared workspace for working together in the same session, only with an API key that has a spending limit. No personal sign-in there.
- [ ] Decide who may approve commands there. High-risk actions (push, merge, deploy) stay with you unless you name someone.
- [ ] Git: a repository-limited key on the Linux machine, work on branches, and merge through review. Decide whose name commits carry.
- [ ] Routing: record who asked for a change; one person's approval does not cover another person's request.
- [ ] Write a one-page guide: how to join, start a session, comment on a page, and what not to paste or sign in to.

## Done when
With a real second account:
- its invite link signs it in through WARP and it stays signed in; without an invite, the same address shows nothing but the sign-in page;
- it sees only its own workspace and the sessions you shared; it cannot use This device or your model accounts;
- as a Viewer of your session it can read but not send;
- a request in its own workspace runs on its own account;
- its request cannot trigger a push or merge without the right approval;
- removing it ends its access at once, including open pages.

## Risk
The web search script uses the ChatGPT account signed in on that machine, so other people's agents must not reach yours.

An agent with `bash` on the Mac mini could ask for an owner sign-in link, so other people's agents never work there.

People who can message an agent can make it run commands on the Linux machine. Keeping it separate limits the damage; the guards only prevent accidents. Everyone in the shared workspace should be someone you trust with its code.
