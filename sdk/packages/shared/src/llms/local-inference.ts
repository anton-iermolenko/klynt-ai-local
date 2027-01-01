import { z } from "zod";
import {
	assertEngineDescriptorInvariants,
	getEngineDescriptor,
	resolveEngineDescriptor,
	resolveThinkingOffFormat,
} from "./engine-descriptors";

export const DEFAULT_LOCAL_OUTPUT_TOKENS = 8_000;
/** Default normal output share of the profile context window. */
export const DEFAULT_LOCAL_OUTPUT_RATIO = 0.05;
export function resolveDefaultLocalOutputTokens(
	contextWindow: number | undefined,
): number | undefined {
	if (
		typeof contextWindow !== "number" ||
		!Number.isFinite(contextWindow) ||
		contextWindow <= 0
	)
		return undefined;
	return Math.max(1, Math.floor(contextWindow * DEFAULT_LOCAL_OUTPUT_RATIO));
}
/** Default thinking share of normal output tokens when no explicit budget is saved. */
export const DEFAULT_THINKING_BUDGET_RATIO = 0.65;
export function resolveDefaultThinkingBudgetTokens(
	maxOutputTokens: number | undefined,
): number | undefined {
	if (
		typeof maxOutputTokens !== "number" ||
		!Number.isFinite(maxOutputTokens) ||
		maxOutputTokens <= 0
	)
		return undefined;
	return Math.floor(maxOutputTokens * DEFAULT_THINKING_BUDGET_RATIO);
}
export const LocalModelProfileIdSchema = z.enum(["default", "p1"]);
export type LocalModelProfileId = z.infer<typeof LocalModelProfileIdSchema>;
/** Profiles that may be selected for normal Plan/Act execution. */
export const ExecutionModelProfileIdSchema = z.enum(["default", "p1"]);
export type ExecutionModelProfileId = z.infer<
	typeof ExecutionModelProfileIdSchema
>;
/**
 * Removed "Compaction (Non-Thinking)" inference profile id. Compaction is not a
 * profile: its settings belong to the selected execution profile. Stored files
 * may still contain this slot/selection and are migrated on read.
 */
export const LEGACY_COMPACTION_PROFILE_ID = "p2" as const;
export type StoredLocalModelProfileId =
	| LocalModelProfileId
	| typeof LEGACY_COMPACTION_PROFILE_ID;
export const StoredLocalModelProfileIdSchema = z.enum(["default", "p1", "p2"]);

/** Map a persisted/legacy slot id to an executable profile. */
export function resolveExecutionModelProfile(
	profileId: StoredLocalModelProfileId | undefined,
): ExecutionModelProfileId {
	return profileId === "p1" ? "p1" : "default";
}
export const LOCAL_MODEL_PROFILE_LABELS: Record<LocalModelProfileId, string> = {
	default: "Default",
	p1: "Profile 1",
};
export const LOCAL_MODEL_PROFILE_SHORT_LABELS: Record<
	LocalModelProfileId,
	string
> = {
	default: "D",
	p1: "P1",
};

export const LOCAL_INFERENCE_OVERRIDE_FIELDS = [
	"supportsVision",
	"supportsTools",
	"supportsReasoning",
	"maxImageEdgePx",
	"contextWindow",
	"maxInputTokens",
	"maxOutputTokens",
	"temperature",
	"topP",
	"topK",
	"minP",
	"presencePenalty",
	"frequencyPenalty",
	"repeatPenalty",
	"thinking",
	"reasoningEffort",
	"thinkingBudgetTokens",
	"preserveThinking",
	"useServerTokenCounter",
	"tokenCountMode",
	"tokenEstimateCharsPerToken",
	"tokenCounterPlugin",
	"reasoningFormat",
	"thinkingBudgetField",
	"compaction.bufferTokens",
	"compaction.targetTokens",
	"compaction.rawHistoryTokens",
	"compaction.summaryTokens",
	"compaction.maxTargetTokens",
	"compaction.preserveRecentTokens",
	"compaction.chunkSizeTokens",
	"compaction.notesToMerge",
	"compaction.thinkingOffFormat",
	"compaction.maxOutputTokens",
	"compaction.samplingTemperature",
	"compaction.samplingTopP",
	"compaction.samplingTopK",
	"compaction.samplingMinP",
	"compaction.samplingPresencePenalty",
	"compaction.samplingFrequencyPenalty",
	"compaction.samplingRepeatPenalty",
] as const;
export type LocalInferenceOverrideField =
	(typeof LOCAL_INFERENCE_OVERRIDE_FIELDS)[number];

