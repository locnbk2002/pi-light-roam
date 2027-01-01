// The texts people read.
import { cliSyncPlugin } from "./plugin.ts";

export const messages = cliSyncPlugin.messages({
	en: {
		showMore: (count: number) => `Show ${count} more`,
		showLess: "Show less",
	},
});
