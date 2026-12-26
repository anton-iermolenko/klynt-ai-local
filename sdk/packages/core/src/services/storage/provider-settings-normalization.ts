import * as LlmsModels from "@cline/llms";
import type {
	StoredProviderSettings,
	StoredProviderSettingsEntry,
} from "../../types/provider-settings";

/**
 * Normalize a persisted provider id (providers.json keys, models.json keys,
 * lastUsedProvider, legacy plan/act selections) through the same alias table
 * the SDK uses at runtime (`ninfer` -> `ninfer-all`, `openai` ->
 * `openai-compatible`). Unknown ids keep their original spelling/casing.
 */
export function normalizePersistedProviderId(providerId: string): string {
	const trimmed = providerId.trim();
	if (!trimmed) return providerId;
	const normalized = LlmsModels.normalizeProviderId(trimmed);
	if (normalized !== trimmed) return normalized;
	const lowered = trimmed.toLowerCase();
	const viaLower = LlmsModels.normalizeProviderId(lowered);
	return viaLower !== lowered ? viaLower : trimmed;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasMeaningfulValue(value: unknown): boolean {
	if (value === undefined || value === null) return false;
	if (typeof value === "string") return value.trim().length > 0;
	if (Array.isArray(value)) return value.length > 0;
	if (isPlainRecord(value)) return Object.keys(value).length > 0;
	return true;
}

/**
 * Merge two persisted config records, preferring non-empty values from
 * `primary` and filling missing/empty fields from `fallback`. Nested records
 * are merged recursively so a canonical entry with only some fields set still
 * inherits the alias entry's credentials and server URL without ever
 * overwriting configured canonical values with empty/undefined ones.
 */
export function mergePreferredConfig(
	primary: unknown,
	fallback: unknown,
): unknown {
	if (isPlainRecord(primary) && isPlainRecord(fallback)) {
		const merged: Record<string, unknown> = { ...fallback };
		for (const [key, primaryValue] of Object.entries(primary)) {
			const fallbackValue = fallback[key];
			if (isPlainRecord(primaryValue) && isPlainRecord(fallbackValue)) {
				merged[key] = mergePreferredConfig(primaryValue, fallbackValue);
			} else if (hasMeaningfulValue(primaryValue)) {
				merged[key] = primaryValue;
			} else if (hasMeaningfulValue(fallbackValue)) {
				merged[key] = fallbackValue;
			} else {
				merged[key] = primaryValue;
			}
		}
		return merged;
	}
	if (hasMeaningfulValue(primary)) return primary;
	if (fallback !== undefined) return fallback;
	return primary;
}

function normalizeEntryProvider(
	entry: StoredProviderSettingsEntry,
	canonicalProviderId: string,
): StoredProviderSettingsEntry {
	const settings = { ...entry.settings, provider: canonicalProviderId };
	if (settings.routingProviderId) {
		settings.routingProviderId = normalizePersistedProviderId(
			settings.routingProviderId,
		) as typeof settings.routingProviderId;
	}
	return { ...entry, settings };
}

function mergeProviderEntries(
	primary: StoredProviderSettingsEntry,
	fallback: StoredProviderSettingsEntry,
): StoredProviderSettingsEntry {
	const settings = mergePreferredConfig(
		primary.settings,
		fallback.settings,
	) as StoredProviderSettingsEntry["settings"];
	const merged: StoredProviderSettingsEntry = {
		...(mergePreferredConfig(primary, fallback) as StoredProviderSettingsEntry),
		settings,
		updatedAt: hasMeaningfulValue(primary.updatedAt)
			? primary.updatedAt
			: fallback.updatedAt,
		tokenSource: primary.tokenSource ?? fallback.tokenSource,
	};
	return merged;
}

/**
 * Collapse legacy provider-id aliases in providers.json into their canonical
 * keys. When canonical and alias entries both exist, the canonical entry wins
 * on conflict and the alias fills any missing fields (such as an auth token or
 * server URL lost when an upgrade changed the canonical provider id).
 */
export function normalizeStoredProviderSettingsAliases(
	state: StoredProviderSettings,
): StoredProviderSettings {
	const providers: Record<string, StoredProviderSettingsEntry> = {};
	const aliases: Array<[string, StoredProviderSettingsEntry]> = [];

	for (const [rawProviderId, entry] of Object.entries(state.providers)) {
		const canonicalProviderId = normalizePersistedProviderId(rawProviderId);
		const normalizedEntry = normalizeEntryProvider(entry, canonicalProviderId);
		if (canonicalProviderId === rawProviderId) {
			providers[canonicalProviderId] = normalizedEntry;
		} else {
			aliases.push([canonicalProviderId, normalizedEntry]);
		}
	}

	for (const [canonicalProviderId, aliasEntry] of aliases) {
		const existing = providers[canonicalProviderId];
		providers[canonicalProviderId] = existing
			? mergeProviderEntries(existing, aliasEntry)
			: aliasEntry;
	}

	return {
		...state,
		...(state.lastUsedProvider
			? {
					lastUsedProvider: normalizePersistedProviderId(
						state.lastUsedProvider,
					),
				}
			: {}),
		providers,
	};
}
