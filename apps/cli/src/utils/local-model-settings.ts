import type { ProviderSettingsManager } from "@cline/core";
import {
	DEFAULT_COMPACTION_NOTES_TO_MERGE,
	DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
	type ExecutionModelProfileId,
	getEngineDescriptor,
	isLocalHostingProvider,
	type LocalInferenceOverrideField,
	type LocalInferenceSettings,
	localInferenceUserOverrides,
	resolveDefaultCompactionChunkSizeTokens,
	resolveDefaultThinkingBudgetTokens,
	resolveExecutionModelProfile,
	resolveLocalInferenceSettings,
	resolveLocalModelBudget,
	resolveMediaBudget,
	resolveThinkingOffFormat,
	resolveTokenCountMode,
} from "@cline/shared";
import type { Config } from "./types";

/**
 * Dialog tabs grouping the model controls the CLI editor exposes, mirroring
 * the sections of the VS Code local inference form.
 */
export const LOCAL_MODEL_SETTINGS_TABS = [
	{ id: "context", label: "Context" },
	{ id: "sampling", label: "Sampling" },
	{ id: "thinking", label: "Thinking" },
	{ id: "compaction", label: "Compaction" },
	{ id: "capabilities", label: "Capabilities" },
] as const;

export type LocalModelSettingsTabId =
	(typeof LOCAL_MODEL_SETTINGS_TABS)[number]["id"];

export type LocalModelSettingsFieldType =
	| "number"
	| "boolean"
	| "enum"
	| "text";

/**
 * Model controls the CLI editor exposes. Each entry pairs the override field
 * path with its dialog tab, editor type, label and caption. Number fields may
 * carry validation bounds matching LocalInferenceSettingsSchema; enum fields
 * list their selectable options.
 */
