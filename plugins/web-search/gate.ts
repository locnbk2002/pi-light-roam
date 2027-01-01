// Whether somebody checks the questions. That is the gate of pi-light-kit: before each search it looks for secrets in the
// question, and it lets the tool run once, with exactly the question it looked at, which it gives the tool (`tool.ts`).
// This plugin has no check of its own, because an agent can change this plugin's files, and those of the kit the gate
// refuses to every agent.
//
// A gate that does this locks the tool by its name, and opens it for agents, who cannot use it otherwise. A kit up to
// 0.15.0 does not, and has a search of its own. Beside it, or without any kit, this plugin offers nothing and sends
// nothing, so there are never two searches.
//
// Here the gate is known by the name of its extension, for what agents see. That is no proof: other plugin code could take
// the name. Such code could send anything by itself, so it needs no search for that.

import { type Extension, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { TOOL } from "./plugin.ts";

const GATE = "locbt.kit.gate";

/** Whether the gate is among the extensions, and checks and locks this plugin's tool. */
export function isLocked(extensions: Iterable<Extension>): boolean {
	const gate = [...extensions].find(({ name }) => name === GATE);
	return (
		gate?.hooks?.some(({ task, handlers }) => task === ToolTask.definition.name && "beforeTool" in handlers) ===
			true && gate.wraps?.some((wrap) => wrap.kind === "tool" && wrap.tool === TOOL) === true
	);
}
