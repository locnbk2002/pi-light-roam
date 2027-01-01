// scripts/mac-install.sh as root on a small system of its own (mac-system.sh), where files really belong to root or to a
// user. Needs Linux with user namespaces. The first tests use a made-up kit; the last ones the real kit and Pi Roam.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { MEMORY } from "./memory.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = readFileSync(join(REPO, "scripts/mac-install.sh"), "utf8");
/** The last script that also put the models plugin into the device policy. Such installations exist. */
const EARLIER = execFileSync("git", ["-C", REPO, "show", "03c79a89976b2b93b0212b630ce2adb984aaa64e:scripts/mac-install.sh"], { encoding: "utf8" });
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
KIT=/home/user/.pi/agent/git/github.com/locnbk2002/pi-light-kit; C=/home/user/.config/pi; LINK=$C/skills/kit
u() { setpriv --reuid 1000 --regid 1000 --clear-groups env -i HOME=/home/user USER=user SHELL=/bin/sh PATH=$NPM/srv/bin:/usr/bin:/bin "$@"; }
NPM=; with_npm() { NPM=/srv/npm-bin:; }
snap() { { cat "$P/pi.json"; readlink $LINK; ls -A "$P" "$B"; } 2>&1 || true; }
fail() { echo "FAILED: $*"; tail -n 20 /tmp/out; exit 1; }
ends() { local want=$1 code=0; shift; "$@" >/tmp/out 2>&1 || code=$?; [ $code = $want ] || fail "$* ended with $code, not $want"; }
says() { grep -qE -- "$1" /tmp/out || fail "not said: $1"; }
same() { [ "$1" = "$2" ] || fail "changed: $1 / $2"; }
install() { ends 0 bash $S/mac-install.sh install <<<yes; }
unlock() { rmdir "$P/.pi-light-lock"; }
update() { ends \${1:-0} bash $S/\${2:-mac-install-2.sh} update <<<$'CHECKED\\nyes'; }
pi_roam() { u node /srv/node_modules/@earendil-works/pi-roam/dist/pi-roam.js "$@" | sed 's/#.*/#(link)/'; return \${PIPESTATUS[0]}; }
probe() { (cd /srv && u node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register mac-probe.mjs "$@"); }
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
/** The script, or an earlier one, with other pins. */
const pinned = (KIT_TAG, KIT_COMMIT, script = SCRIPT) =>
	Object.entries({ KIT_TAG, KIT_COMMIT }).reduce((text, [name, value]) => text.replace(new RegExp(`^${name}=.*$`, "m"), `${name}=${value}`), script);

// The two repositories as Pi Roam sees them on GitHub: Git itself takes their addresses to folders of this system.
const GITHUB = `
KIT_GIT=git:github.com/locnbk2002/pi-light-kit; ROAM=/home/user/pi-light-roam; ROAM_GIT=git:github.com/locnbk2002/pi-light-roam
publish() { u git -C "$1" push -qf "/home/user/remotes/\${1##*/}" "$2:refs/heads/main"; }
for one in $KIT $ROAM; do u git init -q --bare -b main "/home/user/remotes/\${one##*/}"; publish $one main; done
u git config --global url.file:///home/user/remotes/.insteadOf https://github.com/locnbk2002/
with_npm; mkdir -p "$P"
start() { ends 0 pi_roam start --port 8899 --host 127.0.0.1; }
sources() { u mkdir -p $C/server/default; printf '{ "plugins": { "sources": [%s] } }' "$(printf ', "%s"' "$@" | cut -c 3-)" | u tee $C/server/default/pi.json >/dev/null; }
# Waits until Pi Roam lists a plugin so and runs it: it fetches the sources after its start.
lists() { local n; for n in $(seq 100); do ends 0 pi_roam plugin list; ! grep -v 'not running' /tmp/out | grep -qE -- "$1" || return 0; sleep 0.2; done; fail "not listed: $1"; }
gone() { local n; for n in $(seq 100); do ends 0 pi_roam plugin list; grep -q -- "$1" /tmp/out || return 0; sleep 0.2; done; fail "still listed: $1"; }
# The commands and texts of the guides, as somebody copies them. TextEdit is not here: the file it would open is empty.
guide() { u bash -c ". $ROAM/names.sh; $1" | sed 's/#.*/#(link)/'; return \${PIPESTATUS[0]}; }
printf '#!/bin/sh\\n[ "$1" = -e ] && [ -e "$2" ] && [ ! -s "$2" ] || exit 1\\n' >/srv/bin/open; chmod 755 /srv/bin/open
`;

