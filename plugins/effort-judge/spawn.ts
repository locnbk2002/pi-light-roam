// The judge in front of the tool that starts a subagent.
//
// It does not change the running call. A hook before the call could, but then the order of the plugins decides: the gate
// of the pi-light kit lets a call run only with exactly the arguments it checked, and Pi Roam puts a plugin that is
// switched on later behind the gate. So the call as the agent made it is checked like any other, and when the level is to
// be another one, the call makes a new call of the same tool with the changed level. That one passes every hook and lock
// from the start, whatever the order: what is checked, or approved by a person, is what runs.
//
// Choosing a level and the checks of the new call take time, and a restart of Pi Roam can come in between. So the call says
// that it may be run again: Pi Roam then goes on with it instead of dropping the start. The start itself is marked with
// the call just before it, and a marked one never runs a second time. A gate in front of the judge may still refuse to run
// a call again. The result then says whether a subagent may have started.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import {
	defineExtension,
	type Extension,
	hook,
	type HookApi,
	LiveDoc,
	type NestedToolExecutionResult,
	type TaskId,
	type ToolDiagnostic,
	type ToolExecutionApi,
	type ToolExecutionResult,
	ToolTask,
	type Wrap,
} from "@earendil-works/pi-roam/v1/worker";
import type { JudgeAccess } from "./access.ts";
import { type Cooldowns, FALLBACK, JUDGE_MS, judge } from "./judge.ts";
import { headerOf, JUDGE_ROLE, judgeModels, levelsOf, runsAt, type Saved, savedLevel } from "./level.ts";
import { JUDGE_TEXT, SECTION } from "./prompt.ts";
import { within } from "./within.ts";

/** The tool that starts a subagent. */
export const SPAWN = "pi__subagents__tools__spawn";

/** The key of the call with the chosen level; a call's id ends with its key. */
const JUDGED = "effort-judge";

/** What is kept with a call over a restart: its first run, what was decided for it, and that its start began. */
const FIRST = "locbt.effort-judge.first";
const DECIDED = "locbt.effort-judge.decided";
const BEGUN = "locbt.effort-judge.begun";

/** What is said about a start that a restart cut off once it had begun. A one-shot is archived when it is done. */
const CUT_OFF =
	"Starting this subagent was interrupted by a restart and may have partially run. It is not started again: " +
	"pi__subagents__tools__list({ archived: true }) says whether it is there";

/** How long the look at the models and the model list takes at most, in milliseconds; part of the judge's time. */
const LOOKUP_MS = 3000;

/** The arguments of a start that matter here. Pi Roam checked them against the tool's own form. */
type SpawnArgs = {
	readonly name: string;
	readonly task: string;
	readonly context?: "fresh" | "fork";
	readonly model?: ModelChoice | null;
};

type SpawnTool = Parameters<Extract<Wrap, { readonly kind: "tool" }>["wrap"]>[0];

/** The model and level to start with (none: as the call says), and what to say about it (none: nothing was to choose). */
type Decision = { readonly model?: ModelChoice; readonly by?: string };

