// The pi CLI's session files (its docs/session-format.md): one JSON object per line, a tree by `parentId` whose last
// line is where the CLI goes on. This plugin only ever appends to them, as the CLI does.
import { randomUUID } from "node:crypto";
import { constants, fstatSync, ftruncateSync, readSync, writeSync } from "node:fs";
import { link, mkdir, open, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import type { JsonValue } from "@earendil-works/pi-roam/v1";

/** A line of a session file. Read from disk: `type`, `id` and `parentId` are checked, the rest as the CLI wrote it. */
export type CliEntry = {
	readonly type: string;
	readonly id: string;
	readonly parentId: string | null;
	readonly timestamp: string;
	readonly [field: string]: unknown;
};

export type CliHeader = { readonly id: string; readonly cwd: string; readonly timestamp: string };

export type CliSession = {
	readonly header: CliHeader;
	readonly entries: readonly CliEntry[];
	readonly byId: ReadonlyMap<string, CliEntry>;
	/** The bytes read, to tell whether the file grew since. */
	readonly size: number;
	/** Whether the last line has its line break. */
	readonly whole: boolean;
	/** Which file was read (device and inode), so an append reaches no other that took its place. */
	readonly file?: string;
};

const identity = ({ dev, ino }: { readonly dev: number; readonly ino: number }) => `${dev}:${ino}`;

/** Whether a session file's folder really lies in the CLI's sessions folder, not behind a link; also before it is made. */
export async function isInside(sessionsDir: string, file: string): Promise<boolean> {
	try {
		return (await realpath(dirname(file))).startsWith((await realpath(sessionsDir)) + sep);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
		throw error;
	}
}

/** Reads a session file; `undefined` when there is none, or it isn't one of the current format. */
export async function readSession(file: string): Promise<CliSession | undefined> {
	let handle: Awaited<ReturnType<typeof open>>;
	try {
		// A link is refused, here and below: the sync stays inside the CLI's folder.
		handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
	try {
		const bytes = await handle.readFile();
		const session = parseSession(bytes.toString("utf8"), bytes.length);
		return session && { ...session, file: identity(await handle.stat()) };
	} finally {
		await handle.close();
	}
}

/** Parses a session file's text. Lines the CLI would skip (broken ones) are skipped here too. */
export function parseSession(text: string, size = Buffer.byteLength(text)): CliSession | undefined {
	let header: CliHeader | undefined;
	const entries: CliEntry[] = [];
	const byId = new Map<string, CliEntry>();
	for (const line of text.split("\n")) {
		if (line.trim() === "") continue;
		let value: Record<string, unknown>;
		try {
			value = JSON.parse(line) as Record<string, unknown>;
		} catch {
			continue;
		}
		if (value === null || typeof value !== "object") continue;
		if (value.type === "session") {
			// Older versions have no tree; the CLI rewrites them at their next use, and then they sync.
			if (value.version !== 3 || typeof value.id !== "string" || typeof value.cwd !== "string") return undefined;
			header ??= { id: value.id, cwd: value.cwd, timestamp: String(value.timestamp) };
		} else if (typeof value.type === "string" && typeof value.id === "string") {
			const entry = { ...value, parentId: typeof value.parentId === "string" ? value.parentId : null } as CliEntry;
			entries.push(entry);
			byId.set(entry.id, entry);
		}
	}
	return header === undefined ? undefined : { header, entries, byId, size, whole: text === "" || text.endsWith("\n") };
}

/** The branch the CLI goes on from: from its root to the last line. */
export function activePath(session: CliSession): CliEntry[] {
	return pathTo(session, session.entries.at(-1));
}

/** The branch that ends with `end`, from its root on. */
export function pathTo(session: CliSession, end: CliEntry | undefined): CliEntry[] {
	const path: CliEntry[] = [];
	const seen = new Set<string>();
	let at = end;
	while (at !== undefined && !seen.has(at.id)) {
		seen.add(at.id);
		path.push(at);
		at = at.parentId === null ? undefined : session.byId.get(at.parentId);
	}
	return path.reverse();
}

/** What the id of a name's line starts with that this plugin wrote. */
const NAMED = "roam-name-";

/**
 * A line that names the session, `over` the name it had when the line was planned; `by` whom it was named: Roam, or the
 * CLI, whose name this gives again.
 */
export function nameEntry(session: CliSession, name: string, over: string | undefined, by: "roam" | "cli"): CliEntry {
	return {
		type: "session_info",
		id: `${NAMED}${randomUUID()}`,
		parentId: activePath(session).at(-1)?.id ?? null,
		timestamp: new Date().toISOString(),
		name,
		over: over ?? null,
		by,
	};
}

/**
 * The session's name: `shown`, the last one given, as the CLI reads it; `name`, the one that stands. They differ when
 * the CLI named the session just before a name of Roam's was appended, which didn't know of it: the CLI's stands. `by`:
 * who gave the one that stands.
 */
export function sessionName(session: CliSession): {
	readonly name: string | undefined;
	readonly shown: string | undefined;
	readonly by: "roam" | "cli";
} {
	const names = session.entries.filter((entry) => entry.type === "session_info");
	const said = (entry: CliEntry | undefined) => {
		const name = entry?.name;
		return typeof name === "string" && name.trim() !== "" ? name.trim() : undefined;
	};
	const last = names.at(-1);
	const before = names.at(-2);
	const shown = said(last);
	const missed =
		last?.id.startsWith(NAMED) === true &&
		"over" in last &&
		before !== undefined &&
		!before.id.startsWith(NAMED) &&
		said(before) !== (last.over ?? undefined);
	const byRoam = !missed && last?.id.startsWith(NAMED) === true && last.by === "roam";
	return { name: missed ? said(before) : shown, shown, by: byRoam ? "roam" : "cli" };
}

/** The text of a message's content. */
export function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.flatMap((part) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n");
}

/** A CLI message entry's role; `undefined` for another entry. */
export function roleOf(entry: CliEntry): string | undefined {
	return entry.type === "message" ? (entry.message as { role?: string } | undefined)?.role : undefined;
}

/** What the user asked first; `undefined` before they did. */
export function firstPrompt(session: CliSession): string | undefined {
	const entry = session.entries.find((each) => roleOf(each) === "user");
	return entry === undefined ? undefined : textOf((entry.message as { content?: unknown }).content);
}

/** Where the CLI keeps the sessions of folder `cwd` (its `getDefaultSessionDir`). */
export function sessionDir(sessionsDir: string, cwd: string): string {
	return join(sessionsDir, `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`);
}

/** The name the CLI gives a session's file. */
export function sessionFile(sessionsDir: string, { cwd, timestamp, id }: CliHeader): string {
	return join(sessionDir(sessionsDir, cwd), `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
}

/** The session id in a session file's name; `undefined` for another file. */
export function idInName(file: string): string | undefined {
	return /^[^_]+_(.+)\.jsonl$/.exec(basename(file))?.[1];
}

const lines = (values: readonly object[]) => values.map((value) => `${JSON.stringify(value)}\n`).join("");

/** Makes a session's file whole or not at all, for its owner only; refused (`EEXIST`) when there is one. */
export async function createSession(file: string, header: CliHeader, entries: readonly CliEntry[]): Promise<void> {
	await mkdir(dirname(file), { recursive: true });
	const first = { type: "session", version: 3, id: header.id, timestamp: header.timestamp, cwd: header.cwd };
	const draft = `${file}.${randomUUID()}.tmp`;
	try {
		await writeFile(draft, lines([first, ...entries]), { flag: "wx", mode: 0o600 });
		await link(draft, file);
	} finally {
		await rm(draft, { force: true });
	}
}

/**
 * Appends entries in one write, as the CLI does; `false`, nothing written: the file isn't as `session` was read, or is
 * gone. A write cut short throws and leaves nothing behind. The CLI can still write in between: only reading the file again tells what it holds then.
 */
export async function appendEntries(file: string, session: CliSession, entries: readonly CliEntry[]): Promise<boolean> {
	let handle: Awaited<ReturnType<typeof open>>;
	try {
		// Never made anew: a file that is gone was deleted by the user.
		handle = await open(file, constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
	try {
		const stats = await handle.stat();
		if (stats.size !== session.size || identity(stats) !== session.file) return false;
		// One write of the system's, never in parts (as `appendFile` does): a line of the CLI's would land between two.
		const bytes = Buffer.from((session.whole ? "" : "\n") + lines(entries));
		const written = writeSync(handle.fd, bytes);
		if (written === bytes.length) return true;
		// Cut short (a full disk): the CLI's next line would become a part of the broken one. So the part written is taken
		// off again at once, which needs no space. It is looked for at the file's end, as the CLI can have written before
		// it since the size was checked; with a line of the CLI's behind it, that line ended it.
		const start = fstatSync(handle.fd).size - written;
		const tail = Buffer.alloc(written);
		readSync(handle.fd, tail, 0, written, start);
		if (tail.equals(bytes.subarray(0, written))) ftruncateSync(handle.fd, start);
		throw new Error(`${file}: only ${written} of ${bytes.length} bytes could be written`);
	} finally {
		await handle.close();
	}
}

/** Plain JSON of a value read from a file or the store: what `undefined` fields would break is left out. */
export function plain<T>(value: T): T & JsonValue {
	return JSON.parse(JSON.stringify(value)) as T & JsonValue;
}
