import {
	DEFAULT_LOCAL_OUTPUT_TOKENS,
	type LocalInferenceSettings,
	resolveDefaultLocalOutputTokens,
	resolveLocalInferenceSettings,
} from "./local-inference";
import { resolveTokenCountMode, usesNativeTokenBudget } from "./token-counting";

export const DEFAULT_COMPACTION_BUFFER_TOKENS = 2_048;
export const DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS = 128;
// Default counting margins scale with the context window instead of being a
// flat token count: exact plugin counts track the server closely but still
// drift (~1.4% observed for DeepSeek v4.1), while fixed estimates can be far
// off. Native counting stays at the small flat boundary buffer.
export const COMPACTION_PLUGIN_BUFFER_CONTEXT_RATIO = 0.03;
export const COMPACTION_ESTIMATE_BUFFER_CONTEXT_RATIO = 0.1;
export { DEFAULT_LOCAL_OUTPUT_TOKENS } from "./local-inference";
export const ESTIMATED_INSTRUCTION_TOKENS = 10_000;
export const COMPACTION_TRIGGER_RATIO = 0.9;
export const COMPACTION_HISTORY_TARGET_RATIO = 0.375;
export const COMPACTION_RAW_HISTORY_RATIO = 0.3;
export const COMPACTION_SUMMARIZED_HISTORY_RATIO = 0.075;
// Kept for callers that describe the default summary share of context.
export const COMPACTION_SUMMARY_CONTEXT_RATIO = 0.075;
export const COMPACTION_RECENT_CONTEXT_RATIO = 0.3;
export const COMPACTION_CHUNK_CONTEXT_RATIO = 0.1;
export const DEFAULT_COMPACTION_CHUNK_SIZE_TOKENS = 12_000;
export const DEFAULT_COMPACTION_NOTES_TO_MERGE = 3;
export const MIN_COMPACTION_NOTES_TO_MERGE = 2;
export const MAX_COMPACTION_NOTES_TO_MERGE = 8;

export function resolveDefaultCompactionChunkSizeTokens(
	contextWindow: number | undefined,
): number {
	if (
		typeof contextWindow !== "number" ||
		!Number.isFinite(contextWindow) ||
		contextWindow <= 0
	)
		return DEFAULT_COMPACTION_CHUNK_SIZE_TOKENS;
	return Math.max(
		DEFAULT_COMPACTION_CHUNK_SIZE_TOKENS,
		Math.floor(contextWindow * COMPACTION_CHUNK_CONTEXT_RATIO),
	);
}

/**
 * Default counting margin for exact plugin token counts: a share of the
 * context window that absorbs the residual drift between the plugin's local
 * encoding and the server's count. Falls back to the flat native buffer when
 * the context window is unknown.
 */
export function resolvePluginCompactionBufferTokens(
	contextWindow: number | undefined,
): number {
	if (
		typeof contextWindow !== "number" ||
		!Number.isFinite(contextWindow) ||
		contextWindow <= 0
	)
		return DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS;
	return Math.max(
		1,
		Math.floor(contextWindow * COMPACTION_PLUGIN_BUFFER_CONTEXT_RATIO),
	);
}

/**
 * Default counting margin for fixed (estimate) token counts: a larger share
 * of the context window, since a chars/tokens estimate can drift far more
 * than an exact BPE count. Falls back to the flat estimate buffer when the
 * context window is unknown.
 */
export function resolveEstimateCompactionBufferTokens(
	contextWindow: number | undefined,
): number {
	if (
		typeof contextWindow !== "number" ||
		!Number.isFinite(contextWindow) ||
		contextWindow <= 0
	)
		return DEFAULT_COMPACTION_BUFFER_TOKENS;
	return Math.max(
		1,
		Math.floor(contextWindow * COMPACTION_ESTIMATE_BUFFER_CONTEXT_RATIO),
	);
}

