// Which vendor made a model, so a review can come from another one. Judged by the model rather than by the account that
// serves it: many providers serve models of several vendors. Pure.
//
// `BRANDS` is the one place with vendors' words. It only tells vendors apart; it never suggests or picks a model.

import { BUILT_IN_PROVIDERS, COMPATIBLE_NAME } from "@earendil-works/pi-roam/v1/providers";

/** Words in a model's id that say who made it, whoever serves it. */
const BRANDS: readonly (readonly [vendor: string, id: RegExp])[] = [
	["anthropic", /claude|opus|sonnet|haiku|fable/i],
	["openai", /gpt|codex|(?:^|[-_./])o\d|(?:^|[-_./])(?:sol|astra)(?![a-z])/i],
	["google", /gemini/i],
];

/** A model's vendor: its name (`undefined`: unknown), and the first word of the model's id. */
export type Vendor = { readonly name: string | undefined; readonly word: string };

/**
 * The vendor of model `model` served by a provider named `providerName`: by the brand in its id, else by the vendor its
 * id starts with (`vendor/model`), else the provider. A compatible endpoint says nothing about who made its models.
 */
export function vendorOf(model: string, providerName: string): Vendor {
	const parts = model.split("/");
	const word = /[a-z]+/i.exec(parts.at(-1) ?? "")?.[0].toLowerCase() ?? "";
	const brand = BRANDS.find(([, id]) => id.test(model))?.[0];
	if (brand !== undefined) return { name: brand, word };
	if (parts.length === 2 && parts[0]) return { name: parts[0].toLowerCase(), word };
	if (providerName === COMPATIBLE_NAME) return { name: undefined, word };
	return { name: providerType(providerName) ?? providerName.toLowerCase(), word };
}

/** The type (`openai-codex`) of the provider Pi Roam calls `providerName` ("OpenAI Codex"). */
export function providerType(providerName: string): string | undefined {
	return BUILT_IN_PROVIDERS.find(({ name }) => name === providerName)?.providerType;
}

/**
 * Whether two models are known to come from different vendors. In doubt they are not: an unknown vendor, vendors' names
 * that are spellings of one ("xai", "x-ai"; "minimax", "minimax-cn"), or ids starting with the same word.
 */
export function differentVendors(a: Vendor, b: Vendor): boolean {
	if (a.name === undefined || b.name === undefined) return false;
	const [one, other] = [plain(a.name), plain(b.name)];
	if (one === "" || other === "" || one === other) return false;
	const [short, long] = one.length < other.length ? [one, other] : [other, one];
	if (short.length >= 4 && long.startsWith(short)) return false;
	return a.word === "" || a.word !== b.word;
}

/** A vendor's name without what its spellings differ in: case, punctuation and a last "ai". */
function plain(name: string): string {
	const letters = name.toLowerCase().replace(/[^a-z0-9]/g, "");
	return letters.length > 2 ? letters.replace(/ai$/, "") : letters;
}
