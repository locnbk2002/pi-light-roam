// The rows of the graph. All have one height, so only those in sight are drawn, however long the history is, and older
// ones are asked for as the end comes near. When rows appear above, the ones being read stay where they are.
//
// The list has the focus, not its rows, because a row leaves the page when it scrolls away: the arrow keys move a mark,
// and Enter or Space picks the row it is at.

import { useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type KeyboardEvent,
	memo,
	type Ref,
	useCallback,
	useEffect,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type Row, WORKING } from "./contract.ts";
import styles from "./git-graph.module.css";
import { type Lanes, lanesOf, type Turn } from "./lanes.ts";
import { messages } from "./messages.ts";
import type { Picked } from "./pane.tsx";
import { Labels, Said } from "./said.tsx";
import type { Listing } from "./use-graph.ts";

/** An entry of the list: a row, or the uncommitted changes. */
export type Entry = { readonly key: string; readonly parents: readonly string[] } & (
	| { readonly kind: "row"; readonly row: Row }
	| { readonly kind: "working"; readonly changes: number | undefined }
);

/** The entries of `listing`: the uncommitted changes on top while there are any, or while nobody knows. */
export function entriesOf({ rows, state, head }: Listing): Entry[] {
	const entries = rows.map((row): Entry => ({ kind: "row", key: row.hash, parents: row.parents, row }));
	if (state.changes === 0) return entries;
	const parents = head ? [state.head] : [];
	return [{ kind: "working", key: WORKING, parents, changes: state.changes }, ...entries];
}

/** An entry to bring into sight: a new object each time the person goes to one. */
export type Goal = { readonly key: string };

/** What the pane asks of the list. */
export type ListHandle = {
	focus(): void;
	/** Whether the details are over it. */
	covered(): boolean;
};

/** A row's height, in pixels, on one line and on two. The style sheet says the same. */
const HEIGHT = { one: 28, two: 44 };

/** A list narrower than this, in pixels, writes a commit on two lines: on one the message would have no room. */
const NARROW = 560;

/** Rows drawn above and below the ones in sight. */
const SPARE = 10;

/** How many rows before the end older ones are asked for. */
const AHEAD = 60;

