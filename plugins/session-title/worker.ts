// The titles in a session's worker. Before each request of the main agent it is looked whether the title is due, beside
// the request and never in its way: whatever goes wrong, the session keeps the name it has.
//
// A name is replaced only while it is the one Pi Roam made of the first message, or the last title from here. Every other
// name was chosen by someone and stays.

import { BACKGROUND_CONTEXT, type Context, contribute, defineFacet, reportError, until } from "@earendil-works/pi-roam/v1";
import { conversationId, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	CompactionEntry,
	type Conversation,
	type ConversationId,
	defineDoc,
	defineExtension,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	recordUsage,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { type OwnModels, titleAccess } from "./access.ts";
import { SessionName } from "./contract.ts";
import { firstAnswer } from "./models.ts";
import { sessionTitlePlugin } from "./plugin.ts";
import { firstMessageName, isDue, RECENT_COUNT, retitleIn, retitlePrompt, SAME, titleIn, titlePrompt } from "./rules.ts";

/** The last title from here (`""`: none yet), and the last look at it: at which message, and up to which entry. */
type Titled = { title: string; turn: number; entry: number };

const TitleDoc = defineDoc<Titled>({
	kind: sessionTitlePlugin.id("title"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "current",
	initial: () => ({ title: "", turn: 0, entry: 0 }),
	checkpointWhen: () => true,
});

/** What was read of a conversation so far. */
type Said = {
	readonly conversation: ConversationId;
	/** The newest entry read. */
	last: number;
	turns: number;
	first?: string;
	recent: string[];
	summary?: { readonly entry: number; readonly text: string };
};

const PAGE = 100;

export default defineFacet((host) => {
	const name = sessionTitlePlugin.id("worker");
	contribute(host, name, (self) => {
		const access = titleAccess(self);
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const runtime = self.registry(WorkerRuntime);
		let said: Said | undefined;
		let looking = false;

		const look = async (id: ConversationId, own: OwnModels): Promise<void> => {
			const open = harness.value;
			const now = await until(settings, (value) => value !== undefined, BACKGROUND_CONTEXT);
			// A subagent has the name it was started with.
			if (open === undefined || open.closing || !now?.known || now.ended || conversationId(now.main) !== id) return;
			const conversation = await open.durable.conversation(id, BACKGROUND_CONTEXT);
			if (conversation === undefined) return;
			if (said?.conversation !== id) said = { conversation: id, last: 0, turns: 0, recent: [] };
			await readOn(conversation, said, BACKGROUND_CONTEXT);
			const { first, turns, last, summary } = said;
			const recent = [...said.recent];
			const { title, turn, entry } = await conversation.commit(
				async (tx) => ({ ...(await tx.doc(TitleDoc, id)) }),
				BACKGROUND_CONTEXT,
			);
			if (!first?.trim() || !isDue(turns, turn, (summary?.entry ?? 0) > entry)) return;
			// Kept before anything is asked, so that a failure waits for the next time too.
			await conversation.commit(async (tx) => {
				Object.assign(await tx.doc(TitleDoc, id), { turn: turns, entry: last });
			}, BACKGROUND_CONTEXT);

			const current = title === "" ? firstMessageName(first) : title;
			await runtime.value.host.root(async (root) => {
				const names = await root.get(SessionName, {});
				// Asked first: nothing of a session that someone named is sent.
				if (!(await names.is({ name: current }, root))) return;
				const ask = access.ask(
					own,
					async ({ provider, model }, usage) => {
						if (usage.totalTokens === 0 || open.closing) return;
						await open.durable.commit((tx) => recordUsage(tx, id, "models", `${provider}/${model}`, usage), BACKGROUND_CONTEXT);
					},
					root,
				);
				const models = await access.models(now.model?.provider, root);
				const answer =
					title === ""
						? await firstAnswer(models, titlePrompt(first), titleIn, ask)
						: await firstAnswer(models, retitlePrompt({ current, first, recent, summary: summary?.text }), retitleIn, ask);
				if (answer === undefined || answer === SAME) return;
				if (answer !== current && !(await names.rename({ from: current, to: answer }, root))) return;
				await conversation.commit(async (tx) => {
					(await tx.doc(TitleDoc, id)).title = answer;
				}, BACKGROUND_CONTEXT);
			}, BACKGROUND_CONTEXT);
		};

		self.contribute(HarnessPlugins, [
			defineExtension({
				name,
				hooks: [
					hook(GenerationTask, {
						beforeRequest: (_request, api) => {
							if (looking) return undefined;
							looking = true;
							look(api.conversationId, api.models)
								.catch((error: unknown) => {
									// A session that closes refuses its reads: no failure.
									if (harness.value?.closing === false) reportError("session-title: naming the session", error, BACKGROUND_CONTEXT);
								})
								.finally(() => {
									looking = false;
								});
							return undefined;
						},
					}),
				],
			}),
		]);
	});
});

/** Reads the entries after the last one read into `said`, oldest first. */
async function readOn(conversation: Conversation, said: Said, context: Context): Promise<void> {
	for (;;) {
		const query = { minEntryId: (said.last + 1) as EntryId, order: "ascending" } as const;
		const { items } = await conversation.entries(query, PAGE, undefined, context);
		for (const entry of items) {
			said.last = entry.id;
			if (entry.kind === CompactionEntry.kind) said.summary = { entry: entry.id, text: textOf(entry) };
			const author = inputAuthor(entry);
			// What a session's own agents tell each other is no request.
			if (author === undefined || author.kind === "subagent" || author.kind === "conversation") continue;
			const text = textOf(entry);
			if (said.first === undefined) said.first = text;
			else if (text.trim() !== "") said.recent = [...said.recent, text].slice(-RECENT_COUNT);
			else continue;
			said.turns += 1;
		}
		if (items.length < PAGE) return;
	}
}

/** What an input says, without the sender and the mentions' contents; of another entry its first message's text. */
function textOf(entry: EntryRecord): string {
	const content = entry.model?.[0]?.content;
	if (content === undefined || typeof content === "string") return content ?? "";
	const parts: readonly { readonly type: string; readonly text?: string }[] = content;
	return (inputAuthor(entry) === undefined ? parts : saidParts(parts, entry))[0]?.text ?? "";
}
