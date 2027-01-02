import { createHash } from "node:crypto";
import {
	DEFAULT_LOCAL_INFERENCE_TIMEOUT_MS,
	type EngineDescriptor,
	type EngineTokenCountDescriptor,
	engineInferenceSuffix,
	getEngineDescriptor,
	hasLocalInferenceTokenCounter,
	type LocalInferenceEngine,
	type LocalInferenceSettings,
	localInferenceUrl,
	type RequestInputTokenCount,
	resolveDefaultThinkingBudgetTokens,
	resolveEngineDescriptor,
	resolveLocalInferenceInputTokens,
	resolveLocalInferenceSettings,
	resolveLocalModelLimits,
	resolveReasoningTransportFormat,
} from "@cline/shared";
import { normalizeAnthropicMessagesRequest } from "./local-messages";
import { normalizeOllamaRequest } from "./local-ollama";
import { normalizeOpenAiChatRequest } from "./local-openai";

export interface NativeCountOptions {
	continueAssistantMessage?: boolean;
	engine: LocalInferenceEngine;
	baseUrl: string;
	settings: LocalInferenceSettings;
	timeoutMs?: number;
}

/**
 * Whether the engine's wire format can carry a numeric thinking budget for
 * the resolved transport format. Mirrors the per-builder carrier rules so a
 * synthesized budget never lands on a "select a budget field" error path.
 */
function carriesNumericThinkingBudget(
	descriptor: EngineDescriptor,
	settings: LocalInferenceSettings,
): boolean {
	if (descriptor.apiStyle === "ollama-chat") return false;
	const format = resolveReasoningTransportFormat(
		descriptor,
		settings.reasoningFormat,
	);
	if (descriptor.apiStyle === "anthropic-messages") {
		// The thinking object is native; the disabled and effort formats carry
		// no budget (the builder zeroes it for reasoning-effort).
		return format !== "none" && format !== "reasoning-effort";
	}
	switch (descriptor.thinking.budgetMode) {
		case "anthropic-object":
			return true;
		case "compatible-field":
			return (
				format === "thinking" ||
				(settings.thinkingBudgetField !== undefined &&
					settings.thinkingBudgetField !== "none")
			);
		default: {
			const field = descriptor.thinking.budgetField;
			return field !== undefined && field !== "none";
		}
	}
}

/**
 * Product default for the thinking budget: 65% of the request's effective
 * output allowance (the same derivation the settings forms display and
 * validate against). Applied only when thinking is explicitly enabled, the
 * user has not saved a budget, no reasoning effort competes with it, and the
 * wire format can carry a numeric budget. A synthesis below the engine's
 * minimum budget is skipped so the request keeps its previous budget-less
 * wire shape instead of failing validation.
 */
function applyDefaultThinkingBudget(
	body: Record<string, unknown>,
	settings: LocalInferenceSettings,
	descriptor: EngineDescriptor,
): LocalInferenceSettings {
	if (settings.thinkingBudgetTokens !== undefined || settings.thinking !== true)
		return settings;
	const effort = settings.reasoningEffort;
	if (effort !== undefined && effort !== "none" && effort !== "off")
		return settings;
	if (!carriesNumericThinkingBudget(descriptor, settings)) return settings;
	// Derive from the effective output allowance for this request: the body's
	// own cap when it carries one, otherwise the configured allowance.
	const bodyCap =
		typeof body.max_completion_tokens === "number"
			? (body.max_completion_tokens as number)
			: typeof body.max_tokens === "number"
				? (body.max_tokens as number)
				: undefined;
	const cap = Math.min(
		bodyCap ?? Number.POSITIVE_INFINITY,
		settings.maxOutputTokens ?? Number.POSITIVE_INFINITY,
	);
	const derived = resolveDefaultThinkingBudgetTokens(cap);
	if (derived === undefined || derived <= 0) return settings;
	const min = descriptor.thinking.minBudgetTokens;
	if (min !== undefined && derived < min) return settings;
	return { ...settings, thinkingBudgetTokens: derived };
}