export function CommitList({
	entries,
	picked,
	start,
	goal,
	onReached,
	more,
	loading,
	onMore,
	onPick,
	handle,
}: {
	readonly entries: readonly Entry[];
	readonly picked: Picked | undefined;
	/** The entry a comparison starts from, while the other one is chosen. */
	readonly start: string | undefined;
	readonly goal: Goal | undefined;
	/** The list went to `goal`: it is not to go there again. */
	readonly onReached: (goal: Goal) => void;
	readonly more: boolean;
	readonly loading: boolean;
	readonly onMore: () => void;
	readonly onPick: (key: string, compare: boolean) => void;
	readonly handle: Ref<ListHandle>;
}) {
	const { t } = useMessages(messages);
	const id = useId();
	const [narrow, setNarrow] = useState(false);
	const [active, setActive] = useState<string>();
	// A finger needs the higher row too, also on a phone held sideways.
	const two = useNarrowViewport() || narrow;
	const height = two ? HEIGHT.two : HEIGHT.one;
	const lanes = useMemo(
		() => lanesOf(entries.map(({ key, parents }) => ({ hash: key, parents }))),
		[entries],
	);
	const scroller = useRef<HTMLDivElement>(null);
	const [sight, setSight] = useState({ top: 0, size: 0 });
	const look = () => {
		const element = scroller.current;
		if (element === null || element.clientHeight === 0) return;
		const { scrollTop: top, clientHeight: size } = element;
		setNarrow(element.clientWidth < NARROW);
		setSight((now) => (now.top === top && now.size === size ? now : { top, size }));
	};
	useLayoutEffect(() => {
		// Before the first paint: the rows' height follows from the width.
		look();
		const observer = new ResizeObserver(look);
		observer.observe(scroller.current!);
		return () => observer.disconnect();
	}, []);

	// The first row in sight, kept in its place when the rows are read anew; at the very top, the newest stay in sight.
	const reading = useRef<{ readonly entries: readonly Entry[]; readonly height: number }>(undefined);
	useLayoutEffect(() => {
		const element = scroller.current!;
		const before = reading.current;
		reading.current = { entries, height };
		if (before === undefined || element.scrollTop === 0) return;
		const first = Math.floor(element.scrollTop / before.height);
		const key = before.entries[first]?.key;
		const now = key === undefined ? -1 : entries.findIndex((entry) => entry.key === key);
		if (now === -1) return;
		const moved = now * height + (element.scrollTop % before.height);
		if (moved !== element.scrollTop) element.scrollTop = moved;
	}, [entries, height]);

	// When the goal's row is drawn: that may be later than the goal is known.
	useLayoutEffect(() => {
		if (goal === undefined) return;
		const at = entries.findIndex(({ key }) => key === goal.key);
		if (at === -1) return;
		const element = scroller.current!;
		element.scrollTop = at * height - element.clientHeight / 3;
		setActive(goal.key);
		onReached(goal);
	}, [goal, entries, height, onReached]);

	useImperativeHandle(handle, () => ({
		focus: () => scroller.current?.focus({ preventScroll: true }),
		covered: () => scroller.current?.checkVisibility({ visibilityProperty: true }) === false,
	}));

	const from = Math.max(0, Math.floor(sight.top / height) - SPARE);
	const to = Math.min(entries.length, Math.ceil((sight.top + sight.size) / height) + SPARE);
	useEffect(() => {
		if (more && !loading && sight.size > 0 && to + AHEAD > entries.length) onMore();
	}, [more, loading, sight.size, to, entries.length, onMore]);

	const pick = useCallback(
		(key: string, compare: boolean) => {
			setActive(key);
			onPick(key, compare);
		},
		[onPick],
	);
	const chosen = picked?.kind === "two" ? [picked.from, picked.to] : [picked?.key, start];
	const current = active === undefined ? -1 : entries.findIndex(({ key }) => key === active);
	const onKeyDown = (event: KeyboardEvent) => {
		if ((event.key === "Enter" || event.key === " ") && current !== -1) {
			event.preventDefault();
			return onPick(entries[current]!.key, event.shiftKey);
		}
		const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
		const element = scroller.current!;
		const next = entries[current === -1 ? Math.ceil(element.scrollTop / height) : current + step];
		if (step === 0 || next === undefined) return;
		event.preventDefault();
		setActive(next.key);
		const top = entries.indexOf(next) * height;
		if (top < element.scrollTop) element.scrollTop = top;
		else if (top + height > element.scrollTop + element.clientHeight)
			element.scrollTop = top + height - element.clientHeight;
	};
	return (
		<div
			aria-activedescendant={current >= from && current < to ? `${id}-${current}` : undefined}
			aria-busy={loading}
			aria-label={t("graph")}
			className={styles.list}
			data-two-lines={two || undefined}
			onKeyDown={onKeyDown}
			onScroll={look}
			ref={scroller}
			role="listbox"
			tabIndex={0}
		>
			<div className={styles.rows} style={{ height: entries.length * height }}>
				{entries.slice(from, to).map((entry, at) => (
					<EntryRow
						active={entry.key === active}
						entry={entry}
						id={`${id}-${from + at}`}
						key={entry.key}
						lanes={lanes.rows[from + at]!}
						onPick={pick}
						picked={chosen.includes(entry.key)}
						top={(from + at) * height}
						width={lanes.width}
					/>
				))}
			</div>
			{loading ? <div className={styles.older}>{t("loadingOlder")}</div> : null}
		</div>
	);
}

