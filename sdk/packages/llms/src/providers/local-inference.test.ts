import {
	applyCompactionSummaryProjection,
	type GatewayStreamRequest,
	type LocalInferenceSettings,
} from "@cline/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGatewayApiHandler } from "./compat";
import { createGateway } from "./gateway";
import { createInputTokenCountFetch } from "./input-token-count";
import {
	clearModelListingCache,
	countLocalInferenceRequest,
	normalizeLocalInferenceRequest,
} from "./local-inference";

const settings = {
	compaction: { bufferTokens: 0 },
	contextWindow: 100,
	maxOutputTokens: 20,
	thinkingBudgetTokens: 5,
	thinking: true,
	topK: 20,
};
const body = {
	model: "fixture",
	messages: [
		{
			role: "user",
			content: [
				{
					type: "image_url",
					image_url: { url: "data:image/png;base64,Zml4dHVyZQ==" },
				},
				{ type: "text", text: "hi" },
			],
		},
	],
	tools: [
		{
			type: "function",
			function: { name: "fixture", parameters: { type: "object" } },
		},
	],
	max_tokens: 20,
};
const signal = () => new AbortController().signal;
const options = {
	engine: "vllm" as const,
	baseUrl: "http://server/mount/v1",
	settings,
};
const response = (value: unknown) =>
	new Response(JSON.stringify(value), {
		headers: { "Content-Type": "application/json" },
	});
const nativeCount = (count = 40) => ({
	count,
	tokens: Array(count).fill(1),
	max_model_len: 100,
});

