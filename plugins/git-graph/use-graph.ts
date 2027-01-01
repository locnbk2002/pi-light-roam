// What the page holds of one repository's history (`useGraph`): the rows loaded so far, where the repository stands, and
// the ways to load more. It asks again by itself while it shows, so a commit made by an agent, or in a terminal, appears
// without a press; and at once when a turn of the conversation ends.
//
// Its calls run one after another, so an older answer never lands over a newer one. All rows shown belong to one state
// of the branches: when they moved, the rows are read again, as many as before, and only then replaced.

import {
	BACKGROUND_CONTEXT,
	type Context,
	isChordError,
	type SessionId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useErrorText } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PAGE_MAX, type Row, type State } from "./contract.ts";
import type { Repo } from "./repo.ts";

/** How many rows are read at first, and at each step down. */
const STEP = 200;

/** How long the page waits between two looks at the repository, at least. */
const PAUSE_MS = 5000;

/** Looking takes at most this part of the time, so a slow repository is asked less often. */
const SHARE = 10;

/** The most rows read to reach one commit; asked again, the search goes on from there. */
const REACH_MAX = 20_000;

/** How often rows are read again from the top because the branches moved meanwhile, before what is there has to do. */
const MOVES_MAX = 3;

/** The way to one commit: the person may stop it, and `left` counts down the rows it may still read. */
type Way = { readonly signal: AbortSignal; left: number };

/** The rows of one state of the branches. `next`: where older ones start, if there are any. */
export type Listing = {
	readonly state: State;
	readonly rows: readonly Row[];
	readonly next: number | undefined;
	/** Whether HEAD is in this history. */
	readonly head: boolean;
};

export type Graph = {
	readonly listing: Listing | undefined;
	/** Why the last look failed; the rows before stay, unless the person may not see them any more. */
	readonly error: string | undefined;
	/** Whether older rows are being read. */
	readonly loading: boolean;
	/** Reads the next older rows. */
	older(): void;
	/** Reads older rows until commit `hash` is among them, `signal` stops it, or it is too far down. */
	until(hash: string, signal: AbortSignal): Promise<Reached>;
};

/** What became of the way to a commit. `missing`: it is not in the history shown. */
export type Reached = "there" | "missing" | "far" | "stopped";

/**
 * The history of `repo` in `branches` (all without). `shows` says whether a person can see it now. At each change of
 * `moment` it looks at once. `onLost` is called when the person may not see the repository any more.
 */
export function useGraph(
	repo: Repo,
	branches: readonly string[] | undefined,
	moment: string,
	shows: () => boolean,
	onLost: () => void,
): Graph {
	const errorText = useErrorText();
	const [listing, setListing] = useState<Listing>();
	const [error, setError] = useState<string>();
	const [loading, setLoading] = useState(false);
	const tell = useEffectEvent((failure: unknown) => setError(errorText(failure)));
	const visible = useEffectEvent(shows);
	const lost = useEffectEvent(onLost);
	const reader = useRef<Reader>(undefined);

	useEffect(() => {
		const stop = new AbortController();
		const own = new Reader(repo, branches, withAbortSignal(stop.signal, BACKGROUND_CONTEXT), {
			shown: setListing,
			failed: (failure) => {
				if (stop.signal.aborted) return;
				tell(failure);
				if (isChordError(failure, "forbidden")) lost();
			},
			worked: () => {
				if (!stop.signal.aborted) setError(undefined);
			},
			loading: setLoading,
		});
		reader.current = own;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const look = async () => {
			const started = performance.now();
			if (visible()) await own.look();
			if (stop.signal.aborted) return;
			timer = setTimeout(look, Math.max(PAUSE_MS, (performance.now() - started) * SHARE));
		};
		void own.reload().then(() => {
			if (!stop.signal.aborted) timer = setTimeout(look, PAUSE_MS);
		});
		return () => {
			stop.abort();
			clearTimeout(timer);
		};
	}, [repo, branches]);

	const seen = useRef(moment);
	useEffect(() => {
		if (seen.current === moment) return;
		seen.current = moment;
		void reader.current?.look();
	}, [moment]);

	return useMemo(
		() => ({
			listing,
			error,
			loading,
			older: () => void reader.current?.older(),
			until: async (hash, signal) => (await reader.current?.until(hash, signal)) ?? "stopped",
		}),
		[listing, error, loading],
	);
}

/** Where a reader tells what it read. */
type Told = {
	shown(listing: Listing | undefined): void;
	failed(failure: unknown): void;
	worked(): void;
	loading(is: boolean): void;
};

/** The calls about one repository and choice of branches, one at a time. */
class Reader {
	readonly #repo: Repo;
	readonly #branches: { readonly branches?: string[] };
	readonly #context: Context;
	readonly #told: Told;
	#listing: Listing | undefined;
	#last: Promise<unknown> = Promise.resolve();
	#older: Promise<boolean> | undefined;

	constructor(repo: Repo, branches: readonly string[] | undefined, context: Context, told: Told) {
		this.#repo = repo;
		this.#branches = branches === undefined ? {} : { branches: [...branches] };
		this.#context = context;
		this.#told = told;
	}

	/** Reads as many rows as there are now anew. */
	reload(): Promise<boolean> {
		return this.#turn(() => this.#read(this.#listing?.rows.length ?? 0));
	}

