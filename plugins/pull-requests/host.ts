// What an adapter for one kind of host does; `github.ts` and `gitlab.ts` are the two.

import { type Api, HostError } from "./api.ts";
import type {
	Action,
	Details,
	File,
	Files,
	Job,
	Ref,
	Review,
	Run,
	RunAction,
	Summary,
	Target,
	Which,
} from "./contract.ts";

/** What a host knows of a branch. */
export type Branch = {
	readonly requests: readonly Summary[];
	/** Where a new one may go: the repository this is a fork of first. */
	readonly targets: readonly Pick<Target, "repo" | "base">[];
	/** The branch's newest commit in the repository asked; missing when it is not there. */
	readonly pushed: string | undefined;
};

export type Whole = {
	readonly details: Details;
	/** Those of the comments `ids` whose authors have no right in the repository: anyone may write in a public one. */
	outsiders(ids: readonly string[]): Promise<ReadonlySet<string>>;
};

export type NewRequest = {
	readonly source: string;
	readonly branch: string;
	readonly repo: string;
	readonly base: string;
	readonly title: string;
	readonly body: string;
	readonly draft: boolean;
};

/** What waits for an account. */
export type Work = { readonly mine: Summary[]; readonly review: Summary[]; readonly cut: boolean };

/**
 * What was sent of a review; `failure` stopped it on the way. `doubt`: so many of the next comments, the text and the
 * verdict may be there or not, because the host gave no answer.
 */
export type Sent = {
	readonly comments: number;
	readonly body: boolean;
	readonly failure?: unknown;
	readonly doubt?: { readonly comments: number; readonly body: boolean; readonly verdict: boolean };
};

/** Whether `error` leaves open what the host did: it gave no answer, or broke while it worked. */
export function leavesOpen(error: unknown): boolean {
	return !(error instanceof HostError) || error.status < 400 || error.status >= 500;
}

/** Which runs: of a branch, of the default one, or of all. */
export type RunsOf = { readonly kind: "branch"; readonly branch: string } | { readonly kind: "default" | "all" };

/** The most characters of one file's changes, and of all of a pull request. */
const PATCH_MAX = 200_000;
const PATCHES_MAX = 3_000_000;

/** `files` without the changes that are too large to send to the page. */
export function within(files: readonly File[]): File[] {
	let left = PATCHES_MAX;
	return files.map((file) => {
		if (file.patch.length > Math.min(PATCH_MAX, left)) return { ...file, patch: "" };
		left -= file.patch.length;
		return file;
	});
}

export type Adapter = {
	/** What `repo`, and the one it is a fork of, have of `branch`, made from one of the repositories `heads` (in small letters). */
	find(api: Api, repo: string, branch: string, heads: ReadonlySet<string>): Promise<Branch>;
	read(api: Api, ref: Ref): Promise<Whole>;
	act(api: Api, ref: Ref, action: Action): Promise<void>;
	/** Makes one; answers its number. */
	create(api: Api, request: NewRequest): Promise<number>;
	/** The newest of `repo`, the one changed last first. */
	list(api: Api, repo: string, which: Which): Promise<{ readonly requests: Summary[]; readonly cut: boolean }>;
	files(api: Api, ref: Ref): Promise<Files>;
	/** Sends a review; refused whole when the host clearly took nothing. */
	review(api: Api, ref: Ref, review: Review): Promise<Sent>;
	runs(api: Api, repo: string, of: RunsOf): Promise<{ readonly runs: Run[]; readonly may: boolean }>;
	jobs(api: Api, repo: string, run: string): Promise<{ readonly run: Run; readonly jobs: Job[]; readonly cut: boolean }>;
	/** The last bytes of a job's log, `most` of them, as the host keeps it. */
	log(api: Api, repo: string, job: string, most: number): Promise<string>;
	control(api: Api, repo: string, action: RunAction): Promise<void>;
	/** How much the account may do in `repo`, more for a higher number; 0: it does not see it. */
	rank(api: Api, repo: string): Promise<number>;
	/** The open ones of the account, and those that wait for its review. */
	waiting(api: Api): Promise<Work>;
};
