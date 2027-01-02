/**
 * Parsing and formatting for the endpoint screen's extra fields (custom
 * headers and request timeout). These live on ProviderConfig itself rather
 * than in the per-provider credential catalog, so they are not
 * ProviderConfigFieldKey members and get dedicated helpers here.
 */

/**
 * Parse the single-line custom-headers input ("Name: Value; Name2: Value2")
 * into a record. Returns `error` when a segment is malformed. An empty input
 * yields neither headers nor error (meaning "no custom headers").
 */
export function parseCustomHeaders(raw: string): {
	headers?: Record<string, string>;
	error?: string;
} {
	const trimmed = raw.trim();
	if (!trimmed) return {};
	const headers: Record<string, string> = {};
	for (const segment of trimmed.split(/[;\n]/)) {
		const part = segment.trim();
		if (!part) continue;
		const separator = part.indexOf(":");
		if (separator < 0) {
			return {
				error: `Custom header "${part}" must use "Name: Value" form, separated by semicolons.`,
			};
		}
		const name = part.slice(0, separator).trim();
		if (!name) {
			return { error: `Custom header "${part}" is missing a name.` };
		}
		headers[name] = part.slice(separator + 1).trim();
	}
	return Object.keys(headers).length > 0 ? { headers } : {};
}

/** Format stored headers back into the single-line input form. */
export function formatCustomHeaders(
	headers: Record<string, string> | undefined,
): string {
	if (!headers) return "";
	return Object.entries(headers)
		.map(([name, value]) => `${name}: ${value}`)
		.join("; ");
}

/**
 * Build the save patch for headers: parsed entries overwrite, stored entries
 * missing from the input are cleared. The settings service deletes patch keys
 * whose value is empty, which is how removal is expressed.
 */
export function buildHeadersPatch(
	parsed: Record<string, string>,
	existing: Record<string, string> | undefined,
): Record<string, string> {
	const patch: Record<string, string> = { ...parsed };
	for (const name of Object.keys(existing ?? {})) {
		if (!(name in patch)) patch[name] = "";
	}
	return patch;
}

/**
 * Parse the timeout input (seconds) into the stored millisecond value. The
 * stored field is an integer positive number of milliseconds, so sub-millisecond
 * results are rejected rather than silently dropped.
 */
export function parseTimeoutSeconds(raw: string): {
	timeoutMs?: number;
	error?: string;
} {
	const trimmed = raw.trim();
	if (!trimmed) return {};
	const seconds = Number(trimmed);
	if (!Number.isFinite(seconds) || seconds <= 0) {
		return { error: "Request timeout must be a positive number of seconds." };
	}
	const timeoutMs = Math.round(seconds * 1000);
	if (timeoutMs < 1) {
		return { error: "Request timeout must be at least 1 millisecond." };
	}
	return { timeoutMs };
}

/**
 * The first field in render order that still needs input (empty or
 * whitespace-only). `undefined` means every visible field is pre-filled and
 * the caller should fall back to the first one.
 *
 * Focus must never land on a pre-filled field by accident: typing an API
 * key into a prefilled Base URL appends to it and silently corrupts the
 * saved endpoint.
 */
export function firstFieldNeedingInput<K extends string>(
	visibleFields: readonly K[],
	values: Partial<Record<K, string>>,
): K | undefined {
	return visibleFields.find((field) => !(values[field] ?? "").trim());
}

/** Format the stored millisecond timeout for the input (seconds). */
export function formatTimeoutSeconds(timeoutMs: number | undefined): string {
	if (timeoutMs === undefined) return "";
	return String(timeoutMs / 1000);
}