export const LOCAL_MODEL_SETTINGS_FIELDS = [
	// Context & limits
	{
		key: "contextWindow",
		tab: "context",
		type: "number",
		integer: true,
		min: 1,
		label: "Maximum context size",
		caption: "Required: discover it from the server or enter it manually.",
	},
	{
		key: "maxOutputTokens",
		tab: "context",
		type: "number",
		integer: true,
		min: 1,
		label: "Normal output tokens",
		caption: "Leave empty to use the server default.",
	},
	{
		key: "maxInputTokens",
		tab: "context",
		type: "number",
		integer: true,
		min: 1,
		label: "Max input tokens",
		caption:
			"Hard cap on prompt tokens; empty derives it from the context size.",
	},
	{
		key: "maxImageEdgePx",
		tab: "context",
		type: "number",
		integer: true,
		min: 1,
		label: "Max image edge (px)",
		caption:
			"Downscale PNG/JPEG/WebP images whose longest edge exceeds this before sending. Leave empty for byte-size limits only.",
	},
	// Sampling
	{
		key: "temperature",
		tab: "sampling",
		type: "number",
		min: 0,
		max: 2,
		label: "Temperature",
		caption: "Sampling temperature from 0 to 2.",
	},
	{
		key: "topP",
		tab: "sampling",
		type: "number",
		min: 0,
		max: 1,
		label: "Top P",
		caption: "Nucleus sampling from 0 to 1.",
	},
	{
		key: "topK",
		tab: "sampling",
		type: "number",
		integer: true,
		min: 0,
		label: "Top K",
		caption: "Vocabulary cap for sampling; 0 disables it.",
	},
	{
		key: "minP",
		tab: "sampling",
		type: "number",
		min: 0,
		max: 1,
		label: "Min P",
		caption: "Minimum probability threshold for nucleus sampling.",
	},
	{
		key: "presencePenalty",
		tab: "sampling",
		type: "number",
		min: -2,
		max: 2,
		label: "Presence penalty",
		caption: "Penalty for mentioning tokens, from -2 to 2.",
	},
	{
		key: "frequencyPenalty",
		tab: "sampling",
		type: "number",
		min: -2,
		max: 2,
		label: "Frequency penalty",
		caption: "Penalty scaled by token frequency, from -2 to 2.",
	},
	{
		key: "repeatPenalty",
		tab: "sampling",
		type: "number",
		min: 0,
		label: "Repeat penalty",
		caption: "Multiplier discouraging repeated tokens; must be positive.",
	},
	// Thinking
	{
		key: "thinking",
		tab: "thinking",
		type: "boolean",
		label: "Thinking",
		caption:
			"Ask the model for reasoning output. Space cycles default, on, off.",
	},
	{
		key: "preserveThinking",
		tab: "thinking",
		type: "boolean",
		label: "Preserve thinking",
		caption: "Keep reasoning content across turns instead of dropping it.",
	},
	{
		key: "thinkingBudgetTokens",
		tab: "thinking",
		type: "number",
		integer: true,
		min: 0,
		label: "Thinking token budget",
		caption: "Tokens reserved for reasoning; must fit inside normal output.",
	},
	{
		key: "reasoningFormat",
		tab: "thinking",
		type: "enum",
		options: [
			"chat-template",
			"thinking",
			"reasoning-effort",
			"reasoning-max-tokens",
			"none",
		],
		label: "Reasoning format",
		caption:
			"Wire shape used for reasoning output. Space picks the next option.",
	},
	{
		key: "thinkingBudgetField",
		tab: "thinking",
		type: "enum",
		options: [
			"thinking_budget",
			"thinking_token_budget",
			"reasoning_budget_tokens",
			"none",
		],
		label: "Thinking budget field",
		caption: "Chat template field that receives the thinking budget.",
	},
	// Compaction
	{
		key: "compaction.bufferTokens",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 0,
		label: "Counting margin (buffer tokens)",
		caption: "Safety margin subtracted from the input cap.",
	},
	{
		key: "compaction.rawHistoryTokens",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 0,
		label: "Raw history budget",
		caption: "Recent turns kept verbatim during compaction.",
	},
	{
		key: "compaction.summaryTokens",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 1,
		label: "Summarized history budget",
		caption: "Budget for the compacted summary of older turns.",
	},
	{
		key: "compaction.maxTargetTokens",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 1,
		label: "Max summary target",
		caption: "Upper bound for the compacted summary target.",
	},
	{
		key: "compaction.preserveRecentTokens",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 0,
		label: "Preserve recent tokens",
		caption: "Recent tokens always kept out of compaction.",
	},
	{
		key: "compaction.chunkSizeTokens",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 1,
		label: "Compaction chunk size",
		caption: "Maximum tokens summarized per compaction chunk.",
	},
	{
		key: "compaction.notesToMerge",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 2,
		max: 8,
		label: "Notes to merge",
		caption: "Compacted notes merged together, from 2 to 8.",
	},
	{
		key: "compaction.maxOutputTokens",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 1,
		label: "Summary output cap",
		caption: "Upper bound on a single compacted summary.",
	},
	{
		key: "compaction.thinkingOffFormat",
		tab: "compaction",
		type: "enum",
		options: [
			"chat-template",
			"thinking",
			"reasoning-effort",
			"reasoning-max-tokens",
			"none",
		],
		label: "Thinking-off format",
		caption: "Wire shape used to disable thinking for compaction summaries.",
	},
	{
		key: "compaction.samplingTemperature",
		tab: "compaction",
		type: "number",
		min: 0,
		max: 2,
		label: "Compaction temperature",
		caption: "Summary requests only; empty reuses the profile value.",
	},
	{
		key: "compaction.samplingTopP",
		tab: "compaction",
		type: "number",
		min: 0,
		max: 1,
		label: "Compaction top P",
		caption: "Summary requests only; empty reuses the profile value.",
	},
	{
		key: "compaction.samplingTopK",
		tab: "compaction",
		type: "number",
		integer: true,
		min: 0,
		label: "Compaction top K",
		caption: "Summary requests only; empty reuses the profile value.",
	},
	{
		key: "compaction.samplingMinP",
		tab: "compaction",
		type: "number",
		min: 0,
		max: 1,
		label: "Compaction min P",
		caption: "Summary requests only; empty reuses the profile value.",
	},
	{
		key: "compaction.samplingPresencePenalty",
		tab: "compaction",
		type: "number",
		min: -2,
		max: 2,
		label: "Compaction presence penalty",
		caption: "Summary requests only; empty reuses the profile value.",
	},
	{
		key: "compaction.samplingFrequencyPenalty",
		tab: "compaction",
		type: "number",
		min: -2,
		max: 2,
		label: "Compaction frequency penalty",
		caption: "Summary requests only; empty reuses the profile value.",
	},
	{
		key: "compaction.samplingRepeatPenalty",
		tab: "compaction",
		type: "number",
		min: 0,
		label: "Compaction repeat penalty",
		caption: "Summary requests only; empty reuses the profile value.",
	},
	// Capabilities
	{
		key: "supportsVision",
		tab: "capabilities",
		type: "boolean",
		label: "Vision support",
		caption: "Model accepts image inputs. Space cycles default, on, off.",
	},
	{
		key: "supportsTools",
		tab: "capabilities",
		type: "boolean",
		label: "Tool support",
		caption: "Model accepts tool calls. Space cycles default, on, off.",
	},
	{
		key: "supportsReasoning",
		tab: "capabilities",
		type: "boolean",
		label: "Reasoning support",
		caption: "Model emits reasoning content. Space cycles default, on, off.",
	},
	{
		key: "useServerTokenCounter",
		tab: "capabilities",
		type: "boolean",
		label: "Server token counter",
		caption: "Use the server's token counter when the runtime exposes one.",
	},
	{
		key: "tokenCountMode",
		tab: "capabilities",
		type: "enum",
		options: ["auto", "native", "estimate", "plugin"],
		label: "Token counting mode",
		caption: "Counting strategy; plugin mode needs a plugin id below.",
	},
	{
		key: "tokenEstimateCharsPerToken",
		tab: "capabilities",
		type: "number",
		min: 1,
		max: 16,
		decimals: 2,
		label: "Estimate chars per token",
		caption: "Fixed-estimate density from 1 to 16, at most two decimals.",
	},
	{
		key: "tokenCounterPlugin",
		tab: "capabilities",
		type: "text",
		label: "Token counter plugin",
		caption: "Plugin id used when the token counting mode is plugin.",
	},
] as const satisfies ReadonlyArray<{
	key: LocalInferenceOverrideField;
	tab: LocalModelSettingsTabId;
	type: LocalModelSettingsFieldType;
	label: string;
	caption: string;
	options?: readonly string[];
	integer?: boolean;
	min?: number;
	max?: number;
	decimals?: number;
}>;

