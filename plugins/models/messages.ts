// The texts people read. The agents' text is `prompt.ts`.

import { modelsPlugin } from "./plugin.ts";

export const messages = modelsPlugin.messages({
	en: {
		kindTitle: "Model list",
		tickRead: "See the model list",
		tickEdit: "Change the model list",
		hiddenLine: "No model list here: agents choose models themselves.",
		note: "Agents are told this order: the first model is preferred, the others are fallbacks. Work is reviewed by the first model known to be another vendor's. New sessions start on the model in Session defaults, and nothing switches models by itself.",
		levelNote:
			'With "Automatic" the thinking level is set for each task: by a small model where the plugin "Effort judge" is on, else by the agent. Any other level always counts. "medium" used to be saved with every model: if you did not choose it, set it to "Automatic".',
		thinking: "Thinking",
		automatic: "Automatic",
		saved: "Saved model",
		preferred: "1. Preferred",
		fallback: (at: number) => `${at}. Fallback`,
		empty: "No models yet. Agents choose for themselves.",
		add: "Add a model",
		full: (max: number) => `The list is full: it takes ${max} models.`,
		moveUp: (model: string) => `Move ${model} up`,
		moveDown: (model: string) => `Move ${model} down`,
		remove: (model: string) => `Remove ${model}`,
		noProvider: (provider: string) => `Skipped: no model provider "${provider}" is on offer here.`,
		noName: (name: string) =>
			`Skipped: no account here is called "${name}". An entry from the file must name the account as shown in Settings.`,
		sharedName: (name: string) =>
			`Skipped: several accounts here are called "${name}". Rename one of them, or pick the model here.`,
		noModel: (provider: string) => `Skipped: "${provider}" does not offer this model.`,
		reviewedBy: (model: string, account: string) => `Its work is reviewed by ${model} (${account}).`,
		notReviewed: "No model in this list is known to be from another vendor, so its work has no reviewer here.",
		rolesFull: (max: number) => `The list takes models for ${max} roles at most.`,
		roles: "Models for roles",
		rolesNote: "A role's own model comes before the list. Use the role's name, for example counsel.",
		roleName: "Role name",
		addRole: "Add a role",
		roleTaken: (role: string) => `"${role}" has a model already.`,
		duplicate: (model: string) => `"${model}" of this provider is in the list already.`,
		badRole: (role: string) => `"${role}" is no role name: use letters, digits, "-" and "_".`,
		changed: "Someone else changed the list meanwhile. Check it and try again.",
	},
});
