// Which repository of a session's folder the pane and the chip are about: the one the person picked, else the one worked in
// last, so that they follow an agent into another repository or worktree. The pick stays in this browser.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { useSyncExternalStore } from "react";
import type { Calls } from "./parts.tsx";
import { usePolling } from "./use-polling.ts";

/** How often the folder is looked through again without a turn of the agent, in ms. */
const LIST_MS = 5 * 60_000;

const picks = new Map<string, string>();
const listeners = new Set<() => void>();

function pickOf(key: string): string {
	const known = picks.get(key);
	if (known !== undefined) return known;
	let kept = "";
	try {
		kept = localStorage.getItem(key) ?? "";
	} catch {
		// A browser may keep nothing; the pick lasts as long as the page then.
	}
	picks.set(key, kept);
	return kept;
}

/** The repositories of `at`. `pick("")` follows the one worked in last again. */
export function useRepository(
	calls: Calls,
	at: Location,
	where: { readonly session: SessionId; readonly conversation: ConversationKey },
	moment: string,
) {
	const key = ["locbt.pull-requests", where.session, where.conversation, at.machine, at.folder].join("\n");
	const picked = useSyncExternalStore(
		(changed) => {
			listeners.add(changed);
			return () => listeners.delete(changed);
		},
		() => pickOf(key),
	);
	const { value, error, refresh } = usePolling("", moment, LIST_MS, (ctx) => calls.repositories({ at }, ctx));
	const pinned = value?.repositories.find(({ root }) => root === picked);
	const shown = pinned ?? value?.repositories[0];
	return {
		list: value,
		error,
		refresh,
		pinned: pinned !== undefined,
		shown,
		at: shown === undefined ? undefined : { ...at, folder: shown.root as Location["folder"] },
		pick: (root: string) => {
			picks.set(key, root);
			try {
				localStorage.setItem(key, root);
			} catch {
				// As above.
			}
			for (const changed of listeners) changed();
		},
	};
}
