// Which vendor made a model, so a review can come from another one. Told only by the model's id: the brand it starts
// with ("claude") or a vendor's namespace right before it ("meta-llama/…"). The provider never counts, because most
// serve several vendors' models and an endpoint serves what its owner put behind it. Pure.
//
// `VENDORS` is the one place with vendors' words. It only tells vendors apart; it never suggests or picks a model.

/** A vendor's name as the agents read it: only ever one of this table's. */
export type Vendor = (typeof VENDORS)[number]["vendor"];

/** Each vendor's brands (the first word of an id's name, up to its first digit) and namespaces (the whole part before the name). */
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

/** Amazon Bedrock's ids: a region's prefix or none, the vendor, the model ("us.anthropic.claude-…"). */
const BEDROCK = /^(?:(?:global|us|us-gov|eu|apac|au|jp|ca|in)\.)?([a-z0-9-]+)\.(.+)$/;

/**
 * The vendor of the model with id `model`: the id's name starts with a brand, or a vendor's namespace stands right
 * before it. `undefined`: not known. That includes a brand anywhere else, as in a gateway's own route ("review-qwen"),
 * and an id that names several vendors (a distilled model).
 */
export function vendorOf(model: string): Vendor | undefined {
	const id = model.toLowerCase();
	// An ARN ends in a name its account chose.
	if (id.startsWith("arn:")) return undefined;
	const path = id.split("/");
	const last = path.pop() ?? "";
	const bedrock = BEDROCK.exec(last);
	const dotted = VENDORS.some((each) => (each.namespaces as readonly string[]).includes(bedrock?.[1] ?? ""));
	const name = dotted ? (bedrock?.[2] ?? "") : last;
	const namespace = (dotted ? bedrock?.[1] : path.at(-1))?.replace(/^[~@]/, "");
	const words = name.split(/[^a-z0-9]+/);
	const isBrand = (each: (typeof VENDORS)[number], word: string | undefined) =>
		word !== undefined &&
		((each.brands as readonly string[]).includes(word.replace(/\d.*$/, "")) ||
			(each.vendor === "openai" && /^o\d$/.test(word)));
	const known = VENDORS.filter(
		(each) =>
			isBrand(each, words[0]) || (namespace !== undefined && (each.namespaces as readonly string[]).includes(namespace)),
	);
	const vendor = known.length === 1 ? known[0] : undefined;
	const others = VENDORS.some((each) => each !== vendor && words.some((word) => isBrand(each, word)));
	return others ? undefined : vendor?.vendor;
}

/** Whether two models are known to come from different vendors: never when one of them is unknown. */
export function differentVendors(a: Vendor | undefined, b: Vendor | undefined): boolean {
	return a !== undefined && b !== undefined && a !== b;
}