/** The one block of commands or JSON in the guide `name` that has `text`, as somebody copies it. */
function inGuide(name, text) {
	const blocks = readFileSync(join(REPO, "docs", name), "utf8").split("```").filter((_, at) => at % 2 === 1);
	const found = blocks.map((block) => block.replace(/^ {3}/gm, "").replace(/^\w+\n/, "")).filter((block) => block.includes(text));
	assert.equal(found.length, 1, text);
	return found[0];
}

let scenes = 0;
/**
 * Runs `text` as root on a new small system made from the folders in `files`, which it only reads. Each system has its own
 * files, processes, ports and network, so several can run at once.
 */
async function scene(files, text) {
	const script = join(folder, `scene-${++scenes}.sh`);
	writeFileSync(script, `${PRELUDE}\n${text}\necho THE END\n`);
	const system = fileURLToPath(new URL("./mac-system.sh", import.meta.url));
	const args = [...NAMESPACES, "sh", system, join(folder, "root"), join(REPO, "node_modules"), files, process.execPath, script];
	const { error, stdout, stderr } = await new Promise((done) => {
		const options = { encoding: "utf8", timeout: 280_000, maxBuffer: 16 * 1024 * 1024 };
		execFile("unshare", args, options, (error, stdout, stderr) => done({ error, stdout, stderr })).stdin.end();
	});
	assert.ok(error === null && stdout.endsWith("THE END\n"), `ended with ${error?.signal ?? error?.code ?? 0}\n${stdout}\n${stderr}`);
}

/** How many scenes run at a time. Those with the real Pi Roam take up to a GB each, beside the other test files. */
const AT_ONCE = { script: 4, roam: MEMORY < 4 ? 1 : 2 };