export type LocalModelSettingsFieldKey =
	(typeof LOCAL_MODEL_SETTINGS_FIELDS)[number]["key"];

/** A single field edit: a value to store, or undefined to clear it. */
export interface LocalModelSettingsEdit {
	key: LocalModelSettingsFieldKey;
	value: number | boolean | string | undefined;
}

export interface LocalModelSettingsSnapshot {
	providerId: string;
	modelId: string;
	/** Execution profile active when the snapshot was read. */
	profile: ExecutionModelProfileId;
	/** Scope key (baseUrl+model hash) captured for stale-edit detection. */
	scope: string;
	settings: LocalInferenceSettings;
}

export interface LocalModelSettingsSaveResult {
	providerId: string;
	modelId: string;
}

/** Read a field's stored value from a settings object. */
export function readLocalModelSettingsFieldValue(
	settings: LocalInferenceSettings,
	key: LocalModelSettingsFieldKey,
): number | boolean | string | undefined {
	if (key.startsWith("compaction.")) {
		const compaction = settings.compaction;
		if (!compaction) return undefined;
		return compaction[
			key.slice("compaction.".length) as keyof NonNullable<
				LocalInferenceSettings["compaction"]
			>
		] as number | boolean | string | undefined;
	}
	return settings[
		key as keyof Omit<
			LocalInferenceSettings,
			"compaction" | "userOverrides" | "disabledOverrides" | "serverDefaults"
		>
	] as number | boolean | string | undefined;
}

