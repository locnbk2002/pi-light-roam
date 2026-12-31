import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of every name this plugin declares; the same name as in plugin.json. */
export const webSearchPlugin = plugin("locbt.web-search");

/** The namespace of the tool, which is also what a subagent is given. */
export const NAMESPACE = "locbt__web_search";
/** The tool. The kit's gate knows it by this name. */
export const TOOL = "locbt__web_search__search";