describe("native local inference", () => {
	beforeEach(() => {
		clearModelListingCache();
	});

	it("normalizes native fields without changing messages, tools or image bytes", () => {
		const result = normalizeLocalInferenceRequest(
			{ ...body, reasoning_effort: "xhigh" },
			"vllm",
			settings,
		);
		expect(result.messages).toEqual(body.messages);
		expect(result.tools).toEqual(body.tools);
		expect(result).toMatchObject({
			top_k: 20,
			thinking_token_budget: 5,
			chat_template_kwargs: {
				enable_thinking: true,
				reasoning_effort: "xhigh",
			},
		});
		const llama = normalizeLocalInferenceRequest(body, "llama.cpp", {
			...settings,
			repeatPenalty: 1.1,
		});
		expect(llama).toMatchObject({
			reasoning_budget_tokens: 5,
			repeat_penalty: 1.1,
		});
		expect(llama).not.toHaveProperty("thinking_token_budget");
	});
	it.each([
		"vllm",
		"llama.cpp",
	] as const)("omits unsupported reasoning controls on %s without changing stored settings", (engine) => {
		const stored = {
			...settings,
			supportsReasoning: false,
			reasoningEffort: "high",
			thinkingBudgetTokens: 25,
		};
		const original = JSON.stringify(stored);
		const serialized = {
			...body,
			reasoning_effort: "high",
			thinking_token_budget: 25,
			reasoning_budget_tokens: 25,
			chat_template_kwargs: {
				enable_thinking: true,
				reasoning_effort: "high",
				custom_option: "keep",
			},
		};
		const normalized = normalizeLocalInferenceRequest(
			serialized,
			engine,
			stored,
		);
		expect(normalized).not.toHaveProperty("reasoning_effort");
		expect(normalized).not.toHaveProperty("thinking_token_budget");
		expect(normalized).not.toHaveProperty("reasoning_budget_tokens");
		expect(normalized.chat_template_kwargs).toEqual({ custom_option: "keep" });
		expect(JSON.stringify(stored)).toBe(original);
		expect(serialized.chat_template_kwargs.enable_thinking).toBe(true);
		expect(normalized.messages).toBe(body.messages);
		expect(normalized.tools).toBe(body.tools);
	});
	it("uses native multimodal tokenization and preserves proxy mount paths and auth", async () => {
		const fetcher = vi.fn(async (url, init) => {
			expect(String(url)).toBe("http://server/mount/tokenize");
			expect(new Headers(init?.headers).get("Authorization")).toBe(
				"Bearer fixture",
			);
			const request = JSON.parse(String(init?.body));
			expect(request.messages).toEqual(body.messages);
			expect(request.tools).toEqual(body.tools);
			expect(request).not.toHaveProperty("max_tokens");
			return response(nativeCount());
		}) as unknown as typeof fetch;
		const count = await countLocalInferenceRequest(
			fetcher,
			normalizeLocalInferenceRequest(body, "vllm", settings),
			new Headers({ Authorization: "Bearer fixture" }),
			signal(),
			options,
		);
		expect(count).toMatchObject({
			inputTokens: 40,
			contextWindow: 100,
			maxInputTokens: 79,
			maxOutputTokens: 20,
			source: "tokenized",
		});
	});

	it("counts Anthropic prompts with only the fields count_tokens accepts and reads capacity from max_input_tokens", async () => {
		const anthropicOptions = {
			engine: "anthropic-compatible" as const,
			baseUrl: "http://server/mount/v1",
			settings: { ...settings, contextWindow: 200 },
		};
		let countBody: Record<string, unknown> | undefined;
		const fetcher = vi.fn(async (url, init) => {
			if (String(url).endsWith("/v1/models")) {
				// Anthropic's own model list reports the model size only
				// as max_input_tokens.
				return response({
					data: [{ id: "claude-sonnet-5-6", max_input_tokens: 200 }],
				});
			}
			countBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
			return response({ input_tokens: 12 });
		}) as unknown as typeof fetch;
		const count = await countLocalInferenceRequest(
			fetcher,
			{
				model: "claude-sonnet-5-6",
				messages: [{ role: "user", content: "hi" }],
				system: "sys",
				tools: [{ name: "fixture", input_schema: { type: "object" } }],
				max_tokens: 20,
				temperature: 0.5,
				stream: true,
				metadata: { user: "fixture" },
			},
			new Headers(),
			signal(),
			anthropicOptions,
		);
		// Strict gateways reject inference-only fields on count_tokens
		// ("max_tokens: Extra inputs are not permitted"), so the counter
		// sends only the input-side subset.
		expect(countBody).toEqual({
			model: "claude-sonnet-5-6",
			messages: [{ role: "user", content: "hi" }],
			system: "sys",
			tools: [{ name: "fixture", input_schema: { type: "object" } }],
		});
		expect(count).toMatchObject({
			inputTokens: 12,
			// max_input_tokens is the capacity fallback; the configured
			// contextWindow still caps it. The output allowance comes from
			// the original body, not the filtered count body.
			contextWindow: 200,
			maxInputTokens: 179,
			maxOutputTokens: 20,
			source: "tokenized",
		});
	});

	it("reuses the model listing across repeated counts within the cache window", async () => {
		const anthropicOptions = {
			engine: "anthropic-compatible" as const,
			baseUrl: "http://server/cache-reuse/v1",
			settings: { ...settings, contextWindow: 200 },
		};
		let countFetches = 0;
		let modelFetches = 0;
		const fetcher = vi.fn(async (url) => {
			if (String(url).endsWith("/v1/models")) {
				modelFetches += 1;
				return response({
					data: [{ id: "claude-sonnet-5-6", max_input_tokens: 200 }],
				});
			}
			countFetches += 1;
			return response({ input_tokens: 12 });
		}) as unknown as typeof fetch;
		const countBody = {
			model: "claude-sonnet-5-6",
			messages: [{ role: "user", content: "hi" }],
			max_tokens: 20,
		};
		for (let i = 0; i < 4; i++) {
			await countLocalInferenceRequest(
				fetcher,
				countBody,
				new Headers(),
				signal(),
				anthropicOptions,
			);
		}
		// Each count still posts its count request, but the capacity
		// listing — which Anthropic's count reply never carries — is
		// fetched once and reused instead of on every call.
		expect(countFetches).toBe(4);
		expect(modelFetches).toBe(1);
	});

	it("refreshes the model listing after the cache window elapses", async () => {
		const anthropicOptions = {
			engine: "anthropic-compatible" as const,
			baseUrl: "http://server/cache-window/v1",
			settings: { ...settings, contextWindow: 200 },
		};
		let modelFetches = 0;
		const fetcher = vi.fn(async (url) => {
			if (String(url).endsWith("/v1/models")) {
				modelFetches += 1;
				return response({
					data: [{ id: "claude-sonnet-5-6", max_input_tokens: 200 }],
				});
			}
			return response({ input_tokens: 12 });
		}) as unknown as typeof fetch;
		const countBody = {
			model: "claude-sonnet-5-6",
			messages: [{ role: "user", content: "hi" }],
			max_tokens: 20,
		};
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
			await countLocalInferenceRequest(
				fetcher,
				countBody,
				new Headers(),
				signal(),
				anthropicOptions,
			);
			expect(modelFetches).toBe(1);
			// Still fresh inside the window: no second listing fetch.
			vi.setSystemTime(new Date("2026-01-01T00:00:30Z"));
			await countLocalInferenceRequest(
				fetcher,
				countBody,
				new Headers(),
				signal(),
				anthropicOptions,
			);
			expect(modelFetches).toBe(1);
			// Past the window the listing is fetched again.
			vi.setSystemTime(new Date("2026-01-01T00:01:01Z"));
			await countLocalInferenceRequest(
				fetcher,
				countBody,
				new Headers(),
				signal(),
				anthropicOptions,
			);
			expect(modelFetches).toBe(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("retries the model listing when the previous fetch failed", async () => {
		const anthropicOptions = {
			engine: "anthropic-compatible" as const,
			baseUrl: "http://server/cache-failure/v1",
			settings: { ...settings, contextWindow: 200 },
		};
		let modelFetches = 0;
		let catalogFails = true;
		const fetcher = vi.fn(async (url) => {
			if (String(url).endsWith("/v1/models")) {
				modelFetches += 1;
				if (catalogFails)
					return new Response(JSON.stringify({ error: "nope" }), {
						status: 500,
						headers: { "Content-Type": "application/json" },
					});
				return response({
					data: [{ id: "claude-sonnet-5-6", max_input_tokens: 200 }],
				});
			}
			return response({ input_tokens: 12 });
		}) as unknown as typeof fetch;
		const countBody = {
			model: "claude-sonnet-5-6",
			messages: [{ role: "user", content: "hi" }],
			max_tokens: 20,
		};
		await expect(
			countLocalInferenceRequest(
				fetcher,
				countBody,
				new Headers(),
				signal(),
				anthropicOptions,
			),
		).rejects.toThrow("Cannot verify native model context capacity");
		// The failed listing is not cached: the next count fetches again.
		catalogFails = false;
		const count = await countLocalInferenceRequest(
			fetcher,
			countBody,
			new Headers(),
			signal(),
			anthropicOptions,
		);
		expect(modelFetches).toBe(2);
		expect(count).toMatchObject({ inputTokens: 12, contextWindow: 200 });
	});

	it("count-only mode never submits inference and an identical request reuses the measured count", async () => {
		const sent: { url: string; body: Record<string, unknown> }[] = [];
		const delegate = vi.fn(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const request =
					input instanceof Request ? input : new Request(input, init);
				const data = (await request.json()) as Record<string, unknown>;
				sent.push({ url: request.url, body: data });
				return request.url.endsWith("/tokenize")
					? response(nativeCount())
					: response({ ok: true });
			},
		) as unknown as typeof fetch;
		const measurements: unknown[] = [];
		const counted = createInputTokenCountFetch(
			delegate,
			options.baseUrl,
			true,
			(count) => measurements.push(count),
			options,
		);
		await counted("http://server/mount/v1/chat/completions", {
			method: "POST",
			body: JSON.stringify(body),
		});
		expect(sent.map((s) => s.url)).toEqual(["http://server/mount/tokenize"]);
		const preflightBody = sent[0].body;
		sent.length = 0;
		const infer = createInputTokenCountFetch(
			delegate,
			options.baseUrl,
			false,
			(count) => measurements.push(count),
			options,
		);
		await infer("http://server/mount/v1/chat/completions", {
			method: "POST",
			body: JSON.stringify(body),
		});
		// Byte-identical counting inputs reuse the preflight measurement
		// instead of paying a second counter round trip; the measurement is
		// still emitted and the inference body matches the counted one.
		expect(sent.map((s) => s.url)).toEqual([
			"http://server/mount/v1/chat/completions",
		]);
		for (const key of ["messages", "tools", "chat_template_kwargs"])
			expect(sent[0].body[key]).toEqual(preflightBody[key]);
		expect(measurements).toHaveLength(2);
		expect(measurements[1]).toEqual(measurements[0]);
		// A changed counting input (settings) misses the memo and counts again.
		sent.length = 0;
		const inferChangedSettings = createInputTokenCountFetch(
			delegate,
			options.baseUrl,
			false,
			(count) => measurements.push(count),
			{ ...options, settings: { ...settings, contextWindow: 200 } },
		);
		await inferChangedSettings("http://server/mount/v1/chat/completions", {
			method: "POST",
			body: JSON.stringify(body),
		});
		expect(sent.map((s) => s.url)).toEqual([
			"http://server/mount/tokenize",
			"http://server/mount/v1/chat/completions",
		]);
		expect(measurements).toHaveLength(3);
	});
	it.each([
		503, 401,
	])("does not hide a declared counter HTTP %s failure or submit inference", async (status) => {
		const delegate = vi.fn(
			async () => new Response("failure", { status }),
		) as unknown as typeof fetch;
		const infer = createInputTokenCountFetch(
			delegate,
			options.baseUrl,
			false,
			() => {},
			options,
		);
		await expect(
			infer("http://server/mount/v1/chat/completions", {
				method: "POST",
				body: JSON.stringify(body),
			}),
		).rejects.toThrow(`HTTP ${status}`);
		expect(delegate).toHaveBeenCalledTimes(1);
	});
	it.each([
		"vllm",
		"llama.cpp",
	] as const)("includes the %s counter rejection without submitting inference", async (engine) => {
		const message =
			'reasoning_effort "medium" is not supported by the chat template';
		const delegate = vi.fn(async () =>
			Response.json(
				{ error: { message, type: "invalid_request_error" } },
				{ status: 400 },
			),
		) as unknown as typeof fetch;
		const infer = createInputTokenCountFetch(
			delegate,
			options.baseUrl,
			false,
			() => {},
			{ ...options, engine },
		);
		const error = await infer("http://server/mount/v1/chat/completions", {
			method: "POST",
			body: JSON.stringify(body),
		}).catch((error: Error) => error);
		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toContain(
			`Declared ${engine} input counter failed (HTTP 400); request was not sent`,
		);
		expect((error as Error).message).toContain(message);
		expect(delegate).toHaveBeenCalledTimes(1);
	});
	it.each([
		"vllm",
		"llama.cpp",
	] as const)("bounds plain-text %s counter errors", async (engine) => {
		const delegate = vi.fn(
			async () => new Response("x".repeat(5000), { status: 502 }),
		) as unknown as typeof fetch;
		await expect(
			countLocalInferenceRequest(delegate, body, new Headers(), signal(), {
				...options,
				engine,
			}),
		).rejects.toEqual(
			Object.assign(
				new Error(
					`Declared ${engine} input counter failed (HTTP 502); request was not sent: ${"x".repeat(1500)}`,
				),
				{ status: 502 },
			),
		);
	});
	it("rejects malformed counts and overflowing requests without generation", async () => {
		const malformed = vi.fn(async () =>
			response({ count: 2, tokens: [1], max_model_len: 100 }),
		) as unknown as typeof fetch;
		await expect(
			countLocalInferenceRequest(
				malformed,
				body,
				new Headers(),
				signal(),
				options,
			),
		).rejects.toThrow("token IDs");
		const delegate = vi.fn(async () =>
			response(nativeCount(80)),
		) as unknown as typeof fetch;
		await expect(
			createInputTokenCountFetch(
				delegate,
				options.baseUrl,
				false,
				() => {},
				options,
			)("http://server/mount/v1/chat/completions", {
				method: "POST",
				body: JSON.stringify(body),
			}),
		).rejects.toThrow("Context window exceeded");
		expect(delegate).toHaveBeenCalledTimes(1);
	});
	it("validates llama.cpp live slot capacity and reserves output once", async () => {
		const delegate = vi.fn(async (url) =>
			String(url).endsWith("input_tokens")
				? response({ input_tokens: 20 })
				: response({
						data: [
							{
								id: "fixture",
								meta: { n_ctx: 90 },
								status: { args: ["--parallel", "1", "--ctx-size", "90"] },
							},
						],
					}),
		) as unknown as typeof fetch;
		const result = await countLocalInferenceRequest(
			delegate,
			body,
			new Headers(),
			signal(),
			{ ...options, engine: "llama.cpp" },
		);
		expect(result).toMatchObject({
			contextWindow: 90,
			maxInputTokens: 69,
			maxOutputTokens: 20,
		});
	});
	it("requires a known context capacity and rejects unverified truncation", () => {
		expect(() => normalizeLocalInferenceRequest(body, "vllm", {})).toThrow(
			"Maximum context size is required",
		);
		expect(() =>
			normalizeLocalInferenceRequest(
				{ ...body, truncate_prompt_tokens: 1 },
				"vllm",
				settings,
			),
		).toThrow("truncation");
	});
	it("provides a native vLLM counting capability through the real gateway serializer", async () => {
		const calls: Record<string, unknown>[] = [];
		const fetcher = vi.fn(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const request =
					input instanceof Request ? input : new Request(input, init);
				expect(request.url).toBe("http://server/tokenize");
				calls.push((await request.json()) as Record<string, unknown>);
				return response({
					count: 5,
					tokens: [1, 2, 3, 4, 5],
					max_model_len: 100,
				});
			},
		) as unknown as typeof fetch;
		const gateway = createGateway({
			fetch: fetcher,
			providerConfigs: [
				{
					providerId: "vllm",
					baseUrl: "http://server/v1",
					options: { localInference: settings },
					models: [{ id: "fixture", contextWindow: 100, maxOutputTokens: 20 }],
				},
			],
		});
		const model = gateway.createAgentModel({
			providerId: "vllm",
			modelId: "fixture",
		});
		const count = await model.countInputTokens?.({
			messages: [
				{
					id: "message",
					role: "user",
					content: [{ type: "text", text: "hello" }],
					createdAt: 0,
				},
			],
			tools: [],
		});
		expect(count?.inputTokens).toBe(5);
		expect(calls).toHaveLength(1);
		expect(calls[0].messages).toEqual([{ role: "user", content: "hello" }]);
	});
	it("does not call a counter for configurations that do not advertise it", async () => {
		const fetcher = vi.fn();
		const gateway = createGateway({
			fetch: fetcher as unknown as typeof fetch,
			providerConfigs: [
				{
					providerId: "vllm",
					baseUrl: "http://server/v1",
					options: {
						localInference: { ...settings, inputTokenCounting: false },
					},
					models: [{ id: "fixture", contextWindow: 100, maxOutputTokens: 20 }],
				},
			],
		});
		expect(
			await gateway
				.createAgentModel({ providerId: "vllm", modelId: "fixture" })
				.countInputTokens?.({ messages: [], tools: [] }),
		).toBeUndefined();
		expect(fetcher).not.toHaveBeenCalled();
	});
});

describe.each([
	"vllm",
	"llamacpp",
] as const)("%s native reasoning serialization", (providerId) => {
	const cases: {
		name: string;
		profile?: Partial<LocalInferenceSettings>;
		reasoning?: GatewayStreamRequest["reasoning"];
		thinking?: boolean;
		effort?: string;
		budget?: number;
	}[] = [
		{ name: "leaves unset controls at server defaults" },
		{
			name: "enables thinking without inventing an effort",
			reasoning: { enabled: true },
			thinking: true,
		},
		{
			name: "keeps a profile toggle without inventing an effort",
			profile: { thinking: true },
			thinking: true,
		},
		{
			name: "keeps an exact budget without inventing an effort",
			reasoning: { enabled: true, budgetTokens: 5 },
			thinking: true,
			budget: 5,
		},
		{
			name: "preserves explicit request effort",
			reasoning: { effort: "xhigh" },
			effort: "xhigh",
		},
		{
			name: "preserves explicit profile effort",
			profile: { thinking: true, reasoningEffort: "high" },
			reasoning: { enabled: true },
			thinking: true,
			effort: "high",
		},
		{
			name: "lets request effort override the profile",
			profile: { reasoningEffort: "low" },
			reasoning: { effort: "xhigh" },
			effort: "xhigh",
		},
		{
			name: "disables thinking despite conflicting controls",
			profile: { thinking: true, reasoningEffort: "high" },
			reasoning: { enabled: false, effort: "high", budgetTokens: 5 },
			thinking: false,
			effort: "none",
			budget: 0,
		},
		{
			name: "keeps compaction thinking off",
			profile: applyCompactionSummaryProjection(
				{ thinking: true, reasoningEffort: "high" },
				providerId,
			),
			reasoning: { enabled: true },
			thinking: false,
			effort: "none",
			budget: 0,
		},
		{
			name: "omits unsupported reasoning",
			profile: { supportsReasoning: false },
			reasoning: { enabled: true, effort: "high" },
		},
	];
	it.each(cases)("$name in the real count-only serializer", async ({
		profile,
		reasoning,
		thinking,
		effort,
		budget,
	}) => {
		const calls: { url: string; body: Record<string, unknown> }[] = [];
		const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const request =
				input instanceof Request ? input : new Request(input, init);
			calls.push({
				url: request.url,
				body: (await request.json()) as Record<string, unknown>,
			});
			return request.url.endsWith("/tokenize")
				? response(nativeCount(5))
				: response({ input_tokens: 5, context_window: 100 });
		}) as typeof fetch;
		const gateway = createGateway({
			fetch: fetcher,
			providerConfigs: [
				{
					providerId,
					baseUrl: "http://server/v1",
					options: {
						localInference: {
							contextWindow: 100,
							maxOutputTokens: 20,
							compaction: { bufferTokens: 0 },
							...profile,
						},
					},
					models: [
						{
							id: "fixture",
							contextWindow: 100,
							maxOutputTokens: 20,
							capabilities: ["reasoning"],
						},
					],
				},
			],
		});
		const events = [];
		for await (const event of await gateway.stream({
			providerId,
			modelId: "fixture",
			inputTokenCountOnly: true,
			messages: [
				{
					id: "message",
					createdAt: 0,
					role: "user",
					content: [{ type: "text", text: "hello" }],
				},
			],
			reasoning,
			maxTokens: 20,
		}))
			events.push(event);
		expect(events).toContainEqual(
			expect.objectContaining({ type: "input-token-count" }),
		);
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe(
			providerId === "vllm"
				? "http://server/tokenize"
				: "http://server/v1/chat/completions/input_tokens",
		);
		const sent = calls[0].body;
		const kwargs = sent.chat_template_kwargs ?? {};
		if (thinking === undefined)
			expect(kwargs).not.toHaveProperty("enable_thinking");
		else expect(kwargs).toHaveProperty("enable_thinking", thinking);
		if (effort === undefined) {
			expect(sent).not.toHaveProperty("reasoning_effort");
			expect(kwargs).not.toHaveProperty("reasoning_effort");
		} else {
			expect(kwargs).toHaveProperty("reasoning_effort", effort);
			if (providerId === "llamacpp")
				expect(sent).toHaveProperty("reasoning_effort", effort);
		}
		if (providerId === "llamacpp") {
			// Enabled thinking without an explicit budget now synthesizes the
			// product default (65% of the 20-token allowance = 13); effort-
			// driven and thinking-off cases keep the field absent.
			const expectedBudget =
				budget ?? (thinking === true && effort === undefined ? 13 : undefined);
			if (expectedBudget === undefined)
				expect(sent).not.toHaveProperty("reasoning_budget_tokens");
			else
				expect(sent).toHaveProperty("reasoning_budget_tokens", expectedBudget);
		}
	});
});

