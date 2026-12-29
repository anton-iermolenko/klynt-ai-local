import { createHash } from "node:crypto";
import {
	type BasicLogger,
	type LocalInferenceEngine,
	type LocalInferenceSettings,
	localInferenceUrl,
	recordTokenCountProbe,
	resolveEngineDescriptor,
	resolveLocalInferenceSettings,
	TOKEN_COUNT_PROBE_RETRY_LIMIT,
	TOKEN_COUNT_PROBE_TIMEOUT_MS,
	type TokenCountProbeResult,
} from "@cline/shared";
import {
	countLocalInferenceRequest,
	normalizeLocalInferenceRequest,
} from "./local-inference";

export interface ProbeLocalInferenceTokenCountingOptions {
	engine: LocalInferenceEngine | string;
	baseUrl: string;
	modelId: string;
	settings: LocalInferenceSettings;
	apiKey?: string;
	headers?: Readonly<Record<string, string>>;
	fetcher?: typeof fetch;
	signal?: AbortSignal;
	timeoutMs?: number;
	logger?: Pick<BasicLogger, "log">;
}

function classifyFailure(
	error: unknown,
	signal: AbortSignal | undefined,
): {
	status: TokenCountProbeResult["status"];
	httpStatus?: number;
	message: string;
} {
	const message = error instanceof Error ? error.message : String(error);
	const http = /HTTP (\d{3})/.exec(message);
	if (http) {
		const status = Number(http[1]);
		const lower = message.toLowerCase();
		if (status === 401 || status === 403)
			return { status: "auth_error", httpStatus: status, message };
		if (
			status === 404 ||
			status === 405 ||
			status === 501 ||
			(status === 400 &&
				/(route|endpoint|unsupported|not supported|not found|unknown path|invalid path)/.test(
					lower,
				))
		)
			return { status: "not_supported", httpStatus: status, message };
		if (status >= 500)
			return { status: "unreachable", httpStatus: status, message };
		return { status: "not_supported", httpStatus: status, message };
	}
	if (
		/Native counter returned|Native counter response|Invalid|JSON/.test(
			message,
		) &&
		!signal?.aborted
	)
		return { status: "invalid_response", message };
	return { status: "unreachable", message };
}

/**
 * Cheap count-only request used by settings surfaces. It never submits a
 * generation request, never loads a model, and never blocks the caller past
 * the bounded timeout.
 */
