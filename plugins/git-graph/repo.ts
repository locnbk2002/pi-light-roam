// One repository as the page asks about it, and a question asked once per key (`useAnswer`).

import { BACKGROUND_CONTEXT, type Context, type FolderPath, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type Held, useErrorText } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";
import type { GitGraph } from "./contract.ts";
import { visible } from "./said.tsx";

/** The server's graph object of the session. */
export type GraphCalls = Held<typeof GitGraph>["plain"];

/** A repository on the machine the session works on. */
export type Repo = {
	readonly graph: GraphCalls;
	readonly at: { readonly machine: MachineId; readonly root: FolderPath };
};

/** What became of a question. `stale`: the value answers the question before, while the new one is out. */
export type Answer<T> =
	| { readonly kind: "loading" }
	| { readonly kind: "ready"; readonly value: T; readonly stale: boolean }
	| { readonly kind: "failed"; readonly error: string };

const LOADING = { kind: "loading" } as const;

/**
 * What `ask` answers, asked again whenever `key` changes; the answer to an earlier key is dropped. The value before stays
 * meanwhile, unless `about` changed: then it is about something else.
 */
export function useAnswer<T>(about: string, key: string, ask: (context: Context) => Promise<T>): Answer<T> {
	const errorText = useErrorText();
	const [last, setLast] = useState<{ readonly about: string; readonly key: string; readonly answer: Answer<T> }>();
	const now = useEffectEvent(ask);
	const words = useEffectEvent(errorText);
	useEffect(() => {
		const stop = new AbortController();
		const settle = (answer: Answer<T>) => {
			if (!stop.signal.aborted) setLast({ about, key, answer });
		};
		now(withAbortSignal(stop.signal, BACKGROUND_CONTEXT)).then(
			(value) => settle({ kind: "ready", value, stale: false }),
			(failure: unknown) => {
				if (!stop.signal.aborted) settle({ kind: "failed", error: visible(words(failure)) });
			},
		);
		return () => stop.abort();
	}, [about, key]);
	if (last === undefined || last.about !== about) return LOADING;
	if (last.key === key) return last.answer;
	return last.answer.kind === "ready" ? { ...last.answer, stale: true } : LOADING;
}
