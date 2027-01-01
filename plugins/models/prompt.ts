// The agents' text about the model list. It depends only on the list, on what is on offer and on the running model, so
// it stays the same, and the provider's prompt cache with it, until one of them changes. What comes from outside (a
// provider's id, a model's id) is there only as escaped data, a vendor only by this plugin's own name for it, and people's
// names for providers not at all. Pure.

import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { ModelListValue } from "./contract.ts";
import { type OfferedModel, offerOf, onOffer, reviewerFor } from "./offered.ts";
import { differentVendors, type Vendor, vendorOf } from "./vendor.ts";

/** The section's key, and its tag in the prompt. The kit's text for Pi Roam refers to it by this name. */
export const SECTION = "model-list";

/**
 * Said of a model whose level is "Automatic". The list works with and without the judge, so this holds in both cases. The
 * kit's text for Pi Roam, of any version, goes by the words "no level set".
 */
const AUTOMATIC = "no level set: judge it yourself, unless a section `effort-judge` says that it is chosen for you";

const LOOK = "`pi__providers__model_provider__models({})`";

/** The text for an agent running on model `running`, with `list` in effect and `rows` on offer to it. */
export function modelListText(
	{ models, roles }: ModelListValue,
	rows: readonly ProviderRows[],
	running: string | undefined,
): string {
	const author = vendorOf(running ?? "");
	const usable = onOffer(models, rows);
	const forRoles = Object.entries(roles).flatMap(([role, entry]) => {
		const offer = offerOf(entry, rows);
		return offer.kind === "offered" ? [{ role, model: offer.model }] : [];
	});
	const lines = [
		...usable.map((model, at) => `- ${at === 0 ? "Preferred" : `Fallback ${at}`}: ${shown(model)}`),
		...forRoles.map(
			({ role, model }) =>
				`- Role \`${role}\`: ${shown(model, differentVendors(author, model.vendor) ? undefined : "no independent review of your work")}`,
		),
	];
	const intro =
		lines.length > 0
			? "The models a person chose for this place. Pass a value below as `model` to `pi__subagents__tools__spawn`."
			: `None of the models a person chose for this place is on offer to you. Choose from ${LOOK}.`;
	const reviewer = reviewerFor(author, usable);
	const review =
		reviewer === undefined
			? noReviewer(author)
			: `- Reviewer of your work: ${shown(reviewer, `vendor: ${reviewer.vendor}; yours: ${author}`)}`;
	const limits =
		usable.length > 1
			? ["Nothing switches models by itself: when a subagent's model is at its limit or fails, start it with the next one."]
			: [];
	return [intro, ...lines, review, ...limits].join("\n");
}

/** The text where no list is set, for an agent running on model `running`. */
export function emptyListText(running: string | undefined): string {
	return `No model list is set for this place. Choose a subagent's model from ${LOOK}.\n${noReviewer(vendorOf(running ?? ""))}`;
}

/** The text while the list or what is on offer can't be read: no value, because an old one may be gone. */
export function uncheckedListText(running: string | undefined): string {
	return (
		"The model list of this place can't be checked right now. Don't reuse a value from an earlier version of this " +
		`text: look models up with ${LOOK}.\n${noReviewer(vendorOf(running ?? ""))}`
	);
}

/** What an agent does whose work no model here is known to review independently. */
function noReviewer(author: Vendor | undefined): string {
	return author === undefined
		? "- Reviewer of your work: none (your model's vendor is unknown). Say in your report that a review is not independent."
		: `- Reviewer of your work: none known to be another vendor's (yours: ${author}). Take a model from ${LOOK} only if its id ` +
				"clearly names another vendor, and name it in your report. Otherwise say that the review is not independent.";
}

/** A model as the spawn tool takes it, with what there is to say about it. */
function shown({ choice: { provider, model, thinking }, levelSet }: OfferedModel, note?: string): string {
	const notes = [levelSet ? undefined : AUTOMATIC, note].filter((each) => each !== undefined);
	return `${quoted({ provider, model, thinking })}${notes.length === 0 ? "" : ` (${notes.join("; ")})`}`;
}

/** `value` as JSON of plain characters that neither closes the section's tag nor ends a line or a code span. */
function quoted(value: object): string {
	return JSON.stringify(value).replace(
		/[^\x20-\x7e]|[<>`]/g,
		(each) => `\\u${each.charCodeAt(0).toString(16).padStart(4, "0")}`,
	);
}
