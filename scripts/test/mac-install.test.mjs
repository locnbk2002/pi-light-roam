// scripts/mac-install.sh as root on a small system of its own (mac-system.sh), where files really belong to root or to a
// user. Needs Linux with user namespaces. The first tests use a made-up kit; the last ones the real kit and Pi Roam.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = readFileSync(join(REPO, "scripts/mac-install.sh"), "utf8");
/** The value of one of the script's settings. */
const pin = (name) => SCRIPT.split("\n").find((line) => line.startsWith(`${name}=`)).slice(name.length + 1);
/** A checkout of the kit that has the pinned commit; without one the tests with the real kit are skipped. */
const REAL_KIT = process.env.PI_LIGHT_KIT ?? join(REPO, "../pi-light-kit");

const NAMESPACES = ["--map-root-user", "--map-auto", "--mount", "--pid", "--net", "--fork", "--kill-child"];
const possible = spawnSync("unshare", [...NAMESPACES, "true"]).status === 0 && existsSync("/usr/bin/sudo");
const skip = possible ? false : "this machine lets no ordinary user make a system of its own (unshare)";

// What every scene can use. `ends <code> <command>` runs a command that must end with that code.
const PRELUDE = `
set -e
S=/home/user/pi-light-roam/scripts; P="/Library/Application Support/Pi"; B="$P/pi-light"
KIT=/home/user/.pi/agent/git/github.com/locnbk2002/pi-light-kit; LINK=/home/user/.config/pi/skills/kit
u() { setpriv --reuid 1000 --regid 1000 --clear-groups env -i HOME=/home/user USER=user SHELL=/bin/sh PATH=/srv/bin:/usr/bin:/bin "$@"; }
snap() { { cat "$P/pi.json"; readlink $LINK; ls -A "$P" "$B"; } 2>&1 || true; }
fail() { echo "FAILED: $*"; tail -n 20 /tmp/out; exit 1; }
ends() { local want=$1 code=0; shift; "$@" >/tmp/out 2>&1 || code=$?; [ $code = $want ] || fail "$* ended with $code, not $want"; }
says() { grep -qE -- "$1" /tmp/out || fail "not said: $1"; }
same() { [ "$1" = "$2" ] || fail "changed: $1 / $2"; }
install() { ends 0 bash $S/mac-install.sh install <<<yes; }
unlock() { rmdir "$P/.pi-light-lock"; }
update() { ends \${1:-0} bash $S/\${2:-mac-install-2.sh} update <<<$'CHECKED\\nyes'; }
pi_roam() { u node /srv/node_modules/@earendil-works/pi-roam/dist/pi-roam.js "$@" | sed 's/#.*/#(link)/'; return \${PIPESTATUS[0]}; }
probe() { (cd /srv && u node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register mac-probe.mjs "$1"); }
`;

let folder;
before(() => {
	folder = mkdtempSync(join(tmpdir(), "mac-install-"));
	mkdirSync(join(folder, "root"));
});
after(() => rmSync(folder, { recursive: true, force: true }));

const GIT_SETTINGS = ["user.name=t", "user.email=t@example.com", "commit.gpgsign=false", "tag.gpgsign=false"].flatMap((one) => ["-c", one]);
const git = (at, ...args) => execFileSync("git", ["-C", at, ...GIT_SETTINGS, ...args], { encoding: "utf8" }).trim();
const commit = (at, tag) => {
	git(at, "add", "-A");
	git(at, "commit", "-qm", "x");
	if (tag) git(at, "tag", tag);
	return git(at, "rev-parse", "HEAD");
};
/** The script with other pins. */
const pinned = (KIT_TAG, KIT_COMMIT, MODELS_COMMIT = pin("MODELS_COMMIT")) =>
	Object.entries({ KIT_TAG, KIT_COMMIT, MODELS_COMMIT }).reduce(
		(text, [name, value]) => text.replace(`\n${name}=${pin(name)}\n`, `\n${name}=${value}\n`),
		SCRIPT,
	);

/** Runs `text` as root on a new small system made from the folders in `files`. */
function scene(files, text) {
	writeFileSync(join(files, "scene.sh"), `${PRELUDE}\n${text}\necho THE END\n`);
	const system = fileURLToPath(new URL("./mac-system.sh", import.meta.url));
	const args = [...NAMESPACES, "sh", system, join(folder, "root"), join(REPO, "node_modules"), files, process.execPath];
	const { status, stdout, stderr } = spawnSync("unshare", args, { encoding: "utf8", timeout: 110_000 });
	assert.ok(status === 0 && stdout.endsWith("THE END\n"), `ended with ${status}\n${stdout}\n${stderr}`);
}

