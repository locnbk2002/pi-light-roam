// The pi CLI's half of the sync: a CLI that is open keeps its session in memory and doesn't see what Pi Roam wrote into
// the file. This extension notices it and opens the session again, so the next prompt goes on from Roam's last answer.
// Closed CLIs need none of this: they read the file when they start.
import { closeSync, openSync, readSync, statSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const COMMAND = "roam-sync-reload";
const EVERY_MS = 1000;

type Prompt = { readonly text: string; readonly images: readonly unknown[] | undefined };

/** As in the plugin's `contract.ts` (`TREE_MOVE`), which the CLI can't load. */
const TREE_MOVE = "locbt.cli-sync.tree";

/**
 * Reads the whole lines of `file` from byte `from` on: whether they hold an entry of Roam's that `known` doesn't, and
 * where they end. While a line is still being written (`from` to the end isn't whole lines), nothing counts as Roam's:
 * the CLI would repair that line when it opens the file, in the middle of the write.
 */
export function readOn(file: string, from: number, known: (id: string) => boolean): { roam: boolean; end: number } {
	const buffer = Buffer.alloc(Math.max(0, statSync(file).size - from));
	const fd = openSync(file, "r");
	let read = 0;
	try {
		read = readSync(fd, buffer, 0, buffer.length, from);
	} finally {
		closeSync(fd);
	}
	const length = buffer.subarray(0, read).lastIndexOf(10) + 1;
	const roam = buffer
		.toString("utf8", 0, length)
		.split("\n")
		.some((line) => {
			if (!line.includes('"roam-')) return false;
			try {
				const { id } = JSON.parse(line) as { id?: unknown };
				return typeof id === "string" && id.startsWith("roam-") && !known(id);
			} catch {
				return false;
			}
		});
	const whole = length === read && statSync(file).size === from + read;
	return { roam: roam && whole, end: roam && !whole ? from : from + length };
}

export default function roamSync(pi: ExtensionAPI): void {
	let timer: ReturnType<typeof setInterval> | undefined;
	/** Up to where everything in the file is known here. */
	let seen = 0;
	let reloading = false;
	/** A prompt sent before the session was opened again: it is sent then. */
	let waiting: Prompt | undefined;

	/** Whether Roam wrote something this CLI hasn't loaded. */
	const behind = (ctx: ExtensionContext): boolean => {
		const file = ctx.sessionManager.getSessionFile();
		if (file === undefined) return false;
		try {
			const { size } = statSync(file);
			if (size === seen) return false;
			const { roam, end } = readOn(file, seen < size ? seen : 0, (id) => ctx.sessionManager.getEntry(id) !== undefined);
			if (!roam) seen = end;
			return roam;
		} catch {
			// No file yet: a new session is written with its first message.
			return false;
		}
	};

	const stays = (ctx: ExtensionContext) => ctx.mode === "tui" || ctx.mode === "rpc";

	const reload = () => {
		reloading = true;
		pi.sendUserMessage(`/${COMMAND}`, { expandPromptTemplates: true });
	};

	pi.on("session_start", (_event, ctx) => {
		seen = 0;
		clearInterval(timer);
		// A CLI that answers once and ends (`-p`, JSON) has just read the file, and wouldn't wait for a reload.
		if (!stays(ctx) || ctx.sessionManager.getSessionFile() === undefined) return;
		timer = setInterval(() => {
			if (!reloading && ctx.isIdle() && !ctx.hasPendingMessages() && behind(ctx)) reload();
		}, EVERY_MS);
		timer.unref();
	});

	pi.on("session_shutdown", () => clearInterval(timer));

	// Going to another branch changes nothing in the file until something is said there: this tells Roam.
	pi.on("session_tree", (event, ctx) => {
		const from = event.oldLeafId;
		if (from === null || ctx.sessionManager.getBranch().some(({ id }) => id === from)) return;
		pi.appendEntry(TREE_MOVE, { from });
	});

	// A prompt sent within the second before the timer sees the change.
	pi.on("input", (event, ctx) => {
		if (!stays(ctx) || event.source === "extension" || !ctx.isIdle() || reloading || !behind(ctx)) return { action: "continue" };
		waiting = { text: event.text, images: event.images };
		reload();
		return { action: "handled" };
	});

	pi.registerCommand(COMMAND, {
		description: "Open this session again with the turns Pi Roam added to it",
		handler: async (_args, ctx) => {
			const file = ctx.sessionManager.getSessionFile();
			const prompt = waiting;
			waiting = undefined;
			if (file === undefined) {
				reloading = false;
				return;
			}
			const draft = ctx.hasUI ? ctx.ui.getEditorText() : "";
			const { cancelled } = await ctx.switchSession(file, {
				withSession: async (next) => {
					if (next.hasUI) {
						if (draft !== "") next.ui.setEditorText(draft);
						next.ui.notify("Loaded the turns from Pi Roam", "info");
					}
					if (prompt === undefined) return;
					const content =
						prompt.images === undefined || prompt.images.length === 0
							? prompt.text
							: [{ type: "text" as const, text: prompt.text }, ...(prompt.images as never[])];
					await next.sendUserMessage(content, { expandPromptTemplates: true });
				},
			});
			// Another extension kept the session open: the prompt goes back into the editor, never lost.
			if (cancelled) {
				reloading = false;
				// Not asked again until the file changes once more.
				seen = statSync(file).size;
				if (prompt !== undefined && ctx.hasUI) ctx.ui.setEditorText(prompt.text);
			}
		},
	});
}
