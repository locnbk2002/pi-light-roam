// A unified diff as lines to draw. Pure.

/** A line of a diff: a hunk's head, or code with its number in the old and the new file. */
export type PatchLine =
	| { readonly kind: "hunk"; readonly text: string }
	| {
			readonly kind: "same" | "added" | "removed";
			readonly text: string;
			readonly old: number | undefined;
			readonly new: number | undefined;
	  }
	/** What Git says about the line before it, such as a missing line end. */
	| { readonly kind: "note"; readonly text: string };

/** The lines of the hunks in `patch`; none for a binary file or a change of its name or mode alone. */
export function patchLines(patch: string): PatchLine[] {
	const lines: PatchLine[] = [];
	// How many lines the open hunk still has on each side: only inside one is a line code, whatever it looks like.
	let left = { old: 0, new: 0 };
	let at = { old: 0, new: 0 };
	// The end of the last line starts no other. A line without even a space is an empty one: Git can be told to write it so.
	for (const line of patch.replace(/\n$/, "").split("\n")) {
		if (left.old > 0 || left.new > 0) {
			const text = line.slice(1);
			switch (line[0]) {
				case "+":
					lines.push({ kind: "added", text, old: undefined, new: at.new++ });
					left.new--;
					continue;
				case "-":
					lines.push({ kind: "removed", text, old: at.old++, new: undefined });
					left.old--;
					continue;
				case " ":
				case undefined:
					lines.push({ kind: "same", text, old: at.old++, new: at.new++ });
					left.old--;
					left.new--;
					continue;
			}
		}
		if (line.startsWith("\\ ")) lines.push({ kind: "note", text: line.slice(2) });
		const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
		if (hunk === null) continue;
		lines.push({ kind: "hunk", text: line });
		at = { old: Number(hunk[1]), new: Number(hunk[3]) };
		left = { old: Number(hunk[2] ?? 1), new: Number(hunk[4] ?? 1) };
	}
	return lines;
}