/** Model controls only. Connection credentials belong to the provider. */
export const LocalInferenceSettingsSchema = z
	.object({
		/** Legacy profile identity tolerated on read and stripped by normalization. */
		profileId: StoredLocalModelProfileIdSchema.optional(),
		/** Explicit user edits; absent only on profiles saved before provenance tracking. */
		userOverrides: z
			.array(z.enum(LOCAL_INFERENCE_OVERRIDE_FIELDS))
			.max(LOCAL_INFERENCE_OVERRIDE_FIELDS.length)
			.optional(),
		/** Inactive overrides keep their saved values for later re-enabling. */
		disabledOverrides: z
			.array(z.enum(LOCAL_INFERENCE_OVERRIDE_FIELDS))
			.max(LOCAL_INFERENCE_OVERRIDE_FIELDS.length)
			.optional(),
		serverDefaults: z
			.object({
				contextWindow: z.number().int().positive().optional(),
				maxOutputTokens: z.number().int().positive().optional(),
			})
			.optional(),
		supportsVision: z.boolean().optional(),
		supportsTools: z.boolean().optional(),
		supportsReasoning: z.boolean().optional(),
		/**
		 * Longest-edge pixel cap for images sent to the model. Images larger
		 * than this are downscaled (PNG/JPEG/WebP) before the byte-size media
		 * budgets apply. Absent keeps byte-size limits only.
		 */
		maxImageEdgePx: z.number().int().positive().optional(),
		contextWindow: z.number().int().positive().optional(),
		maxInputTokens: z.number().int().positive().optional(),
		maxOutputTokens: z.number().int().positive().optional(),
		temperature: z.number().min(0).max(2).optional(),
		topP: z.number().min(0).max(1).optional(),
		topK: z.number().int().nonnegative().optional(),
		minP: z.number().min(0).max(1).optional(),
		presencePenalty: z.number().min(-2).max(2).optional(),
		frequencyPenalty: z.number().min(-2).max(2).optional(),
		repeatPenalty: z.number().positive().optional(),
		thinking: z.boolean().optional(),
		preserveThinking: z.boolean().optional(),
		/** Use the server token counter when the local runtime exposes one. */
		useServerTokenCounter: z.boolean().optional(),
		/** Explicit counting strategy; absent falls back to legacy inputTokenCounting. */
		tokenCountMode: z.enum(["auto", "native", "estimate", "plugin"]).optional(),
		/** Fixed-estimate density; whole number of characters per token. */
		tokenEstimateCharsPerToken: z
			.number()
			.min(1)
			.max(16)
			.refine(
				(value) => Math.abs(value * 100 - Math.round(value * 100)) <= 1e-6,
				"Characters per token must have at most two decimals",
			)
			.optional(),
		/** Selected token-counting plugin id when tokenCountMode is "plugin". */
		tokenCounterPlugin: z.string().min(1).max(128).optional(),
		reasoningFormat: z
			.enum([
				"chat-template",
				"thinking",
				"reasoning-effort",
				"reasoning-max-tokens",
				"none",
			])
			.optional(),
		thinkingBudgetField: z
			.enum([
				"thinking_budget",
				"thinking_token_budget",
				"reasoning_budget_tokens",
				"none",
			])
			.optional(),
		reasoningEffort: z.string().min(1).max(64).optional(),
		thinkingBudgetTokens: z.number().int().nonnegative().optional(),
		/** Capability declaration, not a health probe or an outage fallback switch. */
		inputTokenCounting: z.boolean().optional(),
		/**
		 * Runtime-only projection set on compaction summary requests: the request
		 * sends exactly one thinking-off wire shape selected by compaction.thinkingOffFormat.
		 * Never persisted; ignored by normal inference.
		 */
		compactionSummary: z.boolean().optional(),
		compaction: z
			.object({
				bufferTokens: z.number().int().nonnegative().optional(),
				/** Explicit cap on a single compacted summary (legacy compaction (p2) output cap). */
				maxOutputTokens: z.number().int().positive().optional(),
				targetTokens: z.number().int().positive().optional(),
				rawHistoryTokens: z.number().int().nonnegative().optional(),
				summaryTokens: z.number().int().positive().optional(),
				maxTargetTokens: z.number().int().positive().optional(),
				preserveRecentTokens: z.number().int().nonnegative().optional(),
				chunkSizeTokens: z.number().int().positive().optional(),
				notesToMerge: z.number().int().min(2).max(8).optional(),
				thinkingOffFormat: z
					.enum([
						"chat-template",
						"thinking",
						"reasoning-effort",
						"reasoning-max-tokens",
						"none",
					])
					.optional(),
				/**
				 * Compaction-summary sampling overrides. Compaction always runs
				 * non-thinking, so a profile may need sampling values that differ
				 * from its thinking-mode defaults. Absent fields reuse the
				 * profile's values; the summary-request projection copies stored
				 * overrides onto the profile fields for that request only.
				 */
				samplingTemperature: z.number().min(0).max(2).optional(),
				samplingTopP: z.number().min(0).max(1).optional(),
				samplingTopK: z.number().int().nonnegative().optional(),
				samplingMinP: z.number().min(0).max(1).optional(),
				samplingPresencePenalty: z.number().min(-2).max(2).optional(),
				samplingFrequencyPenalty: z.number().min(-2).max(2).optional(),
				samplingRepeatPenalty: z.number().positive().optional(),
			})
			.optional(),
	})
	.strict();
