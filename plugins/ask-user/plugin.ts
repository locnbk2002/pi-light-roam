import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of every name this plugin declares; the same name as in plugin.json. */
export const askUserPlugin = plugin("locbt.ask-user");

/** The namespace of the tools, which is also what a subagent is given. */
export const NAMESPACE = "locbt__ask_user";
/** The tools. The kit's gate knows them by these names. */
export const ASK = "locbt__ask_user__ask";
export const ANSWER = "locbt__ask_user__answer";
