#!/usr/bin/env node
// Links the pi-light kit's skills into Pi Roam: one link, <config>/skills/kit, straight to <kit>/skills. The whole
// folder is linked because skills refer to each other as ../other-skill/. It writes in <config>/skills only, so the
// kit may be read-only and belong to another user.

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	renameSync,
	statSync,
	symlinkSync,
	unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

const KIT_PACKAGE = "pi-light-kit";
const LINK_NAME = "kit";
// In a Pi's data folder: Roam installs each version of a Git or npm source here, and deletes the old ones.
const ROAM_INSTALL_FOLDERS = ["plugin-copies", "plugin-sources"];
const USAGE = `usage: node scripts/link-skills.mjs --kit <path> [--dry-run | --apply] [--config-dir <folder>]
       node scripts/link-skills.mjs --remove [--kit <path>] [--config-dir <folder>]

  --dry-run      show what --apply would do (the default)
  --apply        create the link, or point it at this kit
  --remove       remove the link; when the kit it points to is gone, --kit must name that kit's old path
  --config-dir   Pi's config folder (default: ~/.config/pi)`;

/** Something this script won't do, with a message for the person running it. */
class Refused extends Error {}

const missing = (error) => error.code === "ENOENT" || error.code === "ENOTDIR";

/** Whether `path` is `folder` or below it; both real paths. */
function within(path, folder) {
	const way = relative(folder, path);
	return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/** The package.json in `folder`; undefined when there is none. */
function packageOf(folder) {
	const path = join(folder, "package.json");
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		if (missing(error)) return undefined;
		throw new Refused(`cannot read ${path}: ${error.message}`);
	}
}

/** The kit at `path`, checked: its real folder, version, commit and skills. */
function kitAt(path) {
	let folder;
	try {
		// The real path: Roam doesn't notice when a link in the middle of the path is swapped.
		folder = realpathSync.native(path);
	} catch (error) {
		throw new Refused(`cannot open the kit folder ${path}: ${error.message}`);
	}
	if (folder.split(sep).some((part) => ROAM_INSTALL_FOLDERS.includes(part))) {
		throw new Refused(`${folder} is in one of Pi Roam's own install folders, which it cleans up; use a checkout`);
	}
	const manifest = packageOf(folder);
	if (manifest?.name !== KIT_PACKAGE) {
		throw new Refused(`${folder} is not the kit: it has no package.json named ${KIT_PACKAGE}`);
	}
	const target = join(folder, "skills");
	if (!existsSync(target)) throw new Refused(`${folder} has no skills folder`);
	if (realpathSync.native(target) !== target) throw new Refused(`${target} is itself a link; it must be a real folder`);
	const skills = skillsIn(target, (problem) => {
		throw new Refused(`cannot read the kit's skills: ${problem}`);
	});
	if (skills.length === 0) throw new Refused(`${target} has no skill (a folder with a SKILL.md)`);
	return { folder, target, skills, version: manifest.version ?? "unknown", commit: commitOf(folder) };
}

/** The commit checked out in `folder`; undefined without Git, or when `folder` is not the top of a checkout. */
function commitOf(folder) {
	// Without the caller's GIT_ variables, which could name another repository. safe.directory: Git otherwise refuses a
	// checkout that belongs to another user, such as root; rev-parse runs nothing from the repository.
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
	const args = ["-c", `safe.directory=${folder}`, "-C", folder, "rev-parse", "--show-prefix", "HEAD"];
	const { status, stdout } = spawnSync("git", args, { encoding: "utf8", env, timeout: 10_000 });
	if (status !== 0) return undefined;
	const [prefix, commit] = stdout.split("\n");
	return prefix === "" ? commit : undefined;
}

/**
 * The skills Roam finds in skills folder `top`, as { name, path }: folders with a SKILL.md at any depth and, with
 * `loose`, the .md files right in it. `skip` names one entry of `top` to leave out.
 */
function skillsIn(top, onProblem, { skip, loose = false } = {}) {
	const found = [];
	const attempt = (path, action) => {
		try {
			return action();
		} catch (error) {
			onProblem(`${path}: ${error.message}`);
		}
	};
	const add = (path, fallback) => {
		const text = attempt(path, () => readFileSync(path, "utf8"));
		if (text !== undefined) found.push({ name: nameIn(text) ?? fallback, path });
	};
	const walk = (folder, above) => {
		const real = attempt(folder, () => realpathSync.native(folder));
		// A link back to a folder it is in would never end.
		if (real === undefined || above.includes(real)) return;
		const file = join(folder, "SKILL.md");
		if (existsSync(file)) return add(file, basename(folder));
		for (const entry of attempt(folder, () => readdirSync(folder).sort()) ?? []) {
			if (entry.startsWith(".") || entry === "node_modules" || (folder === top && entry === skip)) continue;
			const path = join(folder, entry);
			const stat = attempt(path, () => statSync(path));
			if (stat?.isDirectory()) walk(path, [...above, real]);
			else if (loose && folder === top && stat?.isFile() && entry.endsWith(".md")) add(path, basename(top));
		}
	};
	walk(top, []);
	return found;
}

