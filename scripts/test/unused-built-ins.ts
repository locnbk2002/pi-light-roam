/**
 * Pi Roam's own plugins (folders) that no test here touches. A test server builds every plugin it has at its start, so
 * without these one takes half the memory and a third less processor time.
 */
export const UNUSED_BUILT_INS: readonly string[] = [
	...["agent-to-agent", "backup", "canvas", "debug", "docs", "git", "html-widgets", "markdown-documents", "mcp"],
	...["model-tools", "onboarding", "ports", "public-address", "radius", "search", "ssh", "terminals", "translations", "vcs"],
];
