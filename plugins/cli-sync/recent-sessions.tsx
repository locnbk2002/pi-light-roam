// The newest sessions of each folder in the coding app's rail, and a row that shows the others. The rail has no place for
// this, so the part, which draws nothing where it stands, follows the rail's elements: it puts a row of its own after a
// folder's sessions, and the style sheet hides the older ones while that row is there and folded. The rail still draws
// every session. Should its elements change, the row isn't made and all sessions show.
import { Button } from "@earendil-works/elanor-react";
import { bool, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createPortal, plugin, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./recent-sessions.module.css";

/** How many sessions a folder shows; the style sheet's `n + 6` starts after them. */
const RECENT = 5;

/** Whether the person shows all sessions of a folder, kept on this device as the rail's own folds are. */
const Open = plugin("locbt.cli-sync").pageSlot<boolean>("all-sessions", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

/** A folder with more sessions than it shows: the element of its row, and how many are left out. */
type Long = { readonly level: string; readonly element: HTMLElement; readonly more: number };

/** The part of the rail drawn from `root`, whose own sessions all show: it is no folder. */
export function RecentSessions({ root }: { readonly root: WorkspaceId }) {
	const marker = useRef<HTMLSpanElement>(null);
	const [found, setFound] = useState<readonly Long[]>([]);
	useLayoutEffect(() => {
		const rail = marker.current?.closest("[data-coding-rail]");
		if (!rail) return;
		const elements = new Map<string, HTMLElement>();
		const look = () => {
			const long = longLevels(rail, root, elements);
			setFound((before) => (same(before, long) ? before : long));
		};
		look();
		const observer = new MutationObserver(look);
		observer.observe(rail, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-current"] });
		return () => {
			observer.disconnect();
			for (const element of elements.values()) element.remove();
		};
	}, [root]);
	return (
		<>
			<span hidden ref={marker} />
			{found.map(({ level, element, more }) =>
				createPortal(<MoreRow element={element} more={more} part={`${root}:${level}`} />, element, level),
			)}
		</>
	);
}

function MoreRow({ element, more, part }: { readonly element: HTMLElement; readonly more: number; readonly part: string }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = usePageSlot(Open, part);
	useLayoutEffect(() => {
		element.toggleAttribute("data-folded", !open);
	}, [element, open]);
	return (
		<Button aria-expanded={open} className={styles.button} hierarchy="tertiary" onClick={() => setOpen(!open)}>
			{open ? t("showLess") : t("showMore", more)}
		</Button>
	);
}

/** The folders in `rail` with sessions to leave out, each with its row's element right after its last session. */
function longLevels(rail: Element, root: WorkspaceId, elements: Map<string, HTMLElement>): readonly Long[] {
	const long: Long[] = [];
	for (const at of rail.querySelectorAll<HTMLElement>("[data-coding-level]")) {
		const level = at.dataset.codingLevel!;
		if (level === root) continue;
		const sessions = [...at.querySelectorAll(":scope > ul > [data-coding-item-of='session']")];
		const more = sessions.slice(RECENT).filter((each) => each.querySelector("[aria-current='page']") === null).length;
		if (more === 0) continue;
		const element = elements.get(level) ?? newElement();
		elements.set(level, element);
		const last = sessions.at(-1)!;
		if (last.nextSibling !== element) last.after(element);
		long.push({ level, element, more });
	}
	for (const [level, element] of elements)
		if (!long.some((each) => each.level === level)) {
			element.remove();
			elements.delete(level);
		}
	return long;
}

/** Folded from the start, so the older sessions don't show for a moment. */
function newElement(): HTMLElement {
	const element = document.createElement("li");
	element.className = styles.more!;
	element.toggleAttribute("data-folded", true);
	return element;
}

function same(a: readonly Long[], b: readonly Long[]): boolean {
	return a.length === b.length && a.every((each, at) => each.element === b[at]!.element && each.more === b[at]!.more);
}
