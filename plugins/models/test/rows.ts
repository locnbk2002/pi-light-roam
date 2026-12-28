// Models on offer as Pi Roam lists them, for the pure tests.
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";

const LEVELS: ThinkingLevel[] = ["off", "low", "medium", "high"];

/** A provider thing `id` named `name`, of the provider `providerName`, offering `models` (by id). */
export function provider(
	id: string,
	name: string,
	providerName: string,
	models: readonly string[],
	thinkingLevels = LEVELS,
): ProviderRows {
	return {
		provider: id as ProviderId,
		name,
		providerName,
		models: models.map((model) => ({
			model: ids.model(model),
			name: model.toUpperCase(),
			reasoning: thinkingLevels.length > 1,
			thinkingLevels,
			contextWindow: 1000,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		})),
	};
}
