import { KlyntMessage } from "./ExtensionMessage"

interface ApiMetrics {
	totalTokensIn: number
	totalTokensOut: number
	totalCacheWrites?: number
	totalCacheReads?: number
	totalCost: number
}

/**
 * Calculates API metrics from an array of KlyntMessages.
 *
 * This function processes usage-carrying say messages.
 * It includes:
 * - 'api_req_started' messages that have been combined with their corresponding 'api_req_finished' messages
 * - 'deleted_api_reqs' messages, which are aggregated from deleted messages
 * - 'subagent_usage' messages, which are aggregated usage snapshots emitted by subagent batches
 * It extracts and sums up the tokensIn, tokensOut, cacheWrites, cacheReads, and cost from these messages.
 *
 * @param messages - An array of KlyntMessage objects to process.
 * @returns An ApiMetrics object containing totalTokensIn, totalTokensOut, totalCacheWrites, totalCacheReads, and totalCost.
 *
 * @example
 * const messages = [
 *   { type: "say", say: "api_req_started", text: '{"request":"GET /api/data","tokensIn":10,"tokensOut":20,"cost":0.005}', ts: 1000 }
 * ];
 * const { totalTokensIn, totalTokensOut, totalCost } = getApiMetrics(messages);
 * // Result: { totalTokensIn: 10, totalTokensOut: 20, totalCost: 0.005 }
 */
export function getApiMetrics(messages: KlyntMessage[]): ApiMetrics {
	const result: ApiMetrics = {
		totalTokensIn: 0,
		totalTokensOut: 0,
		totalCacheWrites: undefined,
		totalCacheReads: undefined,
		totalCost: 0,
	}

	messages.forEach((message) => {
		if (
			message.type === "say" &&
			(message.say === "api_req_started" || message.say === "deleted_api_reqs" || message.say === "subagent_usage") &&
			message.text
		) {
			try {
				const parsedData = JSON.parse(message.text)
				const { tokensIn, tokensOut, cacheWrites, cacheReads, cost } = parsedData

				if (typeof tokensIn === "number") {
					result.totalTokensIn += tokensIn
				}
				if (typeof tokensOut === "number") {
					result.totalTokensOut += tokensOut
				}
				if (typeof cacheWrites === "number") {
					result.totalCacheWrites = (result.totalCacheWrites ?? 0) + cacheWrites
				}
				if (typeof cacheReads === "number") {
					result.totalCacheReads = (result.totalCacheReads ?? 0) + cacheReads
				}
				if (typeof cost === "number") {
					result.totalCost += cost
				}
			} catch {
				// Ignore JSON parse errors
			}
		}
	})

	return result
}

interface LastRequestTokens {
	totalTokens: number | undefined
	preparedInputTokens: number | undefined
}

/**
 * Scans backwards for the most recent request that carries usage, accumulating
 * the shrink fraction of any completed compactions that postdate it (see
 * getLastApiReqTotalTokens for why the ratio is applied). Returns both the
 * provider-reported total and the locally measured (prepared) input count of
 * that same request; either is undefined when absent.
 */
function scanLastRequestTokens(messages: KlyntMessage[]): LastRequestTokens {
	let shrinkFraction: number | undefined
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i]
		if (msg.type !== "say" || !msg.text) {
			continue
		}
		if (msg.say === "compaction") {
			try {
				const { status, tokensBefore, tokensAfter } = JSON.parse(msg.text)
				if (
					status === "completed" &&
					typeof tokensBefore === "number" &&
					typeof tokensAfter === "number" &&
					tokensBefore > 0 &&
					tokensAfter > 0
				) {
					shrinkFraction = (shrinkFraction ?? 1) * (tokensAfter / tokensBefore)
				}
			} catch {
				// Ignore JSON parse errors, continue searching
			}
		}
		if (msg.say === "api_req_started") {
			try {
				const { tokensIn, tokensOut, cacheWrites, cacheReads, preparedInputTokens } = JSON.parse(msg.text)
				const total = (tokensIn || 0) + (tokensOut || 0) + (cacheWrites || 0) + (cacheReads || 0)
				if (total > 0) {
					const measured =
						typeof preparedInputTokens === "number" && Number.isFinite(preparedInputTokens) && preparedInputTokens > 0
							? preparedInputTokens
							: undefined
					return {
						totalTokens: shrinkFraction === undefined ? total : Math.ceil(total * shrinkFraction),
						preparedInputTokens:
							measured === undefined
								? undefined
								: shrinkFraction === undefined
									? measured
									: Math.ceil(measured * shrinkFraction),
					}
				}
			} catch {
				// Ignore JSON parse errors, continue searching
			}
		}
	}
	return { totalTokens: undefined, preparedInputTokens: undefined }
}

/**
 * Gets the total token count from the last API request.
 *
 * This is used for context window progress display - it shows how much of the
 * context window is used in the current/most recent request, not cumulative totals.
 *
 * A completed compaction divider that postdates the last request rescales that
 * request's total by the compaction's tokensAfter/tokensBefore ratio, so the
 * context-window bar updates immediately instead of waiting for the next
 * request to run. The ratio is used rather than tokensAfter itself because the
 * compaction counters are the SDK's estimate (chars/4-class), a different
 * scale from the provider-reported usage that normally drives this value —
 * substituting the estimate would make the bar visibly re-snap when the next
 * request's real usage lands. Both counters come from the same estimator, so
 * their ratio is scale-free. Multiple compactions since the last request
 * compound. The ratio is deliberately not clamped to 1: compacting a small
 * conversation can grow the context (the summary outweighs the original
 * messages), and the header must move in the same direction as the divider row
 * (e.g. "1k → 1.3k tokens") rather than silently show the stale value.
 *
 * @param messages - An array of KlyntMessage objects to process.
 * @returns The total tokens (tokensIn + tokensOut + cacheWrites + cacheReads) from the last api_req_started message, rescaled by any completed compactions that happened after it, or 0 if none found.
 */
export function getLastApiReqTotalTokens(messages: KlyntMessage[]): number {
	return scanLastRequestTokens(messages).totalTokens ?? 0
}

/**
 * Gets the locally measured input-token count attached to the last API request
 * that reported usage — the number the compaction gate compares against its
 * trigger, on the wire-payload scale. Undefined when the last request carried
 * no measurement (the bar then falls back to the provider-reported total).
 * Rescaled by later completed compactions exactly like
 * {@link getLastApiReqTotalTokens}.
 *
 * @param messages - An array of KlyntMessage objects to process.
 */
export function getLastPreparedInputTokens(messages: KlyntMessage[]): number | undefined {
	return scanLastRequestTokens(messages).preparedInputTokens
}
