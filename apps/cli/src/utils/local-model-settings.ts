import type { ProviderSettingsManager } from "@cline/core";
import {
	type ExecutionModelProfileId,
	isLocalHostingProvider,
	type LocalInferenceOverrideField,
	type LocalInferenceSettings,
	localInferenceUserOverrides,
	resolveExecutionModelProfile,
	resolveLocalModelBudget,
} from "@cline/shared";
import type { Config } from "./types";

/**
 * Numeric model controls the CLI editor exposes, mirroring the fields the VS
 * Code local inference form edits. Each entry pairs the override field path
 * with the label shown in the dialog and whether an empty input restores the
 * server default instead of deleting the value.
 */
export const LOCAL_MODEL_SETTINGS_FIELDS = [
	{
		key: "contextWindow",
		label: "Maximum context size",
		caption: "Required: discover it from the server or enter it manually.",
	},
	{
		key: "maxOutputTokens",
		label: "Normal output tokens",
		caption: "Leave empty to use the server default.",
	},
	{
		key: "temperature",
		label: "Temperature",
		caption: "Sampling temperature from 0 to 2.",
	},
	{
		key: "topP",
		label: "Top P",
		caption: "Nucleus sampling from 0 to 1.",
	},
	{
		key: "thinkingBudgetTokens",
		label: "Thinking token budget",
		caption: "Tokens reserved for reasoning; must fit inside normal output.",
	},
	{
		key: "maxImageEdgePx",
		label: "Max image edge (px)",
		caption:
			"Downscale PNG/JPEG/WebP images whose longest edge exceeds this before sending. Leave empty for byte-size limits only.",
	},
	{
		key: "compaction.bufferTokens",
		label: "Counting margin (buffer tokens)",
		caption: "Safety margin subtracted from the input cap.",
	},
	{
		key: "compaction.rawHistoryTokens",
		label: "Raw history budget",
		caption: "Recent turns kept verbatim during compaction.",
	},
	{
		key: "compaction.summaryTokens",
		label: "Summarized history budget",
		caption: "Budget for the compacted summary of older turns.",
	},
	{
		key: "compaction.chunkSizeTokens",
		label: "Compaction chunk size",
		caption: "Maximum tokens summarized per compaction chunk.",
	},
	{
		key: "compaction.notesToMerge",
		label: "Notes to merge",
		caption: "Compacted notes merged together, from 2 to 8.",
	},
] as const satisfies ReadonlyArray<{
	key: LocalInferenceOverrideField;
	label: string;
	caption: string;
}>;

export type LocalModelSettingsFieldKey =
	(typeof LOCAL_MODEL_SETTINGS_FIELDS)[number]["key"];

/** A single field edit: a number to store, or undefined to clear it. */
export interface LocalModelSettingsEdit {
	key: LocalModelSettingsFieldKey;
	value: number | undefined;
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

/** Read a numeric field's stored value from a settings object. */
export function readLocalModelSettingsFieldValue(
	settings: LocalInferenceSettings,
	key: LocalModelSettingsFieldKey,
): number | undefined {
	if (key.startsWith("compaction.")) {
		const compaction = settings.compaction;
		if (!compaction) return undefined;
		return compaction[
			key.slice("compaction.".length) as keyof NonNullable<
				LocalInferenceSettings["compaction"]
			>
		] as number | undefined;
	}
	return settings[
		key as keyof Omit<
			LocalInferenceSettings,
			"compaction" | "userOverrides" | "disabledOverrides" | "serverDefaults"
		>
	] as number | undefined;
}

function writeStoredValue(
	settings: LocalInferenceSettings,
	key: LocalModelSettingsFieldKey,
	value: number | undefined,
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
 * Apply numeric edits to a settings snapshot. Mirrors the VS Code form:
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