export function resolveCompactionDefaults(contextWindow: number) {
	// Option B: raw history defaults to 30% of context and summarized history
	// to 7.5% of context. Their sum is the history target (37.5% at multiples).
	const rawHistoryTokens = Math.max(
		1,
		Math.floor(contextWindow * COMPACTION_RAW_HISTORY_RATIO),
	);
	const summaryTokens = Math.max(
		1,
		Math.floor(contextWindow * COMPACTION_SUMMARIZED_HISTORY_RATIO),
	);
	const historyBudgetTokens = rawHistoryTokens + summaryTokens;
	return {
		rawHistoryTokens,
		summaryTokens,
		recentTokens: rawHistoryTokens,
		historyBudgetTokens,
		targetTokens: ESTIMATED_INSTRUCTION_TOKENS + historyBudgetTokens,
		maxOutputTokens:
			resolveDefaultLocalOutputTokens(contextWindow) ??
			DEFAULT_LOCAL_OUTPUT_TOKENS,
	};
}

/**
 * Explicit compaction-profile output cap. Defaulted max output follows the
 * summarized-history budget instead of the execution profile's normal output
 * allowance. Provenance comes from userOverrides; legacy slots without
 * provenance only keep a cap that differs from the inherited normal default.
 */
export function resolveExplicitCompactionMaxOutputTokens(
	settings:
		| Pick<LocalInferenceSettings, "compaction" | "disabledOverrides">
		| undefined,
): number | undefined {
	if (!settings) return undefined;
	const value = settings.compaction?.maxOutputTokens;
	if (!Number.isSafeInteger(value) || (value as number) <= 0) return undefined;
	if ((settings.disabledOverrides ?? []).includes("compaction.maxOutputTokens"))
		return undefined;
	return value;
}

/** Thinking is included in normal output, so reserve it only once. */
export function resolveLocalInferenceInputTokens(input: {
	contextWindow?: number;
	maxOutputTokens?: number;
	maxInputTokens?: number;
	nativeCounting: boolean;
}): number | undefined {
	if (!input.contextWindow || !input.maxOutputTokens) return undefined;
	const available =
		input.contextWindow -
		input.maxOutputTokens -
		(input.nativeCounting ? 1 : 0);
	if (available < 1)
		throw new Error("Output allowance leaves no usable input capacity");
	return Math.min(input.maxInputTokens ?? Infinity, available);
}

/**
 * Model capability limits from a profile's inference settings. Compaction
 * settings are never consulted, so compaction budgets cannot affect normal
 * inference, model info or context-window indicators.
 */
export function resolveLocalModelLimits(
	raw: LocalInferenceSettings,
	options: { contextWindow?: number; maxOutputTokens?: number } = {},
): { contextWindow: number; maxOutputTokens: number; inputTokens: number } {
	const settings = resolveLocalInferenceSettings(raw);
	const configuredContext = settings.contextWindow;
	if (!configuredContext)
		throw new Error(
			"Maximum context size is required: discover it from the server or enter it manually.",
		);
	if (!Number.isSafeInteger(configuredContext) || configuredContext <= 0)
		throw new Error("Maximum context size must be a positive whole number.");
	const contextWindow = Math.min(
		configuredContext,
		options.contextWindow ?? Infinity,
	);
	const maxOutputTokens =
		options.maxOutputTokens ??
		settings.maxOutputTokens ??
		DEFAULT_LOCAL_OUTPUT_TOKENS;
	if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens <= 0)
		throw new Error("Normal output must be a positive whole number.");
	const inputTokens = resolveLocalInferenceInputTokens({
		contextWindow,
		maxOutputTokens,
		nativeCounting: usesNativeTokenBudget(settings),
	})!;
	return { contextWindow, maxOutputTokens, inputTokens };
}

