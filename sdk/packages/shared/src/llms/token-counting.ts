import type { LocalInferenceSettings } from "./local-inference";

/** How a local inference profile measures input tokens. */
export const TOKEN_COUNT_MODES = [
	"auto",
	"native",
	"estimate",
	"plugin",
] as const;
export type TokenCountMode = (typeof TOKEN_COUNT_MODES)[number];
export const TokenCountModeSchema = [
	"auto",
	"native",
	"estimate",
	"plugin",
] as const;

export const DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN = 3;
export const MIN_TOKEN_ESTIMATE_CHARS_PER_TOKEN = 1;
export const MAX_TOKEN_ESTIMATE_CHARS_PER_TOKEN = 16;
export const TOKEN_COUNT_PROBE_TIMEOUT_MS = 2_000;
export const TOKEN_COUNT_PROBE_RETRY_LIMIT = 1;
export const TOKEN_COUNT_PROBE_CACHE_LIMIT = 64;
export const TOKEN_COUNT_PLUGIN_TIMEOUT_MS = 5_000;
export const TOKEN_COUNT_ESTIMATE_BUFFER_TOKENS = 2_048;
export const TOKEN_COUNT_EXACT_BUFFER_TOKENS = 128;

export type TokenCountProbeStatus =
	| "present"
	| "not_supported"
	| "auth_error"
	| "unreachable"
	| "invalid_response";

export interface TokenCountProbeResult {
	providerId: string;
	engine: string;
	modelId: string;
	status: TokenCountProbeStatus;
	source?: "tokenized" | "bounded";
	route?: string;
	httpStatus?: number;
	error?: string;
	elapsedMs: number;
	descriptorRevision?: string;
}

export function resolveTokenCountMode(
	settings?: Pick<
		LocalInferenceSettings,
		"tokenCountMode" | "inputTokenCounting"
	>,
): TokenCountMode {
	if (settings?.tokenCountMode) return settings.tokenCountMode;
	return settings?.inputTokenCounting === false ? "estimate" : "auto";
}

/**
 * The counting plugin selected for plugin-mode profiles, if any. Shared by
 * the runtime's model decorator and the provider transport so both agree on
 * when plugin counting replaces native counting end to end (compaction
 * measurement, auto-compaction trigger evaluation, and the request-time
 * pre-flight check).
 */
export function resolvePluginTokenCounterId(
	settings?: Pick<
		LocalInferenceSettings,
		"tokenCountMode" | "tokenCounterPlugin"
	>,
): string | undefined {
	if (resolveTokenCountMode(settings) !== "plugin") return undefined;
	const pluginId = settings?.tokenCounterPlugin;
	return typeof pluginId === "string" && pluginId.trim().length > 0
		? pluginId
		: undefined;
}

export function resolveTokenEstimateCharsPerToken(
	settings?: Pick<LocalInferenceSettings, "tokenEstimateCharsPerToken">,
): number {
	const value = settings?.tokenEstimateCharsPerToken;
	if (
		typeof value === "number" &&
		Number.isFinite(value) &&
		value >= MIN_TOKEN_ESTIMATE_CHARS_PER_TOKEN &&
		value <= MAX_TOKEN_ESTIMATE_CHARS_PER_TOKEN &&
		Math.abs(value * 100 - Math.round(value * 100)) <= 1e-6
	)
		return value;
	return DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN;
}

/**
 * Whether the budget path uses the native-style counting shape (server
 * boundary of 1 token). Plugins share this shape, but their default counting
 * margin scales with the context window — see resolveLocalModelBudget and
 * resolvePluginCompactionBufferTokens — instead of the flat 128-token native
 * buffer.
 */
export function usesNativeTokenBudget(
	settings?: Pick<
		LocalInferenceSettings,
		"tokenCountMode" | "inputTokenCounting" | "useServerTokenCounter"
	>,
): boolean {
	const mode = resolveTokenCountMode(settings);
	if (mode === "estimate") return false;
	if (mode === "plugin" || mode === "native") return true;
	if (settings?.useServerTokenCounter === true) return true;
	return settings?.inputTokenCounting !== false;
}

type ProbeCacheEntry = {
	authFingerprint: string;
	result: TokenCountProbeResult;
};

const probeCache = new Map<string, ProbeCacheEntry>();

function probeCacheKey(
	providerId: string,
	baseUrl: string,
	modelId: string,
): string {
	return `${providerId}|${baseUrl.replace(/\/+$/, "")}|${modelId}`;
}

export function recordTokenCountProbe(
	input: {
		providerId: string;
		baseUrl: string;
		modelId: string;
		authFingerprint?: string;
	},
	result: TokenCountProbeResult,
): void {
	const key = probeCacheKey(input.providerId, input.baseUrl, input.modelId);
	probeCache.delete(key);
	probeCache.set(key, {
		authFingerprint: input.authFingerprint ?? "",
		result,
	});
	while (probeCache.size > TOKEN_COUNT_PROBE_CACHE_LIMIT) {
		const oldest = probeCache.keys().next().value;
		if (oldest === undefined) break;
		probeCache.delete(oldest);
	}
}

export function getTokenCountProbe(
	providerId: string,
	baseUrl: string,
	modelId: string,
): TokenCountProbeResult | undefined {
	const key = probeCacheKey(providerId, baseUrl, modelId);
	const entry = probeCache.get(key);
	if (!entry) return undefined;
	// Refresh FIFO recency on read.
	probeCache.delete(key);
	probeCache.set(key, entry);
	return entry.result;
}

export function clearTokenCountProbeCache(): void {
	probeCache.clear();
}

export function shouldUseNativeCountingFromProbe(
	status: TokenCountProbeStatus | undefined,
): boolean {
	if (!status) return true;
	if (status === "not_supported" || status === "invalid_response") return false;
	// auth_error and unreachable keep the configured mode instead of
	// silently switching to estimates.
	return true;
}