describe("with a made-up kit", { skip, concurrency: AT_ONCE.script }, () => {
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
		writeFileSync(join(roam, "plugins/models/plugin.json"), '{ "name": "locbt.models" }');
		writeFileSync(join(roam, "package.json"), '{ "chord": { "plugins": ["plugins/models"] } }');
		for (const name of ["link-skills.mjs", "listed-plugins.mjs"]) cpSync(join(REPO, "scripts", name), join(roam, "scripts", name));
		const models = commit(roam);
		const next = pinned("v0.2.0", commits[1]);
		const earlier = EARLIER.replace(/^MODELS_COMMIT=.*$/m, `MODELS_COMMIT=${models}`);
		const versions = {
			"mac-install.sh": pinned("v0.1.0", commits[0]),
			"mac-install-2.sh": next,
			"earlier.sh": pinned("v0.1.0", commits[0], earlier),
			"moved-tag.sh": pinned("v0.2.0", commits[0]),
		};
		// Stops the update at different moments: an ordinary failure, and one that leaves no time to clean up.
		const moments = { copying: '\tgrep -q "\\"version\\"', built: '\t\tneed_version "$VERSION"\n\tfi\n}', linked: '\tmv -f "$NEXT"' };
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

	it("installs only committed files, for root alone, and check changes nothing", async () => {
		await scene(files, `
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

	it("updates, rolls back, updates again to the same version, and removes", async () => {
		await scene(files, `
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

	it("keeps the working version when an update stops in the middle, and can be run again", async () => {
		await scene(files, `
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
		await scene(files, `
			ends 1 bash $S/fail-linked.sh install <<<yes; [ ! -L $LINK ] && [ ! -e "$P/pi.json" ] || fail 'not undone'
			u mkdir -p /home/user/.config/pi/skills; u ln -s $KIT/skills $LINK
			ends 1 bash $S/fail-linked.sh install <<<yes; same "$(readlink $LINK)" $KIT/skills
		`);
	});

	it("updates an installation that has the models plugin in the policy, and goes back to it", async () => {
		await scene(files, `
			ends 0 bash $S/earlier.sh install <<<yes; grep -q '/models"' "$P/pi.json" || fail 'not as before'; before=$(snap); policy=$(tail -n +2 "$P/pi.json"); skills=$(readlink $LINK)
			ends 0 u bash $S/mac-install.sh check; update 1 fail-linked.sh; same "$before" "$(snap)"
			update 0 mac-install.sh; ! grep -q '/models"' "$P/pi.json" || fail 'still in the policy'; ends 0 u bash $S/mac-install.sh check
			ends 0 bash $S/mac-install.sh rollback <<<$'CHECKED\\nyes'; same "$(tail -n +2 "$P/pi.json")" "$policy"; same "$(readlink $LINK)" "$skills"
			ends 0 u bash $S/mac-install.sh check; V=$(echo "$B"/kit-*-models-*); mv "$V/models" /tmp/; ends 1 u bash $S/mac-install.sh check; says 'is not complete'; mv /tmp/models "$V/"
			update; ends 0 bash $S/mac-install-2.sh remove <<<$'CHECKED\\nyes'; [ ! -L $LINK ] && [ -z "$(ls -A "$P")" ] || fail 'something is left'
		`);
	});

	it("stops when a pi.json names a plugin of the version too, however it is written, and only then", async () => {
		const doubles = [
			...["git:github.com/o/pi-light-roam", "git:github.com/o/pi-light-roam/", "git:GitHub.com/O/Pi-Light-Roam.git", "https://github.com/o/pi-light-roam.git@v0.1.1"],
			...["ssh://git@github.com:22/o/pi-light-roam@heads/main", "git@github.com:o/pi-light-roam.git", "git:git@github.com:o/pi-light-roam/", "git:github.com/o/pi-light-kit"],
			...["/home/user/pi-light-roam", "~/pi-light-roam/plugins/models", "../../../../pi-light-roam/plugins/models", "dir:/home/user/pi-light-roam/plugins/models"],
		];
		const others = '// "git:github.com/o/pi-light-kit",\n"git:github.com/pi-light-roam/other", "git:github.com/o/pi-light-roam-2", "npm:pi-light-roam", // "x\n"~/not-there",';
		await scene(files, `
			write() { u mkdir -p $C/server/$1; u tee $C/server/$1/pi.json >/dev/null; }; list() { echo "{ \\"plugins\\": { \\"sources\\": [ $1 ], }, }"; }
			ends 0 bash $S/earlier.sh install <<<yes; update; before=$(snap); u mkdir $C/server; u touch $C/server/.DS_Store
			for one in ${doubles.map((one) => `'${one}'`).join(" ")}; do
				list "\\"$one\\"" | write studio; ends 1 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'; says '^STOPPED: .*server/studio/pi.json lists '; same "$before" "$(snap)"
			done
			list '"git:github.com/o/pi-light-roam"' | write studio; ends 0 u bash $S/mac-install-2.sh check
			list '"git:github.com/o/pi-light-kit/"' | write studio; ends 1 u bash $S/mac-install-2.sh check; says 'NO +no pi.json lists'; says 'studio/pi.json lists pi-light-kit'
			for bad in '{ "plugins": ' '{ "plugins": { "sources": "git:x" } }'; do echo "$bad" | write studio; ends 1 bash $S/mac-install-2.sh rollback; says 'studio/pi.json (is not|are not)'; same "$before" "$(snap)"; done
			chmod 0 $C/server/studio/pi.json; ends 1 bash $S/mac-install-2.sh rollback; says 'permission denied.*studio/pi.json'; chmod 644 $C/server/studio/pi.json
			list "$(printf '${others.replaceAll("\n", "\\n")}')" | write studio; u touch $C/server/studio/empty; : | write default
			ends 0 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'; says 'cannot see a plugin source that was added on'; ends 0 u bash $S/mac-install-2.sh check
			list '"git:github.com/o/pi-light-roam"' | write default; ends 1 u bash $S/mac-install-2.sh check; says 'default/pi.json lists pi-light-roam, which brings locbt.models'
			ends 0 bash $S/mac-install-2.sh remove <<<$'CHECKED\\nyes'; install; says 'cannot see a plugin source that was added on'
		`);
	});

	it("finds the plugins of a folder source as Pi Roam does, and stops when it cannot tell or cannot read", async () => {
		const [found, free, unclear] = [
			[["plugins/*"], ["./plugins/mod?ls"], ["*/models"], ["plugins/*", "!plugins/other"], ["plugins/*", "!models"]],
			[["plugins/o*"], ["plugins/*", "!plugins/models"], ["plugins/*", "!./plugins/m*"], ["*"], []],
			[["plugins/**"], ["plugins/{models,other}"], ["plugins/*", "!plugins/[m]*"], "plugins/models", [1]],
		].map((lists) => lists.map((plugins) => `'${JSON.stringify({ chord: { plugins } })}'`).join(" "));
		await scene(files, `
			ends 0 bash $S/earlier.sh install <<<yes; update; before=$(snap); X=/home/user/some; u mkdir -p $C/server/default $X/plugins/models $X/plugins/other $X/plugins/.hidden
			echo '{ "plugins": { "sources": ["/home/user/some"] } }' | u tee $C/server/default/pi.json >/dev/null; echo '{ "name": "locbt.models" }' | u tee $X/plugins/models/plugin.json $X/plugins/.hidden/plugin.json >/dev/null
			back() { ends 1 timeout 20 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'; says "^STOPPED: .*$1"; same "$before" "$(snap)"; }
			for one in ${found}; do echo "$one" >$X/package.json; back 'default/pi.json lists /home/user/some, which brings locbt.models'; done
			for one in ${unclear}; do echo "$one" >$X/package.json; back '/home/user/some/package.json'; done
			rm $X/package.json; mkfifo $X/package.json; back '/home/user/some/package.json is not a regular file'; ends 1 timeout 20 bash $S/mac-install-2.sh install; rm $X/package.json
			mkfifo $X/plugin.json; back '/home/user/some/plugin.json is not a regular file'; rm $X/plugin.json
			mv $C/server/default/pi.json /tmp/; mkfifo $C/server/default/pi.json; back 'default/pi.json is not a regular file'; rm $C/server/default/pi.json; mv /tmp/pi.json $C/server/default/
			for one in ${free}; do echo "$one" >$X/package.json; ends 0 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'; update; done
		`);
	});

	it("looks again after the questions, and then leaves nothing half done", async () => {
		await scene(files, `
			late() {
				rm -f /tmp/answers; mkfifo /tmp/answers; bash $S/$1 $2 </tmp/answers >/tmp/out 2>&1 & run=$!
				exec 7>/tmp/answers; until grep -q "$3" /tmp/out; do sleep 0.1; done
				echo "{ \\"plugins\\": { \\"sources\\": [\\"git:github.com/o/$4\\"] } }" | u tee $C/server/default/pi.json >/dev/null
				printf "$5" >&7; exec 7>&-; ! wait $run || fail "$2 did not stop"; says "STOPPED: .*lists $4"; rm $C/server/default/pi.json
			}
			u mkdir -p $C/server/default; late mac-install.sh install 'Type yes' pi-light-kit 'yes\\n'; [ ! -L $LINK ] && [ "$(ls -A "$P")" = pi-light ] && [ -z "$(ls "$B")" ] || fail 'something is left'
			ends 0 bash $S/earlier.sh install <<<yes; before=$(snap); late mac-install.sh update 'Type CHECKED' pi-light-kit 'CHECKED\\nyes\\n'; same "$before" "$(snap)"
			update; before=$(snap); late mac-install-2.sh rollback 'Type CHECKED' pi-light-roam 'CHECKED\\nyes\\n'; same "$before" "$(snap)"
		`);
	});

	it("lets no second run in while one is at work", async () => {
		await scene(files, `
			mkfifo /tmp/answers; bash $S/mac-install.sh install </tmp/answers >/tmp/first 2>&1 & first=$!
			exec 7>/tmp/answers; until grep -q 'Type yes' /tmp/first; do sleep 0.1; done
			for c in install update rollback remove; do ends 1 bash $S/mac-install.sh $c <<<$'CHECKED\\nyes'; says 'another run'; done
			echo yes >&7; exec 7>&-; wait $first || fail 'the first run'
			ends 0 u bash $S/mac-install.sh check; [ ! -e "$P/.pi-light-lock" ] || fail 'the lock stayed'
			before=$(snap); ends 1 bash $S/mac-install.sh install; same "$before" "$(snap)"
		`);
	});

	it("removes only what is its own, also after an interruption", async () => {
		await scene(files, `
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

	it("can finish a rollback that was killed after the link", async () => {
		await scene(files, `
			install; update; ends 137 bash $S/kill-linked.sh rollback <<<$'CHECKED\\nyes'; unlock
			ends 1 u bash $S/mac-install.sh check; says 'run the same command again'
			ends 0 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'; ends 0 u bash $S/mac-install.sh check
		`);
	});

	it("on macOS stops at an access list that lets others write, and when it cannot read one", async () => {
		await scene(files, `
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

	it("does not compare with a version on the disk before it knows that it is root's alone", async () => {
		await scene(files, `
			install; update; ends 0 bash $S/mac-install-2.sh rollback <<<$'CHECKED\\nyes'
			ln -s /etc/passwd "$(echo "$B"/kit-v0.2.0-*)/pi-light-kit/link"; update 1; says "not root's alone"
		`);
	});

	it("stops at a policy it did not write", async () => {
		await scene(files, `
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

	it("stops at folders others can write, at a moved tag, at a foreign link and without sudo", async () => {
		await scene(files, `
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

	it("takes no other content for the pinned commit", async () => {
		await scene(files, `
			u git -C $KIT replace v0.1.0^{commit} v0.2.0^{commit}
			ends 1 bash $S/mac-install.sh install <<<yes; [ ! -e "$P/pi.json" ] && [ ! -e "$B"/kit-* ] || fail 'not undone'
			u git -C $KIT replace -d v0.1.0; install; grep -q '"0.1.0"' "$B"/kit-*/pi-light-kit/plugin.json || fail 'other files'
		`);
	});
});

const kitIsThere = spawnSync("git", ["-C", REAL_KIT, "cat-file", "-e", `${pin("KIT_COMMIT")}^{commit}`]).status === 0;
const skipReal = skip || (kitIsThere ? false : "no checkout of the kit; name one in PI_LIGHT_KIT");

describe("with the real kit and Pi Roam", { skip: skipReal, concurrency: AT_ONCE.roam }, () => {
	let files;
	/** The names of this repository's plugins. */
	let plugins;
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
		writeFileSync(join(roam, "scripts/earlier.sh"), EARLIER);
		cpSync(join(REPO, "scripts/listed-plugins.mjs"), join(roam, "scripts/listed-plugins.mjs"));
		const names = inGuide("mac-install.md", "waiting()");
		const restore = inGuide("mac-install.md", "RESTORED");
		assert.ok(restore.startsWith("BACKUP="));
		const copied = {
			"names.sh": names,
			"save.sh": inGuide("mac-install.md", "SAVED in"),
			"backup.sh": names + inGuide("mac-install.md", "BACKUP IS GOOD"),
			"restore.sh": `${names}BACKUP=$1\n${restore.slice(restore.indexOf("\n") + 1)}`,
			"open.sh": inGuide("mac-install.md", "open -e"),
			"strict.json": inGuide("mac-install.md", '"sources"'),
			"open-github.sh": inGuide("install-from-github.md", "open -e"),
			"github.json": inGuide("install-from-github.md", '"sources"'),
			"link.sh": inGuide("install-from-github.md", "ln -sfn"),
		};
		for (const [name, text] of Object.entries(copied)) writeFileSync(join(roam, name), text);
		// What GitHub has: the kit, and this repository as it is, later with one more plugin.
		git(kit, "checkout", "-q", pin("KIT_COMMIT"));
		// npm looks up also the packages it leaves out, unless the repository has npm's lock file, and here is no network.
		const { devDependencies, ...published } = JSON.parse(readFileSync(join(kit, "package.json"), "utf8"));
		writeFileSync(join(kit, "package.json"), JSON.stringify(published));
		commit(kit);
		git(kit, "branch", "-f", "main");
		git(roam, "checkout", "-q", "--detach");
		git(roam, "branch", "-f", "main");
		const listed = JSON.parse(readFileSync(join(roam, "package.json"), "utf8"));
		plugins = listed.chord.plugins.map((path) => JSON.parse(readFileSync(join(roam, path, "plugin.json"), "utf8")).name);
		mkdirSync(join(roam, "plugins/later"));
		writeFileSync(join(roam, "plugins/later/plugin.json"), JSON.stringify({ name: "locbt.later", version: "1.0.0", title: "Later", description: "For a test." }));
		writeFileSync(join(roam, "plugins/later/server.ts"), "import { defineFacet } from '@earendil-works/pi-roam/v1';\nexport default defineFacet(() => {});\n");
		listed.chord.plugins.push("plugins/later");
		writeFileSync(join(roam, "package.json"), JSON.stringify(listed));
		git(roam, "add", "plugins", "package.json");
		git(roam, "commit", "-qm", "x");
		git(roam, "branch", "later");
	});

	it("Pi Roam takes the installed folders, locks the switches, and refuses a kit that is not root's", async () => {
		await scene(files, `
			install; V=$(echo "$B"/kit-*)
			ends 0 pi_roam start --port 8899 --host 127.0.0.1
			ends 0 pi_roam plugin list; says 'locbt.kit +required +/Library'; ! grep -q locbt.models /tmp/out || fail 'an optional plugin in the policy'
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

	it("the strict guide brings the optional plugins with the first start, each with a switch, and its way back leaves one model list", async () => {
		await scene(files, `${GITHUB}
			ends 0 bash $S/earlier.sh install <<<yes; update 0 mac-install.sh; ends 0 u bash $ROAM/open.sh; u cp $ROAM/strict.json $C/server/default/pi.json; start; lists 'locbt.models +on +git:'
			ends 0 pi_roam plugin list; says 'locbt.cli-sync +on +git:'; says 'locbt.kit +required +/Library'; ends 1 pi_roam plugin off locbt.kit; says 'required'
			ends 0 pi_roam plugin off locbt.models; ends 0 pi_roam plugin list; says 'locbt.models +off'; says 'locbt.cli-sync +on'
			sources; gone locbt.models; ends 0 pi_roam stop; ends 0 bash $S/mac-install.sh rollback <<<$'CHECKED\\nyes'
			start; ends 0 pi_roam plugin list; says 'locbt.models +required +/Library'; ends 0 pi_roam stop
		`);
	});

	it("a source added in Pi stops the start after going back to a version with the model list, and update repairs it", async () => {
		await scene(files, `${GITHUB}
			ends 0 bash $S/earlier.sh install <<<yes; update 0 mac-install.sh; start; ends 0 pi_roam plugin install $ROAM_GIT --yes; lists 'locbt.models +on +git:'; ends 0 pi_roam stop
			ends 0 bash $S/mac-install.sh rollback <<<$'CHECKED\\nyes'; says 'cannot see a plugin source'
			ends 1 pi_roam start --port 8899 --host 127.0.0.1; says '"locbt.models" is also claimed'
			ends 0 bash $S/mac-install.sh update <<<$'BROKEN\\nyes'; start; lists 'locbt.models +on +git:'
			ends 0 pi_roam plugin remove $ROAM_GIT; gone locbt.models; ends 0 pi_roam stop; ends 0 bash $S/mac-install.sh rollback <<<$'CHECKED\\nyes'; start; ends 0 pi_roam stop
		`);
	});

	it("the guide for GitHub brings both; an update adds a new plugin and keeps the switches; a tag goes back", async () => {
		await scene(files, `${GITHUB}
			ends 0 u bash $ROAM/open-github.sh; u cp $ROAM/github.json $C/server/default/pi.json; start; lists 'locbt.kit +on +git:'; lists 'locbt.cli-sync +on +git:'
			ends 0 u bash $ROAM/link.sh; [ -e $LINK/cook/SKILL.md ] || fail 'the link in the guide'
			ends 0 pi_roam config check; says 'pi.mcp.files/lock +applied'; says 'pi.prompt.templates/lock +applied'
			ends 0 pi_roam plugin off locbt.models; u git -C /home/user/remotes/pi-light-roam tag v0.0.1 main; publish $ROAM later; ends 0 pi_roam plugin update $ROAM_GIT
			ends 0 pi_roam plugin list; says 'locbt.models +off'; says 'locbt.cli-sync +on'; says 'locbt.later +on'
			sources $KIT_GIT $ROAM_GIT@v0.0.1; lists 'locbt.cli-sync +on +.*@v0.0.1'; ends 0 pi_roam plugin list; says 'locbt.models +off'; gone locbt.later; ends 0 pi_roam stop
		`);
	});

	it("the guides lead from GitHub to the strict way and back, and calls stay refused on the way until they are lifted", async () => {
		await scene(files, `${GITHUB}
			u mkdir -p $C/server/default; u cp $ROAM/github.json $C/server/default/pi.json; start; lists 'locbt.kit +on +git:'; ends 0 u bash $ROAM/link.sh; ends 0 pi_roam stop
			ends 1 bash $S/mac-install.sh install <<<yes; says 'default/pi.json lists pi-light-kit'; [ ! -e "$P/pi.json" ] || fail 'installed'
			u sed -i 's/"git:[^"]*pi-light-kit", //' $C/server/default/pi.json; grep -q pi.mcp.files $C/server/default/pi.json || fail 'no locks'
			install; start; lists 'locbt.models +on +git:'; ends 0 pi_roam plugin list; says 'locbt.kit +required +/Library'
			ends 0 guide 'waiting refuse'; ends 0 guide 'waiting withdraw'; says '^CHECKED'; ends 0 pi_roam stop; start; ends 0 guide 'waiting list'; says '^CHECKED'; ends 0 pi_roam stop
			ends 0 bash $S/mac-install.sh remove <<<$'CHECKED\\nyes'; u cp $ROAM/github.json $C/server/default/pi.json; start; lists 'locbt.kit +on +git:'; lists 'locbt.models +on +git:'
			ends 0 u bash $ROAM/link.sh; ends 0 guide 'waiting list'; says '^CHECKED'; ends 0 guide 'waiting resume'; ends 1 guide 'waiting list'; ends 0 pi_roam config check; says 'pi.prompt.templates/lock +applied'; ends 0 pi_roam stop
		`);
	});

	const ways = {
		"from GitHub": "ends 0 probe switches $KIT_GIT $ROAM_GIT; says '^locbt.kit: free on'",
		"with the kit in the policy": "install; ends 0 probe switches $ROAM_GIT; says '^locbt.kit: required'",
	};
	for (const [way, probe] of Object.entries(ways)) {
		it(`the gate answers the probe with this repository's plugins on, each one off, and all off, ${way}`, async () => {
			await scene(files, `${GITHUB}
				${probe}
				same "$(grep -c '^--- off: ' /tmp/out)" ${plugins.length + 2}; same "$(grep -c 'The self-check found every part of the gate' /tmp/out)" ${plugins.length + 2}
				for name in ${plugins.join(" ")}; do same "$(grep -c "^$name: free off" /tmp/out)" 2; same "$(grep -c "^$name: free on" /tmp/out)" ${plugins.length}; done
			`);
		});
	}

	it("a model list survives when its plugin comes from the policy, Git, a folder and the policy again, and when it is switched off and on", async () => {
		const list = '^list: .*"models":\\[.*"p-1".*"My account".*"model-1".*"high".*"p-2".*"roles":\\{"counsel":.*"model-2"';
		await scene(files, `${GITHUB}
			ends 0 bash $S/earlier.sh install <<<yes; ends 0 probe make-list; says 'locbt.models: required'; update 0 mac-install.sh
			state() { sed -n "/^--- after switching $1\$/,/^---\\|^list/s/^locbt.models: //p" /tmp/out; }
			for from in $ROAM_GIT $ROAM/plugins/models; do ends 0 probe read-list $from; same "$(state off)" 'free off'; same "$(state on)" 'free on'; says '${list}'; done
			ends 0 bash $S/mac-install.sh rollback <<<$'CHECKED\\nyes'; ends 0 probe read-list; says '^not switched off'; same "$(state off)" required; says '${list}'
		`);
	});

	it("a waiting call does not survive the steps around an update, and calls stay refused until they are lifted", async () => {
		await scene(files, `
			install; ends 0 probe wait; says 'list with a waiting call: 1'; says 'withdraw: 0'; says 'list after the restart: 0'
			update; ends 0 probe updated; says 'before: .*every call is refused at the moment'; says 'after: .*pi-light-kit 98.0.0 .*found every part'
			[ ! -e /home/user/waiting.txt ] || fail 'the waiting call ran'
		`);
	});

	it("the commands in the guide stop, back up and restore Pi, and reach the waiting calls", async () => {
		await scene(files, `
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

	it("the gate answers the probe; with a broken kit no session starts, and rollback repairs it", async () => {
		await scene(files, `
			install; ends 0 probe look; says 'The self-check found every part of the gate'; says '^call 1: ---'; says 'Nobody can allow an agent to do that'
			update 0 broken.sh; ends 0 probe look; says 'the session does not start'
			ends 0 bash $S/broken.sh rollback <<<$'BROKEN\\nyes'; ends 0 probe look; says 'The self-check found every part of the gate'
		`);
	});
});
