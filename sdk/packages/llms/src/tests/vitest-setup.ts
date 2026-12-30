import { beforeEach } from "vitest";
import { clearInputTokenCountMemo } from "../providers/input-token-count";

// The input-token measurement memo is module-level transport state shared by
// every gateway in a test process. Clear it between test cases so fixtures
// with identical bodies never observe a previous case's measurement.
beforeEach(() => {
	clearInputTokenCountMemo();
});
