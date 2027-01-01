// A text from a host as text and nothing else.

/**
 * Characters a person can't see that change what they read: controls, the ones that turn the writing direction, and ones
 * without a width. A joiner stays where it does its work, in an emoji or a script that joins its letters.
 */
const UNSEEN =
	/[\p{Cc}\u2028\u2029\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]|(?<=^|[\0-\x7F])[\u200C\u200D]/gu;

/** `text` to show: every unseen character has a sign in its place, but for tabs and line breaks. */
export function visible(text: string): string {
	return text.replaceAll("\r\n", "\n").replace(UNSEEN, (each) => {
		if (each === "\t" || each === "\n") return each;
		const code = each.codePointAt(0)!;
		if (code < 0x20) return String.fromCodePoint(0x2400 + code);
		return `⟨U+${code.toString(16).toUpperCase().padStart(4, "0")}⟩`;
	});
}

/** `children` as a person can read it, isolated from what stands around it: a name may be in any writing direction. */
export function Said({ children, className }: { readonly children: string; readonly className?: string | undefined }) {
	return <bdi className={className}>{visible(children)}</bdi>;
}
