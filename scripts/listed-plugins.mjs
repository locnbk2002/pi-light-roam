// Says which of the plugins named in the arguments (locbt.kit, locbt.models) the Pis of this user also get from a source
// in their own pi.json. Ends with 0 when none, 1 when some, 2 when a file cannot be read. mac-install.sh runs it as the
// user. It only looks, and it cannot see a source that was added on Pi's Plugins page.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const PIS = join(homedir(), ".config/pi/server");
/** The repository each plugin comes in. A copy under another account counts too: it brings the same plugin. */
const REPOSITORIES = { "locbt.kit": "pi-light-kit", "locbt.models": "pi-light-roam" };

/** What `read` gives; undefined when the file or folder is not there. */
function there(read) {
	try {
		return read();
	} catch (error) {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
		throw error;
	}
}

/** A JSON file as Pi Roam reads it: with `//` comments and commas at the end, and an empty one is `{}`. */
function json(path) {
	const found = there(() => statSync(path));
	// Reading a pipe would wait for ever.
	if (found && !found.isFile()) throw new Error(`${path} is not a regular file`);
	const text = found ? readFileSync(path, "utf8") : "";
	if (text.trim() === "") return {};
	const blank = (part) => (part.startsWith('"') ? part : "");
	const plain = text.replace(/^\uFEFF/, "").replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*/g, blank);
	try {
		return JSON.parse(plain.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, blank));
	} catch {
		// Without the parser's own words: they quote the file, which may hold a secret.
		throw new Error(`${path} is not valid JSON`);
	}
}

/** The repository's name in a Git source, in lower case as GitHub does not tell case apart; undefined for another source. */
function repositoryIn(source) {
	const start = /^(?:git:(?:https:\/\/|ssh:\/\/)?|https:\/\/|ssh:\/\/|(?=[^/\\@:\s]+@[^/\\@:\s]+:))/i.exec(source);
	const git = start && /^(?:[^/@]+@)?[^/@]+?[/:](.+)$/.exec(source.slice(start[0].length));
	const path = git?.[1].replace(/@[^@]*$/, "").replace(/\/+$/, "").replace(/\.git$/i, "");
	return path?.split(/[/:]/).pop().toLowerCase();
}

/** What a path with `*` and `?` in it matches, each within one name. */
const matching = (path) =>
	new RegExp(`^${path.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*").replaceAll("?", "[^/]")}$`);

/** The folders below `folder` that the path `entry` names. As in Pi Roam, a pattern finds nothing hidden. */
function foldersAt(folder, entry) {
	const inside = (at, part) => {
		if (!/[*?]/.test(part)) return [join(at, part)];
		const names = (there(() => readdirSync(at)) ?? []).filter((name) => !name.startsWith(".") && name !== "node_modules");
		return names.filter((name) => matching(part).test(name)).map((name) => join(at, name));
	};
	return entry.split("/").reduce((found, part) => found.flatMap((at) => inside(at, part)), [folder]);
}

/** The names of the plugins in a folder source: those its package.json lists, else its own. */
function pluginsIn(folder) {
	const manifest = join(folder, "package.json");
	const listed = json(manifest)?.chord?.plugins ?? ["."];
	if (!Array.isArray(listed) || listed.some((one) => typeof one !== "string"))
		throw new Error(`the plugins in ${manifest} are not a list of folders`);
	const unclear = listed.find((one) => /\*\*|[[{]/.test(one));
	if (unclear !== undefined) throw new Error(`${manifest} lists "${unclear}", and this script cannot tell which plugins these are`);
	const left = listed.filter((one) => one.startsWith("!")).map((one) => matching(one.slice(1).replace(/^\.\//, "")));
	return listed
		.filter((one) => !one.startsWith("!"))
		.flatMap((one) => foldersAt(folder, one))
		.filter((one) => !left.some((pattern) => pattern.test(relative(folder, one) || ".")))
		.map((one) => json(join(one, "plugin.json"))?.name);
}

const wanted = process.argv.slice(2);
try {
	for (const pi of there(() => readdirSync(PIS)) ?? []) {
		const file = join(PIS, pi, "pi.json");
		const sources = json(file)?.plugins?.sources ?? [];
		if (!Array.isArray(sources)) throw new Error(`the plugin sources in ${file} are not a list`);
		for (const source of sources.filter((one) => typeof one === "string").map((one) => one.trim())) {
			const repository = repositoryIn(source);
			const folder = /^(?:dir:)?(\/.*|~(?:\/.*)?|\.\.?(?:\/.*)?)$/.exec(source)?.[1].replace(/^~/, homedir());
			const names = folder === undefined ? [] : pluginsIn(resolve(dirname(file), folder));
			for (const name of wanted.filter((one) => REPOSITORIES[one] === repository || names.includes(one))) {
				console.log(`${file} lists ${folder ?? repository}, which brings ${name}`);
				process.exitCode = 1;
			}
		}
	}
} catch (error) {
	console.log(error.message);
	process.exitCode = 2;
}
