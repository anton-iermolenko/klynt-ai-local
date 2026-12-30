import type { AgentToolContext } from "@cline/shared";
import { describe, expect, it } from "vitest";
import { FILE_ACTIVITY_URI } from "../../extensions/context/summary-format";
import { createFileReadExecutor } from "../../extensions/tools/executors/file-read";
import { EVIDENCE_HISTORY_URI, USER_HISTORY_URI } from "./context-recovery";
import {
	HISTORY_ACCESS_COUNTS_FIELD,
	type HistoryResourceKey,
	incrementHistoryAccessCounts,
} from "./history-resource-access";

describe("history access counters", () => {
	it("increments one resource at a time and preserves other metadata", () => {
		const next = incrementHistoryAccessCounts(
			{ title: "x", [HISTORY_ACCESS_COUNTS_FIELD]: { evidence: 2 } },
			"evidence",
		);
		expect(next.title).toBe("x");
		expect(next[HISTORY_ACCESS_COUNTS_FIELD]).toEqual({ evidence: 3 });
	});

	it("starts fresh counters and replaces malformed stored values", () => {
		expect(incrementHistoryAccessCounts(undefined, "user-inputs")).toEqual({
			[HISTORY_ACCESS_COUNTS_FIELD]: { "user-inputs": 1 },
		});
		expect(
			incrementHistoryAccessCounts(
				{ [HISTORY_ACCESS_COUNTS_FIELD]: "broken" },
				"file-activity",
			),
		).toEqual({ [HISTORY_ACCESS_COUNTS_FIELD]: { "file-activity": 1 } });
	});

	it("counts every served history resource", async () => {
		const seen: HistoryResourceKey[] = [];
		const context: AgentToolContext = {
			agentId: "a",
			iteration: 1,
			metadata: {
				readCanonicalHistory: () => [],
				onHistoryResourceAccess: (resource: HistoryResourceKey) => {
					seen.push(resource);
				},
			},
		};
		const executor = createFileReadExecutor();
		for (const path of [
			USER_HISTORY_URI,
			EVIDENCE_HISTORY_URI,
			FILE_ACTIVITY_URI,
		]) {
			await executor({ path, start_line: 1, end_line: 5 }, context);
		}
		expect(seen).toEqual(["user-inputs", "evidence", "file-activity"]);
	});
});
