// A file's changes as rows with their line numbers on both sides: what a comment on a line is sent with.

export type Row =
	| { readonly kind: "hunk"; readonly text: string }
	| {
			readonly kind: "same" | "add" | "remove";
			/** Its number before; missing for an added line. */
			readonly old?: number;
			/** Its number now; missing for a removed line. */
			readonly new?: number;
			readonly text: string;
	  };

/** Reads `patch`, one file's hunks. */
export function rowsOf(patch: string): Row[] {
	const rows: Row[] = [];
	let [old, now] = [0, 0];
	// What is left of the hunk: a line that looks like a head may be one of the file.
	let [oldLeft, newLeft] = [0, 0];
	for (const line of patch.split("\n")) {
		if (oldLeft <= 0 && newLeft <= 0) {
			const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
			if (hunk === null) continue;
			[old, now] = [Number(hunk[1]), Number(hunk[3])];
			[oldLeft, newLeft] = [Number(hunk[2] ?? 1), Number(hunk[4] ?? 1)];
			rows.push({ kind: "hunk", text: line });
			continue;
		}
		const text = line.slice(1);
		// "No newline at end of file" is about the line before it.
		if (line.startsWith("\\")) continue;
		if (line.startsWith("+")) {
			rows.push({ kind: "add", new: now++, text });
			newLeft--;
		} else if (line.startsWith("-")) {
			rows.push({ kind: "remove", old: old++, text });
			oldLeft--;
		} else {
			rows.push({ kind: "same", old: old++, new: now++, text });
			oldLeft--;
			newLeft--;
		}
	}
	return rows;
}