const EntryRow = memo(function EntryRow({
	active,
	entry,
	id,
	lanes,
	width,
	top,
	picked,
	onPick,
}: {
	/** The arrow keys are at it. */
	readonly active: boolean;
	readonly entry: Entry;
	readonly id: string;
	readonly lanes: Lanes;
	readonly width: number;
	readonly top: number;
	readonly picked: boolean;
	readonly onPick: (key: string, compare: boolean) => void;
}) {
	const { t } = useMessages(messages);
	const used = 1 + Math.max(...[lanes, ...lanes.passing, ...lanes.above, ...lanes.below].map(({ lane }) => lane));
	const crowd =
		used > LANES_MAX ? (
			<span className={styles.crowd} data-git-crowd="" title={t("crowded", LANES_MAX)}>
				{t("moreLines", used - LANES_MAX)}
			</span>
		) : null;
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the list takes the keys for its rows.
		<div
			aria-selected={picked}
			className={styles.row}
			data-active={active || undefined}
			data-git-row={entry.key}
			id={id}
			onClick={(event) => onPick(entry.key, event.shiftKey || event.ctrlKey || event.metaKey)}
			role="option"
			style={{ top }}
			tabIndex={-1}
		>
			<LanesDrawing kind={entry.kind === "working" ? "working" : entry.row.kind} lanes={lanes} width={width} />
			{entry.kind === "working" ? (
				<span className={styles.subject}>
					{crowd}
					{entry.changes === undefined ? t("uncommittedUnknown") : t("uncommitted", entry.changes)}
				</span>
			) : (
				<>
					<span className={styles.subject}>
						{crowd}
						{entry.row.kind === "stash" ? (
							<span className={styles.label} data-git-label="stash">
								{t("stash")}
							</span>
						) : null}
						<Labels labels={entry.row.labels} more={entry.row.more} />
						<Said>{entry.row.subject}</Said>
					</span>
					<span className={styles.facts}>
						<Said className={styles.author}>{entry.row.author}</Said>
						<TimeAgo at={entry.row.at} className={styles.ago} />
						<code className={styles.hash}>{entry.row.hash.slice(0, 8)}</code>
					</span>
				</>
			)}
		</div>
	);
});

/** The width of a lane, in the drawing's units, which are pixels; a row is as high as `TALL`, stretched to its height. */
const LANE = 14;
const TALL = 28;

/** The most lanes drawn apart. Further ones share the last place, so the messages keep theirs; the row says so. */
const LANES_MAX = 12;

/** The colours of the lines, by their hue: neighbours far apart, all readable on light and dark. */
const HUES = [255, 25, 150, 310, 75, 200, 350, 115];

const colorOf = (color: number) => `oklch(0.64 0.17 ${HUES[color % HUES.length]})`;

const placeOf = (lane: number) => Math.min(lane, LANES_MAX - 1) * LANE + LANE / 2;

/** A row's lines, and its commit as a dot: open for the uncommitted changes, a ring with a dot for a stash. */
function LanesDrawing({
	lanes: { lane, color, passing, above, below },
	width,
	kind,
}: {
	readonly lanes: Lanes;
	readonly width: number;
	readonly kind: "commit" | "stash" | "working";
}) {
	const wide = Math.min(width, LANES_MAX) * LANE;
	const x = placeOf(lane);
	const middle = TALL / 2;
	const line = ({ lane, color }: Turn, d: string, dashed = false) => (
		<path
			className={styles.line}
			d={d}
			data-dashed={dashed || undefined}
			key={`${lane} ${d}`}
			style={{ stroke: colorOf(color) }}
		/>
	);
	return (
		<svg
			aria-hidden="true"
			className={styles.lanes}
			preserveAspectRatio="none"
			style={{ width: wide }}
			viewBox={`0 0 ${wide} ${TALL}`}
		>
			{passing.map((turn) => line(turn, `M${placeOf(turn.lane)} 0V${TALL}`))}
			{above.map((turn) => {
				const from = placeOf(turn.lane);
				return line(turn, `M${from} 0C${from} ${middle} ${x} 0 ${x} ${middle}`);
			})}
			{below.map((turn) => {
				const to = placeOf(turn.lane);
				return line(turn, `M${x} ${middle}C${x} ${TALL} ${to} ${middle} ${to} ${TALL}`, kind !== "commit");
			})}
			{/* A line without length and with round ends: a dot that stays round when the row is stretched. */}
			<path className={styles.dot} d={`M${x} ${middle}h0`} style={{ stroke: colorOf(color) }} />
			{kind === "commit" ? null : <path className={styles.hole} d={`M${x} ${middle}h0`} data-kind={kind} />}
		</svg>
	);
}
