// What an adapter for one kind of host does; `github.ts` and `gitlab.ts` are the two.

import type { Api } from "./api.ts";
import type { Action, Details, Ref, Summary, Target } from "./contract.ts";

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

export type Adapter = {
	/** What `repo`, and the one it is a fork of, have of `branch`, made from one of the repositories `heads` (in small letters). */
	find(api: Api, repo: string, branch: string, heads: ReadonlySet<string>): Promise<Branch>;
	read(api: Api, ref: Ref): Promise<Whole>;
	act(api: Api, ref: Ref, action: Action): Promise<void>;
	/** Makes one; answers its number. */
	create(api: Api, request: NewRequest): Promise<number>;
	/** How much the account may do in `repo`, more for a higher number; 0: it does not see it. */
	rank(api: Api, repo: string): Promise<number>;
	/** The open ones of the account, and those that wait for its review. */
	waiting(api: Api): Promise<Work>;
};
