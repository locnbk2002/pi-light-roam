// The judge in front of the tool that starts a subagent.
//
// It does not change the running call. A hook before the call could, but then the order of the plugins decides: the gate
// of the pi-light kit lets a call run only with exactly the arguments it checked, and Pi Roam puts a plugin that is
// switched on later behind the gate. So the call as the agent made it is checked like any other, and when the level is to
// be another one, the call makes a new call of the same tool with the changed level. That one passes every hook and lock
// from the start, whatever the order: what is checked, or approved by a person, is what runs.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import {
	defineExtension,
	type Extension,
	hook,
	type NestedToolExecutionResult,
	type TaskId,
	type ToolDiagnostic,
	type ToolExecutionApi,
	type ToolExecutionResult,
	ToolTask,
	type Usage,
	type Wrap,
} from "@earendil-works/pi-roam/v1/worker";
import type { JudgeAccess } from "./access.ts";
import { type Cooldowns, FALLBACK, JUDGE_MS, judge } from "./judge.ts";
import { JUDGE_ROLE, judgeModels, listedLevel, requestedLevel } from "./level.ts";
import { JUDGE_TEXT, SECTION } from "./prompt.ts";
import { within } from "./within.ts";

/** The tool that starts a subagent. */
export const SPAWN = "pi__subagents__tools__spawn";

/** The key of the call with the chosen level; a call's id ends with its key. */
const JUDGED = "effort-judge";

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

/** The model and level to start with (`undefined`: as the call says), who chose it, and what asking cost. */
type Decision = { readonly model?: ModelChoice; readonly by: string; readonly usage?: Usage };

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

	const decide = async (args: SpawnArgs, api: ToolExecutionApi, context: Context): Promise<Decision | undefined> => {
		const end = performance.now() + ms;
		const { model: running } = await api.agent(context);
		// A fork without a model of its own continues the agent's conversation as it is, and its paid prompt cache.
		if (running === undefined || (!args.model && args.context === "fork")) return undefined;
		const own = { provider: running.provider, model: running.modelId } as Pick<ModelChoice, "provider" | "model">;
		const name = args.model ?? own;
		const at = (thinking: ThinkingLevel, by: string, usage?: Usage): Decision => ({
			model: { provider: name.provider, model: name.model, thinking },
			by: `${thinking}, ${by}`,
			...(usage === undefined ? {} : { usage }),
		});

		const requested = requestedLevel(args.task);
		if (requested !== undefined) return at(requested, "asked for by the person, as the agent says");

		const lookup = Math.min(LOOKUP_MS, ms);
		const [listed, offered] = await Promise.allSettled([
			within(lookup, context, access.list),
			within(lookup, context, access.rows),
		]);
		context.abortSignal?.throwIfAborted();
		// Perhaps a person set the level there, so it is not replaced by a guess.
		if (listed.status === "rejected") return { by: "as the agent asked, because the model list could not be read" };
		const list = listed.value;
		const rows = offered.status === "fulfilled" ? offered.value : undefined;
		const set = list === undefined ? undefined : listedLevel(list, name, args.model?.thinking, rows);
		if (set !== undefined) return at(set, "set in the model list");

		const levels = rows
			?.find(({ provider }) => provider === name.provider)
			?.models.find(({ model }) => model === name.model)?.thinkingLevels;
		// Nothing to choose, so nothing is sent.
		if (levels !== undefined && levels.length < 2) return undefined;
		if (rows === undefined) {
			const why = "because Pi Roam did not say in time which models there are";
			// The list may name this provider by its name, which nobody can compare now.
			return list === undefined ? at(FALLBACK, why) : { by: `as the agent asked, ${why}` };
		}
		let usage: Usage | undefined;
		const spent = (more: Usage) => {
			usage = usage === undefined ? more : both(usage, more);
		};
		const candidates = judgeModels(list, rows, own).map((each) => access.candidate(each, api, spent, context));
		if (candidates.length === 0)
			return at(FALLBACK, `because no model that can judge is on offer (role \`${JUDGE_ROLE}\` in the model list)`);
		const found = await judge(args.task, candidates, cooldowns, { ms: end - performance.now(), stop: context.abortSignal });
		return at(found.level, "model" in found ? `chosen by ${found.model}` : `because ${found.failed}`, usage);
	};

	const wrap = (tool: SpawnTool): SpawnTool => ({
		...tool,
		execute: async (args: SpawnArgs, api, context) => {
			if (api.callId.endsWith(`/${JUDGED}`)) return tool.execute(args, api, context);
			let decision: Decision | undefined;
			try {
				decision = await decide(args, api, context);
			} catch {
				// Only a stopped call ends here. Whatever else went wrong, the subagent starts.
				context.abortSignal?.throwIfAborted();
				decision = { by: "as the agent asked, because the judge failed" };
			}
			if (decision === undefined) return tool.execute(args, api, context);
			const { model, by, usage } = decision;
			said.set(api.taskId, `${args.name}: ${by}`);
			const same =
				model === undefined ||
				(args.model?.provider === model.provider && args.model.model === model.model && args.model.thinking === model.thinking);
			const result = same
				? await tool.execute(args, api, context)
				: resultOf(await api.executeTool(SPAWN, { ...args, model }, context, { key: JUDGED }));
			return usage === undefined || result.kind !== undefined ? result : { ...result, usage };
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
				afterTool: async (call, result, api) => {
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

/** The result of the call with the chosen level as this call's own. Its cost is counted there. */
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

/** What two answers cost together. */
function both(a: Usage, b: Usage): Usage {
	return {
		input: a.input + b.input,
		output: a.output + b.output,
		cacheRead: a.cacheRead + b.cacheRead,
		cacheWrite: a.cacheWrite + b.cacheWrite,
		totalTokens: a.totalTokens + b.totalTokens,
		cost: {
			input: a.cost.input + b.cost.input,
			output: a.cost.output + b.cost.output,
			cacheRead: a.cost.cacheRead + b.cost.cacheRead,
			cacheWrite: a.cost.cacheWrite + b.cost.cacheWrite,
			total: a.cost.total + b.cost.total,
		},
	};
}