/** Placeholder default with provenance: server-resolved or locally calculated. */
export interface LocalModelSettingsDefault {
	value: number | boolean | string;
	/**
	 * `server` = resolved from values read off the model endpoint
	 * (`serverDefaults`); `default` = calculated or engine-catalog default.
	 */
	source: "server" | "default";
}

function formatImageByteLimit(bytes: number): string {
	const megabytes = bytes / (1024 * 1024);
	if (Number.isInteger(megabytes)) return `${megabytes}MB`;
	return `${Math.round(bytes / 1024)}KB`;
}

/**
 * Effective defaults per field, for placeholder display only. Layers, in
 * order: stored/resolved settings (whose provenance is then checked against
 * `serverDefaults` to tell `Server (…)` from `Default (…)`), calculated
 * compaction-budget values (counting margin, input capacity, raw-history and
 * summary allowances, the hard cap behind maxTargetTokens, the chunk size and
 * notes-merge defaults, and the recent-token window the compaction cut uses
 * when unset), engine-descriptor metadata (thinking-off format, reasoning
 * format, budget field), counting defaults, the derived thinking budget
 * (65% of the normal output allowance, matching the VS Code form), the
 * per-image byte budget the runtime enforces while image resizing is off,
 * then engine discovery defaults. Entries that stay undefined fall back to
 * the dialog's neutral label. Fields the engine manages without a product
 * default (server counter) intentionally stay absent. Never seed drafts
 * with these.
 */
export function resolveLocalModelSettingsDefaults(
	settings: LocalInferenceSettings,
	providerId: string,
): Partial<
	Record<LocalModelSettingsFieldKey, LocalModelSettingsDefault | undefined>
> {
	const resolved = resolveLocalInferenceSettings(settings);
	let budget: ReturnType<typeof resolveLocalModelBudget> | undefined;
	try {
		budget = resolveLocalModelBudget(resolved);
	} catch {
		// Missing context window or inconsistent overrides: no calculated
		// budget defaults; the constant-based ones below still apply.
	}
	const descriptor = getEngineDescriptor(providerId);
	// Dynamic per-field lookup over a plain settings bag; dotted compaction
	// paths can never match engine keys, so a miss is simply undefined.
	const engineDefaults = descriptor?.discovery?.defaultSettings as
		| Record<string, unknown>
		| undefined;
	const map: Partial<
		Record<LocalModelSettingsFieldKey, LocalModelSettingsDefault | undefined>
	> = {};
	for (const field of LOCAL_MODEL_SETTINGS_FIELDS) {
		let value = readLocalModelSettingsFieldValue(resolved, field.key);
		if (value === undefined && field.key === "compaction.chunkSizeTokens") {
			value = resolveDefaultCompactionChunkSizeTokens(resolved.contextWindow);
		}
		if (value === undefined && field.key === "compaction.notesToMerge") {
			value = DEFAULT_COMPACTION_NOTES_TO_MERGE;
		}
		if (value === undefined && descriptor) {
			if (field.key === "compaction.thinkingOffFormat") {
				value = resolveThinkingOffFormat(
					descriptor,
					resolved.compaction,
				).format;
			} else if (field.key === "reasoningFormat") {
				value = descriptor.thinking.defaultReasoningFormat;
			} else if (field.key === "thinkingBudgetField") {
				value = descriptor.thinking.budgetField;
			}
		}
		if (value === undefined && budget) {
			switch (field.key) {
				case "maxInputTokens":
					value = budget.inputTokens;
					break;
				case "compaction.bufferTokens":
					value = budget.marginTokens;
					break;
				case "compaction.rawHistoryTokens":
					value = budget.rawHistoryTokens;
					break;
				case "compaction.summaryTokens":
				case "compaction.maxOutputTokens":
					// The summarizer's generation allowance defaults to the
					// summarized-history budget (compaction.ts passes
					// localBudget.summaryTokens through resolveSummarizerConfig).
					value = budget.summaryTokens;
					break;
				case "compaction.maxTargetTokens":
					value = budget.hardCapTokens;
					break;
				case "compaction.preserveRecentTokens": {
					// Unset, the compaction cut keeps everything up to the target
					// minus the summary reserve (agentic-compaction clamps the
					// configured value the same way).
					const preserve = budget.targetTokens - budget.summaryTokens;
					value = preserve > 0 ? preserve : undefined;
					break;
				}
			}
		}
		if (value === undefined && field.key === "tokenCountMode") {
			value = resolveTokenCountMode(resolved);
		}
		if (value === undefined && field.key === "tokenEstimateCharsPerToken") {
			value = DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN;
		}
		if (
			value === undefined &&
			field.key === "thinkingBudgetTokens" &&
			resolved.thinking !== false
		) {
			// Same derivation the VS Code settings form applies: 65% of the
			// effective normal output allowance. With thinking off the budget
			// is inert, so the row stays on the neutral label.
			value = resolveDefaultThinkingBudgetTokens(resolved.maxOutputTokens);
		}
		if (value === undefined && field.key === "maxImageEdgePx") {
			// Unset means the runtime does not resize; images fall back to the
			// per-image byte budget, so surface the cap it actually enforces
			// (resolveMediaBudget with no overrides reads the shared defaults).
			const mediaBudget = resolveMediaBudget();
			if (Number.isFinite(mediaBudget.maxImageEncodedBytes)) {
				value = `<= ${formatImageByteLimit(mediaBudget.maxImageEncodedBytes)} base64`;
			}
		}
		if (value === undefined && engineDefaults) {
			const engineValue = engineDefaults[field.key];
			if (
				typeof engineValue === "number" ||
				typeof engineValue === "boolean" ||
				typeof engineValue === "string"
			) {
				value = engineValue;
			}
		}
		if (value !== undefined) {
			// Provenance: a value the server itself reported (and that the
			// resolver picked) renders as `Server (…)`; everything else is a
			// local calculation or engine-catalog default.
			const serverValue = readLocalModelSettingsFieldValue(
				settings.serverDefaults ?? {},
				field.key,
			);
			map[field.key] = {
				value,
				source:
					serverValue !== undefined && Object.is(serverValue, value)
						? "server"
						: "default",
			};
		}
	}
	return map;
}

