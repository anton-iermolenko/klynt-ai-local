import type { ProviderListing } from "@shared/proto/klynt/models"
import type { GenericProviderSettingsProps } from "./GenericProviderSettings"

type GenericProviderSettingsConfig = Omit<GenericProviderSettingsProps, "currentMode" | "isPopup" | "showModelOptions">

type GenericProviderPresentationOverride = Pick<
	GenericProviderSettingsConfig,
	"signupUrl" | "baseUrlField" | "supportsPromptCache"
> &
	Partial<Pick<GenericProviderSettingsConfig, "allowsCustomIds">>

// Providers with dedicated settings components. Generic catalog-backed providers
// (including anthropic-compatible, which only has presentation overrides below)
// must not be listed here or they render neither their dedicated form nor the
// generic one.
const CUSTOM_PROVIDER_SETTINGS_IDS = new Set(["lmstudio", "ollama", "openai-compatible"])

const GENERIC_PROVIDER_PRESENTATION_OVERRIDES: Record<string, GenericProviderPresentationOverride> = {
	"anthropic-compatible": {
		allowsCustomIds: true,
		baseUrlField: { label: "Server URL", placeholder: "http://localhost:8080/v1", defaultValue: "http://localhost:8080/v1" },
		// Anthropic `cache_control` endpoints: expose the prompt-cache opt-out.
		supportsPromptCache: true,
	},
	"ninfer-all": {
		allowsCustomIds: true,
		baseUrlField: { label: "Server URL", placeholder: "http://localhost:8080/v1", defaultValue: "http://localhost:8080/v1" },
	},
	seppia: {
		allowsCustomIds: true,
		baseUrlField: { label: "Server URL", placeholder: "http://localhost:8080/v1", defaultValue: "http://localhost:8080/v1" },
	},
	omlx: {
		allowsCustomIds: true,
		baseUrlField: { label: "Server URL", placeholder: "http://localhost:8000/v1", defaultValue: "http://localhost:8000/v1" },
	},
	vllm: {
		allowsCustomIds: true,
		baseUrlField: { label: "Server URL", placeholder: "http://localhost:8000/v1", defaultValue: "http://localhost:8000/v1" },
	},
	llamacpp: {
		allowsCustomIds: true,
		baseUrlField: { label: "Server URL", placeholder: "http://localhost:8080/v1", defaultValue: "http://localhost:8080/v1" },
	},
	qengine: {
		allowsCustomIds: true,
		baseUrlField: { label: "Server URL", placeholder: "http://localhost:8080/v1", defaultValue: "http://localhost:8080/v1" },
	},
	"openai-compatible": {
		allowsCustomIds: true,
		baseUrlField: { label: "Base URL", placeholder: "http://localhost:8000/v1", defaultValue: "http://localhost:8000/v1" },
	},
	ollama: { allowsCustomIds: true },
	lmstudio: { allowsCustomIds: true },
}

const GENERIC_PROVIDER_PROTOCOLS = new Set(["anthropic", "openai-chat"])

export function hasCustomProviderSettings(providerId: string): boolean {
	return CUSTOM_PROVIDER_SETTINGS_IDS.has(providerId)
}

/**
 * True when we ship a curated "generic" settings form for this provider id
 * (presentation override or fallback name). Providers that are neither here nor
 * in {@link hasCustomProviderSettings} are user-configured/custom and should use
 * the richer OpenAI-compatible form instead.
 */
export function isKnownGenericProvider(providerId: string): boolean {
	return providerId in GENERIC_PROVIDER_PRESENTATION_OVERRIDES || providerId in FALLBACK_GENERIC_PROVIDER_NAMES
}

export function isGenericProviderListing(listing: ProviderListing | undefined): listing is ProviderListing {
	if (!listing) {
		return false
	}

	return (
		!hasCustomProviderSettings(listing.id) && Boolean(listing.name) && GENERIC_PROVIDER_PROTOCOLS.has(listing.protocol ?? "")
	)
}

export function getGenericProviderSettings(
	providerId: string,
	listing?: ProviderListing,
): GenericProviderSettingsConfig | undefined {
	if (!isGenericProviderListing(listing) || listing.id !== providerId) {
		return undefined
	}

	const overrides = GENERIC_PROVIDER_PRESENTATION_OVERRIDES[providerId]

	return {
		...overrides,
		allowsCustomIds: overrides?.allowsCustomIds ?? listing.allowsCustomModelIds,
		providerId: listing.id,
		providerName: listing.name,
	}
}

const FALLBACK_GENERIC_PROVIDER_NAMES = {} as const

export function getFallbackGenericProviderSettings(providerId: string): GenericProviderSettingsConfig | undefined {
	const providerName = FALLBACK_GENERIC_PROVIDER_NAMES[providerId as keyof typeof FALLBACK_GENERIC_PROVIDER_NAMES]
	if (!providerName) {
		return undefined
	}

	const overrides = GENERIC_PROVIDER_PRESENTATION_OVERRIDES[providerId]

	return {
		...overrides,
		allowsCustomIds: overrides?.allowsCustomIds ?? false,
		providerId,
		providerName,
	}
}

export type ProviderDropdownGroup = "Generic endpoints" | "Pre-configured engines" | "Custom"

/**
 * The provider dropdown groups the fixed catalog into curated generic
 * endpoints and pre-configured engines; user-defined providers fall into the
 * trailing Custom group. Both curated groups render alphabetically.
 */
const GENERIC_ENDPOINT_PROVIDER_IDS: ReadonlySet<string> = new Set(["openai-compatible", "anthropic-compatible"])

const PRECONFIGURED_ENGINE_PROVIDER_IDS: ReadonlySet<string> = new Set([
	"llamacpp",
	"lmstudio",
	"ninfer-all",
	"omlx",
	"ollama",
	"qengine",
	"seppia",
	"vllm",
])

export const PROVIDER_DROPDOWN_GROUP_ORDER: readonly ProviderDropdownGroup[] = [
	"Generic endpoints",
	"Pre-configured engines",
	"Custom",
]

export function getProviderDropdownGroup(providerId: string): ProviderDropdownGroup {
	if (GENERIC_ENDPOINT_PROVIDER_IDS.has(providerId)) return "Generic endpoints"
	if (PRECONFIGURED_ENGINE_PROVIDER_IDS.has(providerId)) return "Pre-configured engines"
	return "Custom"
}