it.each(
	(["vllm", "llamacpp"] as const).flatMap((providerId) =>
		[true, false].map((inputTokenCounting) => ({
			providerId,
			inputTokenCounting,
		})),
	),
)("streams $providerId through the real serializer (counting: $inputTokenCounting), preserves final usage and disables summary thinking", async ({
	providerId,
	inputTokenCounting,
}) => {
	const localSettings = { ...settings, inputTokenCounting };
	const calls: { url: string; body: Record<string, unknown> }[] = [];
	const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = input instanceof Request ? input : new Request(input, init);
		const payload = (await request.json()) as Record<string, unknown>;
		calls.push({ url: request.url, body: payload });
		if (request.url.endsWith("/tokenize")) return response(nativeCount(5));
		if (request.url.endsWith("/input_tokens"))
			return response({ input_tokens: 5, context_window: 100 });
		const chunks = [
			{
				id: "fixture",
				object: "chat.completion.chunk",
				created: 1,
				model: "fixture",
				choices: [
					{
						index: 0,
						delta: { role: "assistant", content: "hello" },
						finish_reason: null,
					},
				],
			},
			{
				id: "fixture",
				object: "chat.completion.chunk",
				created: 1,
				model: "fixture",
				choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
				usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
			},
		];
		return new Response(
			chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") +
				"data: [DONE]\n\n",
			{ headers: { "Content-Type": "text/event-stream" } },
		);
	}) as typeof fetch;
	const gateway = createGateway({
		fetch: fetcher,
		providerConfigs: [
			{
				providerId,
				baseUrl: "http://server/v1",
				options: { localInference: localSettings },
				models: [
					{
						id: "fixture",
						contextWindow: 100,
						maxOutputTokens: 20,
						capabilities: ["reasoning"],
					},
				],
			},
		],
	});
	const events = [];
	for await (const event of await gateway.stream({
		providerId,
		modelId: "fixture",
		messages: [
			{
				id: "message",
				createdAt: 0,
				role: "user",
				content: [{ type: "text", text: "hello" }],
			},
		],
		reasoning: { enabled: false },
		maxTokens: 20,
	}))
		events.push(event);
	expect(events).toContainEqual(
		expect.objectContaining({ type: "text-delta", text: "hello" }),
	);
	expect(events).toContainEqual(
		expect.objectContaining({
			type: "usage",
			usage: expect.objectContaining({ inputTokens: 5, outputTokens: 2 }),
		}),
	);
	expect(events).toContainEqual(
		expect.objectContaining({ type: "finish", reason: "stop" }),
	);
	const chatIndex = inputTokenCounting ? 1 : 0;
	expect(calls).toHaveLength(chatIndex + 1);
	if (inputTokenCounting) {
		expect(calls[0].body.messages).toEqual(calls[chatIndex].body.messages);
		expect(calls[0].body.chat_template_kwargs).toEqual(
			calls[chatIndex].body.chat_template_kwargs,
		);
	}
	expect(calls[chatIndex].body).toMatchObject({
		reasoning_effort: "none",
		chat_template_kwargs: { enable_thinking: false, reasoning_effort: "none" },
	});
	expect(
		calls[chatIndex].body[
			providerId === "vllm"
				? "thinking_token_budget"
				: "reasoning_budget_tokens"
		],
	).toBe(0);
	expect(calls[chatIndex].body.stream_options).not.toHaveProperty(
		"continuous_usage_stats",
	);
	// Exercise the legacy ApiHandler bridge used by hosts as well as the AgentModel path.
	const handler = createGatewayApiHandler({
		providerId,
		modelId: "fixture",
		baseUrl: "http://server/v1",
		fetch: fetcher,
		localInference: localSettings,
		thinking: true,
		maxOutputTokens: 20,
		modelInfo: { id: "fixture", contextWindow: 100, maxTokens: 20 },
	});
	const chunks = [];
	for await (const chunk of handler.createMessage("", [
		{ role: "user", content: "hello" },
	]))
		chunks.push(chunk);
	expect(chunks).toContainEqual(
		expect.objectContaining({ type: "text", text: "hello" }),
	);
	expect(calls).toHaveLength(2 * (chatIndex + 1));
	const chatBody = calls[calls.length - 1].body;
	expect(chatBody).toMatchObject({ top_k: 20 });
	expect(chatBody).not.toHaveProperty("reasoning_effort");
	expect(chatBody.chat_template_kwargs).toEqual({ enable_thinking: true });
});