export type LocalInferenceSettings = z.infer<
	typeof LocalInferenceSettingsSchema
>;

/** Strip stored profile identity; Compaction is not an inference profile. */
export function applyLocalModelProfile(
	settings: LocalInferenceSettings,
	_profileId?: StoredLocalModelProfileId,
): LocalInferenceSettings {
	const { profileId: _previousProfileId, ...rest } = settings;
	return rest;
}

/**
 * Compaction-summary sampling overrides: each entry pairs a profile sampling
 * field with its compaction-stored twin. Compaction always runs non-thinking,
 * so profiles may need sampling values that differ from their thinking-mode
 * defaults (e.g. Qwen4 suggests distinct values per mode). The summary-request
 * projection copies stored overrides onto the profile fields for that request
 * only; absent overrides reuse the profile values.
 */
export const COMPACTION_SAMPLING_FIELDS = [
	{
		profileField: "temperature",
		compactionField: "samplingTemperature",
		overrideField: "compaction.samplingTemperature",
	},
	{
		profileField: "topP",
		compactionField: "samplingTopP",
		overrideField: "compaction.samplingTopP",
	},
	{
		profileField: "topK",
		compactionField: "samplingTopK",
		overrideField: "compaction.samplingTopK",
	},
	{
		profileField: "minP",
		compactionField: "samplingMinP",
		overrideField: "compaction.samplingMinP",
	},
	{
		profileField: "presencePenalty",
		compactionField: "samplingPresencePenalty",
		overrideField: "compaction.samplingPresencePenalty",
	},
	{
		profileField: "frequencyPenalty",
		compactionField: "samplingFrequencyPenalty",
		overrideField: "compaction.samplingFrequencyPenalty",
	},
	{
		profileField: "repeatPenalty",
		compactionField: "samplingRepeatPenalty",
		overrideField: "compaction.samplingRepeatPenalty",
	},
] as const;

/**
 * Project a profile's model settings onto a compaction summary request. The
 * summary runs with the selected profile's model settings but always sends the
 * fixed thinking-off wire shape chosen by the profile's compaction settings.
 * Stored compaction sampling overrides replace the profile's sampling values
 * for this request.
 */
export function applyCompactionSummaryProjection(
	settings: LocalInferenceSettings,
	providerOrEngine?: string,
): LocalInferenceSettings {
	const descriptor = resolveEngineDescriptor(providerOrEngine);
	const thinkingOff = resolveThinkingOffFormat(descriptor, settings.compaction);
	const projected: LocalInferenceSettings = {
		...settings,
		compactionSummary: true,
		thinking: false,
		reasoningEffort: "none",
		thinkingBudgetTokens: 0,
		...(thinkingOff.selectable ? { reasoningFormat: thinkingOff.format } : {}),
	};
	for (const { profileField, compactionField } of COMPACTION_SAMPLING_FIELDS) {
		const value = settings.compaction?.[compactionField];
		if (value !== undefined) projected[profileField] = value;
	}
	return projected;
}
/** Frozen canonical local-first provider IDs (D2). */
export const LOCAL_FIRST_PROVIDER_IDS = [
	"ninfer-all",
	"qengine",
	"seppia",
	"omlx",
	"vllm",
	"llamacpp",
	"ollama",
	"lmstudio",
	"openai-compatible",
	"anthropic-compatible",
] as const;
export type LocalFirstProviderId = (typeof LOCAL_FIRST_PROVIDER_IDS)[number];

/** Providers removed from Klynt; saved configs are ignored, not migrated. */
export const REMOVED_PROVIDER_IDS = [
	"litellm",
	"github-copilot",
	"vscode-lm",
] as const;
export type RemovedProviderId = (typeof REMOVED_PROVIDER_IDS)[number];

export function isRemovedProviderId(provider: string): boolean {
	return (REMOVED_PROVIDER_IDS as readonly string[]).includes(
		normalizeLocalProviderId(provider),
	);
}

