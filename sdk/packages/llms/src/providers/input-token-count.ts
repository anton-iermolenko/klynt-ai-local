import { createHash } from "node:crypto";
import {
	engineInferenceSuffix,
	type RequestInputTokenCount,
	resolveEngineDescriptor,
} from "@cline/shared";
import {
	countLocalInferenceRequest,
	type NativeCountOptions,
	normalizeLocalInferenceRequest,
} from "./local-inference";

export function parseInputTokenCount(value: unknown): RequestInputTokenCount {
	if (!value || typeof value !== "object")
		throw new Error("Invalid input token count response");
	const v = value as RequestInputTokenCount;
	for (const key of [
		"inputTokens",
		"contextWindow",
		"maxInputTokens",
		"maxOutputTokens",
		"compactionBufferTokens",
		"serverBoundaryTokens",
	] as const) {
		if (
			!Number.isSafeInteger(v[key]) ||
			v[key] <
				(key === "inputTokens" ||
				key === "compactionBufferTokens" ||
				key === "serverBoundaryTokens"
					? 0
					: 1)
		)
			throw new Error(`Invalid input token count field: ${key}`);
	}
	if (
		(v.source !== "tokenized" &&
			v.source !== "bounded" &&
			v.source !== "plugin") ||
		!v.fingerprint ||
		!v.budgetRevision
	)
		throw new Error("Input token counter did not identify its measurement");
	if (
		v.maxInputTokens + v.maxOutputTokens + v.serverBoundaryTokens >
		v.contextWindow
	)
		throw new Error("Input token counter returned inconsistent limits");
	return v;
}

/**
 * Servers that answered 404/405/501 for a declared counter route will not gain
 * it mid-session; remember the miss so later requests skip the count call
 * instead of paying the failed round trip. Bounded like the probe cache.
 */
const missingCounterRoutes = new Set<string>();

function isMissingCounterRoute(error: unknown): boolean {
	const status = (error as { status?: number } | undefined)?.status;
	return status === 404 || status === 405 || status === 501;
}

/**
 * The compaction preflight and the request-time wrapper feed nearly identical
 * normalized bodies to the declared counter seconds apart. A small bounded
 * memo lets the second count reuse the first measurement when — and only
 * when — every counting input (engine, base URL, settings and the normalized
 * request body) is identical, so a hit is provably the same answer the server
 * just returned for this exact payload. FIFO-evicted; only measurements are
 * retained, never request bodies.
 */
const MEASUREMENT_MEMO_LIMIT = 16;
const measurementMemo = new Map<string, RequestInputTokenCount>();

/** Test hook: the memo is module state and must not leak across test cases. */
export function clearInputTokenCountMemo(): void {
	measurementMemo.clear();
}

function stableCountKey(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableCountKey).join(",")}]`;
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, entry]) => entry !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries
			.map(([key, entry]) => `${JSON.stringify(key)}:${stableCountKey(entry)}`)
			.join(",")}}`;
	}
	return JSON.stringify(value) ?? "null";
}

function measurementMemoKey(
	native: NativeCountOptions,
	body: Record<string, unknown>,
): string {
	return createHash("sha256")
		.update(
			stableCountKey({
				engine: native.engine,
				baseUrl: native.baseUrl,
				settings: native.settings,
				body,
			}),
		)
		.digest("hex");
}

function takeMeasurementMemo(key: string): RequestInputTokenCount | undefined {
	const cached = measurementMemo.get(key);
	if (cached) {
		// Refresh recency so repeated identical counts keep being served.
		measurementMemo.delete(key);
		measurementMemo.set(key, cached);
	}
	return cached;
}

function rememberMeasurement(key: string, count: RequestInputTokenCount): void {
	if (measurementMemo.size >= MEASUREMENT_MEMO_LIMIT) {
		const oldest = measurementMemo.keys().next().value;
		if (oldest !== undefined) measurementMemo.delete(oldest);
	}
	measurementMemo.set(key, count);
}

