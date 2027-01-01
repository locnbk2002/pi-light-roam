// A job's log as a person reads it: without what was meant for a terminal or for the host's own page.

/** The most bytes of a log that are read, from its end. */
export const LOG_BYTES = 256 * 1024;

// biome-ignore lint/suspicious/noControlCharactersInRegex: these are what has to go.
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

/** The time at a line's start; GitLab adds which stream it is, and a `+` for more of the line before. */
const STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z (?:[0-9a-f]{2}[OE]([ +]))?/;

/** What opens and closes a part of GitLab's log. */
const SECTION = /section_(?:start|end):\d+:[^\r\n]*\r/g;

/** `raw` as lines of text. Of a line that was written over, such as a progress bar, the last state stays. */
export function plainLog(raw: string): string {
	const lines: string[] = [];
	for (const each of raw.replace(/^\uFEFF/, "").split(/\r?\n/)) {
		const stamp = STAMP.exec(each);
		const text = each
			.slice(stamp?.[0].length ?? 0)
			.replace(SECTION, "")
			.replace(ESCAPES, "")
			.replace(/^##\[(group|endgroup)\]/, (_all, kind) => (kind === "group" ? "▸ " : ""))
			.replace(/^##\[(error|warning|notice|command)\]/, (_all, kind) => (kind === "command" ? "$ " : `${kind}: `))
			.replace(/\r+$/, "");
		const last = text.slice(text.lastIndexOf("\r") + 1);
		if (stamp?.[1] === "+" && lines.length > 0) lines[lines.length - 1] += last;
		else lines.push(last);
	}
	return lines.join("\n").trimEnd();
}
