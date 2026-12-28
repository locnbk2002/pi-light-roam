# Known-good versions

Recorded on 2026-12-28 on the laptop (Arch Linux, kernel 7.3.11). Only the Roam row was tested with this repository; the
others are the versions in daily use at that time.

| Component | Version | Commit | Release tag on that commit |
|---|---|---|---|
| Pi CLI (`@earendil-works/pi-coding-agent`, pnpm global) | 1.12.0 | not published in the npm metadata | - |
| `pi-light` checkout (`~/code/pi-light`) | 0.19.0 | `6851a7c79f4e3ae95fa8a02dd3dfb5b7470a4c7f` | none; 3 commits after `v0.19.0` |
| `pi-light` installed (`~/.pi/agent/git/github.com/locnbk2002/pi-light`) | 0.19.0 | `6851a7c79f4e3ae95fa8a02dd3dfb5b7470a4c7f` | none; same commit as the checkout |
| Kit checkout (`~/code/pi-light-kit`) | 0.11.0 | `27b46a43846e9799338826c0dc5839d9171378bc` | `v0.11.0`, exists |
| Kit installed (`~/.pi/agent/git/github.com/locnbk2002/pi-light-kit`) | 0.10.1 | `c21af518700175bba1cdd8d426fd47b1cd0b37fc` | `v0.10.1`, exists |
| Pi Roam (`@earendil-works/pi-roam`, this repository's dev dependency) | 1.12.0 | not published in the npm metadata | - |
| Node (`/usr/bin/node`) | 26.15.1 | - | - |

## The two kits differ

The checkout is two commits ahead of the installed kit, and the installed kit has no commit the checkout lacks:

- `766dc7d` chore(sync): AgentKit engineer 3.5.0-beta.21 -> 3.5.0-beta.35 (#14)
- `27b46a4` chore(release): pi-light-kit 0.11.0

That is 67 files changed. The kit in daily use is therefore 0.10.1, while new kit work starts from 0.11.0.

## Kit tags

Both tags already exist in the checkout and on `origin`, so the kit needs no new tag for these commits. The installed
copy's own tag list stops at `v0.3.0` because its tags were not fetched. No tag was created.

## Pi Roam's packages

`package-lock.json` pins the exact packages. The main one:

`@earendil-works/pi-roam@1.12.0`
`sha512-1JsjQ3bPvGuJBOS+oLC2U8tBEzGRh42yD9hrKdyvr1ZPZlp4tX5jYC8542oSQDfokJgLUZ+Ugpjb4zQyThrrRA==`
