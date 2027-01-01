import type { ProviderConfigFieldKey } from "@cline/core";

/** Render order for provider config fields and Tab cycling. */
export const FIELD_ORDER: ProviderConfigFieldKey[] = ["baseUrl", "apiKey"];

/**
 * Endpoint-level fields rendered after the catalog fields on the endpoint
 * screen. They map to ProviderConfig `headers`/`timeout` rather than to
 * per-provider credentials, so every provider screen shows them.
 */
export const EXTRA_FIELD_ORDER = ["headers", "timeout"] as const;

export type EndpointExtraField = (typeof EXTRA_FIELD_ORDER)[number];

/** Any focusable field on the endpoint screen. */
export type EndpointFieldId = ProviderConfigFieldKey | EndpointExtraField;