function writeStoredValue(
	settings: LocalInferenceSettings,
	key: LocalModelSettingsFieldKey,
	value: number | boolean | string | undefined,
): LocalInferenceSettings {
	if (key.startsWith("compaction.")) {
		const compactionField = key.slice(
			"compaction.".length,
		) as keyof NonNullable<LocalInferenceSettings["compaction"]>;
		const compaction = { ...settings.compaction };
		if (value === undefined) delete compaction[compactionField];
		else
			(
				compaction as Record<
					keyof NonNullable<LocalInferenceSettings["compaction"]>,
					unknown
				>
			)[compactionField] = value;
		return { ...settings, compaction };
	}
	const next = { ...settings } as Record<string, unknown>;
	if (value === undefined) delete next[key];
	else next[key] = value;
	return next as unknown as LocalInferenceSettings;
}

/** Track provenance exactly like the VS Code form's `mark` helper. */
function markOverride(
	settings: LocalInferenceSettings,
	key: LocalInferenceOverrideField,
	enabled: boolean,
): LocalInferenceSettings {
	const fields = new Set(localInferenceUserOverrides(settings));
	const inactive = new Set(settings.disabledOverrides ?? []);
	if (enabled) {
		fields.add(key);
		inactive.delete(key);
	} else {
		fields.delete(key);
	}
	return {
		...settings,
		userOverrides: [...fields],
		disabledOverrides: [...inactive],
	};
}

/**
 * Apply field edits (numbers, booleans, enums, text) to a settings snapshot.
 * Mirrors the VS Code form:
 * - A number stores the value and marks it as a user override.
 * - Clearing contextWindow/maxOutputTokens/compaction.* keeps the stored
 *   number but disables the override so the server default projects again.
 * - The first edit of compaction.rawHistoryTokens/compaction.summaryTokens
 *   converts a legacy compaction.targetTokens into the two independent
 *   budgets using the currently resolved values.
 */
