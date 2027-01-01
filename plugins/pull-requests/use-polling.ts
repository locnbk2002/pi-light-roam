// Asking the server again and again while somebody looks (`usePolling`), and the turns of a conversation (`useTurnEnds`).

import { BACKGROUND_CONTEXT, type Context, isChordError, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useErrorText } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { visible } from "./said.tsx";

export type Polled<T> = {
	/** The last answer about this; it stays while a newer one is out, and after a failure unless the right was lost. */
	readonly value: T | undefined;
	/** Why the last question failed. */
	readonly error: string | undefined;
	/** Asks now; done when the answer is there. */
	refresh(): Promise<void>;
};

type Last<T> = { readonly about: string; readonly value?: T; readonly error?: string };

/**
 * What `ask` answers about `about`: at once, at each change of `moment`, and `pause` ms after each answer, twice as
 * long after each failure in a row. Nothing is asked while nobody can see the component.
 */
export function usePolling<T>(
	about: string,
	moment: string,
	pause: number,
	ask: (context: Context) => Promise<T>,
): Polled<T> {
	const errorText = useErrorText();
	const pane = usePaneShown();
	const page = useSyncExternalStore(onVisibility, () => document.visibilityState === "visible");
	const seen = pane && page;
	const [last, setLast] = useState<Last<T>>({ about });
	const now = useEffectEvent(ask);
	const words = useEffectEvent((error: unknown) => visible(errorText(error)));
	const again = useRef<() => Promise<void>>(undefined);

	useEffect(() => {
		if (!seen) return;
		const stop = new AbortController();
		const context = withAbortSignal(stop.signal, BACKGROUND_CONTEXT);
		let timer: ReturnType<typeof setTimeout> | undefined;
		let failures = 0;
		let number = 0;
		const look = async (): Promise<void> => {
			clearTimeout(timer);
			const mine = ++number;
			let change: (before: Last<T>) => Last<T>;
			try {
				const value = await now(context);
				failures = 0;
				change = () => ({ about, value });
			} catch (failure) {
				if (stop.signal.aborted) return;
				failures++;
				const error = words(failure);
				const lost = isChordError(failure, "forbidden");
				change = (before) => (lost || before.about !== about ? { about, error } : { ...before, error });
			}
			// A newer question's answer stands.
			if (stop.signal.aborted || mine !== number) return;
			setLast(change);
			timer = setTimeout(look, Math.min(pause * 2 ** failures, 15 * 60_000));
		};
		again.current = look;
		void look();
		return () => {
			stop.abort();
			clearTimeout(timer);
		};
	}, [about, moment, pause, seen]);

	const refresh = useCallback(async () => {
		await again.current?.();
	}, []);
	const own = last.about === about ? last : undefined;
	return { value: own?.value, error: own?.error, refresh };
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