export function resolveLocalModelBudget(
	raw: LocalInferenceSettings,
	options: {
		contextWindow?: number;
		maxOutputTokens?: number;
		overheadTokens?: number;
	} = {},
) {
	const settings = resolveLocalInferenceSettings(raw);
	const configuredContext = settings.contextWindow;
	if (!configuredContext)
		throw new Error(
			"Maximum context size is required: discover it from the server or enter it manually.",
		);
	if (!Number.isSafeInteger(configuredContext) || configuredContext <= 0)
		throw new Error("Maximum context size must be a positive whole number.");
	const contextWindow = Math.min(
		configuredContext,
		options.contextWindow ?? Infinity,
	);
	const maxOutputTokens =
		options.maxOutputTokens ??
		settings.maxOutputTokens ??
		DEFAULT_LOCAL_OUTPUT_TOKENS;
	if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens <= 0)
		throw new Error("Normal output must be a positive whole number.");
	const nativeCounting = usesNativeTokenBudget(settings);
	const boundaryTokens = nativeCounting ? 1 : 0;
	const inputTokens = resolveLocalInferenceInputTokens({
		contextWindow,
		maxOutputTokens,
		nativeCounting,
	})!;
	const countMode = resolveTokenCountMode(settings);
	const marginTokens =
		settings.compaction?.bufferTokens ??
		(countMode === "plugin"
			? resolvePluginCompactionBufferTokens(contextWindow)
			: nativeCounting
				? DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS
				: resolveEstimateCompactionBufferTokens(contextWindow));
	if (!Number.isSafeInteger(marginTokens) || marginTokens < 0)
		throw new Error("Counting margin must be a nonnegative whole number.");
	const inputCapTokens = inputTokens - marginTokens;
	// Keep multiple follow-up iterations possible even when a semantic checkpoint
	// exceeds the preferred target. Scale continuously: 20K at 150K context.
	const iterationReserveTokens = Math.ceil((contextWindow * 2) / 15);
	const hardCapTokens = inputCapTokens - iterationReserveTokens;
	if (hardCapTokens < 1)
		throw new Error(
			"Normal output, counting margin and iteration reserve leave no compaction capacity.",
		);
	const chunkSizeTokens = settings.compaction?.chunkSizeTokens;
	if (
		chunkSizeTokens !== undefined &&
		(!Number.isSafeInteger(chunkSizeTokens) || chunkSizeTokens <= 0)
	)
		throw new Error("Compaction chunk size must be a positive whole number.");
	const notesToMerge = settings.compaction?.notesToMerge;
	if (
		notesToMerge !== undefined &&
		(!Number.isSafeInteger(notesToMerge) ||
			notesToMerge < 2 ||
			notesToMerge > 8)
	)
		throw new Error(
			"Compaction notesToMerge must be a whole number from 2 to 8",
		);
	const defaults = resolveCompactionDefaults(contextWindow);
	const overheadTokens = options.overheadTokens ?? ESTIMATED_INSTRUCTION_TOKENS;
	const rawOverride = settings.compaction?.rawHistoryTokens;
	const legacyTargetOverride = settings.compaction?.targetTokens;
	const summaryOverride = settings.compaction?.summaryTokens;
	if (
		rawOverride !== undefined &&
		(!Number.isSafeInteger(rawOverride) || rawOverride < 0)
	)
		throw new Error("Raw history budget must be a nonnegative whole number.");
	let targetTokens: number;
	let summaryTokens: number;
	let recentTokens: number;
	if (rawOverride !== undefined) {
		summaryTokens = summaryOverride ?? defaults.summaryTokens;
		targetTokens = overheadTokens + rawOverride + summaryTokens;
		recentTokens = rawOverride;
	} else if (legacyTargetOverride !== undefined) {
		if (
			!Number.isSafeInteger(legacyTargetOverride) ||
			legacyTargetOverride <= 0
		)
			throw new Error("Compaction target must be a positive whole number.");
		targetTokens = legacyTargetOverride;
		summaryTokens = summaryOverride ?? defaults.summaryTokens;
		recentTokens = Math.max(0, targetTokens - summaryTokens - overheadTokens);
	} else if (summaryOverride !== undefined) {
		summaryTokens = summaryOverride;
		recentTokens = defaults.rawHistoryTokens;
		targetTokens = overheadTokens + recentTokens + summaryTokens;
	} else {
		targetTokens = Math.min(defaults.targetTokens, hardCapTokens);
		summaryTokens = Math.min(
			defaults.summaryTokens,
			Math.max(1, targetTokens - 1),
		);
		recentTokens = Math.max(0, targetTokens - summaryTokens - overheadTokens);
	}
	if (!Number.isSafeInteger(targetTokens) || targetTokens <= 0)
		throw new Error("Compaction target must be a positive whole number.");
	if (targetTokens > hardCapTokens)
		throw new Error(
			`Compaction target exceeds the calculated hard cap (${hardCapTokens} tokens).`,
		);
	if (!Number.isSafeInteger(summaryTokens) || summaryTokens <= 0)
		throw new Error(
			"Summarized history budget must be a positive whole number.",
		);
	if (summaryTokens >= targetTokens)
		throw new Error(
			"Summarized history budget must be smaller than the compaction target.",
		);
	return {
		contextWindow,
		maxOutputTokens,
		boundaryTokens,
		marginTokens,
		inputTokens,
		inputCapTokens,
		iterationReserveTokens,
		hardCapTokens,
		targetTokens,
		summaryTokens,
		rawHistoryTokens: recentTokens,
		historyBudgetTokens: summaryTokens + recentTokens,
		overheadTokens,
		recentTokens,
		growthTokens: inputCapTokens - targetTokens,
	};
}
export type LocalModelBudget = ReturnType<typeof resolveLocalModelBudget>;