assertEngineDescriptorInvariants(LOCAL_FIRST_PROVIDER_IDS);

/** Legacy provider ID aliases normalized to the canonical D2 IDs. */
export const LOCAL_PROVIDER_ALIASES: Readonly<
	Record<string, LocalFirstProviderId>
> = {
	ninfer: "ninfer-all",
	openai: "openai-compatible",
};

export function normalizeLocalProviderId(provider: string): string {
	const normalized = provider.trim().toLowerCase();
	return LOCAL_PROVIDER_ALIASES[normalized] ?? normalized;
}

/** Provider-picker policy only; configured providers remain available at runtime. */
export function isLocalHostingProvider(provider: string): boolean {
	return (LOCAL_FIRST_PROVIDER_IDS as readonly string[]).includes(
		normalizeLocalProviderId(provider),
	);
}
export type LocalInferenceEngine =
	| "vllm"
	| "llama.cpp"
	| "qengine"
	| "ninfer"
	| "seppia"
	| "omlx"
	| "ollama"
	| "lmstudio"
	| "openai-compatible"
	| "anthropic-compatible";
export function localInferenceEngine(
	provider: string,
): LocalInferenceEngine | undefined {
	const canonical = normalizeLocalProviderId(provider);
	if (!isLocalHostingProvider(canonical)) return undefined;
	return getEngineDescriptor(canonical)?.engine;
}

/** Declared counting APIs are separate from local provider/profile support. */
export function hasLocalInferenceTokenCounter(
	provider: string,
	settings?: LocalInferenceSettings,
	probeStatus?: import("./token-counting").TokenCountProbeStatus,
): boolean {
	const descriptor = getEngineDescriptor(provider);
	if (!descriptor) return false;
	if (descriptor.tokenCount.kind === "none") return false;
	const mode = settings?.tokenCountMode;
	if (mode === "estimate" || mode === "plugin") return false;
	if (descriptor.tokenCount.kind === "bounded")
		return settings?.useServerTokenCounter === true;
	if (
		settings?.tokenCountMode === undefined &&
		settings?.inputTokenCounting === false
	)
		return false;
	if (mode === "auto" || mode === undefined) {
		if (probeStatus === "not_supported" || probeStatus === "invalid_response")
			return false;
	}
	return true;
}

/** Retain reverse proxy mount paths when finding versionless native endpoints. */
export function localInferenceUrl(baseUrl: string, route: string): string {
	const base = new URL(baseUrl);
	base.pathname =
		base.pathname.replace(/\/+$/, "").replace(/\/v1$/, "") + route;
	base.search = "";
	base.hash = "";
	return base.toString();
}

/** Legacy equal-to-default values cannot prove an edit; preserve every differing or unknown value as an override. */
export function localInferenceUserOverrides(
	settings: LocalInferenceSettings,
	defaults: LocalInferenceSettings = {},
): LocalInferenceOverrideField[] {
	if (settings.userOverrides) return settings.userOverrides;
	const value = (
		source: LocalInferenceSettings,
		key: LocalInferenceOverrideField,
	) =>
		key.startsWith("compaction.")
			? source.compaction?.[
					key.slice(11) as keyof NonNullable<
						LocalInferenceSettings["compaction"]
					>
				]
			: source[key as keyof LocalInferenceSettings];
	return LOCAL_INFERENCE_OVERRIDE_FIELDS.filter(
		(key) =>
			value(settings, key) !== undefined &&
			!Object.is(value(settings, key), value(defaults, key)),
	);
}

/** Project active values without deleting the user's inactive overrides. */
export function resolveLocalInferenceSettings(
	settings: LocalInferenceSettings,
): LocalInferenceSettings {
	const out: LocalInferenceSettings = {
		...settings,
		compaction: settings.compaction ? { ...settings.compaction } : undefined,
	};
	for (const field of settings.disabledOverrides ?? []) {
		if (field.startsWith("compaction.")) {
			if (out.compaction)
				delete out.compaction[
					field.slice(11) as keyof NonNullable<
						LocalInferenceSettings["compaction"]
					>
				];
		} else if (field === "contextWindow" || field === "maxOutputTokens") {
			out[field] = settings.serverDefaults?.[field];
		}
	}
	out.contextWindow ??= settings.serverDefaults?.contextWindow;
	out.maxOutputTokens ??=
		settings.serverDefaults?.maxOutputTokens ??
		resolveDefaultLocalOutputTokens(out.contextWindow) ??
		DEFAULT_LOCAL_OUTPUT_TOKENS;
	return out;
}
