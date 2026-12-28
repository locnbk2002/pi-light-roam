import { defineFacet } from "@earendil-works/pi-roam/v1";

/** Runs once in each session's worker. It registers nothing yet: Roam needs one facet file to discover a plugin. */
export default defineFacet(() => {});