export function applyLocalModelSettingsEdits(
	settings: LocalInferenceSettings,
	edits: readonly LocalModelSettingsEdit[],
): LocalInferenceSettings {
	let next = settings;
	for (const edit of edits) {
		const { key, value } = edit;
		const restoreDefault =
			value === undefined &&
			(key === "contextWindow" ||
				key === "maxOutputTokens" ||
				key.startsWith("compaction."));
		if (
			key === "compaction.rawHistoryTokens" ||
			key === "compaction.summaryTokens"
		) {
			if (value !== undefined && typeof value !== "number") {
				throw new Error("Compaction history budgets must be numeric.");
			}
			// Legacy targetTokens conversion: pin both budgets from the
			// currently resolved budget so the split preserves effective
			// behavior, then drop the legacy field.
			let currentRaw = next.compaction?.rawHistoryTokens ?? 0;
			let currentSummary = next.compaction?.summaryTokens ?? 0;
			if (next.compaction?.targetTokens !== undefined) {
				try {
					const budget = resolveLocalModelBudget(next);
					currentRaw = budget.rawHistoryTokens;
					currentSummary = budget.summaryTokens;
				} catch {
					// Keep stored values when the budget cannot resolve.
				}
			}
			const compaction = { ...next.compaction };
			delete compaction.targetTokens;
			if (key === "compaction.rawHistoryTokens") {
				compaction.rawHistoryTokens =
					value ?? next.compaction?.rawHistoryTokens ?? currentRaw;
				compaction.summaryTokens =
					next.compaction?.summaryTokens ?? currentSummary;
			} else {
				compaction.rawHistoryTokens =
					next.compaction?.rawHistoryTokens ?? currentRaw;
				compaction.summaryTokens =
					value ?? next.compaction?.summaryTokens ?? currentSummary;
			}
			next = { ...next, compaction };
			if (restoreDefault) {
				next = {
					...next,
					disabledOverrides: [
						...new Set([...(next.disabledOverrides ?? []), key]),
					],
				};
			}
		} else if (restoreDefault) {
			next = {
				...next,
				disabledOverrides: [
					...new Set([...(next.disabledOverrides ?? []), key]),
				],
			};
		} else {
			next = writeStoredValue(next, key, value);
		}
		next = markOverride(next, key, value !== undefined);
	}
	return next;
}

/**
 * Read the current local inference settings for a native local provider so
 * the dialog can edit them. Returns undefined when the provider is not a
 * local hosting provider or has no model selected.
 */
export function readLocalModelSettingsSnapshot(
	manager: Pick<
		ProviderSettingsManager,
		"getProviderSettings" | "getLocalModelSettings" | "getLocalModelProfileId"
	>,
	providerId: string,
	modelId: string | undefined,
): LocalModelSettingsSnapshot | undefined {
	if (!isLocalHostingProvider(providerId) || !modelId) return undefined;
	const existing = manager.getProviderSettings(providerId);
	if (!existing?.model) return undefined;
	const settings = manager.getLocalModelSettings(providerId, modelId) ?? {};
	return {
		providerId,
		modelId,
		profile: resolveExecutionModelProfile(
			manager.getLocalModelProfileId(providerId, modelId),
		),
		scope: JSON.stringify([existing.baseUrl ?? "", existing.model]),
		settings,
	};
}

/**
 * Validate and persist edited local model settings, mirroring the VS Code
 * model catalog store's local-inference write path:
 * - Require a local hosting provider and an unchanged model/scope/profile
 *   since the snapshot was read (stale-edit guard).
 * - Validate the resulting budget with resolveLocalModelBudget so invalid
 *   combinations fail before anything is written.
 * - Save through ProviderSettingsManager so slot/provenance handling stays
 *   identical to the rest of the CLI.
 */