/** A single descriptor-driven dispatcher is used by transport and count requests. */
export function normalizeLocalInferenceRequest(
	body: Record<string, unknown>,
	engine: LocalInferenceEngine,
	settings: LocalInferenceSettings,
	continueAssistantMessage = false,
): Record<string, unknown> {
	settings = resolveLocalInferenceSettings({
		...settings,
		inputTokenCounting: hasLocalInferenceTokenCounter(engine, settings),
	});
	// Validate only normal model limits; compaction settings never gate inference.
	resolveLocalModelLimits(settings);
	const descriptor = resolveEngineDescriptor(engine);
	settings = applyDefaultThinkingBudget(body, settings, descriptor);
	if (
		continueAssistantMessage &&
		!descriptor.capabilities?.assistantContinuation
	)
		throw new Error(
			"Assistant continuation requires an intact final assistant text prefix on native vLLM",
		);
	switch (descriptor.apiStyle) {
		case "anthropic-messages":
			return normalizeAnthropicMessagesRequest(body, descriptor, settings);
		case "ollama-chat":
			return normalizeOllamaRequest(body, descriptor, settings);
		case "openai-chat":
			return normalizeOpenAiChatRequest(
				body,
				descriptor,
				settings,
				continueAssistantMessage,
			);
	}
}

export function nativeCountingEnabled(options: NativeCountOptions): boolean {
	const descriptor = getEngineDescriptor(options.engine);
	if (!descriptor) return false;
	if (descriptor.tokenCount.kind === "none") return false;
	const mode = options.settings.tokenCountMode;
	if (mode === "estimate" || mode === "plugin") return false;
	if (descriptor.tokenCount.kind === "bounded")
		return options.settings.useServerTokenCounter === true;
	if (mode === undefined && options.settings.inputTokenCounting === false)
		return false;
	if (descriptor.tokenCount.kind === "tokenized") return true;
	return false;
}

/** Native controls still apply when a deployment declares no counting API. */
export function createLocalInferenceFetch(
	delegate: typeof fetch,
	options: NativeCountOptions,
): typeof fetch {
	const descriptor = resolveEngineDescriptor(options.engine);
	const inferenceSuffix = engineInferenceSuffix(descriptor);
	return (async (input, init) => {
		const request =
			input instanceof Request
				? new Request(input, init)
				: new Request(String(input), init);
		if (!new URL(request.url).pathname.endsWith(inferenceSuffix))
			return delegate(input, init);
		const body = normalizeLocalInferenceRequest(
			(await request.json()) as Record<string, unknown>,
			options.engine,
			options.settings,
			options.continueAssistantMessage,
		);
		return delegate(new Request(request, { body: JSON.stringify(body) }));
	}) as typeof fetch;
}

function integer(value: unknown, name: string, minimum = 1): number {
	if (!Number.isSafeInteger(value) || (value as number) < minimum)
		throw new Error(`Native counter returned invalid ${name}`);
	return value as number;
}

/**
 * Count endpoints accept only the input-side subset of the inference body;
 * strict gateways reject the rest with HTTP 400 ("Extra inputs are not
 * permitted"). Engines declare their accepted subset via the descriptor
 * (`countBodyFields`); the vLLM tokenize adapter keeps its historical list.
 * Everything else sends the body untouched.
 */
const VLLM_TOKENIZE_COUNT_FIELDS = [
	"model",
	"messages",
	"tools",
	"add_generation_prompt",
	"continue_final_message",
	"add_special_tokens",
	"chat_template",
	"chat_template_kwargs",
	"media_io_kwargs",
	"mm_processor_kwargs",
] as const;

function pickCountFields(
	body: Record<string, unknown>,
	tokenCount: EngineTokenCountDescriptor,
): Record<string, unknown> {
	const fields: readonly string[] | undefined =
		tokenCount.countBodyFields ??
		(tokenCount.adapter === "vllm-tokenize"
			? VLLM_TOKENIZE_COUNT_FIELDS
			: undefined);
	return fields
		? Object.fromEntries(
				Object.entries(body).filter(([key]) => fields.includes(key)),
			)
		: body;
}

