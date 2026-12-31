// What the page asks the server about a session's repositories, and what it gets. Data only: every facet imports it.
//
// Everything here only reads. The page names commits by their full hash and branches by their full ref name; the server
// checks both against the repository, so nothing from a page reaches Git as an option or an expression.

import {
	arr,
	bool,
	EpochMs,
	FolderPath,
	int,
	lit,
	method,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { gitGraphPlugin } from "./plugin.ts";

/** A commit's full hash, SHA-1 or SHA-256. */
export const Hash = str({ pattern: "^(?:[0-9a-f]{40}|[0-9a-f]{64})$" });

/** The uncommitted changes, where a commit could be named. No hash can be it. */
export const WORKING = "working";

/** A commit's hash, or `WORKING`. */
export const Revision = str({ pattern: "^(?:[0-9a-f]{40}|[0-9a-f]{64}|working)$" });

/** A branch, remote branch or tag by its full name, such as `refs/heads/main`. */
export const RefName = str({ min: 6, max: 1000, pattern: "^refs/" });

/** A path in a repository: relative to its root, with `/`. */
export const RepoPath = str({ min: 1, max: 4096, pattern: "^[^\\0]+$" });

/** The most repositories one folder lists, worktrees included. */
export const REPOSITORIES_MAX = 100;

/**
 * A repository to look at: `here` holds the session's folder, `below` is a folder right inside it, and `worktree` is
 * another worktree of one of those. `branch` is empty for a detached HEAD.
 */
export const Repository = obj({
	root: FolderPath,
	kind: oneOf("here", "below", "worktree"),
	branch: str(),
});
export type Repository = Static<typeof Repository>;

/** The most commits one answer holds. */
export const PAGE_MAX = 1000;

/** The most labels a row carries; `more` counts the rest. */
export const LABELS_MAX = 50;

/** A name at a commit: HEAD, a branch, a remote branch or a tag. `ref` is its full name. */
export const Label = obj({ kind: oneOf("head", "branch", "remote", "tag"), name: str(), ref: str() });
export type Label = Static<typeof Label>;

/** One row of the graph. A stash hangs on the commit it was made on, so it has that one parent. */
export const Row = obj({
	hash: Hash,
	parents: arr(Hash),
	kind: oneOf("commit", "stash"),
	author: str(),
	at: EpochMs,
	subject: str(),
	labels: arr(Label, { max: LABELS_MAX }),
	more: int({ min: 0 }),
});
export type Row = Static<typeof Row>;

/**
 * Where a repository stands: `mark` changes with any branch, tag, stash or HEAD; `head` is empty before the first
 * commit, `branch` for a detached HEAD. `changes` counts the changed files; it is missing when Git could not say in
 * time. `changesMark` changes with that list.
 */
export const State = obj({
	mark: str(),
	head: str(),
	branch: str(),
	changes: opt(int({ min: 0 })),
	changesMark: str(),
});
export type State = Static<typeof State>;

/**
 * A page of history, or `moved`: the branches are no longer as `mark` says, so rows already shown would not fit to
 * these. `next` is where the next page starts, missing at the end. `head` says whether this history has HEAD in it.
 */
export const Page = union([
	obj({ kind: lit("moved") }),
	obj({ kind: lit("rows"), rows: arr(Row), next: opt(int({ min: 0 })), head: bool() }),
]);

/** The most branches the chooser lists. */
export const BRANCHES_MAX = 2000;

/** The most branches shown by choice. */
export const CHOSEN_MAX = 200;

/** The branches to choose from. */
export const Branches = obj({ branches: arr(Label, { max: BRANCHES_MAX }), cut: bool() });

/** A commit whole. `at` and `committedAt` are the author's and the committer's time. */
export const Commit = obj({
	hash: Hash,
	parents: arr(Hash),
	author: str(),
	email: str(),
	at: EpochMs,
	committer: str(),
	committerEmail: str(),
	committedAt: EpochMs,
	message: str(),
	cut: bool(),
	labels: arr(Label, { max: LABELS_MAX }),
});
export type Commit = Static<typeof Commit>;

/**
 * What a diff is about: from `from` to `to`. Without `from`, what `to` itself changed: a commit against its first
 * parent, the uncommitted changes against HEAD.
 */
export const Span = obj({ from: opt(Revision), to: Revision });
export type Span = Static<typeof Span>;

/** The most files a span lists. */
export const FILES_MAX = 3000;

/** A changed file. `previous` is its path before a rename or copy. No counts: binary, or not counted by Git. */
export const ChangedFile = obj({
	path: RepoPath,
	previous: opt(RepoPath),
	status: oneOf("added", "modified", "deleted", "renamed", "copied", "type", "conflict"),
	additions: opt(int({ min: 0 })),
	deletions: opt(int({ min: 0 })),
});
export type ChangedFile = Static<typeof ChangedFile>;

/** The files a span changed, in path order. */
export const ChangedFiles = obj({ files: arr(ChangedFile, { max: FILES_MAX }), cut: bool() });
export type ChangedFiles = Static<typeof ChangedFiles>;

/** The most characters of a patch. */
export const PATCH_MAX = 1024 * 1024;

/** One file's unified diff. */
export const Patch = obj({ text: str(), cut: bool() });

/** The most commits a search lists. */
export const FOUND_MAX = 100;

/** A commit a search found, and by what: its hash, a name at it, or its message or author. */
export const Found = obj({
	hash: Hash,
	by: oneOf("hash", "name", "text"),
	author: str(),
	at: EpochMs,
	subject: str(),
	label: opt(Label),
});
export type Found = Static<typeof Found>;

/** The machine the session works on, and a repository there as `repositories` answered it. */
const AT = { machine: MachineId, root: FolderPath };

/** Which branches are looked at; left out: all of them, with remote branches, tags and stashes. */
const SHOWN = { branches: opt(arr(RefName, { min: 1, max: CHOSEN_MAX })) };

/**
 * The repositories of a session, for a person present in it who may see the session's files. Each call checks that
 * right again and reads the machine anew.
 */
export const GitGraph = gitGraphPlugin.remote("graph", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** The repositories in and right below a folder, and their worktrees. */
		repositories: method(
			obj({ at: LocationInput }),
			obj({ repositories: arr(Repository, { max: REPOSITORIES_MAX }), cut: bool() }),
		),
		/** Where the repository stands now. */
		status: method(obj(AT), State),
		/** The branches to choose from. */
		branches: method(obj(AT), Branches),
		/** The rows from commit `skip` on, newest first, children before their parents. */
		log: method(
			obj({
				...AT,
				...SHOWN,
				mark: str({ max: 100 }),
				skip: int({ min: 0 }),
				limit: int({ min: 1, max: PAGE_MAX }),
			}),
			Page,
		),
		/** A commit whole. */
		commit: method(obj({ ...AT, hash: Hash }), Commit),
		/** The files a span changed. */
		files: method(obj({ ...AT, span: Span }), ChangedFiles),
		/** One file's diff in a span, its paths as `files` answered them. */
		patch: method(obj({ ...AT, span: Span, path: RepoPath, previous: opt(RepoPath) }), Patch),
		/** The commits a text finds: by hash, by branch or tag name, by message or author. */
		find: method(
			obj({ ...AT, ...SHOWN, text: str({ min: 1, max: 200, pattern: "^[^\\0\\n]+$" }) }),
			obj({ found: arr(Found), cut: bool() }),
		),
	},
});