it("the pinned models commit is the plugin as it is here", () => {
	assert.equal(git(REPO, "rev-parse", `${pin("MODELS_COMMIT")}:plugins/models`), git(REPO, "rev-parse", "HEAD:plugins/models"));
});

describe("with a made-up kit", { skip }, () => {
	let files;
	before(() => {
		files = join(folder, "made-up");
		const [kit, roam] = [join(files, "kit"), join(files, "roam")];
		mkdirSync(join(kit, "skills/demo"), { recursive: true });
		mkdirSync(join(roam, "plugins/models"), { recursive: true });
		mkdirSync(join(roam, "scripts"));
		git(kit, "init", "-q");
		git(roam, "init", "-q");
		writeFileSync(join(kit, "skills/demo/SKILL.md"), "---\nname: demo\ndescription: Test.\n---\n");
		const commits = ["0.1.0", "0.2.0"].map((version) => {
			for (const name of ["package.json", "plugin.json"]) {
				writeFileSync(join(kit, name), `{\n  "name": "pi-light-kit",\n  "version": "${version}"\n}\n`);
			}
			return commit(kit, `v${version}`);
		});
		writeFileSync(join(kit, "uncommitted.txt"), "x");
		writeFileSync(join(roam, "plugins/models/plugin.json"), "{}");
		cpSync(join(REPO, "scripts/link-skills.mjs"), join(roam, "scripts/link-skills.mjs"));
		const models = commit(roam);
		const next = pinned("v0.2.0", commits[1], models);
		const versions = {
			"mac-install.sh": pinned("v0.1.0", commits[0], models),
			"mac-install-2.sh": next,
			"moved-tag.sh": pinned("v0.2.0", commits[0], models),
		};
		// Stops the update at different moments: an ordinary failure, and one that leaves no time to clean up.
		const moments = { copying: '\tunpack "$ROAM"', built: '\t\tneed_version "$VERSION"\n\tfi\n}', linked: '\tmv -f "$NEXT"' };
		for (const [how, stop] of Object.entries({ fail: "die test", kill: "kill -9 $$" })) {
			for (const [when, line] of Object.entries(moments)) {
				assert.equal(next.split(line).length, 2, line);
				versions[`${how}-${when}.sh`] = next.split(line).join(`\t${stop}\n${line}`);
			}
		}
		const steps = {
			"kill-unlinked.sh": "\t# The policy before the folders: Pi Roam does not start while it names a folder that is gone.\n",
			"kill-unguarded.sh": '\trm -rf "$BASE"/kit-v*',
		};
		for (const [name, step] of Object.entries(steps)) {
			assert.equal(next.split(step).length, 2, step);
			versions[name] = next.split(step).join(`\tkill -9 $$\n${step}`);
		}
		for (const [name, text] of Object.entries(versions)) writeFileSync(join(roam, "scripts", name), text);
	});

	it("installs only committed files, for root alone, and check changes nothing", () => {
		scene(files, `
			ends 0 u bash $S/mac-install.sh check; [ ! -e "$P" ] || fail 'check made something'
			install; ends 0 u bash $S/mac-install.sh check; says 'installed: kit-v0.1.0-'
			V=$(echo "$B"/kit-v0.1.0-*)
			[ -z "$(find "$P" ! -user 0 -o ! -group 0 -o -perm /022)" ] || fail 'not only for root'
			[ -e "$V/pi-light-kit/plugin.json" ] && [ ! -e "$V/pi-light-kit/uncommitted.txt" ] || fail 'wrong files'
			grep -q "$(u git -C $KIT rev-parse v0.1.0)" "$V/COMMITS" || fail 'commit not recorded'
			same "$(readlink $LINK)" "$V/pi-light-kit/skills"; same "$(stat -c %u $LINK)" 1000
			before=$(snap); ends 1 bash $S/mac-install.sh install; same "$before" "$(snap)"
		`);
	});

	it("updates, rolls back, updates again to the same version, and removes", () => {
		scene(files, `
			install; first=$(readlink $LINK)
			before=$(snap); ends 1 bash $S/mac-install-2.sh update <<<no; ends 1 bash $S/mac-install-2.sh update </dev/null
			ends 1 bash $S/mac-install-2.sh update <<<CHECKED; same "$before" "$(snap)"
			update; case $(readlink $LINK) in *kit-v0.2.0-*) ;; *) fail link ;; esac
			head -n 1 "$P/pi.json" | grep -q 'current=kit-v0.2.0-.* previous=kit-v0.1.0-' || fail policy
			before=$(snap); ends 1 bash $S/mac-install-2.sh rollback <<<no; same "$before" "$(snap)"
			ends 0 bash $S/mac-install-2.sh rollback <<<$'BROKEN\\nyes'; same "$first" "$(readlink $LINK)"
			grep -q '"/.*/kit-v0.1.0-.*/pi-light-kit"' "$P/pi.json" || fail policy
			ends 1 bash $S/mac-install-2.sh rollback; says 'no version before'
			update
			before=$(snap); ends 1 bash $S/mac-install-2.sh remove <<<CHECKED; same "$before" "$(snap)"
			ends 0 bash $S/mac-install-2.sh remove <<<$'CHECKED\\nyes'
			[ ! -L $LINK ] && [ -z "$(ls -A "$P")" ] || fail 'something is left'
			install
		`);
	});

	it("keeps the working version when an update stops in the middle, and can be run again", () => {
		scene(files, `
			install; before=$(snap)
			for when in copying built linked; do
				update 1 fail-$when.sh; says 'STOPPED: test'; same "$before" "$(snap)"
			done
			policy=$(cat "$P/pi.json")
			for when in copying built linked; do
				update 137 kill-$when.sh; same "$policy" "$(cat "$P/pi.json")"
				ends 1 u bash $S/mac-install.sh check; says 'sudo rmdir'; before=$(snap); update 1; says 'sudo rmdir'; same "$before" "$(snap)"; unlock
				[ $when = linked ] || ends 0 u bash $S/mac-install.sh check
			done
			ends 1 u bash $S/mac-install.sh check; says 'leave Pi stopped and run the same command again'; says 'left over'
			update; ends 0 u bash $S/mac-install-2.sh check
			ends 0 bash $S/mac-install-2.sh remove <<<$'CHECKED\\nyes'
		`);
		scene(files, `
			ends 1 bash $S/fail-linked.sh install <<<yes; [ ! -L $LINK ] && [ ! -e "$P/pi.json" ] || fail 'not undone'
			u mkdir -p /home/user/.config/pi/skills; u ln -s $KIT/skills $LINK
			ends 1 bash $S/fail-linked.sh install <<<yes; same "$(readlink $LINK)" $KIT/skills
		`);
	});

	it("lets no second run in while one is at work", () => {
		scene(files, `
			mkfifo /tmp/answers; bash $S/mac-install.sh install </tmp/answers >/tmp/first 2>&1 & first=$!
			exec 7>/tmp/answers; until grep -q 'Type yes' /tmp/first; do sleep 0.1; done
			for c in install update rollback remove; do ends 1 bash $S/mac-install.sh $c <<<$'CHECKED\\nyes'; says 'another run'; done
			echo yes >&7; exec 7>&-; wait $first || fail 'the first run'
			ends 0 u bash $S/mac-install.sh check; [ ! -e "$P/.pi-light-lock" ] || fail 'the lock stayed'
			before=$(snap); ends 1 bash $S/mac-install.sh install; same "$before" "$(snap)"
		`);
	});

	it("removes only what is its own, also after an interruption", () => {
		scene(files, `
			mkdir -p "$B/other"; echo x >"$B/other/file"; before=$(snap)
			ends 1 bash $S/mac-install.sh remove <<<$'CHECKED\\nyes'; says 'did not make'; ends 1 bash $S/mac-install.sh install <<<yes; same "$before" "$(snap)"
			rm -r "$B"; install; echo x >"$B/mine"; before=$(snap); K=$(echo "$B"/kit-v*/pi-light-kit)
			ends 1 bash $S/mac-install.sh remove <<<$'CHECKED\\nyes'; same "$before" "$(snap)"; rm "$B/mine"
			mv "$K/package.json" /tmp/package.json; before=$(snap)
			ends 1 bash $S/mac-install.sh remove <<<$'CHECKED\\nyes'; says 'the guards stay'; same "$before" "$(snap)"; mv /tmp/package.json "$K/package.json"
			ends 137 bash $S/kill-unlinked.sh remove <<<$'CHECKED\\nyes'; [ -e "$P/pi.json" ] && [ ! -L $LINK ] || fail 'killed elsewhere'
			unlock; ends 1 u bash $S/mac-install.sh check; says 'does not lead to the installed version'
			ends 137 bash $S/kill-unguarded.sh remove <<<$'CHECKED\\nyes'; [ ! -e "$P/pi.json" ] && [ -d "$K" ] || fail 'killed elsewhere'
			unlock; ends 0 bash $S/mac-install.sh remove <<<$'CHECKED\\nyes'; [ ! -L $LINK ] && [ -z "$(ls -A "$P")" ] || fail 'something is left'
			u ln -s $KIT/skills $LINK; ends 1 bash $S/fail-linked.sh install <<<yes
			ends 0 bash $S/mac-install.sh remove <<<$'CHECKED\\nyes'; same "$(readlink $LINK)" $KIT/skills; [ ! -e "$B" ] || fail 'something is left'
			install; u ln -sfn $KIT/skills $LINK; ends 1 u bash $S/mac-install.sh check; says 'does not lead to the installed version'
			ends 0 bash $S/mac-install.sh remove <<<$'CHECKED\\nyes'; same "$(readlink $LINK)" $KIT/skills
		`);
	});

	it("can finish a rollback that was killed after the link", () => {
		scene(files, `
			install; update; ends 137 bash $S/kill-linked.sh rollback <<<$'CHECKED\\nyes'; unlock
			ends 1 u bash $S/mac-install.sh check; says 'run the same command again'
			ends 0 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'; ends 0 u bash $S/mac-install.sh check
		`);
	});

	it("on macOS stops at an access list that lets others write, and when it cannot read one", () => {
		scene(files, `
			cp -L /usr/bin/ls /tmp/real-ls; printf '#!/bin/sh\\necho Darwin\\n' >/tmp/uname; chmod 755 /tmp/uname
			mount --bind /tmp/uname /usr/bin/uname; ends 1 bash $S/mac-install.sh install <<<yes; says 'cannot read the access list'
			cat >/tmp/ls <<-'LS'
				#!/bin/bash
				o=$1; shift; /tmp/real-ls "\${o//e/}" "$@" || exit
				case $o in *e*) if [ -e /tmp/allow ] && [[ "$*" = $(cat /tmp/allow) ]]; then echo ' 0: user:user allow write'; fi ;; esac
			LS
			chmod 755 /tmp/ls; mount --bind /tmp/ls /usr/bin/ls
			echo '/Library' >/tmp/allow; ends 1 bash $S/mac-install.sh install <<<yes; says 'access list'
			rm /tmp/allow; install; update; ends 0 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'
			echo '*/kit-v0.2.0-*' >/tmp/allow; update 1; says 'access list'
		`);
	});

	it("does not compare with a version on the disk before it knows that it is root's alone", () => {
		scene(files, `
			install; update; ends 0 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'
			ln -s /etc/passwd "$(echo "$B"/kit-v0.2.0-*)/pi-light-kit/link"; update 1; says "not root's alone"
		`);
	});

	it("stops at a policy it did not write", () => {
		scene(files, `
			mkdir -p "$P"; echo '{ "kinds": {} }' >"$P/pi.json"; before=$(snap)
			for c in install update rollback remove; do ends 1 bash $S/mac-install.sh $c; says 'left alone'; same "$before" "$(snap)"; done
			ends 1 u bash $S/mac-install.sh check; rm "$P/pi.json"
			mkdir "$P/pi.d"; echo '{}' >"$P/pi.d/other.json"; ends 1 bash $S/mac-install.sh install; says 'did not write'; rm -r "$P/pi.d"
			mkdir -p '/Library/Managed Preferences'; touch '/Library/Managed Preferences/com.earendil.pi.plist'
			ends 1 bash $S/mac-install.sh install; says 'managed policy'; rm -r '/Library/Managed Preferences'
			install; chmod 666 "$P/pi.json"; ends 1 bash $S/mac-install-2.sh update; says 'left alone'; chmod 644 "$P/pi.json"
			echo '// mine' >>"$P/pi.json"; before=$(snap)
			for c in update rollback remove; do ends 1 bash $S/mac-install-2.sh $c; says 'left alone'; same "$before" "$(snap)"; done
		`);
	});

	it("stops at folders others can write, at a moved tag, at a foreign link and without sudo", () => {
		scene(files, `
			ends 1 bash $S/moved-tag.sh install; says 'expected'
			ends 1 u bash $S/mac-install.sh install; says 'needs sudo'
			ends 1 env -u SUDO_USER bash $S/mac-install.sh install; says 'own account'
			chmod 775 '/Library/Application Support'; ends 1 bash $S/mac-install.sh install; says 'writable by nobody else'; chmod 755 '/Library/Application Support'
			chown 1000 "$P"; ends 1 bash $S/mac-install.sh install; says 'must belong to root'; rmdir "$P"
			u mkdir -p $LINK; ends 1 bash $S/mac-install.sh install <<<yes; [ ! -e "$P/pi.json" ] && [ ! -e "$B"/kit-* ] || fail 'not undone'; rmdir $LINK
			install; V=$(echo "$B"/kit-*); update
			chown 1000 "$V/pi-light-kit/plugin.json"; before=$(snap)
			ends 1 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'; says "not root's alone"; same "$before" "$(snap)"
		`);
	});

	it("takes no other content for the pinned commit", () => {
		scene(files, `
			u git -C $KIT replace v0.1.0^{commit} v0.2.0^{commit}
			ends 1 bash $S/mac-install.sh install <<<yes; [ ! -e "$P/pi.json" ] && [ ! -e "$B"/kit-* ] || fail 'not undone'
			u git -C $KIT replace -d v0.1.0; install; grep -q '"0.1.0"' "$B"/kit-*/pi-light-kit/plugin.json || fail 'other files'
		`);
	});
});