type ModelListing = { data?: Record<string, unknown>[] };

/**
 * The model listing behind context-capacity discovery answers repeat
 * verbatim within a session, but every count that falls back to it would
 * otherwise re-fetch on each call: Anthropic's count reply carries no
 * capacity, so the fallback fires every time — and compaction counts run
 * back to back. Successful listings are cached briefly, keyed by the
 * resolved URL and request headers; failures are never cached.
 */
const MODEL_LISTING_CACHE_TTL_MS = 60_000;
const modelListingCache = new Map<
	string,
	{ expiresAt: number; listing: ModelListing }
>();

function modelListingCacheKey(url: string, headers: Headers): string {
	// Some DOM lib versions compiled against by the webview typecheck lack
	// Headers iterator methods; forEach exists on every Headers typing.
	const entries: [string, string][] = [];
	headers.forEach((value, name) => {
		entries.push([name, value]);
	});
	entries.sort(([a], [b]) => a.localeCompare(b));
	return `${url}\u0000${JSON.stringify(entries)}`;
}

/** Exposed for tests: drop cached model listings between cases. */
export function clearModelListingCache(): void {
	modelListingCache.clear();
}

async function readModelListing(
	fetcher: typeof fetch,
	url: string,
	headers: Headers,
	signal: AbortSignal,
): Promise<ModelListing> {
	const cacheKey = modelListingCacheKey(url, headers);
	const cached = modelListingCache.get(cacheKey);
	if (cached && cached.expiresAt > Date.now()) return cached.listing;
	const catalog = await fetcher(url, { headers, signal });
	if (!catalog.ok)
		throw Object.assign(
			new Error("Cannot verify native model context capacity"),
			{
				status: catalog.status,
			},
		);
	const catalogText = await catalog.text();
	signal.throwIfAborted();
	if (catalogText.length > 8 * 1024 * 1024)
		throw new Error("Model catalog is too large");
	const listing = JSON.parse(catalogText) as ModelListing;
	modelListingCache.set(cacheKey, {
		expiresAt: Date.now() + MODEL_LISTING_CACHE_TTL_MS,
		listing,
	});
	return listing;
}