export function saveLocalModelSettings(input: {
	manager: Pick<
		ProviderSettingsManager,
		"getProviderSettings" | "saveProviderSettings" | "getLocalModelProfileId"
	>;
	providerId: string;
	snapshot: LocalModelSettingsSnapshot;
	edits: readonly LocalModelSettingsEdit[];
}): LocalModelSettingsSaveResult {
	const { manager, providerId, snapshot, edits } = input;
	if (!isLocalHostingProvider(providerId)) {
		throw new Error("Model settings require a native local provider");
	}
	const existing = manager.getProviderSettings(providerId);
	if (!existing?.model) {
		throw new Error("Select a model before editing its settings");
	}
	if (existing.model !== snapshot.modelId) {
		throw new Error(
			"The selected model changed since these settings were loaded; reopen Model settings to reload them.",
		);
	}
	const currentScope = JSON.stringify([existing.baseUrl ?? "", existing.model]);
	if (currentScope !== snapshot.scope) {
		throw new Error(
			"The provider endpoint changed since these settings were loaded; reopen Model settings to reload them.",
		);
	}
	const currentProfile = resolveExecutionModelProfile(
		manager.getLocalModelProfileId(providerId, snapshot.modelId),
	);
	if (currentProfile !== snapshot.profile) {
		throw new Error(
			"The model profile changed since these settings were loaded; reopen Model settings to reload them.",
		);
	}
	const edited = applyLocalModelSettingsEdits(snapshot.settings, edits);
	// Validate the full budget before writing; throws user-facing messages.
	resolveLocalModelBudget(edited);
	manager.saveProviderSettings(
		{ ...existing, localInference: edited },
		{ setLastUsed: false },
	);
	return { providerId, modelId: snapshot.modelId };
}

/**
 * Refresh the in-memory session config from the persisted provider settings
 * after a model-settings save, mirroring activateLocalModelProfile's config
 * sync. The caller is responsible for restarting the runtime so the new
 * budget/thinking settings take effect.
 */
export function syncConfigWithProviderSettings(
	config: Config,
	manager: Pick<ProviderSettingsManager, "getProviderConfig">,
	providerId: string,
): void {
	const resolved = manager.getProviderConfig(providerId);
	if (!resolved) throw new Error("Could not load the saved model settings");
	config.providerConfig = resolved;
	config.knownModels = { ...config.knownModels, ...resolved.knownModels };
	config.baseUrl = resolved.baseUrl;
	config.headers = resolved.headers;
	config.apiKey = resolved.apiKey ?? "";
	config.thinking = resolved.thinking;
	config.thinkingBudgetTokens = resolved.thinkingBudgetTokens;
	config.reasoningEffort = resolved.reasoningEffort;
	config.maxImageEdgePx = resolved.localInference?.maxImageEdgePx;
}
/**
 * Dialog draft state: one string per field. Number/text fields hold the raw
 * input; boolean fields hold "", "true" or "false"; enum fields hold "" (use
 * the engine default) or the selected option.
 */
export type LocalModelSettingsDrafts = Partial<
	Record<LocalModelSettingsFieldKey, string>
>;

/** Format a stored/effective value for draft initialization. */
export function formatLocalModelSettingsFieldValue(
	value: number | boolean | string | undefined,
): string {
	if (value === undefined) return "";
	if (typeof value === "boolean") return value ? "true" : "false";
	return String(value);
}

/** Seed every field's draft from a (resolved) settings object. */
export function buildInitialLocalModelSettingsDrafts(
	settings: LocalInferenceSettings,
): LocalModelSettingsDrafts {
	const drafts: LocalModelSettingsDrafts = {};
	for (const field of LOCAL_MODEL_SETTINGS_FIELDS) {
		drafts[field.key] = formatLocalModelSettingsFieldValue(
			readLocalModelSettingsFieldValue(settings, field.key),
		);
	}
	return drafts;
}

/**
 * Cycle the draft of a boolean or enum field for the Space key: booleans walk
 * "" → "true" → "false" → "", enums walk "" → first option → … → last option
 * → "". Returns undefined for other field types.
 */
