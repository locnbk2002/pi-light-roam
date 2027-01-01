// What is not sent yet, by request. The card in the conversation and the Inbox can show one request at the same time, so
// both follow the same draft. Gone with the page.

import type { RequestId } from "@earendil-works/pi-roam/v1";
import { useCallback, useSyncExternalStore } from "react";
import type { Draft } from "./answer.ts";

const drafts = new Map<RequestId, readonly Draft[]>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

const NONE: readonly Draft[] = [];

/** Keeps the draft of `request`; `undefined` drops it. */
export function keepDraft(request: RequestId, draft: readonly Draft[] | undefined): void {
	if (draft === undefined ? !drafts.delete(request) : (drafts.set(request, draft), false)) return;
	for (const listener of listeners) listener();
}

export function useDraft(request: RequestId): readonly Draft[] {
	return useSyncExternalStore(
		subscribe,
		useCallback(() => drafts.get(request) ?? NONE, [request]),
	);
}