export async function countLocalInferenceRequest(
	fetcher: typeof fetch,
	body: Record<string, unknown>,
	headers: Headers,
	signal: AbortSignal,
	options: NativeCountOptions,
): Promise<RequestInputTokenCount> {
	signal = AbortSignal.any([
		signal,
		AbortSignal.timeout(
			options.timeoutMs ?? DEFAULT_LOCAL_INFERENCE_TIMEOUT_MS,
		),
	]);
	signal.throwIfAborted();
	const descriptor = resolveEngineDescriptor(options.engine);
	const tokenCount = descriptor.tokenCount;
	if (!tokenCount.route || !tokenCount.responseField)
		throw new Error(
			`Declared ${descriptor.engine} input counter has no declared route`,
		);
	const settings = resolveLocalInferenceSettings(options.settings);
	resolveLocalModelLimits(settings);
	const countBody = pickCountFields(body, tokenCount);
	if (tokenCount.adapter === "vllm-tokenize")
		countBody.messages = (body.messages as Record<string, unknown>[]).map(
			(message) => {
				const { reasoning_content, ...rest } = message;
				return reasoning_content !== undefined && rest.reasoning === undefined
					? { ...rest, reasoning: reasoning_content }
					: message;
			},
		);
	const response = await fetcher(
		localInferenceUrl(options.baseUrl, tokenCount.route),
		{
			method: "POST",
			headers,
			body: JSON.stringify(countBody),
			signal,
		},
	);
	if (!response.ok) {
		let detail = await response.text().catch(() => "");
		try {
			const error = JSON.parse(detail) as {
				error?: string | { message?: unknown };
				message?: unknown;
				detail?: unknown;
			};
			const message =
				typeof error.error === "string"
					? error.error
					: (error.error?.message ?? error.message ?? error.detail);
			if (typeof message === "string") detail = message;
		} catch {
			// Proxies and older servers can return plain-text errors.
		}
		detail = detail.trim().slice(0, 1500);
		throw Object.assign(
			new Error(
				`Declared ${descriptor.engine} input counter failed (HTTP ${response.status}); request was not sent${detail ? `: ${detail}` : ""}`,
			),
			{ status: response.status },
		);
	}
	const text = await response.text();
	signal.throwIfAborted();
	if (text.length > 16 * 1024 * 1024)
		throw new Error("Native counter response is too large");
	const raw = JSON.parse(text) as Record<string, unknown>;
	const inputTokens = integer(raw[tokenCount.responseField], "input tokens", 0);
	if (
		tokenCount.adapter === "vllm-tokenize" &&
		(!Array.isArray(raw.tokens) ||
			raw.tokens.length !== inputTokens ||
			raw.tokens.some((t) => !Number.isSafeInteger(t) || t < 0))
	)
		throw new Error("Native counter returned invalid token IDs");
	let liveContext =
		(tokenCount.contextSource === "settings"
			? settings.contextWindow
			: undefined) ??
		raw.max_model_len ??
		raw.context_window ??
		raw.contextWindow;
	let serverInputLimit: number | undefined;
	if (tokenCount.contextSource === "models" && liveContext === undefined) {
		const listing = await readModelListing(
			fetcher,
			localInferenceUrl(
				options.baseUrl,
				descriptor.discovery?.modelsPath ?? "/v1/models",
			),
			headers,
			signal,
		);
		const model = listing.data?.find((m) => m.id === body.model);
		if (descriptor.apiStyle === "anthropic-messages") {
			// Anthropic's own model list reports the model size as
			// max_input_tokens; accept it as the context capacity fallback
			// (the configured contextWindow still caps it below).
			liveContext = model?.max_model_len ?? model?.max_input_tokens;
			if (model?.max_prompt_tokens != null)
				serverInputLimit = integer(model.max_prompt_tokens, "prompt capacity");
		}
		const meta = model?.meta as Record<string, unknown> | undefined;
		const args = (model?.status as { args?: string[] })?.args ?? [];
		const arg = (key: string) =>
			args.includes(key) ? Number(args[args.indexOf(key) + 1]) : undefined;
		// Catalog context may be a per-model total; reject ambiguous parallel slots.
		if (arg("--parallel") !== undefined && arg("--parallel") !== 1)
			throw new Error("Cannot verify single-slot native context capacity");
		liveContext ??= meta?.n_ctx ?? model?.context_window ?? arg("--ctx-size");
		const slot = arg("--kv-unified-per-slot");
		if (slot && typeof liveContext === "number")
			liveContext = Math.min(slot, liveContext);
	}
	const contextWindow = Math.min(
		integer(liveContext, "context capacity"),
		settings.contextWindow ?? Infinity,
	);
	const maxOutputTokens = integer(body.max_tokens, "output allowance");
	const serverBoundaryTokens = 1;
	const maxInputTokens = integer(
		resolveLocalInferenceInputTokens({
			contextWindow,
			maxOutputTokens,
			nativeCounting: true,
			maxInputTokens: serverInputLimit,
		}),
		"input allowance",
	);
	const digest = (value: unknown) =>
		createHash("sha256").update(JSON.stringify(value)).digest("hex");
	return {
		inputTokens,
		source: tokenCount.kind === "bounded" ? "bounded" : "tokenized",
		fingerprint: digest(countBody),
		budgetRevision: digest({
			engine: descriptor.engine,
			model: body.model,
			contextWindow,
			maxOutputTokens,
			maxInputTokens,
			revision: raw.budget_revision ?? raw.model_revision,
			settings,
		}),
		contextWindow,
		maxInputTokens,
		maxOutputTokens,
		compactionBufferTokens:
			settings.compaction?.bufferTokens ?? tokenCount.bufferTokens,
		serverBoundaryTokens,
	};
}
