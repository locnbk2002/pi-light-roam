// What has to cross to bring a CLI file and a Roam conversation in step. Pure: `worker.ts` reads, commits and writes.
//
// Both keep one order of turns. Roam's is a line that only grows; the CLI's is a tree whose last line is where it goes
// on. An entry that crossed is known on both sides: a CLI entry by the id Roam gave it (`ids`), a Roam entry by an id
// made from its own (`roam-<session>-<entry>`), so writing one twice is seen and never doubles it.
//
// Used on both sides at once, the CLI's turns are appended to Roam's line, and the line is then written to the file as
// a new branch, which the CLI goes on from. Nothing is overwritten: the CLI's own branch stays in its `/tree`.
import { randomUUID } from "node:crypto";
import type { EntryDraft, EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { AssistantEntry, CompactionEntry, ResetEntry, ToolResultEntry } from "@earendil-works/pi-roam/v1";
import { type InputAuthor, INPUT_ENTRY, inputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { activePath, type CliEntry, type CliSession, pathTo, plain, roleOf, textOf } from "./cli-file.ts";
import { Edit, Note, type NoteData, TREE_MOVE, type TreeMove } from "./contract.ts";

/** What a conversation keeps of the sync, committed with the entries it is about. */
export type LinkState = {
	/** The CLI entries that crossed, by their id: the Roam entry each became. */
	ids: Record<string, EntryId>;
	/** Roam's line counts from this entry on: an earlier one belongs to a branch the CLI left (`/tree`). */
	from: EntryId;
	/** The last `/tree` move of the CLI's that was followed (`TREE_MOVE`), by its id; empty: none. */
	move: string;
};

/** The id a Roam entry has in the CLI file of session `session`; `again` tells a second copy on another branch. */
export function cliIdOf(session: string, entry: EntryId, again = 0): string {
	return `roam-${session.slice(-12)}-${entry}${again === 0 ? "" : `.${again}`}`;
}

/** The Roam entry a CLI entry is, on the line kept now; `undefined` for one that hasn't crossed. */
export function roamEntryOf(state: LinkState, session: string, id: string): EntryId | undefined {
	const entry = everCrossed(state, session, id);
	return entry !== undefined && entry >= state.from ? entry : undefined;
}

/** The Roam entry a CLI entry is, also one on a line Roam left. */
function everCrossed(state: LinkState, session: string, id: string): EntryId | undefined {
	if (Object.hasOwn(state.ids, id)) return state.ids[id];
	const prefix = `roam-${session.slice(-12)}-`;
	const written = id.startsWith(prefix) ? /^(\d+)(\.\d+)?$/.exec(id.slice(prefix.length)) : null;
	return written === null ? undefined : (Number(written[1]) as EntryId);
}

/**
 * Links CLI entries to the Roam entries they become, in `state`. A turn that crossed before (it is taken again after the
 * CLI went back) can stand in the file more than once, on branches beside: all its copies are linked with it.
 */
export function linker(session: CliSession, roam: string, state: LinkState): (id: string, entry: EntryId) => void {
	const copies = new Map<EntryId, string[]>();
	for (const { id } of session.entries) {
		const entry = everCrossed(state, roam, id);
		if (entry !== undefined) copies.set(entry, [...(copies.get(entry) ?? []), id]);
	}
	const before = new Map([...copies.values()].flatMap((ids) => ids.map((id) => [id, ids] as const)));
	return (id, entry) => {
		for (const copy of before.get(id) ?? [id]) state.ids[copy] = entry;
	};
}

type Message = NonNullable<EntryDraft["model"]>[number];
type AssistantMessage = Extract<Message, { role: "assistant" }>;
type ToolResultMessage = Extract<Message, { role: "toolResult" }>;

/** Whether a CLI entry says something Roam keeps; the others are the CLI's own settings and state. */
function crosses(entry: CliEntry): boolean {
	switch (entry.type) {
		case "message":
			return roleOf(entry) !== "system" && roleOf(entry) !== undefined;
		case "custom_message":
		case "branch_summary":
		case "compaction":
		case "context_edit":
			return true;
		default:
			return false;
	}
}

/** The tool calls of a CLI answer, by id. */
function callsOf(message: { readonly content?: unknown }): Set<string> {
	const parts = Array.isArray(message.content) ? message.content : [];
	return new Set(parts.flatMap((part) => (part?.type === "toolCall" ? [String(part.id)] : [])));
}

/** Whether a CLI entry ends a turn: an answer that calls no tool. */
function endsTurn(entry: CliEntry): boolean {
	if (roleOf(entry) !== "assistant") return false;
	const message = entry.message as { content?: unknown; stopReason?: string };
	if (message.stopReason === "error" || message.stopReason === "aborted") return true;
	return message.stopReason !== "toolUse" && callsOf(message).size === 0;
}

/** Whether the CLI finished a turn in the session yet. */
export function hasTurn(session: CliSession): boolean {
	return session.entries.some(endsTurn);
}

/**
 * How many entries of `path` are settled: up to the last finished turn, with what stands after it until the next
 * prompt. A turn under way crosses once it is done: half of one would be sent to a model as it is.
 */
export function settledLength(path: readonly CliEntry[]): number {
	const end = path.findLastIndex(endsTurn) + 1;
	const next = path.slice(end).findIndex((entry) => entry.type === "message" && roleOf(entry) !== "system");
	return next === -1 ? path.length : end + next;
}

/** What goes into Roam: with `rewound`, onto a fresh context, as the CLI went back to an earlier turn. */
export type Import = {
	/** The branch of the CLI's they are on. */
	readonly path: readonly CliEntry[];
	readonly entries: readonly CliEntry[];
	readonly rewound: boolean;
	/** The `/tree` move this follows, if it does. */
	readonly move?: string;
	/** Whether the CLI is in the middle of a turn, which waits. */
	readonly held: boolean;
};

/**
 * The CLI entries Roam doesn't have, given Roam's `line` (its entries from `state.from` on). `abandoned`: the file
 * hasn't changed for long, so an unfinished turn is taken as it is.
 */
export function planImport(
	session: CliSession,
	roam: string,
	state: LinkState,
	line: readonly EntryRecord[],
	abandoned: boolean,
): Import {
	const plan = (path: readonly CliEntry[], move?: Move) => planPath(session, path, roam, state, line, abandoned, move);
	const move = openMove(session, state);
	const active = plan(activePath(session));
	// One at a time, the caller plans again after each: where the CLI went, what it wrote beside Roam's lines, the oldest
	// first, and what it wrote on the branch it is on.
	const plans = [
		...(move === undefined ? [] : [plan(move.path, move)]),
		...hiddenPaths(session, roam, state).map((path) => plan(path)),
		active,
	];
	const next = plans.find(({ entries, rewound }) => entries.length > 0 || rewound) ?? active;
	return { ...next, held: plans.some(({ held }) => held) };
}

/** The plan for one branch of the CLI's; with `move`, for going there. */
function planPath(
	session: CliSession,
	path: readonly CliEntry[],
	roam: string,
	state: LinkState,
	line: readonly EntryRecord[],
	abandoned: boolean,
	move: Move | undefined,
): Import {
	const settled = abandoned ? path.length : settledLength(path);
	const isNew = (entry: CliEntry) => crosses(entry) && everCrossed(state, roam, entry.id) === undefined;
	const held = path.slice(settled).some(isNew);
	const taken = path.slice(0, settled).filter(crosses);
	const missing = taken.filter((entry) => roamEntryOf(state, roam, entry.id) === undefined);
	const first = missing.find(isNew);
	const covered = new Set(path.map(({ id }) => roamEntryOf(state, roam, id)));
	const open = new Set(line.flatMap(({ id }) => (covered.has(id) ? [] : [id])));
	if (move !== undefined) {
		// Turns it left are on Roam's line still, or turns it went back to aren't any more.
		const rewound =
			missing.some((entry) => !isNew(entry)) ||
			move.left.some((id) => {
				const entry = roamEntryOf(state, roam, id);
				return entry !== undefined && open.has(entry);
			});
		return { path, entries: rewound ? taken : missing, rewound, held, move: move.id };
	}
	// Turns Roam's line left stand on a branch until the CLI is taken off it: that alone brings nothing back.
	if (first === undefined) return { path, entries: [], rewound: false, held };
	// The CLI goes on without turns of its own that Roam has: it went back to before them. (Roam's own turns missing is
	// another thing: this CLI hasn't loaded them yet, and they stay, unless its extension says it left them.)
	const rewound = wentBack(session, path, first, roam, state, open);
	// Said on a branch Roam's line left, before the CLI was taken off it: that turn crosses, what was left stays left.
	return { path, entries: rewound ? taken : missing.filter(isNew), rewound, held };
}

/** Where the CLI went with `/tree`: the move's id, the branch it is on since, and the ids of the entries it left. */
type Move = { readonly id: string; readonly path: readonly CliEntry[]; readonly left: readonly string[] };

const isMove = ({ type, customType }: CliEntry) => type === "custom" && customType === TREE_MOVE;

/** What stood on the branches that the moves in `entries` left. */
const leftBy = (session: CliSession, entries: readonly CliEntry[]): CliEntry[] =>
	entries
		.filter(isMove)
		.flatMap(({ data }) => pathTo(session, session.byId.get(String((data as TreeMove | undefined)?.from))));

/** The CLI's last move, told by its extension, unless it was followed or the CLI talked on elsewhere since. */
function openMove(session: CliSession, state: LinkState): Move | undefined {
	const { entries } = session;
	const at = entries.findLastIndex(isMove);
	const move = entries[at];
	if (move === undefined || move.id === state.move) return undefined;
	const below = branchBelow(entries, at);
	if (entries.slice(at).some((entry) => !isRoams(entry) && crosses(entry) && !below.has(entry.id))) return undefined;
	const tip = entries.findLast((entry) => !isRoams(entry) && below.has(entry.id))!;
	const since = entries.slice(entries.findIndex(({ id }) => id === state.move) + 1);
	return { id: move.id, path: pathTo(session, tip), left: leftBy(session, since).map(({ id }) => id) };
}

/** The ids of the entry at `at` and of all below it. */
function branchBelow(entries: readonly CliEntry[], at: number): Set<string> {
	const below = new Set([entries[at]!.id]);
	for (const { id, parentId } of entries.slice(at + 1)) if (parentId !== null && below.has(parentId)) below.add(id);
	return below;
}

const isRoams = ({ id }: CliEntry) => id.startsWith("roam-");

/**
 * Whether the CLI went back from turns of its own that are on Roam's line and not on `path` (`open`), whose first new
 * entry is `first`. A turn written after `first` is another CLI's. One that Roam's lines hid (`hiddenPaths`) was never left: the
 * CLI just goes on from those lines.
 */
function wentBack(
	session: CliSession,
	path: readonly CliEntry[],
	first: CliEntry,
	roam: string,
	state: LinkState,
	open: ReadonlySet<EntryId>,
): boolean {
	const isOpen = ({ id }: CliEntry) => {
		const entry = Object.hasOwn(state.ids, id) ? roamEntryOf(state, roam, id) : undefined;
		return entry !== undefined && open.has(entry);
	};
	const before = session.entries.slice(0, session.entries.indexOf(first));
	if (!before.some(isOpen)) return false;
	const onPath = new Set(path);
	/** Of the entries so far: those at or below an open one, by id, each with the last entry of its branch. */
	const below = new Set<string>();
	/** Where the CLI's last such entry stands. */
	let tip = -1;
	for (const [at, entry] of before.entries()) {
		if (!isOpen(entry) && !(entry.parentId !== null && below.has(entry.parentId))) continue;
		below.add(entry.id);
		if (!isRoams(entry) || isOpen(entry)) tip = at;
	}
	// The lines Roam wrote right after it: the CLI is on them, or it left.
	for (const entry of before.slice(tip + 1)) {
		if (!isRoams(entry)) break;
		if (onPath.has(entry)) return false;
	}
	return true;
}

/**
 * The CLI's branches that hold turns which never crossed though the CLI didn't leave them: it wrote them while Roam's
 * lines were being appended, so those follow in the file on a branch beside. Oldest first. A branch the CLI left itself
 * is followed by a line of the CLI's, or named by its extension.
 */
function hiddenPaths(session: CliSession, roam: string, state: LinkState): (readonly CliEntry[])[] {
	const { entries } = session;
	const active = new Set(activePath(session));
	const isNew = (entry: CliEntry) => crosses(entry) && everCrossed(state, roam, entry.id) === undefined;
	const found: (readonly CliEntry[])[] = [];
	if (!entries.some((entry) => !active.has(entry) && isNew(entry))) return found;
	const left = new Set(leftBy(session, entries));
	const taken = new Set<CliEntry>();
	for (const [at, entry] of entries.entries()) {
		const after = entries[at + 1];
		if (isRoams(entry) || active.has(entry) || taken.has(entry) || left.has(entry)) continue;
		if (after === undefined || !isRoams(after)) continue;
		if (!pathTo(session, entry).some((each) => !active.has(each) && isNew(each))) continue;
		// The branch can go on further down: the CLI that wrote it was still open.
		const below = branchBelow(entries, at);
		const tip = entries.findLast((each) => !isRoams(each) && below.has(each.id))!;
		// It goes on into the branch the CLI is on.
		if (active.has(tip)) continue;
		const path = pathTo(session, tip);
		for (const each of path) taken.add(each);
		found.push(path);
	}
	return found;
}

const COMPACTED = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const COMPACTED_END = "\n</summary>";
const BRANCHED = "The following is a summary of a branch that this conversation came back from:\n\n<summary>\n";

const time = (entry: CliEntry) => {
	const own = (entry.message as { timestamp?: unknown } | undefined)?.timestamp;
	return typeof own === "number" ? own : Date.parse(entry.timestamp) || 0;
};

const parts = (content: unknown): Extract<Message, { role: "user" }>["content"] =>
	typeof content === "string" ? [{ type: "text", text: content }] : plain((content ?? []) as never);

/** A CLI message kept as a note: `content` is what the model reads of it, none for one the model never saw. */
function note(entry: CliEntry, type: string, content: unknown, hidden = false): EntryDraft {
	const data: NoteData = { type, text: textOf(content), hidden };
	return { kind: Note.kind, data, model: [{ role: "user", content: parts(content), timestamp: time(entry) }] };
}

/**
 * Roam's drafts of CLI entries, one after the other, as each needs the ids of those before it: `known` answers the
 * Roam entry of a CLI entry, `calls` starts as the tool calls Roam's last answer still waits for, `line` is Roam's line
 * they are appended to.
 */
export class Importer {
	readonly #author: InputAuthor;
	readonly #path: readonly CliEntry[];
	readonly #known: (id: string) => EntryId | undefined;
	#calls: Set<string>;
	readonly #line: readonly EntryRecord[];

	constructor(
		author: InputAuthor,
		path: readonly CliEntry[],
		known: (id: string) => EntryId | undefined,
		calls: ReadonlySet<string>,
		line: readonly EntryRecord[],
	) {
		this.#line = line;
		this.#author = author;
		this.#path = path;
		this.#known = known;
		this.#calls = new Set(calls);
	}

	draft(entry: CliEntry): EntryDraft {
		switch (entry.type) {
			case "custom_message":
				return note(entry, String(entry.customType), entry.content, entry.display !== true);
			case "branch_summary":
				return note(entry, "branch summary", `${BRANCHED}${entry.summary}${COMPACTED_END}`);
			case "compaction":
				return this.#compaction(entry);
			case "context_edit":
				return this.#edit(entry);
			default:
				return this.#message(entry);
		}
	}

	#message(entry: CliEntry): EntryDraft {
		const message = entry.message as { role: string; content?: unknown } & Record<string, unknown>;
		switch (message.role) {
			case "user": {
				this.#calls.clear();
				const { entry: input, content } = inputDraft(this.#author, textOf(message.content), []);
				const images = parts(message.content);
				const pictures = typeof images === "string" ? [] : images.filter((part) => part.type === "image");
				return { ...input, model: [{ role: "user", content: [...content, ...pictures], timestamp: time(entry) }] };
			}
			case "assistant": {
				this.#calls = callsOf(message);
				const unfinished = message.stopReason === "pending" || message.stopReason === "deferred";
				const answer = plain(message) as unknown as AssistantMessage;
				return { kind: AssistantEntry.kind, model: [unfinished ? { ...answer, stopReason: "aborted" } : answer] };
			}
			case "toolResult": {
				const call = String(message.toolCallId);
				// A model refuses a result without its call (a turn finished long after it was taken as abandoned).
				if (!this.#calls.delete(call)) return note(entry, `${message.toolName} result`, message.content);
				const { details: _, ...result } = message;
				return {
					kind: ToolResultEntry.kind,
					data: { diagnostics: [] },
					model: [plain(result) as unknown as ToolResultMessage],
				};
			}
			case "bashExecution": {
				const text = `Ran \`${message.command}\`\n\n\`\`\`\n${message.output}\n\`\`\``;
				const { model, ...shown } = note(entry, "shell command", text);
				return message.excludeFromContext === true ? shown : { ...shown, model: model! };
			}
			default:
				return note(entry, String(message.customType ?? message.role), message.content ?? message.summary);
		}
	}

	#compaction(entry: CliEntry): EntryDraft {
		const at = this.#path.findIndex(({ id }) => id === entry.id);
		const first = this.#path.findIndex(({ id }) => id === entry.firstKeptEntryId);
		const kept = first === -1 ? [] : this.#path.slice(first, at);
		const head = kept.map(({ id }) => this.#known(id)).find((id) => id !== undefined);
		// A CLI that hadn't loaded Roam's turns summed up without them. Its summary would bring back what Roam compacted
		// since, or drop turns it says nothing of: it is only shown, and Roam's context stays.
		const current = this.#line.findLast((each) => each.head !== undefined);
		const floor = current?.head ?? 0;
		const read = new Set(this.#path.slice(0, at).map(({ id }) => this.#known(id)));
		// Roam's summary goes with any new one, wherever that starts.
		const unread = this.#line.some(
			(each) =>
				(each === current || (each.id >= floor && (head === undefined || each.id < head))) &&
				!read.has(each.id) &&
				isShared(each),
		);
		if (unread || (head !== undefined && head < floor)) {
			const { model: _, ...shown } = note(entry, "compaction of an earlier state", entry.summary);
			return shown;
		}
		const content = [{ type: "text" as const, text: `${COMPACTED}${entry.summary}${COMPACTED_END}` }];
		return {
			kind: CompactionEntry.kind,
			data: { reason: "manual" },
			head: head ?? "self",
			model: [{ role: "user", content, timestamp: time(entry) }],
		};
	}

	#edit(entry: CliEntry): EntryDraft {
		const target = this.#known(String(entry.targetId));
		const source = this.#path.find(({ id }) => id === entry.targetId);
		const replacement = entry.replacement as { content: unknown } | null;
		if (target === undefined || source === undefined) return { kind: Edit.kind };
		if (replacement === null) return { kind: Edit.kind, edits: [{ target, action: "omit" }] };
		// The same message as it crossed, with the other content.
		const edited = roleOf(source) === undefined ? { ...source, content: replacement.content } : undefined;
		const message = { ...(source.message as object), content: parts(replacement.content) };
		const again = new Importer(this.#author, this.#path, this.#known, new Set([toolCallOf(source)]), []);
		const { model } = again.draft(edited ?? { ...source, message });
		return { kind: Edit.kind, edits: [{ target, action: "replace", messages: model ?? [] }] };
	}
}

const toolCallOf = (entry: CliEntry) => String((entry.message as { toolCallId?: unknown } | undefined)?.toolCallId);

/** The tool calls the last answer of Roam's `line` still waits for. */
export function openCalls(line: readonly EntryRecord[]): Set<string> {
	const last = line.findLastIndex((entry) => entry.kind === AssistantEntry.kind);
	const answer = line[last]?.model?.[0];
	if (answer?.role !== "assistant") return new Set();
	const after = line.slice(last + 1);
	if (after.some((entry) => entry.kind !== ToolResultEntry.kind)) return new Set();
	const calls = callsOf(answer);
	for (const entry of after) {
		const result = entry.model?.[0];
		if (result?.role === "toolResult") calls.delete(result.toolCallId);
	}
	return calls;
}

/** A Roam entry as the CLI writes it, without its place in the tree; `undefined` for one the CLI has no use for. */
type Body = { readonly type: string } & Readonly<Record<string, unknown>>;

function toCli(entry: EntryRecord, cliId: string, cover: (from: EntryId) => string | undefined): Body | undefined {
	const message = entry.model?.[0];
	if (entry.kind === Note.kind) {
		const { type, hidden } = entry.data as unknown as NoteData;
		if (message?.role !== "user") return undefined;
		return { type: "custom_message", customType: type, content: message.content, display: !hidden };
	}
	if (entry.kind === Edit.kind) {
		const edit = entry.edits?.[0];
		const targetId = edit === undefined ? undefined : cover(edit.target);
		// Its target didn't cross: the entry keeps its place and changes nothing.
		if (edit === undefined || targetId === undefined) return { type: "custom", customType: Edit.kind };
		const content = edit.action === "replace" ? edit.messages[0]?.content : undefined;
		return { type: "context_edit", targetId, replacement: content === undefined ? null : { content } };
	}
	if (entry.kind === CompactionEntry.kind || entry.kind === ResetEntry.kind) {
		const text = message?.role === "user" ? textOf(message.content) : "";
		const summary = text.startsWith(COMPACTED) ? text.slice(COMPACTED.length, -COMPACTED_END.length) : text;
		const kept = entry.head === undefined || entry.head === entry.id ? undefined : cover(entry.head);
		return {
			type: "compaction",
			summary: summary === "" ? "The conversation started afresh here." : summary,
			// Its own id: nothing before it is kept.
			firstKeptEntryId: kept ?? cliId,
			tokensBefore: 0,
			fromHook: true,
		};
	}
	if (message === undefined || message.role === "system") return undefined;
	if (message.role !== "user") return { type: "message", message };
	// A person's prompt loses the block that names its sender to the agent; another sender's keeps it, as the only sign
	// that nobody typed it.
	const typed = entry.kind === INPUT_ENTRY && inputAuthor(entry)?.kind === "person" && Array.isArray(message.content);
	return { type: "message", message: typed ? { ...message, content: message.content.slice(1) } : message };
}

/** Whether a Roam entry has a place in the CLI file. */
const isShared = (entry: EntryRecord) => toCli(entry, "", () => "x") !== undefined;

/** A model as the CLI names it. */
export type CliModel = { readonly provider: string; readonly modelId: string };

/**
 * The lines that bring the file to Roam's `line`: what follows the part both share, below its last entry. After an
 * answer, the CLI's own model (`model`, unless its branch names one) is set again: the CLI takes its model from the last
 * answer, and Roam's names a provider the CLI doesn't have.
 */
export function planExport(
	session: CliSession,
	roam: string,
	state: LinkState,
	line: readonly EntryRecord[],
	model: CliModel | undefined,
): CliEntry[] {
	const path = activePath(session);
	/** The file's entries on the shared branch, by the Roam entry each is. */
	const nodes = new Map<EntryId, string>();
	const cover = (from: EntryId) => line.flatMap(({ id }) => (id >= from ? (nodes.get(id) ?? []) : []))[0];
	const wanted = line.filter(isShared);
	const { next, last } = branches(session, path, new Set(wanted.map(({ id }) => id)), state.from, (id) =>
		everCrossed(state, roam, id),
	);
	let shared = 0;
	let at: string | undefined;
	for (; shared < wanted.length; shared++) {
		const node = next.get(`${at ?? ""} ${wanted[shared]!.id}`);
		if (node === undefined) break;
		at = node;
		nodes.set(wanted[shared]!.id, node);
	}
	// The branch the CLI is on: what stands below its last shared entry (a model it picked) stays above what is added.
	const current = at === last;
	const kept = current ? path : pathTo(session, at === undefined ? undefined : session.byId.get(at));
	const chosen = cliModel(path) ?? model;
	let parentId = (current ? path.at(-1)?.id : at) ?? null;
	const added: CliEntry[] = [];
	const add = (id: string, timestamp: string, body: Body) => {
		added.push({ ...body, id, parentId, timestamp });
		parentId = id;
	};
	// Another branch holds the line already: a line of no meaning takes the CLI there.
	if (shared === wanted.length && !current) add(`roam-to-${randomUUID()}`, new Date().toISOString(), { type: "custom", customType: Edit.kind });
	for (const entry of wanted.slice(shared)) {
		let again = 0;
		while (session.byId.has(cliIdOf(roam, entry.id, again))) again++;
		const id = cliIdOf(roam, entry.id, again);
		const body = toCli(entry, id, cover)!;
		nodes.set(entry.id, id);
		const sent = (entry.model?.[0] as { timestamp?: number } | undefined)?.timestamp ?? Date.now();
		add(id, new Date(sent).toISOString(), body);
	}
	// The model's line can be missing alone, when the write before was cut short.
	const set = [...kept, ...added].findLast((entry) => entry.type === "model_change" || roleOf(entry) === "assistant");
	if (set?.type === "message" && isRoams(set) && chosen !== undefined) {
		add(`roam-model-${randomUUID()}`, new Date().toISOString(), { type: "model_change", ...chosen });
	}
	return added;
}

/** Stands for an entry below a turn that Roam's line left. */
const LEFT = "left";

/**
 * The file's tree over the Roam entries in `wanted` alone: `next`, by the entry before (none: the start) and the Roam
 * entry that follows, the CLI entry there, the one on the CLI's own branch `path` before another; `last`, the last such
 * entry on `path`. What stands below a turn that Roam's line left (before `from`) is no part of it: the CLI would read
 * that turn too.
 */
function branches(
	session: CliSession,
	path: readonly CliEntry[],
	wanted: ReadonlySet<EntryId>,
	from: EntryId,
	known: (id: string) => EntryId | undefined,
): { readonly next: ReadonlyMap<string, string>; readonly last: string | undefined } {
	/** By entry: the nearest wanted entry at or above it. Parents stand before their children in the file. */
	const nearest = new Map<string, string | undefined>();
	const next = new Map<string, string>();
	const active = new Set(path.map(({ id }) => id));
	for (const { id, parentId } of session.entries) {
		const above = parentId === null ? undefined : nearest.get(parentId);
		const entry = known(id);
		if (above === LEFT || (entry !== undefined && entry < from)) {
			nearest.set(id, LEFT);
			continue;
		}
		if (entry === undefined || !wanted.has(entry)) {
			nearest.set(id, above);
			continue;
		}
		nearest.set(id, id);
		const key = `${above ?? ""} ${entry}`;
		if (!next.has(key) || active.has(id)) next.set(key, id);
	}
	const end = path.at(-1);
	return { next, last: end === undefined ? undefined : nearest.get(end.id) };
}

/** The model the CLI is on at the end of `path`, by its own choices and answers. */
function cliModel(path: readonly CliEntry[]): CliModel | undefined {
	for (const entry of path.toReversed()) {
		if (entry.type === "model_change") return { provider: String(entry.provider), modelId: String(entry.modelId) };
		if (roleOf(entry) === "assistant" && !entry.id.startsWith("roam-")) {
			const { provider, model } = entry.message as { provider?: unknown; model?: unknown };
			return { provider: String(provider), modelId: String(model) };
		}
	}
	return undefined;
}