it.each([
	true,
	false,
])("rejects unexpected native inference endpoints before any preflight call (count-only: %s)", async (countOnly) => {
	const delegate = vi.fn() as unknown as typeof fetch;
	const transport = createInputTokenCountFetch(
		delegate,
		options.baseUrl,
		countOnly,
		() => {},
		options,
	);
	await expect(
		transport("http://unexpected.invalid/v1/chat/completions", {
			method: "POST",
			body: JSON.stringify(body),
		}),
	).rejects.toThrow("unexpected inference endpoint");
	await expect(
		transport("http://server/mount/v1/other", {
			method: "POST",
			body: JSON.stringify(body),
		}),
	).rejects.toThrow("unexpected inference endpoint");
	expect(delegate).not.toHaveBeenCalled();
});

describe("native assistant continuation", () => {
	it("opens the supplied vLLM assistant prefix only when explicitly requested", () => {
		const prefix = {
			...body,
			messages: [
				{ role: "user", content: "Continue." },
				{ role: "assistant", content: "Already written.\n\n" },
			],
		};
		const continued = normalizeLocalInferenceRequest(
			prefix,
			"vllm",
			settings,
			true,
		);
		expect(continued.continue_final_message).toBe(true);
		expect(continued.add_generation_prompt).toBe(false);
		expect(continued.messages).toBe(prefix.messages);
		expect(
			normalizeLocalInferenceRequest(prefix, "vllm", settings),
		).not.toHaveProperty("continue_final_message");
	});
	it.each([
		"vllm",
		"llama.cpp",
	] as const)("rejects an invalid continuation on %s", (engine) => {
		expect(() =>
			normalizeLocalInferenceRequest(body, engine, settings, true),
		).toThrow("Assistant continuation requires");
	});
	it("rejects continuation on an unverified engine even with a valid prefix", () => {
		expect(() =>
			normalizeLocalInferenceRequest(
				{ ...body, messages: [{ role: "assistant", content: "Prefix" }] },
				"llama.cpp",
				settings,
				true,
			),
		).toThrow("native vLLM");
	});
});