const kitIsThere = spawnSync("git", ["-C", REAL_KIT, "cat-file", "-e", `${pin("KIT_COMMIT")}^{commit}`]).status === 0;
const skipReal = skip || (kitIsThere ? false : "no checkout of the kit; name one in PI_LIGHT_KIT");

describe("with the real kit and Pi Roam", { skip: skipReal }, () => {
	let files;
	before(() => {
		files = join(folder, "real");
		mkdirSync(files);
		const [kit, roam] = [join(files, "kit"), join(files, "roam")];
		for (const [from, to] of [[REAL_KIT, kit], [REPO, roam]]) execFileSync("git", ["clone", "-q", "--no-hardlinks", from, to]);
		git(kit, "checkout", "-q", "--detach", pin("KIT_COMMIT"));
		// The next version, and one whose worker does not load.
		const manifest = join(kit, "plugin.json");
		const rename = (from, to) => writeFileSync(manifest, readFileSync(manifest, "utf8").replace(`"version": "${from}"`, `"version": "${to}"`));
		rename(pin("KIT_TAG").slice(1), "98.0.0");
		writeFileSync(join(roam, "scripts/mac-install-2.sh"), pinned("v98.0.0", commit(kit, "v98.0.0")));
		rename("98.0.0", "99.0.0");
		writeFileSync(join(kit, "worker.ts"), "import { defineFacet } from '@earendil-works/pi-roam/v1';\nexport default defineFacet(() => { throw new Error('broken'); });\n");
		writeFileSync(join(roam, "scripts/broken.sh"), pinned("v99.0.0", commit(kit, "v99.0.0")));
		writeFileSync(join(roam, "scripts/mac-install.sh"), SCRIPT);
	});

	it("Pi Roam takes the installed folders, locks the switches, and refuses a kit that is not root's", () => {
		scene(files, `
			install; V=$(echo "$B"/kit-*)
			ends 0 pi_roam start --port 8899 --host 127.0.0.1
			ends 0 pi_roam plugin list; says 'locbt.kit +required +/Library'; says 'locbt.models +required +/Library'
			ends 0 pi_roam config check
			says 'pi.mcp.files/lock +applied .*locked: machineFile, projectFile'; says 'pi.prompt.templates/lock +applied .*locked: user, project'
			for step in refuse withdraw list resume; do
				ends 0 u node "$V/pi-light-kit/hosts/roam/approvals/waiting-calls.mjs" $step /home/user/.local/share/pi/pis/default
			done
			ends 0 pi_roam stop
			chown 1000 "$V/pi-light-kit"; ends 1 pi_roam start --port 8899 --host 127.0.0.1; says 'uid 1000, mode 755: not owned by root'
			ends 1 u bash $S/mac-install.sh check
		`);
	});

	it("a waiting call does not survive the steps around an update, and calls stay refused until they are lifted", () => {
		scene(files, `
			install; ends 0 probe wait; says 'list with a waiting call: 1'; says 'withdraw: 0'; says 'list after the restart: 0'
			update; ends 0 probe updated; says 'before: .*every call is refused at the moment'; says 'after: .*pi-light-kit 98.0.0 .*found every part'
			[ ! -e /home/user/waiting.txt ] || fail 'the waiting call ran'
		`);
	});

	it("the commands in the guide stop, back up and restore Pi, and reach the waiting calls", () => {
		const blocks = readFileSync(join(REPO, "docs/mac-install.md"), "utf8").split("```").filter((block) => block.startsWith("sh\n")).map((block) => block.slice(3));
		const block = (text) => {
			const found = blocks.filter((one) => one.includes(text));
			assert.equal(found.length, 1, text);
			return found[0].replace(/^ {3}/gm, "");
		};
		const [names, backup, restore] = [block("waiting()"), block("BACKUP IS GOOD"), block("RESTORED")];
		const save = block("SAVED in");
		assert.ok(restore.startsWith("BACKUP="));
		const commands = { names, save, backup: names + backup, restore: `${names}BACKUP=$1\n${restore.slice(restore.indexOf("\n") + 1)}` };
		for (const [name, text] of Object.entries(commands)) writeFileSync(join(files, "roam", `${name}.sh`), text);
		scene(files, `
			G=/home/user/pi-light-roam; guide() { u bash -c ". $G/names.sh; $1" | sed 's/#.*/#(link)/'; return \${PIPESTATUS[0]}; }
			install; ends 0 guide 'pi_roam start --port 8899 --host 127.0.0.1'; ends 0 guide 'pi_roam list'; says '^default +running'
			ends 0 guide 'waiting refuse'; ends 0 guide 'waiting withdraw'; says '^CHECKED'; ends 0 guide 'waiting list'; says '^CHECKED'
			ends 0 guide 'pi_roam stop'; ends 0 guide 'pi_roam list'; says '^default +stopped'
			D="/home/user/Library/Application Support/Pi"; echo old >"$D/mark"; chown 1000 "$D/mark"
			ends 0 u bash $G/backup.sh; says 'BACKUP IS GOOD'; good=$(sed -n 's/^BACKUP IS GOOD: //p' /tmp/out); same "$(stat -c %a "$(dirname "$good")")" 700
			grep -q 'current=kit-v' "$(dirname "$good")/version.txt" || fail 'no version'
			ends 0 u bash $G/backup.sh; [ "$(sed -n 's/^BACKUP IS GOOD: //p' /tmp/out)" != "$good" ] || fail 'the same file'
			echo new >"$D/mark"; head -c 2000 "$good" >/tmp/short.tgz; ends 1 u bash $G/restore.sh /tmp/short.tgz; same "$(cat "$D/mark")" new
			ends 0 u bash $G/restore.sh "$good"; says RESTORED; same "$(cat "$D/mark")" old; same "$(cat /home/user/pi-data-aside-*/Pi/mark)" new
			ends 0 guide 'pi_roam start --port 8899 --host 127.0.0.1'; ends 0 guide 'waiting resume'; ends 0 guide 'pi_roam stop'
			sudo() { "$@"; }
			for round in 1 2; do cp "$P/pi.json" /tmp/policy; . $G/save.sh >/tmp/out; says 'SAVED in'; cmp /tmp/policy "$SAVED/pi.json"; cp /tmp/policy "$P/pi.json"; done
			rm "$P/pi.json"; [ "$(ls -d "$P"/saved-policy-* | wc -l)" = 2 ] || fail 'a saved policy is gone'
			ends 0 guide 'pi_roam start --port 8899 --host 127.0.0.1'; ends 0 guide 'pi_roam plugin list'; ! grep -q locbt /tmp/out || fail 'the kit is still there'
			ends 0 guide 'pi_roam stop'; mv "$D" "$D-away"; ! u bash $G/backup.sh >/tmp/out 2>&1 || fail 'a backup of nothing'; ! grep -q 'IS GOOD' /tmp/out || fail 'said good'
		`);
	});

	it("the gate answers the probe; with a broken kit no session starts, and rollback repairs it", () => {
		scene(files, `
			install; ends 0 probe look; says 'The self-check found every part of the gate'; says '^call 1: ---'; says 'Nobody can allow an agent to do that'
			update 0 broken.sh; ends 0 probe look; says 'the session does not start'
			ends 0 bash $S/broken.sh rollback <<<$'BROKEN\\nyes'; ends 0 probe look; says 'The self-check found every part of the gate'
		`);
	});
});