export async function probeLocalInferenceTokenCounting(
	options: ProbeLocalInferenceTokenCountingOptions,
): Promise<TokenCountProbeResult> {
	const startedAt = Date.now();
	const descriptor = resolveEngineDescriptor(options.engine);
	const revision = `${descriptor.engine}:${descriptor.tokenCount.kind}:${descriptor.tokenCount.route ?? "none"}:${descriptor.tokenCount.responseField ?? "none"}`;
	const base: Pick<
		TokenCountProbeResult,
		"providerId" | "engine" | "modelId" | "descriptorRevision"
	> = {
		providerId: String(options.engine),
		engine: descriptor.engine,
		modelId: options.modelId,
		descriptorRevision: revision,
	};
	const finish = (result: TokenCountProbeResult) => {
		options.logger?.log("token_counting_probe", {
			provider: result.providerId,
			engine: result.engine,
			route: result.route,
			status: result.status,
			httpStatus: result.httpStatus,
			elapsedMs: result.elapsedMs,
			modelId: result.modelId,
			descriptorRevision: result.descriptorRevision,
		});
		return result;
	};
	if (descriptor.tokenCount.kind === "none" || !descriptor.tokenCount.route) {
		return finish({
			...base,
			status: "not_supported",
			elapsedMs: Date.now() - startedAt,
		});
	}
	if (
		descriptor.tokenCount.kind === "bounded" &&
		options.settings.useServerTokenCounter !== true
	) {
		return finish({
			...base,
			status: "not_supported",
			route: descriptor.tokenCount.route,
			elapsedMs: Date.now() - startedAt,
		});
	}
	const timeoutMs = Math.max(
		1,
		Math.min(
			options.timeoutMs ?? TOKEN_COUNT_PROBE_TIMEOUT_MS,
			TOKEN_COUNT_PROBE_TIMEOUT_MS,
		),
	);
	const fetcher = options.fetcher ?? fetch;
	const headers = new Headers(options.headers ?? {});
	if (options.apiKey) {
		headers.set("authorization", `Bearer ${options.apiKey}`);
		if (descriptor.apiStyle === "anthropic-messages") {
			headers.set("x-api-key", options.apiKey);
			if (!headers.has("anthropic-version"))
				headers.set("anthropic-version", "2023-06-01");
		}
	}
	const resolvedSettings = resolveLocalInferenceSettings(options.settings);
	const probeSettings: LocalInferenceSettings = {
		...resolvedSettings,
		contextWindow:
			resolvedSettings.contextWindow && resolvedSettings.contextWindow > 1
				? resolvedSettings.contextWindow
				: 4_096,
		maxOutputTokens: 1,
		thinking: false,
		reasoningEffort: "none",
		thinkingBudgetTokens: 0,
	};
	const body = normalizeLocalInferenceRequest(
		{
			model: options.modelId,
			messages: [{ role: "user", content: "ping" }],
			max_tokens: 1,
			stream: false,
		},
		descriptor.engine,
		probeSettings,
	);
	const authFingerprint = createHash("sha256")
		.update(options.apiKey ?? "")
		.digest("hex")
		.slice(0, 16);
	const deadline = startedAt + timeoutMs;
	let attempt = 0;
	let last: {
		status: TokenCountProbeResult["status"];
		httpStatus?: number;
		message: string;
	} = {
		status: "unreachable",
		message: "Probe did not run",
	};
	while (attempt <= TOKEN_COUNT_PROBE_RETRY_LIMIT) {
		attempt += 1;
		const remaining = deadline - Date.now();
		if (remaining <= 1) break;
		try {
			const signal = options.signal
				? AbortSignal.any([options.signal, AbortSignal.timeout(remaining)])
				: AbortSignal.timeout(remaining);
			await countLocalInferenceRequest(fetcher, body, headers, signal, {
				engine: descriptor.engine,
				baseUrl: options.baseUrl,
				settings: probeSettings,
				timeoutMs: remaining,
			});
			const result: TokenCountProbeResult = {
				...base,
				status: "present",
				source:
					descriptor.tokenCount.kind === "bounded" ? "bounded" : "tokenized",
				route: descriptor.tokenCount.route,
				httpStatus: 200,
				elapsedMs: Date.now() - startedAt,
			};
			recordTokenCountProbe(
				{
					providerId: result.providerId,
					baseUrl: options.baseUrl,
					modelId: result.modelId,
					authFingerprint,
				},
				result,
			);
			return finish(result);
		} catch (error) {
			if (options.signal?.aborted) throw error;
			last = classifyFailure(error, options.signal);
			const retryable =
				last.status === "unreachable" &&
				(last.httpStatus === undefined || last.httpStatus >= 500);
			if (!retryable || attempt > TOKEN_COUNT_PROBE_RETRY_LIMIT) break;
			if (deadline - Date.now() <= 100) break;
		}
	}
	const result: TokenCountProbeResult = {
		...base,
		status: last.status,
		route: descriptor.tokenCount.route,
		httpStatus: last.httpStatus,
		error: last.message.slice(0, 300),
		elapsedMs: Date.now() - startedAt,
	};
	recordTokenCountProbe(
		{
			providerId: result.providerId,
			baseUrl: options.baseUrl,
			modelId: result.modelId,
			authFingerprint,
		},
		result,
	);
	return finish(result);
}

/** Human-readable route path for settings labels. */
export function describeTokenCountingProbeRoute(
	engine: LocalInferenceEngine | string,
): string | undefined {
	const descriptor = resolveEngineDescriptor(engine);
	return descriptor.tokenCount.route
		? localInferenceUrl("http://localhost", descriptor.tokenCount.route)
		: undefined;
}
