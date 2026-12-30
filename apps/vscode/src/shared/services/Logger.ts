/**
 * Simple Logger utility for the extension's backend code.
 */
// Sinks may be async; the resolved value is ignored, but the sink's return
// type must still be typeable — e.g. the gRPC debugLog bridge resolves its
// `Empty` message.
type LogSink = (msg: string) => void | PromiseLike<unknown>

export class Logger {
	// Production bundles replace `process.env.IS_DEV` with "false" at build time.
	// Read lazily so tests can toggle it.
	private static get isVerbose(): boolean {
		return process.env.IS_DEV === "true"
	}

	private static subscribers: Set<LogSink> = new Set()

	private static output(msg: string): void {
		for (const subscriber of Logger.subscribers) {
			try {
				const result = subscriber(msg)
				if (result) {
					// A failed sink must not feed another message into that same sink.
					Promise.resolve(result).catch(() => {})
				}
			} catch {
				// ignore errors from subscribers
			}
		}
	}

	/**
	 * Register a callback to receive log output messages.
	 */
	static subscribe(outputFn: LogSink) {
		Logger.subscribers.add(outputFn)
	}

	static unsubscribe(outputFn: LogSink) {
		Logger.subscribers.delete(outputFn)
	}

	/** Detach output sinks before extension shutdown disposes their channels. */
	static clearSubscribers(): void {
		Logger.subscribers.clear()
	}

	static error(message: string, ...args: any[]) {
		Logger.#output("ERROR", message, undefined, args)
	}

	static warn(message: string, ...args: any[]) {
		Logger.#output("WARN", message, undefined, args)
	}

	static log(message: string, ...args: any[]) {
		Logger.#output("LOG", message, undefined, args)
	}

	static debug(message: string, ...args: any[]) {
		Logger.#output("DEBUG", message, undefined, args)
	}

	static info(message: string, ...args: any[]) {
		Logger.#output("INFO", message, undefined, args)
	}

	static trace(message: string, ...args: any[]) {
		Logger.#output("TRACE", message, undefined, args)
	}

	static #output(level: string, message: string, error: Error | undefined, args: any[]) {
		try {
			let fullMessage = message
			const formatted = Logger.#formatArgs(args)
			if (formatted) {
				fullMessage += ` ${formatted}`
			}
			const errorSuffix = error?.message ? ` ${error.message}` : ""
			const ts = new Date().toISOString()
			Logger.output(`${ts} ${level} ${fullMessage}${errorSuffix}`.trimEnd())
		} catch {
			// do nothing if Logger fails
		}
	}

	/**
	 * Formats the extra arguments of a log call.
	 *
	 * Verbose (development) builds serialize everything. Production builds are
	 * deliberately narrow because these lines end up in the output channel and
	 * in bug reports that users paste publicly: only error messages (never
	 * stacks, and never other properties of an error), numbers, booleans and a
	 * fixed set of diagnostic values are kept. Arbitrary strings, objects and
	 * everything else are dropped, since they routinely carry URLs with OAuth
	 * codes, file or terminal contents, and settings. Error messages get the
	 * same trust as the log message itself: code that builds an error message
	 * must not put secrets in it.
	 */
	static #formatArgs(args: unknown[]): string {
		const parts: string[] = []
		for (const arg of args) {
			const part = Logger.isVerbose ? Logger.#formatVerbose(arg) : Logger.#formatSafe(arg)
			if (part) {
				parts.push(part)
			}
		}
		return parts.join(" ")
	}

	static #formatVerbose(arg: unknown): string | undefined {
		if (arg instanceof Error) {
			return arg.stack || `${arg.name}: ${arg.message}`
		}
		try {
			return JSON.stringify(arg)
		} catch {
			return String(arg)
		}
	}

	static #formatSafe(arg: unknown): string | undefined {
		if (typeof arg === "number" || typeof arg === "boolean") {
			return String(arg)
		}
		if (arg instanceof Error) {
			return Logger.#describeError(arg)
		}
		if (arg && typeof arg === "object" && !Array.isArray(arg)) {
			// Error-like objects (e.g. gRPC service errors) and metadata bags of the
			// form `{ ...context, error }`, as SDK loggers pass them.
			const record = arg as { message?: unknown; error?: unknown }
			if (typeof record.message === "string") {
				return record.message
			}
			if (record.error instanceof Error) {
				return Logger.#describeError(record.error)
			}
			// Structured diagnostics (token counts, budgets, compaction
			// measurements) ride in metadata bags. Keep their numbers and
			// booleans, plus enum-like strings only under allowlisted diagnostic
			// keys, so production logs stay debuggable without widening what
			// arbitrary strings can leak.
			return Logger.#formatSafeMetadata(arg as Record<string, unknown>)
		}
		return undefined
	}

	static #formatSafeMetadata(record: Record<string, unknown>): string | undefined {
		const parts: string[] = []
		for (const [key, value] of Object.entries(record)) {
			if (parts.length >= MAX_SAFE_METADATA_FIELDS) break
			if (typeof value === "number" && Number.isFinite(value)) {
				parts.push(`${key}=${value}`)
			} else if (typeof value === "boolean") {
				parts.push(`${key}=${value}`)
			} else if (typeof value === "string") {
				if (SAFE_DIAGNOSTIC_STRING_KEYS.has(key) && SAFE_DIAGNOSTIC_TOKEN_PATTERN.test(value)) {
					parts.push(`${key}=${value}`)
				} else if (PERCENTAGE_PATTERN.test(value)) {
					parts.push(`${key}=${value}`)
				}
			}
		}
		return parts.length > 0 ? parts.join(" ") : undefined
	}

	static #describeError(error: Error): string {
		const seen = new Set<unknown>()
		const describe = (err: unknown, depth: number): string => {
			if (!(err instanceof Error)) {
				return ""
			}
			seen.add(err)
			// JSON.parse errors quote the input being parsed, which is often a
			// settings file or an API response carrying credentials.
			let text = err instanceof SyntaxError ? err.name : `${err.name}: ${err.message}`
			const cause = err.cause
			if (cause instanceof Error && !seen.has(cause) && depth < MAX_CAUSE_DEPTH) {
				text += ` (cause: ${describe(cause, depth + 1)})`
			}
			return text
		}
		return describe(error, 0)
	}
}

const MAX_CAUSE_DEPTH = 3

/** Cap on structured fields rendered from one metadata bag in production logs. */
const MAX_SAFE_METADATA_FIELDS = 24

/**
 * Metadata keys whose string values are SDK-authored diagnostic enums
 * (compaction modes, rejection reasons, strategies, severity levels). Values
 * must still match SAFE_DIAGNOSTIC_TOKEN_PATTERN to be rendered.
 */
const SAFE_DIAGNOSTIC_STRING_KEYS = new Set(["failureClass", "mode", "reason", "severity", "status", "strategy", "trigger"])

/** Bare enum-like tokens: no whitespace, quotes, slashes or URL characters. */
const SAFE_DIAGNOSTIC_TOKEN_PATTERN = /^[A-Za-z0-9_.%+-]{1,64}$/

/** Percentage-formatted values such as utilization readings ("40.5%"). */
const PERCENTAGE_PATTERN = /^\d+(?:\.\d+)?%$/
