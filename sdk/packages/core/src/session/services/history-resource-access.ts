/**
 * Conversation-scoped history resources served through read_files, plus the
 * simple per-session access counters persisted in the session manifest. The
 * counters only record that a resource was consulted; they carry no content
 * and stay local to the session manifest for later evaluation.
 */
export const HISTORY_RESOURCE_KEYS = [
	"file-activity",
	"evidence",
	"user-inputs",
] as const;
export type HistoryResourceKey = (typeof HISTORY_RESOURCE_KEYS)[number];

/** Manifest metadata field holding the per-resource access counts. */
export const HISTORY_ACCESS_COUNTS_FIELD = "history_access_counts";

/** Returns a copy of `metadata` with one resource counter incremented. */
export function incrementHistoryAccessCounts(
	metadata: Record<string, unknown> | undefined,
	resource: HistoryResourceKey,
): Record<string, unknown> {
	const stored = metadata?.[HISTORY_ACCESS_COUNTS_FIELD];
	const counts: Record<string, number> =
		typeof stored === "object" && stored !== null && !Array.isArray(stored)
			? (stored as Record<string, number>)
			: {};
	const previous = counts[resource];
	return {
		...(metadata ?? {}),
		[HISTORY_ACCESS_COUNTS_FIELD]: {
			...counts,
			[resource]: (typeof previous === "number" ? previous : 0) + 1,
		},
	};
}