/** Feed the SDK's real serialized request into a count-only endpoint. */
export function createInputTokenCountFetch(
	delegate: typeof fetch,
	endpoint: string,
	countOnly: boolean,
	onMeasurement: (count: RequestInputTokenCount) => void,
	native?: NativeCountOptions,
): typeof fetch {
	const countUrl = new URL(endpoint);
	const descriptor = resolveEngineDescriptor(native?.engine);
	const inferenceSuffix = engineInferenceSuffix(descriptor);
	return (async (input, init) => {
		const request =
			input instanceof Request
				? new Request(input, init)
				: new Request(String(input), init);
		if (countOnly || native) {
			const url = new URL(request.url);
			if (
				url.origin !== countUrl.origin ||
				!url.pathname.endsWith(inferenceSuffix)
			)
				throw new Error(
					"Count-only transport refused an unexpected inference endpoint",
				);
		}
		const rawBody = native
			? (JSON.parse(await request.clone().text()) as Record<string, unknown>)
			: undefined;
		const normalized = native
			? normalizeLocalInferenceRequest(
					rawBody!,
					native.engine,
					native.settings,
					native.continueAssistantMessage,
				)
			: undefined;
		let nativeCount: RequestInputTokenCount | undefined;
		if (native) {
			const routeKey = `${native.engine}|${native.baseUrl}|${String(rawBody!.model ?? "")}`;
			if (!missingCounterRoutes.has(routeKey)) {
				const memoKey = measurementMemoKey(native, normalized!);
				const cached = takeMeasurementMemo(memoKey);
				if (cached) {
					// Byte-identical counting inputs: the memoized measurement is
					// the answer the server just gave for this exact payload, so
					// skip the second round trip and reuse it.
					nativeCount = cached;
				} else {
					try {
						nativeCount = await countLocalInferenceRequest(
							delegate,
							normalized!,
							request.headers,
							request.signal,
							native,
						);
						rememberMeasurement(memoKey, nativeCount);
					} catch (error) {
						// A server without the declared count route must not abort
						// inference; remember the miss and continue unmeasured.
						// Count-only requests (probes, count RPCs) must still report it.
						if (!isMissingCounterRoute(error)) throw error;
						if (countOnly) throw error;
						if (missingCounterRoutes.size >= 64) missingCounterRoutes.clear();
						missingCounterRoutes.add(routeKey);
					}
				}
			}
		}
		if (nativeCount && !countOnly) onMeasurement(nativeCount);
		if (countOnly) {
			const response = nativeCount
				? new Response(JSON.stringify(nativeCount), {
						headers: { "Content-Type": "application/json" },
					})
				: await delegate(countUrl, {
						method: "POST",
						headers: request.headers,
						body: await request.text(),
						signal: request.signal,
					});
			if (!response.ok)
				throw new Error(
					`Input token counting unavailable (${response.status}): ${(await response.text()).slice(0, 1500)}`,
				);
			const count = parseInputTokenCount(await response.json());
			onMeasurement(count);
			if (descriptor.apiStyle === "anthropic-messages") {
				const events = [
					{
						type: "message_start",
						message: {
							id: "input-token-count",
							type: "message",
							role: "assistant",
							model: "count-only",
							content: [],
							stop_reason: null,
							stop_sequence: null,
							usage: { input_tokens: 0, output_tokens: 0 },
						},
					},
					{
						type: "content_block_start",
						index: 0,
						content_block: { type: "text", text: "" },
					},
					{
						type: "content_block_delta",
						index: 0,
						delta: { type: "text_delta", text: "counted" },
					},
					{ type: "content_block_stop", index: 0 },
					{
						type: "message_delta",
						delta: { stop_reason: "end_turn", stop_sequence: null },
						usage: { output_tokens: 0 },
					},
					{ type: "message_stop" },
				];
				return new Response(
					events
						.map(
							(event) =>
								`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
						)
						.join(""),
					{ headers: { "Content-Type": "text/event-stream" } },
				);
			}
			// Complete serialization without any inference, tools, or synthetic usage.
			const chunk = {
				id: "input-token-count",
				object: "chat.completion.chunk",
				created: 0,
				model: "count-only",
				choices: [
					{ index: 0, delta: { content: "counted" }, finish_reason: null },
				],
			};
			const done = {
				...chunk,
				choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
			};
			return new Response(
				`data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`,
				{ headers: { "Content-Type": "text/event-stream" } },
			);
		}
		request.signal.throwIfAborted();
		if (nativeCount && nativeCount.inputTokens > nativeCount.maxInputTokens)
			throw new Error(
				`Context window exceeded: measured input ${nativeCount.inputTokens} exceeds allowance ${nativeCount.maxInputTokens}`,
			);
		const response = normalized
			? await delegate(
					new Request(request, { body: JSON.stringify(normalized) }),
				)
			: await delegate(input, init);
		const count = response.headers.get("X-Cline-Input-Token-Count");
		if (count && !nativeCount)
			onMeasurement(parseInputTokenCount(JSON.parse(count)));
		return response;
	}) as typeof fetch;
}
