// Which vendor made a model, so a review can come from another one. Told only by the model's id: a brand ("claude") or a
// vendor's namespace ("meta-llama/…"). The provider never counts, because most serve several vendors' models and an
// endpoint serves what its owner put behind it. Pure.
//
// `VENDORS` is the one place with vendors' words. It only tells vendors apart; it never suggests or picks a model.

/** A vendor's name as the agents read it: only ever one of this table's. */
export type Vendor = (typeof VENDORS)[number]["vendor"];

/** Each vendor's brands (a word in an id, up to its first digit) and namespaces (a whole part before the last one). */
const VENDORS = [
	{ vendor: "anthropic", brands: ["claude"], namespaces: ["anthropic"] },
	{ vendor: "openai", brands: ["gpt", "chatgpt", "codex"], namespaces: ["openai"] },
	{ vendor: "google", brands: ["gemini", "gemma"], namespaces: ["google"] },
	{ vendor: "xai", brands: ["grok"], namespaces: ["xai", "x-ai"] },
	{ vendor: "meta", brands: ["llama"], namespaces: ["meta", "meta-llama", "meta-models"] },
	{
		vendor: "mistral",
		brands: ["mistral", "mixtral", "ministral", "magistral", "codestral", "devstral", "pixtral", "voxtral"],
		namespaces: ["mistral", "mistralai"],
	},
	{ vendor: "deepseek", brands: ["deepseek"], namespaces: ["deepseek", "deepseek-ai"] },
	{ vendor: "qwen", brands: ["qwen"], namespaces: ["qwen"] },
	{ vendor: "moonshotai", brands: ["kimi"], namespaces: ["moonshotai"] },
	{ vendor: "zai", brands: ["glm"], namespaces: ["zai", "z-ai", "zai-org"] },
	{ vendor: "minimax", brands: ["minimax"], namespaces: ["minimax", "minimaxai"] },
	{ vendor: "nvidia", brands: ["nemotron"], namespaces: ["nvidia"] },
	{ vendor: "amazon", brands: [], namespaces: ["amazon"] },
	{ vendor: "cohere", brands: [], namespaces: ["cohere", "coherelabs"] },
] as const satisfies readonly {
	readonly vendor: string;
	readonly brands: readonly string[];
	readonly namespaces: readonly string[];
}[];

/** The vendor of the model with id `model`; `undefined`: not known, or the id names several (a distilled model). */
export function vendorOf(model: string): Vendor | undefined {
	const id = model.toLowerCase();
	// An ARN ends in a name its account chose.
	if (id.startsWith("arn:")) return undefined;
	const namespaces = id.split(/[/.]/).slice(0, -1).map((part) => part.replace(/^[~@]/, ""));
	const words = id.split(/[^a-z0-9]+/);
	const found = VENDORS.filter(
		(each) =>
			namespaces.some((part) => (each.namespaces as readonly string[]).includes(part)) ||
			words.some((word) => (each.brands as readonly string[]).includes(word.replace(/\d.*$/, ""))) ||
			(each.vendor === "openai" && words.some((word) => /^o\d$/.test(word))),
	);
	return found.length === 1 ? found[0]?.vendor : undefined;
}

/** Whether two models are known to come from different vendors: never when one of them is unknown. */
export function differentVendors(a: Vendor | undefined, b: Vendor | undefined): boolean {
	return a !== undefined && b !== undefined && a !== b;
}