export function cycleLocalModelSettingsDraft(
	field: (typeof LOCAL_MODEL_SETTINGS_FIELDS)[number],
	draft: string,
): string | undefined {
	if (field.type === "boolean") {
		if (draft === "") return "true";
		if (draft === "true") return "false";
		return "";
	}
	if (field.type === "enum") {
		const rawOptions = "options" in field ? field.options : undefined;
		if (!rawOptions) return undefined;
		// Widen the literal tuple so arbitrary draft strings can be cycled.
		const options: readonly string[] = rawOptions;
		const idx = options.indexOf(draft);
		if (idx === options.length - 1) return "";
		return options[idx + 1] ?? options[0] ?? "";
	}
	return undefined;
}

export interface LocalModelSettingsDraftParse {
	edits: LocalModelSettingsEdit[];
	error?: string;
}

/**
 * Convert dialog drafts into settings edits, validating each field against
 * its descriptor constraints (integer/bounds/decimals for numbers, the option
 * list for enums). Drafts are diffed against STORED values: server-resolved
 * defaults (e.g. serverDefaults context/max-output) surface as placeholders
 * in the dialog and must never turn into phantom edits. Returns the first
 * error encountered so the dialog can block the save; edits collected so far
 * are returned alongside it.
 */
export function parseLocalModelSettingsDrafts(
	snapshot: LocalModelSettingsSnapshot,
	drafts: LocalModelSettingsDrafts,
): LocalModelSettingsDraftParse {
	const edits: LocalModelSettingsEdit[] = [];
	for (const field of LOCAL_MODEL_SETTINGS_FIELDS) {
		const draft = drafts[field.key];
		if (draft === undefined) continue;
		const current = readLocalModelSettingsFieldValue(
			snapshot.settings,
			field.key,
		);
		const trimmed = draft.trim();
		if (field.type === "boolean") {
			if (trimmed === "") {
				if (current !== undefined)
					edits.push({ key: field.key, value: undefined });
				continue;
			}
			if (trimmed !== "true" && trimmed !== "false") {
				return { edits, error: `${field.label} must be on or off.` };
			}
			const value = trimmed === "true";
			if (value !== current) edits.push({ key: field.key, value });
			continue;
		}
		if (field.type === "enum") {
			if (trimmed === "") {
				if (current !== undefined)
					edits.push({ key: field.key, value: undefined });
				continue;
			}
			const rawOptions = "options" in field ? field.options : undefined;
			const options: readonly string[] | undefined = rawOptions;
			if (!options?.includes(trimmed)) {
				return { edits, error: `${field.label} has an unknown option.` };
			}
			if (trimmed !== current) edits.push({ key: field.key, value: trimmed });
			continue;
		}
		if (field.type === "text") {
			if (trimmed === "") {
				if (current !== undefined)
					edits.push({ key: field.key, value: undefined });
				continue;
			}
			if (trimmed !== current) edits.push({ key: field.key, value: trimmed });
			continue;
		}
		// Number fields.
		if (trimmed === "") {
			if (current !== undefined)
				edits.push({ key: field.key, value: undefined });
			continue;
		}
		const value = Number(trimmed);
		if (!Number.isFinite(value)) {
			return { edits, error: `${field.label} must be a number.` };
		}
		if ("integer" in field && field.integer && !Number.isInteger(value)) {
			return { edits, error: `${field.label} must be a whole number.` };
		}
		if ("min" in field && field.min !== undefined && value < field.min) {
			return { edits, error: `${field.label} must be at least ${field.min}.` };
		}
		if ("max" in field && field.max !== undefined && value > field.max) {
			return { edits, error: `${field.label} must be at most ${field.max}.` };
		}
		if ("decimals" in field && field.decimals !== undefined) {
			const factor = 10 ** field.decimals;
			if (Math.abs(value * factor - Math.round(value * factor)) > 1e-6) {
				return {
					edits,
					error: `${field.label} allows at most ${field.decimals} decimals.`,
				};
			}
		}
		if (value !== current) edits.push({ key: field.key, value });
	}
	return { edits };
}
