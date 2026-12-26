export const COMPACTION_FAILURE_FALLBACK_MESSAGE =
	"Couldn't compact the conversation. Please try again.";

export type CompactionFailureClass =
	| "nothing_to_compact"
	| "cancelled"
	| "provider_transient"
	| "provider_auth"
	| "context_overflow"
	| "invalid_summary"
	| "config_invalid"
	| "internal";

export interface CompactionFailureInfo {
	failureClass: CompactionFailureClass;
	/** Short, user-facing actionable message (no raw transcript or response body). */
	message: string;
	/** Sanitized diagnostic detail for the expandable details line. */
	detail?: string;
	httpStatus?: number;
	retryable: boolean;
}

export interface CompactionFailureOptions {
	/** Number of attempts already made (used for the transient wording). */
	attempts?: number;
	/** Override the log pointer shown with failures. */
	logHint?: string;
}

const REDACTIONS: Array<[RegExp, string]> = [
	[/\/home\/[^/\s]+/g, "~"],
	[/\/Users\/[^/\s]+/g, "~"],
	[
		/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|bearer|token|secret|password)\s*[:=]?\s*)[^\s,;"']+/gi,
		"$1[redacted]",
	],
	[/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, "[redacted]"],
];

export function redactCompactionDetail(value: string): string {
	let out = value;
	for (const [pattern, replacement] of REDACTIONS) {
		out = out.replace(pattern, replacement);
	}
	return out.replace(/\s+/g, " ").trim().slice(0, 280);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object"
		? (value as Record<string, unknown>)
		: undefined;
}

function readStatus(value: unknown): number | undefined {
	const record = asRecord(value);
	if (!record) return undefined;
	const candidates = [
		record.status,
		record.statusCode,
		asRecord(record.response)?.status,
		asRecord(record.cause)?.status,
	];
	for (const candidate of candidates) {
		const status = typeof candidate === "number" ? candidate : undefined;
		if (status !== undefined && Number.isFinite(status)) return status;
	}
	return undefined;
}

function findErrorChain(error: unknown): {
	name: string;
	message: string;
	status?: number;
} {
	let current: unknown = error;
	let name = "";
	let message = "";
	let status: number | undefined;
	const seen = new Set<unknown>();
	for (let depth = 0; depth < 4 && current && !seen.has(current); depth += 1) {
		seen.add(current);
		if (current instanceof Error) {
			if (!name) name = current.name;
			if (!message) message = current.message;
			status ??= readStatus(current);
			current = current.cause;
		} else {
			const record = asRecord(current);
			if (!record) {
				if (!message) message = String(current);
				break;
			}
			if (!name && typeof record.name === "string") name = record.name;
			if (!message && typeof record.message === "string")
				message = record.message;
			status ??= readStatus(record);
			current = record.cause ?? record.error;
		}
	}
	return { name, message, status };
}

/**
 * Classify a compaction failure so hosts can show an actionable message
 * instead of a dead-end error. Kept in core so VS Code and the CLI agree.
 */
export function classifyCompactionError(
	error: unknown,
	options: CompactionFailureOptions = {},
): CompactionFailureInfo {
	const { name, message, status } = findErrorChain(error);
	const detail = message ? redactCompactionDetail(message) : undefined;
	const text = `${name} ${message}`;
	const logHint = options.logHint;

	const withHint = (base: string) => (logHint ? `${base} ${logHint}` : base);

	if (/AbortError|AgentRuntimeAbortError|cancelled|aborted/i.test(text)) {
		return {
			failureClass: "cancelled",
			message: "Compaction cancelled.",
			detail,
			retryable: false,
		};
	}

	if (
		status === 401 ||
		status === 403 ||
		/unauthori[sz]ed|forbidden|authentication.*(reject|fail)|invalid api key/i.test(
			text,
		)
	) {
		return {
			failureClass: "provider_auth",
			message: withHint(
				"Compaction failed: authentication was rejected. Check the endpoint API key.",
			),
			detail,
			httpStatus: status,
			retryable: false,
		};
	}

	if (
		status === 400 ||
		status === 413 ||
		/context (length|window)|too many tokens|maximum context|prompt is too long|exceeds? .*context/i.test(
			text,
		)
	) {
		return {
			failureClass: "context_overflow",
			message: withHint(
				"Compaction failed: the conversation is too large for this model's context window. Shorten the conversation or use a model with a larger context.",
			),
			detail,
			httpStatus: status,
			retryable: false,
		};
	}

	if (
		status === 408 ||
		status === 429 ||
		(status !== undefined && status >= 500 && status <= 599) ||
		/rate limit|timed out|timeout|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|fetch failed|socket hang up|service unavailable|overloaded|temporarily unavailable/i.test(
			text,
		)
	) {
		const attempts = options.attempts ?? 1;
		const tried = attempts > 1 ? " Tried twice." : "";
		return {
			failureClass: "provider_transient",
			message: withHint(
				`Compaction failed: the model endpoint did not respond.${tried} Check that the server is running and retry.`,
			),
			detail,
			httpStatus: status,
			retryable: true,
		};
	}

	if (
		/empty summary|invalid summary|summary .*(empty|missing|invalid|not usable|unusable)|did not return .*usable summary|no usable summary|summary format/i.test(
			text,
		)
	) {
		return {
			failureClass: "invalid_summary",
			message: withHint(
				"Compaction failed: the model did not return a usable summary. Try again from Compaction settings.",
			),
			detail,
			retryable: true,
		};
	}

	if (
		/must be|invalid .*(budget|token|target|buffer|setting)|bufferTokens|targetTokens|summaryTokens|maxTargetTokens|require(s)? (a )?(maximum context|context window)|missing local context|model configuration/i.test(
			text,
		)
	) {
		return {
			failureClass: "config_invalid",
			message: withHint(
				`Compaction failed: ${detail ?? "the compaction settings are invalid."}`,
			),
			detail,
			httpStatus: status,
			retryable: false,
		};
	}

	return {
		failureClass: "internal",
		message: withHint(COMPACTION_FAILURE_FALLBACK_MESSAGE),
		detail,
		httpStatus: status,
		retryable: false,
	};
}

export function isTransientCompactionFailure(
	failure: CompactionFailureInfo,
): boolean {
	return failure.retryable;
}

/**
 * A transcript worth compacting has more than the current user/assistant
 * exchange. A single prompt and reply (or an empty transcript) has nothing
 * reducible, so manual compaction is a neutral no-op instead of a model call.
 */
export function hasReducibleCompactionHistory(
	messages: ReadonlyArray<{
		role?: string;
		content?: unknown;
		metadata?: { displayOnly?: boolean };
	}>,
): boolean {
	return (
		messages.filter((message) => message.metadata?.displayOnly !== true)
			.length >= 3
	);
}

export function resolveCompactionLogHint(
	logHint: string | undefined,
): string | undefined {
	return logHint;
}