	/** Asks where the repository stands, and reads the rows again only if the branches moved. */
	look(): Promise<boolean> {
		return this.#turn(async () => {
			const state = await this.#state();
			const known = this.#listing;
			if (known === undefined || known.state.mark !== state.mark) return this.#read(known?.rows.length ?? 0);
			if (known.state.changes !== state.changes || known.state.changesMark !== state.changesMark)
				this.#show({ ...known, state });
		});
	}

	/** Reads the next older rows; asked again meanwhile, it is the same reading. */
	older(): Promise<boolean> {
		this.#older ??= this.#turn(() => this.#more(STEP)).finally(() => {
			this.#older = undefined;
		});
		return this.#older;
	}

	/** Page by page, each in its turn, so that other questions need not wait for all of them. */
	async until(hash: string, signal: AbortSignal): Promise<Reached> {
		await this.#last;
		const way: Way = { signal, left: REACH_MAX };
		for (;;) {
			const listing = this.#listing;
			if (signal.aborted || listing === undefined) return "stopped";
			if (listing.rows.some((row) => row.hash === hash)) return "there";
			if (listing.next === undefined) return "missing";
			if (way.left <= 0) return "far";
			const more = () =>
				this.#more(PAGE_MAX, way).catch((failure: unknown) => {
					// To stop is no failure.
					if (!signal.aborted) throw failure;
				});
			if (!(await this.#turn(more))) return "stopped";
		}
	}

	/** Runs `work` after everything asked before it; answers whether it worked. */
	#turn(work: () => Promise<void>): Promise<boolean> {
		const mine = this.#last.then(async () => {
			this.#context.abortSignal?.throwIfAborted();
			await work();
		});
		const told = mine.then(
			() => {
				this.#told.worked();
				return true;
			},
			(failure: unknown) => {
				if (isChordError(failure, "forbidden")) {
					this.#listing = undefined;
					this.#told.shown(undefined);
				}
				this.#told.failed(failure);
				return false;
			},
		);
		this.#last = told;
		return told;
	}

	#during(way: Way | undefined): Context {
		return way === undefined ? this.#context : withAbortSignal(way.signal, this.#context);
	}

	#state(way?: Way): Promise<State> {
		return this.#repo.graph.status(this.#repo.at, this.#during(way));
	}

	/** Reads at least `count` rows from the top; on the `way` to a commit no more than that may read. */
	async #read(count: number, way?: Way): Promise<void> {
		let last: Listing | undefined;
		for (let moves = 0; moves < MOVES_MAX; moves++) {
			let read: Listing = { state: await this.#state(way), rows: [], next: 0, head: false };
			while (read.next !== undefined && read.rows.length < Math.max(1, count)) {
				if (way !== undefined && way.left <= 0) return;
				const limit = Math.min(PAGE_MAX, Math.max(STEP, count - read.rows.length));
				const page = await this.#after(read, limit, way);
				if (page === "moved") break;
				read = page;
				last = read;
			}
			if (read.next === undefined || read.rows.length >= Math.max(1, count)) return this.#show(read);
			// The branches moved while it read: from the top again.
		}
		// They never stand still. Fewer rows of one state are better than none, but not than those shown.
		if (last !== undefined && this.#listing === undefined) this.#show(last);
	}

	async #more(limit: number, way?: Way): Promise<void> {
		const known = this.#listing;
		if (known?.next === undefined) return;
		this.#told.loading(true);
		try {
			const read = await this.#after(known, limit, way);
			if (read === "moved") await this.#read(known.rows.length + limit, way);
			else this.#show(read);
		} finally {
			this.#told.loading(false);
		}
	}

	/** `listing` with up to `count` more commits, and no more than the `way` has left. */
	async #after(listing: Listing, count: number, way?: Way): Promise<Listing | "moved"> {
		const limit = Math.min(count, way?.left ?? count);
		const ask = { ...this.#repo.at, ...this.#branches, mark: listing.state.mark, skip: listing.next!, limit };
		// Counted as asked for: an answer without rows costs as much.
		if (way !== undefined) way.left -= limit;
		const page = await this.#repo.graph.log(ask, this.#during(way));
		if (page.kind === "moved") return "moved";
		return { state: listing.state, rows: [...listing.rows, ...page.rows], next: page.next, head: page.head };
	}

	#show(listing: Listing): void {
		this.#context.abortSignal?.throwIfAborted();
		this.#listing = listing;
		this.#told.shown(listing);
	}
}

/** `value`, or while nobody can see the pane the one it had when somebody could last. */
export function useWhileShown<T>(value: T): T {
	const pane = usePaneShown();
	const page = useSyncExternalStore(onVisibility, () => document.visibilityState === "visible");
	const [last, setLast] = useState(value);
	if (!pane || !page) return last;
	if (last !== value) setLast(value);
	return value;
}

function onVisibility(changed: () => void): () => void {
	document.addEventListener("visibilitychange", changed);
	return () => document.removeEventListener("visibilitychange", changed);
}

/** What is read of the session's agent: its conversations and whether they run. */
const CONVERSATIONS = ["conversations"] as const;

/** How many turns of `conversation` ended since the caller mounted. */
export function useTurnEnds(session: SessionId, conversation: ConversationKey): number {
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	const busy = rows?.find((row) => row.conversation === conversation)?.run.kind === "busy";
	const [ends, setEnds] = useState(0);
	const before = useRef(busy);
	useEffect(() => {
		if (before.current && !busy) setEnds((count) => count + 1);
		before.current = busy;
	}, [busy]);
	return ends;
}