export function judgeExtension({
	name,
	access,
	ms = JUDGE_MS,
}: {
	/** The extension's name. */
	readonly name: string;
	readonly access: JudgeAccess;
	/** The time for one level. */
	readonly ms?: number;
}): Extension {
	const cooldowns: Cooldowns = new Map();
	/** What to say about a start, by its call, until its script's result carries it. */
	const said = new Map<TaskId, string>();
	const ofScript = new Map<TaskId, string[]>();
	/** The calls that came as far as the judge since this worker started. */
	const reached = new Set<TaskId>();

	const decide = async (args: SpawnArgs, api: ToolExecutionApi, context: Context): Promise<Decision> => {
		const end = performance.now() + ms;
		const { model: running } = await api.agent(context);
		// A fork without a model of its own continues the agent's conversation as it is, and its paid prompt cache.
		if (running === undefined || (!args.model && args.context === "fork")) return {};
		const own = { provider: running.provider, model: running.modelId } as Pick<ModelChoice, "provider" | "model">;
		const name = args.model ?? own;

		const lookup = Math.min(LOOKUP_MS, ms);
		const [listed, offered] = await Promise.allSettled([
			within(lookup, context, access.list),
			within(lookup, context, access.rows),
		]);
		context.abortSignal?.throwIfAborted();
		// Perhaps a person set the level there, so nothing replaces the call's.
		if (listed.status === "rejected") return { by: "as the agent asked, because the model list could not be read" };
		const list = listed.value;
		const rows = offered.status === "fulfilled" ? offered.value : undefined;
		const levels = levelsOf(name, rows);
		/** Starts at the level the model really runs at, so that what is said is what happens. */
		const at = (level: ThinkingLevel, by: string): Decision => {
			const thinking = runsAt(level, levels);
			const instead = thinking === level ? "" : ` (the model has no ${level})`;
			return { model: { provider: name.provider, model: name.model, thinking }, by: `${thinking}${instead}, ${by}` };
		};

		const { role, level: requested } = headerOf(args.task);
		const saved: Saved = list === undefined ? { kind: "none" } : savedLevel(list, name, { asked: args.model?.thinking, role }, rows);
		const late = "because Pi Roam did not say in time which models there are";
		if (saved.kind === "set") return at(saved.level, "set in the model list");
		if (saved.kind === "perhaps")
			return at(saved.level, `kept because the model list sets it for ${saved.role} and the call names no role in it`);
		if (saved.kind === "unknown") return { by: `as the agent asked, ${late}` };
		// Nothing to choose, so nothing is sent.
		if (levels !== undefined && levels.length < 2) return {};
		if (requested !== undefined) return at(requested, "asked for in the call");
		if (rows === undefined) return at(FALLBACK, late);

		const candidates = judgeModels(list, rows, own).map((each) => access.candidate(each, api, context));
		if (candidates.length === 0)
			return at(FALLBACK, `because no model that can judge is on offer (role \`${JUDGE_ROLE}\` in the model list)`);
		const found = await judge(args.task, candidates, cooldowns, { ms: end - performance.now(), stop: context.abortSignal });
		return at(found.level, "model" in found ? `chosen by ${found.model}` : `because ${found.failed}`);
	};

	/** What was decided for this call: before a restart, else now. */
	const decided = async (args: SpawnArgs, api: ToolExecutionApi, context: Context): Promise<Decision> => {
		const before = await api.memo<Decision>(DECIDED, context);
		if (before !== undefined) return before;
		let decision: Decision;
		try {
			decision = await decide(args, api, context);
		} catch {
			// Only a stopped call ends here. Whatever else went wrong, the subagent starts.
			context.abortSignal?.throwIfAborted();
			decision = { by: "as the agent asked, because the judge failed" };
		}
		return api.memo<Decision>(DECIDED, decision, context);
	};

	const wrap = (tool: SpawnTool): SpawnTool => ({
		...tool,
		// True of all that happens before `startOnce`, which sees to the rest.
		replay: "safe",
		execute: async (args: SpawnArgs, api, context) => {
			reached.add(api.taskId);
			if (api.callId.endsWith(`/${JUDGED}`)) return startOnce(tool, args, api, context);
			const again = !(await isFirst(api, FIRST, context));
			if (again && (await api.memo(BEGUN, context)) !== undefined) throw new Error(CUT_OFF);
			const { model, by } = await decided(args, api, context);
			if (by !== undefined) said.set(api.taskId, `${args.name}: ${by}`);
			// The checks of a call hold for one run of it, so after a restart only a new call can start anything.
			if (!again && isSame(args.model, model)) return startOnce(tool, args, api, context);
			const judged = model === undefined ? args : { ...args, model };
			return resultOf(await api.executeTool(SPAWN, judged, context, { key: JUDGED }));
		},
	});

	return defineExtension({
		name,
		sections: [
			{
				key: SECTION,
				render: ({ agent }) => (agent.callable.some((tool) => tool.name === SPAWN) ? JUDGE_TEXT : undefined),
			},
		],
		wraps: [{ kind: "tool", tool: SPAWN, wrap }],
		hooks: [
			hook(ToolTask, {
				// A start's own result goes to its script. What was chosen stands on the script's result, where the agent reads
				// it and the page shows it to people.
				afterTool: async (call, result, api, context) => {
					const refused = !reached.delete(api.taskId) && result.diagnostics?.some(({ code }) => code === "tool_error");
					if (call.name === SPAWN && refused && (await mayHaveBegun(call.arguments as SpawnArgs, api, context)))
						return { ...result, diagnostics: [{ severity: "error", code: "interrupted", message: CUT_OFF }] };
					const line = said.get(api.taskId);
					said.delete(api.taskId);
					if (call.parent !== undefined) {
						if (line !== undefined && result.isError !== true) {
							const lines = ofScript.get(call.parent.taskId) ?? [];
							ofScript.set(call.parent.taskId, [...lines, line]);
						}
						return undefined;
					}
					const lines = ofScript.get(api.taskId);
					ofScript.delete(api.taskId);
					return lines === undefined ? undefined : { ...result, diagnostics: [...(result.diagnostics ?? []), noteOf(name, lines)] };
				},
			}),
		],
	});
}

