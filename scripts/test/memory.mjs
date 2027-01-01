import { totalmem } from "node:os";

const GB = 1024 ** 3;
/** The memory a test run may use, in GB: this machine's, or less when a container limits it. */
export const MEMORY = Math.min(totalmem(), process.constrainedMemory() || Number.POSITIVE_INFINITY) / GB;
