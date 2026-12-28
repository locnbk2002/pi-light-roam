# pi-light-roam

[Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) plugins for the pi-light workflow. Private.

| Path | What |
|---|---|
| `plugins/models` | `locbt.models`: automatic model fallback. It loads and does nothing yet. |
| `scripts/test-pi.sh` | A throwaway Pi on `127.0.0.1:8810`, separate from your own Pi |

Roam only finds plugins listed under `chord.plugins` in `package.json`; a new folder must be added there.

## Work on it

Needs Linux with Landlock, util-linux 2.40 or newer (`setpriv`) and Node 26.15.1 or newer in `/usr/bin`.

```sh
npm ci
npm run check                            # TypeScript and `pi-roam plugin check`
npm test                                 # a real session worker with a scripted model; no sign-in

scripts/test-pi.sh start                 # also: stop, status, restart
scripts/test-pi.sh pi login --link       # a single-use owner link, valid 10 minutes
scripts/test-pi.sh pi apply              # load your edits
scripts/test-pi.sh pi plugin list        # any other pi-roam command
```

The test Pi keeps everything in `.test-pi/` (ignored by Git) and cannot open your real home folder. To reset it, stop it
and delete that folder.
