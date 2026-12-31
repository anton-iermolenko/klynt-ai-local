import { applyCompactionSummaryProjection } from "@cline/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	clearModelListingCache,
	countLocalInferenceRequest,
	createLocalInferenceFetch,
	nativeCountingEnabled,
	normalizeLocalInferenceRequest,
} from "./local-inference";

// The model-listing cache in local-inference.ts is module state; drop it
// between cases so URL-order assertions see fresh catalog fetches.
beforeEach(() => {
	clearModelListingCache();
});

const settings = { contextWindow: 40000, maxOutputTokens: 8000 };
const body = {
	model: "fixture",
	messages: [{ role: "user", content: "hello" }],
	max_tokens: 8000,
};
describe("local provider controls", () => {
	it("encodes ninfer-all thinking with its native Messages budget and preserves history", () => {
		expect(
			normalizeLocalInferenceRequest(body, "ninfer", {
				...settings,
				thinking: true,
				thinkingBudgetTokens: 2048,
				preserveThinking: true,
				reasoningEffort: "high",
				repeatPenalty: 1.2,
			}),
		).toMatchObject({
			thinking: { type: "enabled", budget_tokens: 2048 },
			chat_template_kwargs: {
				enable_thinking: true,
				preserve_thinking: true,
				reasoning_effort: "high",
			},
		});
		expect(
			normalizeLocalInferenceRequest(body, "ninfer", settings),
		).not.toHaveProperty("repeat_penalty");
		expect(() =>
			normalizeLocalInferenceRequest(body, "ninfer", {
				...settings,
				thinkingBudgetTokens: 100,
			}),
		).toThrow(/1,024/);
	});
	it("locks ninfer compaction off without a zero or invalid native budget", () => {
		const result = normalizeLocalInferenceRequest(
			body,
			"ninfer",
			applyCompactionSummaryProjection(
				{ ...settings, thinking: true, thinkingBudgetTokens: 3000 },
				"ninfer",
			),
		);
		expect(result.thinking).toEqual({ type: "disabled" });
		expect(result).not.toHaveProperty("thinking_budget");
		expect(result.chat_template_kwargs).toMatchObject({
			enable_thinking: false,
		});
	});
	it.each([
		"ollama",
		"lmstudio",
		"openai-compatible",
	] as const)("does not claim a native counter for %s", (engine) => {
		expect(
			nativeCountingEnabled({ engine, baseUrl: "http://fixture/v1", settings }),
		).toBe(false);
	});
	it("keeps the max_completion_tokens spelling for OpenAI reasoning-era models", () => {
		// The vendor wire transform renames max_tokens for o-series/gpt-5 ids;
		// the local codec must not collapse it back on the OpenAI gateway path.
		const renamed = normalizeLocalInferenceRequest(
			{
				model: "gpt-5.1",
				messages: [{ role: "user", content: "hello" }],
				max_completion_tokens: 4000,
			},
			"openai-compatible",
			settings,
		);
		expect(renamed.max_completion_tokens).toBe(4000);
		expect(renamed).not.toHaveProperty("max_tokens");

		// A raw max_tokens allowance for a reasoning-era id is re-spelled too,
		// and the configured output cap still applies.
		const respelled = normalizeLocalInferenceRequest(
			{
				model: "o3-mini",
				messages: [{ role: "user", content: "hello" }],
				max_tokens: 20_000,
			},
			"openai-compatible",
			settings,
		);
		expect(respelled.max_completion_tokens).toBe(8000);
		expect(respelled).not.toHaveProperty("max_tokens");

		// Classic model ids keep the historical max_tokens wire format.
		const classic = normalizeLocalInferenceRequest(
			{
				model: "llama-3.1-8b",
				messages: [{ role: "user", content: "hello" }],
				max_completion_tokens: 4000,
			},
			"openai-compatible",
			settings,
		);
		expect(classic.max_tokens).toBe(4000);
		expect(classic).not.toHaveProperty("max_completion_tokens");
	});
	it("omits sampling parameters for OpenAI reasoning-era models unless effort is none", () => {
		const sampling = { ...settings, temperature: 0.2, topP: 0.9 };
		const messages = [{ role: "user", content: "hello" }];

		// Default (no explicit effort): OpenAI rejects sampling on these ids.
		const stripped = normalizeLocalInferenceRequest(
			{ model: "gpt-5.1", messages, max_tokens: 1000, logprobs: true },
			"openai-compatible",
			sampling,
		);
		expect(stripped).not.toHaveProperty("temperature");
		expect(stripped).not.toHaveProperty("top_p");
		expect(stripped).not.toHaveProperty("logprobs");
		expect(stripped.max_completion_tokens).toBe(1000);

		// A non-none effort keeps OpenAI rejecting sampling, so still strip.
		const highEffort = normalizeLocalInferenceRequest(
			{ model: "gpt-5.1", messages, max_tokens: 1000 },
			"openai-compatible",
			{ ...sampling, reasoningEffort: "high" },
		);
		expect(highEffort).not.toHaveProperty("temperature");
		expect(highEffort.reasoning_effort).toBe("high");

		// Effort none is the one setting where OpenAI accepts sampling.
		const kept = normalizeLocalInferenceRequest(
			{ model: "gpt-5.1", messages, max_tokens: 1000 },
			"openai-compatible",
			{ ...sampling, reasoningEffort: "none" },
		);
		expect(kept.temperature).toBe(0.2);
		expect(kept.top_p).toBe(0.9);
		expect(kept.reasoning_effort).toBe("none");

		// Classic model ids keep sampling untouched.
		const classic = normalizeLocalInferenceRequest(
			{ model: "llama-3.1-8b", messages, max_tokens: 1000 },
			"openai-compatible",
			sampling,
		);
		expect(classic.temperature).toBe(0.2);
		expect(classic.top_p).toBe(0.9);
	});
	it("maps Ollama profiles at the real native API boundary", async () => {
		const delegate = vi.fn(async (request: RequestInfo | URL) => {
			const sent = await (request as Request).json();
			expect(sent.options).toMatchObject({
				num_ctx: 40000,
				num_predict: 8000,
				top_k: 12,
				repeat_penalty: 1.1,
			});
			expect(sent.think).toBe(false);
			expect(sent).not.toHaveProperty("chat_template_kwargs");
			return new Response("ok");
		});
		await createLocalInferenceFetch(delegate as typeof fetch, {
			engine: "ollama",
			baseUrl: "http://fixture/api",
			settings: { ...settings, thinking: false, topK: 12, repeatPenalty: 1.1 },
		})("http://fixture/api/chat", {
			method: "POST",
			body: JSON.stringify(body),
		});
		expect(delegate).toHaveBeenCalledOnce();
	});
	it("rejects an Ollama token budget instead of pretending it works", () => {
		expect(() =>
			normalizeLocalInferenceRequest(body, "ollama", {
				...settings,
				thinkingBudgetTokens: 2000,
			}),
		).toThrow(/does not expose/);
	});
	it("uses a declared compatible-server budget field", () => {
		const configured = {
			...settings,
			thinking: true,
			thinkingBudgetTokens: 2048,
			thinkingBudgetField: "thinking_budget" as const,
		};
		expect(
			normalizeLocalInferenceRequest(body, "lmstudio", configured),
		).toMatchObject({
			thinking_budget: 2048,
			chat_template_kwargs: { enable_thinking: true },
		});
		expect(() =>
			normalizeLocalInferenceRequest(body, "openai-compatible", {
				...configured,
				thinkingBudgetField: "none",
			}),
		).toThrow(/supported provider/);
	});
	it("injects the explicit OpenRouter budget at the compatible transport boundary", async () => {
		const delegate = vi.fn(async (request: RequestInfo | URL) => {
			const sent = await (request as Request).json();
			expect(sent).toMatchObject({
				reasoning: { enabled: true, max_tokens: 6200 },
				max_tokens: 16000,
				temperature: 1,
				top_p: 1,
				messages: body.messages,
			});
			for (const key of [
				"thinking",
				"thinking_token_budget",
				"reasoning_effort",
				"chat_template_kwargs",
			])
				expect(sent).not.toHaveProperty(key);
			return new Response("ok");
		});
		await createLocalInferenceFetch(delegate as typeof fetch, {
			engine: "openai-compatible",
			baseUrl: "https://gateway.test/v1",
			settings: {
				contextWindow: 300000,
				maxOutputTokens: 16000,
				temperature: 1,
				topP: 1,
				thinking: true,
				thinkingBudgetTokens: 6200,
				reasoningFormat: "reasoning-max-tokens",
				thinkingBudgetField: "thinking_token_budget",
			},
		})("https://gateway.test/v1/chat/completions", {
			method: "POST",
			body: JSON.stringify({
				...body,
				max_tokens: 16000,
				reasoning_effort: "medium",
				thinking_token_budget: 6200,
				chat_template_kwargs: { enable_thinking: true },
			}),
		});
		expect(delegate).toHaveBeenCalledOnce();
	});
	it("disables OpenRouter thinking for compaction and rejects conflicting controls", () => {
		const configured = {
			...settings,
			reasoningFormat: "reasoning-max-tokens" as const,
			thinking: true,
			thinkingBudgetTokens: 2048,
			compaction: { thinkingOffFormat: "reasoning-max-tokens" as const },
		};
		const compacted = normalizeLocalInferenceRequest(
			body,
			"openai-compatible",
			applyCompactionSummaryProjection(configured, "openai-compatible"),
		);
		expect(compacted.reasoning).toEqual({ enabled: false });
		expect(compacted).not.toHaveProperty("reasoning_effort");
		expect(() =>
			normalizeLocalInferenceRequest(body, "openai-compatible", {
				...configured,
				reasoningEffort: "high",
			}),
		).toThrow(/either.*budget.*effort/);
		expect(() =>
			normalizeLocalInferenceRequest(body, "openai-compatible", {
				...configured,
				thinkingBudgetTokens: 8000,
			}),
		).toThrow(/leave room/);
		expect(
			normalizeLocalInferenceRequest(body, "openai-compatible", {
				...configured,
				thinkingBudgetTokens: undefined,
				reasoningEffort: "high",
			}).reasoning,
		).toEqual({ effort: "high" });
		expect(
			normalizeLocalInferenceRequest(body, "openai-compatible", {
				...configured,
				supportsReasoning: false,
			}),
		).not.toHaveProperty("reasoning");
	});
	it("selects Anthropic Messages budget or effort without leaking either into the other transport", () => {
		const configured = {
			...settings,
			thinking: true,
			thinkingBudgetTokens: 2048,
		};
		const request = {
			...body,
			output_config: { effort: "medium", format: { type: "json_schema" } },
		};
		const budget = normalizeLocalInferenceRequest(
			request,
			"anthropic-compatible",
			configured,
		);
		expect(budget.thinking).toEqual({ type: "enabled", budget_tokens: 2048 });
		expect(budget.output_config).toEqual({ format: { type: "json_schema" } });
		const effort = normalizeLocalInferenceRequest(
			request,
			"anthropic-compatible",
			{
				...configured,
				reasoningFormat: "reasoning-effort",
				reasoningEffort: "high",
			},
		);
		expect(effort.thinking).toEqual({ type: "adaptive" });
		expect(effort.output_config).toEqual({
			effort: "high",
			format: { type: "json_schema" },
		});
		expect(() =>
			normalizeLocalInferenceRequest(request, "anthropic-compatible", {
				...configured,
				reasoningEffort: "high",
			}),
		).toThrow(/either.*budget.*effort/);
		const compact = normalizeLocalInferenceRequest(
			request,
			"anthropic-compatible",
			applyCompactionSummaryProjection(configured, "anthropic-compatible"),
		);
		expect(compact.thinking).toEqual({ type: "disabled" });
		expect(compact.output_config).not.toHaveProperty("effort");
	});
	it.each([
		["claude-sonnet-5-6", "low"],
		["claude-opus-5-5", "low"],
		["claude-fable-5-2", "low"],
		["claude-sonnet-5", undefined],
		["claude-opus-4-8", undefined],
		["claude-haiku-5-5", undefined],
		["qwen3-coder", undefined],
	])("asks %s for the least thinking its API accepts", (model, effort) => {
		const result = normalizeLocalInferenceRequest(
			{ ...body, model },
			"anthropic-compatible",
			applyCompactionSummaryProjection(
				{ ...settings, thinking: true },
				"anthropic-compatible",
			),
		);
		expect(result.thinking).toEqual(effort ? undefined : { type: "disabled" });
		expect(result.output_config).toEqual(effort ? { effort } : undefined);
	});
	it("counts ninfer Messages with media/tools unchanged and verifies live context", async () => {
		const nativeBody = {
			...body,
			tools: [{ name: "inspect", input_schema: { type: "object" } }],
			messages: [
				{
					role: "user",
					content: [
						{
							type: "image",
							source: {
								type: "base64",
								media_type: "image/png",
								data: "fixture",
							},
						},
					],
				},
			],
		};
		const fetcher = vi.fn(
			async (url: RequestInfo | URL, init?: RequestInit) => {
				if (String(url).endsWith("/messages/count_tokens")) {
					expect(JSON.parse(String(init?.body))).toEqual(nativeBody);
					return Response.json({ input_tokens: 1234 });
				}
				expect(String(url)).toBe("http://fixture/mount/v1/models");
				return Response.json({
					data: [{ id: "fixture", max_model_len: 32000 }],
				});
			},
		);
		const count = await countLocalInferenceRequest(
			fetcher as typeof fetch,
			nativeBody,
			new Headers(),
			new AbortController().signal,
			{ engine: "ninfer", baseUrl: "http://fixture/mount/v1", settings },
		);
		expect(count).toMatchObject({
			inputTokens: 1234,
			contextWindow: 32000,
			maxOutputTokens: 8000,
			source: "tokenized",
		});
		expect(count.maxInputTokens).toBeLessThan(24000);
	});
});
