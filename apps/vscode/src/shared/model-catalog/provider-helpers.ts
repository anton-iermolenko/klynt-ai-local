import type { ApiProvider } from "@shared/api"

/**
 * Fold historical provider-id spellings into the canonical `ApiProvider` ids
 * used by `ApiConfiguration` keys. Most ids are identical; this helper stays
 * the central boundary for spelling aliases.
 *
 * Older releases stored `openai` for the OpenAI Compatible built-in and
 * `ninfer` for NiNfer; canonical extension state and storage use
 * `openai-compatible` and `ninfer-all`. Folding both keeps legacy state on
 * the single canonical provider id accepted by the session factory, settings
 * UI, and SDK provider registry.
 */
const SDK_PROVIDER_ID_TO_LEGACY_API_PROVIDER: Partial<Record<string, ApiProvider>> = {
	openai: "openai-compatible",
	ninfer: "ninfer-all",
} satisfies Partial<Record<string, ApiProvider>>

export function toLegacyApiProvider(providerId: string): ApiProvider {
	// Alias lookup is case-insensitive (like `parseProviderId`) so ids that
	// bypassed parse-time normalization still fold; unknown ids pass through
	// with their original casing preserved.
	return (
		SDK_PROVIDER_ID_TO_LEGACY_API_PROVIDER[providerId] ??
		SDK_PROVIDER_ID_TO_LEGACY_API_PROVIDER[providerId.toLowerCase()] ??
		(providerId as ApiProvider)
	)
}