/** A warning by its severity only: Pi Roam shows people no other notes. */
const noteOf = (code: string, lines: readonly string[]): ToolDiagnostic => ({
	severity: "warn",
	code,
	message: `Thinking levels of the subagents started: ${lines.join("; ")}.`,
});

/** Whether this is the first run of the call that comes to `point`; kept over a restart before anything goes on. */
async function isFirst(api: ToolExecutionApi, point: string, context: Context): Promise<boolean> {
	const run = crypto.randomUUID();
	return (await api.memo(point, run, context)) === run;
}

/**
 * Starts the subagent, unless an earlier run of this call began to: that one may have started it before a restart cut it
 * off, and nobody can tell.
 */
async function startOnce(tool: SpawnTool, args: SpawnArgs, api: ToolExecutionApi, context: Context) {
	if (!(await isFirst(api, BEGUN, context))) throw new Error(CUT_OFF);
	return tool.execute(args, api, context);
}

/** Whether a call cut off by a restart may have started its subagent, itself or through the new call it made. */
async function mayHaveBegun(args: SpawnArgs, api: HookApi, context: Context): Promise<boolean> {
	if ((await api.memo(BEGUN, context)) !== undefined) return true;
	const decision = await api.memo<Decision>(DECIDED, context);
	if (decision === undefined || isSame(args.model, decision.model)) return false;
	const live = await api.snapshot(LiveDoc, api.conversationId, context);
	const made = live?.nestedTools?.find(({ parentTaskId }) => parentTaskId === api.taskId);
	// Still at its checks, such as a question to a person.
	return made?.status !== "sleeping" && made?.status !== "pending";
}

const isSame = (asked: ModelChoice | null | undefined, model: ModelChoice | undefined) =>
	model === undefined ||
	(asked?.provider === model.provider && asked.model === model.model && asked.thinking === model.thinking);

/** The result of the call with the chosen level as this call's own. */
function resultOf({
	isError,
	structuredOutput,
	details,
	diagnostics,
}: NestedToolExecutionResult): ToolExecutionResult {
	return {
		isError,
		output: structuredOutput === undefined ? [] : [{ type: "text", text: JSON.stringify(structuredOutput) }],
		...(structuredOutput === undefined ? {} : { structuredOutput }),
		...(details === undefined ? {} : { details }),
		diagnostics,
	};
}
