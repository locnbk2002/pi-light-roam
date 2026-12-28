// The script run as a program, on made-up kits in a temporary folder that is also its home folder.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../link-skills.mjs", import.meta.url));

let home;
let config;
let link;
beforeEach(() => {
	home = realpathSync.native(mkdtempSync(join(tmpdir(), "link-skills-")));
	config = join(home, ".config", "pi");
	link = join(config, "skills", "kit");
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function run(args, env = {}) {
	const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
		encoding: "utf8",
		cwd: home,
		env: { PATH: process.env.PATH, HOME: home, ...env },
	});
	return { status, stdout, stderr };
}

function succeeds(args, env) {
	const result = run(args, env);
	assert.equal(result.status, 0, result.stderr);
	return result;
}

function refuses(args, why) {
	const result = run(args);
	assert.equal(result.status, 1, result.stdout);
	assert.match(result.stderr, why);
}

function skill(folder, name) {
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "SKILL.md"), `---\nname: ${name}\ndescription: Test.\n---\n`);
}

function makeKit(path, { name = "pi-light-kit", version = "1.0.0", skills = ["one", "two"] } = {}) {
	const folder = join(home, path);
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version }));
	for (const each of skills) skill(join(folder, "skills", each), each);
	return folder;
}

const entries = () => readdirSync(join(config, "skills")).sort();

it("changes nothing in a dry run, which is the default", () => {
	const kit = makeKit("kit");
	for (const flags of [[], ["--dry-run"]]) {
		assert.match(succeeds(["--kit", kit, ...flags]).stdout, /Would create: .*Dry run/s);
		assert.equal(existsSync(config), false);
	}
});

it("links the skills folder and says what it linked", () => {
	const kit = makeKit("kit");
	const { stdout } = succeeds(["--kit", "kit", "--apply"]);
	assert.equal(readlinkSync(link), join(kit, "skills"));
	assert.match(stdout, /Version 1\.0\.0, commit unknown, 2 skills/);
	assert.match(stdout, /Created: /);
	assert.match(stdout, /this machine only/);
});

it("changes nothing the second time", () => {
	const kit = makeKit("kit");
	succeeds(["--kit", kit, "--apply"]);
	const before = lstatSync(link);
	assert.match(succeeds(["--kit", kit, "--apply"]).stdout, /Nothing to change/);
	assert.equal(lstatSync(link).ino, before.ino);
	assert.equal(lstatSync(link).ctimeMs, before.ctimeMs);
});

it("uses the home folder's config whatever XDG_CONFIG_HOME says, and another folder when told", () => {
	const kit = makeKit("kit");
	const xdg = join(home, "xdg");
	succeeds(["--kit", kit, "--apply"], { XDG_CONFIG_HOME: xdg });
	assert.equal(existsSync(xdg), false);
	assert.equal(existsSync(link), true);
	succeeds(["--kit", kit, "--apply", "--config-dir", "other"]);
	assert.equal(readlinkSync(join(home, "other/skills/kit")), join(kit, "skills"));
	succeeds(["--remove", "--config-dir", "other"]);
	assert.deepEqual(readdirSync(join(home, "other/skills")), []);
	assert.equal(existsSync(link), true);
});

it("links to the real folder behind links, and replaces a link that went through one", () => {
	const kit = makeKit("v1");
	symlinkSync("v1", join(home, "current"));
	mkdirSync(join(config, "skills"), { recursive: true });
	symlinkSync(join(home, "current/skills"), link);
	assert.match(succeeds(["--kit", join(home, "current"), "--apply"]).stdout, /Changed: /);
	assert.equal(readlinkSync(link), join(kit, "skills"));
});

it("moves to another checkout and back, leaving other skills alone", () => {
	const old = makeKit("v1");
	const next = makeKit("v2", { version: "2.0.0", skills: ["one", "two", "three"] });
	const own = join(config, "skills/mine");
	skill(own, "mine");
	const text = readFileSync(join(own, "SKILL.md"), "utf8");
	succeeds(["--kit", old, "--apply"]);

	assert.match(succeeds(["--kit", next]).stdout, /Would change: /);
	assert.equal(readlinkSync(link), join(old, "skills"));
	assert.match(succeeds(["--kit", next, "--apply"]).stdout, /Version 2\.0\.0.*3 skills.*Changed: /s);
	assert.equal(readlinkSync(link), join(next, "skills"));
	succeeds(["--kit", old, "--apply"]);
	assert.equal(readlinkSync(link), join(old, "skills"));
	assert.deepEqual(entries(), ["kit", "mine"]);

	succeeds(["--remove"]);
	assert.deepEqual(entries(), ["mine"]);
	assert.equal(readFileSync(join(own, "SKILL.md"), "utf8"), text);
	assert.equal(existsSync(join(old, "skills/one/SKILL.md")), true);
});

