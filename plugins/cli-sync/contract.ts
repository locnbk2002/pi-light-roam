// What the plugin's parts say to each other: the server wakes a session's worker (`CliLink`), and a worker asks the
// server which CLI file is its session's (`CliPairs`). Neither is for people or agents.
import { int, lit, method, nul, obj, oneOf, opt, Server, Session, SessionId, str, union } from "@earendil-works/pi-roam/v1";
import { cliSyncPlugin } from "./plugin.ts";

/** A CLI message that is no plain prompt or answer (a hook's, a shell command's, a branch summary), kept as a note. */
export type NoteData = { readonly type: string; readonly text: string; readonly hidden: boolean };

/** See `NoteData`. */
export const Note = cliSyncPlugin.entry<NoteData>("note");

/** A CLI `context_edit`: it only changes what the model sees of an earlier entry. */
export const Edit = cliSyncPlugin.entry("edit");

/**
 * The type of the CLI entry its extension writes after `/tree`, with the entry it left (`TreeMove`): in the file alone,
 * going back can't be told from a CLI that hasn't loaded Roam's turns.
 */
export const TREE_MOVE = "locbt.cli-sync.tree";

/** See `TREE_MOVE`. */
export type TreeMove = { readonly from: string };

/**
 * What a sync did: `synced`, both sides hold the same turns; `busy`, Roam's agent works (the worker goes on by itself
 * once it is done); `held`, the CLI is in the middle of a turn; `off`, the session has no CLI file (any more).
 */
export const SyncResult = obj({ kind: oneOf("synced", "busy", "held", "off"), size: int({ min: 0 }) });

/** Session `session`'s side of the sync, on its worker, for the server alone. */
export const CliLink = cliSyncPlugin.remote("link", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { sync: method(obj({}), SyncResult) },
});

/** A session's CLI file: its path, its session's id there, the folder it works in, and who owns this Pi. */
export const Paired = obj({
	file: str(),
	cli: str(),
	folder: str(),
	/** Whether the plugin has seen the file: one that is gone since was deleted by the user, and stays so. */
	written: oneOf("yes", "no"),
	owner: obj({ person: str(), name: str() }),
	/** Where the CLI keeps its settings. */
	agentDir: str(),
});

/** The pairs of sessions and CLI files, on the server, each for the session's own worker. */
export const CliPairs = cliSyncPlugin.remote("pairs", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		/**
		 * The session's CLI file: the one it has, else a new one if the session is the owner's to read and works on this
		 * device (`at`, where it works); `null`: it is not synced.
		 */
		pair: method(obj({ at: opt(obj({ machine: str(), folder: str() })) }), union([Paired, nul()])),
		/** Records that the plugin made the file: gone later, it was deleted. */
		made: method(obj({})),
		/**
		 * Settles the name and records the file, `size` bytes long and named `name` `by` one side, as in step; or answers a name to write
		 * into the file first, recording nothing until it is called again with that name.
		 */
		done: method(obj({ size: int({ min: 0 }), name: opt(str()), by: oneOf("roam", "cli") }), union([obj({ kind: lit("name"), name: str() }), nul()])),
	},
});
