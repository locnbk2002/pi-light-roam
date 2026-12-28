// The agents' text about the model list. It depends only on the list, on what is on offer and on the running model, so
// it stays the same, and the provider's prompt cache with it, until one of them changes. Pure.

import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { ModelListValue } from "./contract.ts";
import { type OfferedModel, offerOf, onOffer, reviewerFor, vendorAmong } from "./offered.ts";
import { differentVendors, type Vendor } from "./vendor.ts";

/** The section's key, and its tag in the prompt. The kit's text for Pi Roam refers to it by this name. */
export const SECTION = "model-list";

/** The model a request runs on. */
export type RunningModel = { readonly provider: string; readonly model: string };

const LOOK = "`pi__providers__model_provider__models({})`";

/** The section for an agent running on `running`, with `list` in effect and `rows` on offer to it. */
export function modelListText(
	{ models, roles }: ModelListValue,
	rows: readonly ProviderRows[],
	running: RunningModel | undefined,
): string {
	const author = vendorAmong(rows, running?.provider ?? "", running?.model ?? "");
	const usable = onOffer(models, rows);
	const forRoles = Object.entries(roles).flatMap(([role, entry]) => {
		const offer = offerOf(entry, rows);
		return offer.kind === "offered" ? [{ role, model: offer.model }] : [];
	});
	const lines = [
		...usable.map((model, at) => `- ${at === 0 ? "Preferred" : `Fallback ${at}`}: ${shown(model)}`),
		...forRoles.map(({ role, model }) => `- Role \`${role}\`: ${shown(model)}${independence(author, model)}`),
	];
	const intro =
		lines.length > 0
			? "The models a person chose for this place. Pass a value below as `model` to `pi__subagents__tools__spawn`."
			: models.length > 0
				? `None of the models a person chose for this place is on offer to you. Choose from ${LOOK}.`
				: `No model list is set for this place. Choose a subagent's model from ${LOOK}.`;
	const limits =
		usable.length > 1
			? ["Nothing switches models by itself: when a subagent's model is at its limit or fails, start it with the next one."]
			: [];
	return [intro, ...lines, reviewer(author, usable), ...limits].join("\n");
}

/** Who reviews the work of a model by `author`. */
function reviewer(author: Vendor, usable: readonly OfferedModel[]): string {
	const model = reviewerFor(author, usable);
	const you = author.name === undefined ? "the vendor of your model is unknown" : `yours is ${author.name}`;
	if (model !== undefined) return `- Reviewer of your work: ${shown(model)}. Vendor: ${model.vendor.name}; ${you}.`;
	const none = usable.length > 0 ? "none in the list is known to be another vendor's" : "none is set";
	return (
		`- Reviewer of your work: ${none} (${you}). Pick a model of another vendor from ${LOOK} and name it in your ` +
		"report. If there is none, say that the review is not independent."
	);
}

/** That a role's model can't review independently, where that is so. */
function independence(author: Vendor, { vendor }: OfferedModel): string {
	return differentVendors(author, vendor) ? "" : ". Not known to be another vendor's than yours: no independent review";
}

/** A model as the spawn tool takes it, with its names for the reader (people's texts, so quoted). */
function shown({ choice, levelSet, name, account }: OfferedModel): string {
	const { provider, model, thinking } = choice;
	const level = levelSet ? "" : "; no level set: judge it yourself";
	return `${quoted({ provider, model, thinking })} (${quoted(name)} from ${quoted(account)}${level})`;
}

/** `value` as JSON that can't close the section's tag. */
function quoted(value: unknown): string {
	return JSON.stringify(value).replaceAll("<", "\\u003c");
}