it("removes a link to a checkout that is gone only when told which one", () => {
	const old = makeKit("the old kit");
	const next = makeKit("v2");
	succeeds(["--kit", old, "--apply"]);
	rmSync(old, { recursive: true });
	const confirm = `--remove --kit '${old}' --config-dir '${config}'`;
	for (const args of [["--remove"], ["--remove", "--kit", next], ["--kit", next], ["--kit", next, "--apply"]]) {
		const { status, stderr } = run(args);
		assert.equal(status, 1, args.join(" "));
		assert.ok(stderr.includes(join(old, "skills")) && stderr.includes(confirm), stderr);
		assert.equal(readlinkSync(link), join(old, "skills"));
	}
	assert.match(succeeds(["--remove", "--kit", `${old}/`]).stdout, /Removed: /);
	assert.deepEqual(entries(), []);
	assert.match(succeeds(["--remove"]).stdout, /Nothing to remove/);
	succeeds(["--kit", next, "--apply"]);
	assert.equal(readlinkSync(link), join(next, "skills"));
});

it("leaves somebody else's dead link alone, also when it looks like ours", () => {
	const kit = makeKit("kit");
	const target = join(home, "unmounted/skills");
	mkdirSync(join(config, "skills"), { recursive: true });
	symlinkSync(target, link);
	const before = lstatSync(link);
	for (const args of [["--remove"], ["--remove", "--kit", kit], ["--kit", kit], ["--kit", kit, "--apply"]]) {
		refuses(args, /no longer exists/);
	}
	assert.equal(readlinkSync(link), target);
	assert.equal(lstatSync(link).ino, before.ino);
	assert.deepEqual(entries(), ["kit"]);
});

it("leaves everything alone that is not its own link", () => {
	const kit = makeKit("kit");
	const other = makeKit("other", { name: "something-else" });
	const noPackage = join(home, "plain/skills");
	mkdirSync(noPackage, { recursive: true });
	const cases = {
		"a folder": [() => skill(link, "mine"), /real folder/],
		"a file": [() => writeFileSync(link, "mine"), /real file/],
		"a link to another package": [() => symlinkSync(join(other, "skills"), link), /not a kit/],
		"a link to a folder without a package": [() => symlinkSync(noPackage, link), /not a kit/],
		"a link to another folder of the kit": [() => symlinkSync(kit, link), /not a kit/],
		"a dead link of another form": [() => symlinkSync(join(home, "gone"), link), /not a kit/],
		"a dead relative link": [() => symlinkSync("gone/skills", link), /not a kit/],
	};
	for (const [what, [make, why]] of Object.entries(cases)) {
		mkdirSync(join(config, "skills"), { recursive: true });
		make();
		const seen = () => {
			const stat = lstatSync(link);
			return [stat.ino, stat.ctimeMs, stat.isDirectory() ? readdirSync(link) : []];
		};
		const before = seen();
		for (const args of [["--kit", kit], ["--kit", kit, "--apply"], ["--remove"]]) refuses(args, why);
		assert.deepEqual(seen(), before, what);
		assert.deepEqual(entries(), ["kit"], what);
		rmSync(link, { recursive: true });
	}
});

it("refuses a path that is not a usable kit", () => {
	const noSkills = makeKit("no-skills", { skills: [] });
	refuses(["--kit", noSkills, "--apply"], /no skills folder/);
	mkdirSync(join(noSkills, "skills/empty"), { recursive: true });
	refuses(["--kit", noSkills, "--apply"], /no skill /);
	refuses(["--kit", makeKit("other", { name: "something-else" }), "--apply"], /not the kit/);
	refuses(["--kit", join(home, "missing"), "--apply"], /cannot open the kit folder/);
	refuses(["--kit", join(makeKit("kit"), "skills"), "--apply"], /not the kit/);
	const linked = makeKit("linked", { skills: [] });
	symlinkSync(join(home, "kit/skills"), join(linked, "skills"));
	refuses(["--kit", linked, "--apply"], /itself a link/);
	const broken = makeKit("broken");
	writeFileSync(join(broken, "package.json"), "{");
	refuses(["--kit", broken, "--apply"], /cannot read .*package\.json/);
	assert.equal(existsSync(config), false);
});

