// Where the lines of the graph run. Pure: rows in, lanes out.
//
// Rows come newest first, each commit after all its children. Going down, a lane is a line that waits for one commit:
// the parent of the commit it left. A commit takes the leftmost lane that waits for it, and every other lane that waits
// for it ends there: its children come together. Its first parent goes on in its own lane, so a branch stays one
// straight line in one colour. Each further parent gets a lane of its own, unless one waits for that parent already. A
// free lane is taken again, and no lane ever moves sideways.

/** A line that reaches or leaves a commit, by the other lane it touches. */
export type Turn = { readonly lane: number; readonly color: number };

/** One row of the graph as it is drawn. */
export type Lanes = {
	/** The lane of the commit, and its colour. */
	readonly lane: number;
	readonly color: number;
	/** The lines that only pass by. */
	readonly passing: readonly Turn[];
	/** The lines from above that end in the commit; its own lane is one of them unless the commit has no child here. */
	readonly above: readonly Turn[];
	/** The lines that leave it downwards, one for each parent. */
	readonly below: readonly Turn[];
};

/** A commit as the layout needs it. */
export type Node = { readonly hash: string; readonly parents: readonly string[] };

/** The lanes of `rows`, and how many lanes the widest row uses. */
export function lanesOf(rows: readonly Node[]): { readonly rows: readonly Lanes[]; readonly width: number } {
	const waiting: ({ readonly hash: string; readonly color: number } | undefined)[] = [];
	let colors = 0;
	let width = 0;
	const free = () => {
		const at = waiting.indexOf(undefined);
		return at === -1 ? waiting.length : at;
	};
	const laid = rows.map(({ hash, parents }): Lanes => {
		const above: Turn[] = [];
		const passing: Turn[] = [];
		for (const [lane, line] of waiting.entries()) {
			if (line === undefined) continue;
			(line.hash === hash ? above : passing).push({ lane, color: line.color });
		}
		const { lane, color } = above[0] ?? { lane: free(), color: colors++ };
		for (const line of above) waiting[line.lane] = undefined;
		const below: Turn[] = [];
		// Its own lane is taken before the other parents look for a free one. A parent named twice is one line.
		for (const [at, parent] of [...new Set(parents)].entries()) {
			const known = at === 0 ? -1 : waiting.findIndex((line) => line?.hash === parent);
			const to = at === 0 ? lane : known === -1 ? free() : known;
			if (known === -1) waiting[to] = { hash: parent, color: at === 0 ? color : colors++ };
			below.push({ lane: to, color: waiting[to]!.color });
		}
		width = Math.max(width, waiting.length, lane + 1);
		while (waiting.length > 0 && waiting.at(-1) === undefined) waiting.pop();
		return { lane, color, passing, above, below };
	});
	return { rows: laid, width };
}