/** The `name` in a skill file's frontmatter. */
function nameIn(text) {
	const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
	const value = /^name:[ \t]+(.*)$/m.exec(frontmatter)?.[1].trim() ?? "";
	const name = /^(["'])(.*?)\1/.exec(value)?.[2] ?? value.replace(/\s+#.*$/, "");
	return name === "" ? undefined : name;
}

/**
 * Where our link at `link` points; undefined when nothing is there. Refuses anything that is not ours. `goneKit` is the
 * path of a kit that no longer exists, named by the person to say that a dead link to it is ours.
 */
function currentTarget(link, goneKit) {
	let stat;
	try {
		stat = lstatSync(link);
	} catch (error) {
		if (missing(error)) return undefined;
		throw error;
	}
	if (!stat.isSymbolicLink()) {
		throw new Refused(`${link} is a real ${stat.isDirectory() ? "folder" : "file"}, not our link; left alone`);
	}
	// A link is ours when it has the form we write, an absolute path ending in /skills, and that folder is in a kit, by
	// its package name. A dead link can't show that, so the person must name its kit. No record is kept.
	const target = readlinkSync(link);
	if (isAbsolute(target) && basename(target) === "skills") {
		const manifest = packageOf(dirname(target));
		if (manifest?.name === KIT_PACKAGE) return target;
		if (manifest === undefined && !existsSync(target)) {
			if (goneKit !== undefined && resolve(goneKit, "skills") === resolve(target)) return target;
			const confirm = `--remove --kit ${quoted(dirname(target))} --config-dir ${quoted(dirname(dirname(link)))}`;
			throw new Refused(
				`${link} points to ${target}, which no longer exists, so it may not be ours; left alone.\n` +
					`If it is the kit's old link, remove it first with: ${confirm}`,
			);
		}
	}
	throw new Refused(`${link} points to ${target}, which is not a kit; left alone`);
}

/** `path` as one word of a shell command. */
function quoted(path) {
	return `'${path.replaceAll("'", "'\\''")}'`;
}

/** Refuses when `link` no longer points to `target`: something changed it since we looked. */
function checkUnchanged(link, target) {
	if (currentTarget(link) !== target) throw new Refused(`${link} was changed by something else; run this again`);
}

/** Points `link` at `target`; `current` is where it points now, undefined when there is no link. */
function writeLink(link, target, current) {
	if (current === undefined) {
		mkdirSync(dirname(link), { recursive: true, mode: 0o700 });
		// Fails when something has appeared there.
		symlinkSync(target, link);
		return;
	}
	// Renamed over the old link, so there is always one. Roam skips hidden names.
	const next = join(dirname(link), `.${LINK_NAME}-${randomUUID()}`);
	symlinkSync(target, next);
	try {
		checkUnchanged(link, current);
		renameSync(next, link);
	} catch (error) {
		unlinkSync(next);
		throw error;
	}
}

function remove(link, goneKit) {
	const current = currentTarget(link, goneKit);
	if (current === undefined) {
		console.log(`Nothing to remove: ${link} does not exist.`);
		return;
	}
	unlinkSync(link);
	console.log(`Removed: ${link} (it pointed to ${current})`);
}

function linkKit(path, link, apply) {
	const kit = kitAt(path);
	console.log(`Kit: ${kit.folder}`);
	console.log(`Version ${kit.version}, commit ${kit.commit ?? "unknown"}, ${kit.skills.length} skills`);

	const skillsFolder = dirname(link);
	const current = currentTarget(link);
	if (existsSync(skillsFolder)) {
		if (within(realpathSync.native(skillsFolder), kit.folder)) {
			throw new Refused(`${skillsFolder} leads into the kit itself; the link would be written there`);
		}
		reportClashes(kit, skillsFolder);
	}

	if (current === kit.target) {
		console.log(`Nothing to change: ${link} already points to ${kit.target}`);
	} else {
		if (apply) writeLink(link, kit.target, current);
		if (current === undefined) console.log(`${apply ? "Created" : "Would create"}: ${link} -> ${kit.target}`);
		else console.log(`${apply ? "Changed" : "Would change"}: ${link}\n  from ${current}\n  to   ${kit.target}`);
		if (!apply) console.log("Dry run: nothing was changed. Use --apply to do it.");
	}
	console.log("This covers Pi Roam sessions that work on this machine only.");
}

/** Warns about each skill in `skillsFolder` that has the name of one of the kit's. */
function reportClashes(kit, skillsFolder) {
	const names = new Set(kit.skills.map(({ name }) => name));
	const warn = (problem) => console.warn(`Warning: not checked for name clashes: ${problem}`);
	for (const { name, path } of skillsIn(skillsFolder, warn, { skip: LINK_NAME, loose: true })) {
		if (names.has(name)) console.warn(`Warning: the kit's skill "${name}" clashes with ${path}; Roam lists only one`);
	}
}

/** The command line's options; throws when they make no sense. */
function optionsOf(args) {
	const flag = { type: "boolean", default: false };
	const text = { type: "string" };
	const options = { kit: text, "config-dir": text, "dry-run": flag, apply: flag, remove: flag, help: flag };
	const { values } = parseArgs({ args, options });
	if (values.help) return values;
	if ([values["dry-run"], values.apply, values.remove].filter(Boolean).length > 1) {
		throw new Error("choose one of --dry-run, --apply and --remove");
	}
	if (values.kit === "" || (!values.remove && values.kit === undefined)) throw new Error("--kit is missing");
	if (values["config-dir"] === "") throw new Error("--config-dir is empty");
	return values;
}

function main() {
	let options;
	try {
		options = optionsOf(process.argv.slice(2));
	} catch (error) {
		console.error(`link-skills: ${error.message}\n${USAGE}`);
		return 2;
	}
	if (options.help) {
		console.log(USAGE);
		return 0;
	}
	// Roam looks for skills in .config/pi of the home folder on every system. XDG_CONFIG_HOME moves its other settings
	// on Linux, but not its skills.
	const link = join(resolve(options["config-dir"] ?? join(homedir(), ".config", "pi")), "skills", LINK_NAME);
	try {
		if (options.remove) remove(link, options.kit);
		else linkKit(options.kit, link, options.apply);
		return 0;
	} catch (error) {
		console.error(`link-skills: ${error.message}`);
		return 1;
	}
}

process.exitCode = main();