// Non-local providers keep the pre-local-profile anchor curve for automatic
// compaction targets unless a shared compaction target is configured.
const legacyAutoTargetAnchors = [
	[40_000, 4_000, 10_000],
	[64_000, 8_000, 14_000],
	[100_000, 10_000, 25_000],
	[150_000, 14_000, 40_000],
	[200_000, 16_000, 60_000],
] as const;

function resolveLegacyAutoTargetTokens(contextWindow: number): number {
	let summaryTokens = 16_000,
		recentTokens = 60_000;
	if (contextWindow < legacyAutoTargetAnchors[0][0]) {
		const ratio = contextWindow / legacyAutoTargetAnchors[0][0];
		summaryTokens = Math.max(1, Math.floor(4_000 * ratio));
		recentTokens = Math.max(0, Math.floor(10_000 * ratio));
	} else {
		for (let i = 1; i < legacyAutoTargetAnchors.length; i++) {
			const lo = legacyAutoTargetAnchors[i - 1],
				hi = legacyAutoTargetAnchors[i];
			if (contextWindow <= hi[0]) {
				const ratio = (contextWindow - lo[0]) / (hi[0] - lo[0]);
				summaryTokens = Math.floor(lo[1] + (hi[1] - lo[1]) * ratio);
				recentTokens = Math.floor(lo[2] + (hi[2] - lo[2]) * ratio);
				break;
			}
		}
	}
	return ESTIMATED_INSTRUCTION_TOKENS + summaryTokens + recentTokens;
}

/** Non-local providers: legacy anchor behavior unless a target is configured. */
export function resolveAutoCompactionTargetTokens(input: {
	maxInputTokens: number;
	modelMaxTokens?: number;
	contextWindow?: number;
	triggerTokens: number;
}): number {
	const contextWindow =
		input.contextWindow ??
		input.maxInputTokens +
			(input.modelMaxTokens ?? DEFAULT_LOCAL_OUTPUT_TOKENS);
	return Math.max(
		1,
		Math.min(
			resolveLegacyAutoTargetTokens(contextWindow),
			input.maxInputTokens,
			Math.max(1, input.triggerTokens - 1),
		),
	);
}