it("serializes QEngine thinking budget and rejects vLLM assistant continuation", () => {
	const result = normalizeLocalInferenceRequest(body, "qengine", {
		...settings,
		repeatPenalty: 1.2,
	});
	expect(result).toMatchObject({
		thinking_budget: 5,
		top_k: 20,
		chat_template_kwargs: { enable_thinking: true },
		repeat_penalty: 1.2,
	});
	expect(result).not.toHaveProperty("reasoning_budget_tokens");
	expect(() =>
		normalizeLocalInferenceRequest(body, "qengine", settings, true),
	).toThrow("native vLLM");
});
describe("default thinking budget synthesis", () => {
	const base = {
		contextWindow: 200_000,
		maxOutputTokens: 10_000,
		thinking: true,
	};
	const request = (maxTokens: number) => ({
		model: "fixture",
		messages: [{ role: "user", content: "hi" }],
		max_tokens: maxTokens,
	});

	it("sends 65% of the output allowance on Anthropic-compatible instead of adaptive", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"anthropic-compatible",
			base,
		);
		expect(result.thinking).toEqual({
			type: "enabled",
			budget_tokens: 6_500,
		});
	});

	it("keeps an explicitly saved budget untouched", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"ninfer-all",
			{
				...base,
				thinkingBudgetTokens: 2_048,
			},
		);
		expect(result.thinking).toEqual({ type: "enabled", budget_tokens: 2_048 });
	});

	it("derives from the request-level cap when it is smaller than the setting", () => {
		const result = normalizeLocalInferenceRequest(
			request(2_000),
			"anthropic-compatible",
			base,
		);
		expect(result.thinking).toEqual({ type: "enabled", budget_tokens: 1_300 });
	});

	it("skips synthesis below the engine minimum budget", () => {
		// ninfer-all uses chat-template transport: 910 < its 1024 minimum, so
		// the request keeps the budget-less enable_thinking shape.
		const result = normalizeLocalInferenceRequest(
			request(1_400),
			"ninfer-all",
			base,
		);
		expect(result).not.toHaveProperty("thinking");
		expect(result.chat_template_kwargs).toMatchObject({
			enable_thinking: true,
		});
	});

	it("synthesizes once the budget clears the engine minimum", () => {
		const result = normalizeLocalInferenceRequest(
			request(1_600),
			"ninfer-all",
			base,
		);
		expect(result.thinking).toEqual({ type: "enabled", budget_tokens: 1_040 });
	});

	it("leaves unset thinking untouched", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"anthropic-compatible",
			{
				contextWindow: 200_000,
				maxOutputTokens: 10_000,
			},
		);
		expect(result).not.toHaveProperty("thinking");
	});

	it("keeps thinking off without synthesizing a budget", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"ninfer-all",
			{
				...base,
				thinking: false,
			},
		);
		expect(result.thinking).toEqual({ type: "disabled" });
	});

	it("skips synthesis when a reasoning effort competes with the budget", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"anthropic-compatible",
			{
				...base,
				reasoningEffort: "high",
			},
		);
		expect(result.thinking).toEqual({ type: "adaptive" });
	});

	it("fills the budget the thinking-object format requires on compatible servers", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"openai-compatible",
			{
				...base,
				reasoningFormat: "thinking",
			},
		);
		expect(result.thinking).toEqual({ type: "enabled", budget_tokens: 6_500 });
	});

	it("feeds a selected compatible budget field without requiring an explicit value", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"openai-compatible",
			{
				...base,
				thinkingBudgetField: "thinking_budget",
			},
		);
		expect(result.thinking_budget).toBe(6_500);
	});

	it("does not invent a budget field for chat-template compatible servers", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"openai-compatible",
			base,
		);
		expect(result).not.toHaveProperty("thinking_budget");
		expect(result).not.toHaveProperty("thinking");
		expect(result.chat_template_kwargs).toMatchObject({
			enable_thinking: true,
		});
	});

	it("synthesizes into the declared top-level budget field for native engines", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"vllm",
			base,
		);
		expect(result.thinking_token_budget).toBe(6_500);
	});

	it("never synthesizes for Ollama, which rejects budgets", () => {
		const result = normalizeLocalInferenceRequest(
			request(10_000),
			"ollama",
			base,
		);
		expect(result.think).toBe(true);
		expect(result).not.toHaveProperty("thinking_budget");
	});
});