it("refuses Roam's own install folders, also through a link", () => {
	const copy = makeKit(".local/share/pi/pis/default/plugin-copies/abc");
	refuses(["--kit", copy, "--apply"], /install folders/);
	symlinkSync(copy, join(home, "shortcut"));
	refuses(["--kit", join(home, "shortcut"), "--apply"], /install folders/);
	assert.equal(existsSync(config), false);
});

it("refuses to write into the kit when the skills folder leads there", () => {
	const kit = makeKit("kit");
	mkdirSync(config, { recursive: true });
	symlinkSync(join(kit, "skills"), join(config, "skills"));
	refuses(["--kit", kit, "--apply"], /leads into the kit/);
	assert.deepEqual(readdirSync(join(kit, "skills")).sort(), ["one", "two"]);
});

it("reports skills of the same name in the skills folder and still links", () => {
	const kit = makeKit("kit", { skills: ["one", "two", "three"] });
	const skills = join(config, "skills");
	skill(join(skills, "group/renamed"), '"one"');
	mkdirSync(join(skills, "two"), { recursive: true });
	writeFileSync(join(skills, "two/SKILL.md"), "No frontmatter: the folder's name counts.\n");
	writeFileSync(join(skills, "loose.md"), "---\nname: three # comment\n---\n");
	skill(join(skills, "mine"), "mine");
	symlinkSync("..", join(skills, "group/loop"));
	symlinkSync("nowhere", join(skills, "dead"));
	// The second run finds the kit's own link there, which is no clash.
	for (let i = 0; i < 2; i++) {
		const lines = succeeds(["--kit", kit, "--apply"]).stderr.trim().split("\n");
		const clashes = lines.filter((line) => line.includes("clashes with"));
		assert.equal(clashes.length, 3, lines.join("\n"));
		assert.match(clashes.join("\n"), /"one".*renamed.*"three".*loose\.md.*"two"/s);
		assert.equal(lines.filter((line) => line.includes("not checked")).length, 1);
	}
});

it("works with a kit it can only read", () => {
	const kit = makeKit("kit");
	const folders = [join(kit, "skills/one"), join(kit, "skills/two"), join(kit, "skills"), kit];
	for (const folder of folders) chmodSync(folder, 0o555);
	try {
		succeeds(["--kit", kit, "--apply"]);
		succeeds(["--kit", kit, "--apply"]);
		succeeds(["--remove"]);
	} finally {
		for (const folder of folders) chmodSync(folder, 0o755);
	}
});

it("names the kit's own commit, not that of a repository around it", () => {
	const kit = makeKit("outer/kit");
	const git = (folder, ...args) => {
		const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
		const result = spawnSync("git", ["-C", folder, ...identity, ...args], {
			encoding: "utf8",
			env: { PATH: process.env.PATH, HOME: home },
		});
		assert.equal(result.status, 0, result.stderr);
		return result.stdout.trim();
	};
	const commit = (folder) => {
		git(folder, "init", "--quiet");
		git(folder, "commit", "--quiet", "--allow-empty", "--message", folder);
		return git(folder, "rev-parse", "HEAD");
	};
	commit(join(home, "outer"));
	assert.match(succeeds(["--kit", kit]).stdout, /commit unknown/);
	const own = commit(kit);
	assert.ok(succeeds(["--kit", kit]).stdout.includes(`commit ${own}`));
});

it("keeps the old link and leaves nothing behind when it cannot write", { skip: process.getuid?.() === 0 }, () => {
	const old = makeKit("v1");
	const next = makeKit("v2");
	succeeds(["--kit", old, "--apply"]);
	const skills = join(config, "skills");
	chmodSync(skills, 0o555);
	try {
		refuses(["--kit", next, "--apply"], /EACCES/);
		refuses(["--remove"], /EACCES/);
	} finally {
		chmodSync(skills, 0o755);
	}
	assert.deepEqual(entries(), ["kit"]);
	assert.equal(readlinkSync(link), join(old, "skills"));
});

it("explains a wrong command line", () => {
	const wrong = [[], ["--apply"], ["--kit", "x", "--apply", "--remove"], ["--what"], ["--remove", "--config-dir", ""]];
	for (const args of wrong) {
		const result = run(args);
		assert.equal(result.status, 2, args.join(" "));
		assert.match(result.stderr, /usage:/);
	}
	assert.match(succeeds(["--help"]).stdout, /usage:/);
});
