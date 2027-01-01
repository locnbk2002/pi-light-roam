// A review that is not sent yet, one for each pull request on a machine, whichever views show it. It holds the changes it is
// about: while anything is written or typed, newer commits don't move it to other lines.

import { useSyncExternalStore } from "react";
import type { Files, LineComment, Verdict } from "./contract.ts";

export type Kept = LineComment & { readonly id: number };

export type Draft = {
	/** What it is about; missing while there is nothing of it. */
	readonly files?: Files;
	readonly comments: readonly Kept[];
	readonly body: string;
	/** The lines with an open field. */
	readonly writing: readonly string[];
	readonly sending: boolean;
	/** What may have been sent or not: nothing more is, until the person has looked for each. */
	readonly doubt?: Doubt | undefined;
	/** The verdicts the host has, as `givenBy` names them: not offered again, however old the page's news is. */
	readonly given: readonly string[];
	/** How the last sending went, and whether badly. */
	readonly said?: { readonly text: string; readonly bad: boolean };
};

export type Doubt = {
	/** The comments, by their numbers. */
	readonly ids: readonly number[];
	readonly body: boolean;
	readonly verdict: Verdict | undefined;
	/** Who sent it. */
	readonly login: string;
};

/** `doubt`, or nothing when there is none left. */
export const doubtOf = (doubt: Doubt) =>
	doubt.ids.length > 0 || doubt.body || doubt.verdict !== undefined ? doubt : undefined;

/** A verdict of one account on one commit. */
export const givenBy = (login: string, head: string, verdict: Verdict) => `${login} ${head} ${verdict}`;

const NONE: Draft = { given: [], comments: [], body: "", writing: [], sending: false };

const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
let last = 0;

/** A number for a new comment. */
export const nextId = () => ++last;

const draftOf = (key: string) => drafts.get(key) ?? NONE;

/** Changes the draft `key`, which is about `files` unless it is about others already. */
function change(key: string, files: Files, to: (draft: Draft) => Draft): void {
	const { files: about = files, ...next } = to(draftOf(key));
	const empty = next.comments.length === 0 && next.body === "" && next.writing.length === 0 && !next.sending && next.doubt === undefined;
	drafts.set(key, empty ? next : { ...next, files: about });
	for (const changed of listeners) changed();
}

export function useDraft(key: string) {
	const draft = useSyncExternalStore(
		(changed) => {
			listeners.add(changed);
			return () => listeners.delete(changed);
		},
		() => draftOf(key),
	);
	return { draft, change: (files: Files, to: (draft: Draft) => Draft) => change(key, files, to), now: () => draftOf(key) };
}
