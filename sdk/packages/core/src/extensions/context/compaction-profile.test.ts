import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHandler } from "@cline/llms";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderSettingsManager } from "../../services/storage/provider-settings-manager";
import type { CoreCompactionContext } from "../../types/config";
import { createContextCompactionPrepareTurn } from "./compaction";
import { resolveSummarizerConfig } from "./compaction-shared";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});
function fixture(provider: "vllm" | "llamacpp") {
	const root = mkdtempSync(join(tmpdir(), "compaction-profile-"));
	roots.push(root);
	const manager = new ProviderSettingsManager({
		filePath: join(root, "providers.json"),
	});
	manager.saveProviderSettings({
		provider,
		model: "fixture",
		baseUrl: "http://fixture/v1",
		localInference: {
			contextWindow: 30_000,
			maxOutputTokens: 2_000,
			temperature: 0.9,
			thinking: true,
			inputTokenCounting: false,
			compaction: { targetTokens: 8_000, summaryTokens: 1_000 },
		},
	});
	manager.saveProviderSettings(manager.getProviderSettings(provider), {
		localModelProfileSlot: "p2",
	});
	manager.saveProviderSettings(
		{
			...manager.getProviderSettings(provider),
			localInference: {
				contextWindow: 30_000,
				maxOutputTokens: 900,
				inputTokenCounting: false,
				temperature: 0.23,
				topP: 0.63,
				topK: 13,
				minP: 0.04,
				presencePenalty: 0.2,
				repeatPenalty: 1.07,
				thinking: true,
				thinkingBudgetTokens: 500,
				reasoningEffort: "high",
			},
		},
		{ localModelProfileSlot: "p2" },
	);
	return manager;
}
function transport() {
	const requests: Record<string, unknown>[] = [];
	const fetcher = vi.fn(
		async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
			requests.push(
				(await new Request(input, init).json()) as Record<string, unknown>,
			);
			return new Response(
				'data: {"id":"fixture","object":"chat.completion.chunk","created":0,"model":"fixture","choices":[{"index":0,"delta":{"role":"assistant","content":"- Preserved observed evidence and pending work."},"finish_reason":null}]}\n\n' +
					'data: {"id":"fixture","object":"chat.completion.chunk","created":0,"model":"fixture","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
				{ headers: { "Content-Type": "text/event-stream" } },
			);
		},
	);
	return { requests, fetch: fetcher as unknown as typeof fetch };
}

describe("Compaction summarizer thinking-off projection", () => {
	it.each([
		"openai-compatible",
		"anthropic-compatible",
	] as const)("projects the selected thinking-off format onto the %s summary request only", (providerId) => {
		const activeProviderConfig = {
			providerId,
			modelId: "fixture",
			baseUrl: "http://fixture/v1",
			maxOutputTokens: 8000,
			localInference: {
				contextWindow: 100_000,
				maxOutputTokens: 8000,
				userOverrides: [],
				profileId: "p2" as const,
				thinking: true,
				thinkingBudgetTokens: 500,
				reasoningEffort: "high",
				reasoningFormat: "reasoning-effort" as const,
				compaction: {
					rawHistoryTokens: 30_000,
					summaryTokens: 7_500,
					bufferTokens: 128,
					thinkingOffFormat: "none" as const,
				},
			},
			modelInfo: { id: "fixture", contextWindow: 100_000, maxTokens: 8000 },
			knownModels: {
				fixture: { id: "fixture", contextWindow: 100_000, maxTokens: 8000 },
			},
		};
		const snapshot = structuredClone(activeProviderConfig);
		const summary = resolveSummarizerConfig({
			activeProviderConfig,
			summaryTokens: 7500,
		});
		expect(summary.localInference).toMatchObject({
			profileId: "p2",
			maxOutputTokens: 7500,
			thinking: false,
			thinkingBudgetTokens: 0,
			reasoningEffort: "none",
			reasoningFormat: "none",
		});
		expect(summary.localInference?.compaction).toEqual({ bufferTokens: 128 });
		expect(summary.localInference?.compaction).not.toHaveProperty(
			"thinkingOffFormat",
		);
		expect(activeProviderConfig).toEqual(snapshot);
	});

	it("ignores a stored thinking-off format for known engines", () => {
		const activeProviderConfig = {
			providerId: "vllm",
			modelId: "fixture",
			baseUrl: "http://fixture/v1",
			localInference: {
				contextWindow: 100_000,
				maxOutputTokens: 8000,
				profileId: "p2" as const,
				compaction: { thinkingOffFormat: "none" as const },
			},
		};
		const summary = resolveSummarizerConfig({
			activeProviderConfig,
			summaryTokens: 7500,
		});
		expect(summary.localInference?.reasoningFormat).toBeUndefined();
		expect(summary.localInference?.thinking).toBe(false);
	});
});

describe("Compaction (Non-Thinking) profile", () => {
	it("applies p2 raw and summarized history budgets to automatic compaction", async () => {
		const root = mkdtempSync(join(tmpdir(), "compaction-budget-"));
		roots.push(root);
		const manager = new ProviderSettingsManager({
			filePath: join(root, "providers.json"),
		});
		manager.saveProviderSettings({
			provider: "vllm",
			model: "fixture",
			baseUrl: "http://fixture/v1",
			localInference: {
				contextWindow: 100_000,
				maxOutputTokens: 5_000,
				inputTokenCounting: false,
				userOverrides: [],
			},
		});
		manager.saveProviderSettings(
			{
				...manager.getProviderSettings("vllm"),
				localInference: {
					contextWindow: 100_000,
					maxOutputTokens: 7_500,
					inputTokenCounting: false,
					compaction: { rawHistoryTokens: 30_000, summaryTokens: 7_500 },
				},
			},
			{ localModelProfileSlot: "p2" },
		);
		const active = manager.getProviderConfig("vllm")!;
		const compact = vi.fn(async (_context: CoreCompactionContext) => undefined);
		const prepare = createContextCompactionPrepareTurn(
			{
				providerId: "vllm",
				modelId: "fixture",
				providerConfig: active,
				compaction: { enabled: true, compact },
			},
			{ mode: "auto", providerSettingsManager: manager },
		)!;
		const messages = [
			{
				role: "user" as const,
				content: "Observed evidence. ".repeat(20_000),
			},
			{ role: "user" as const, content: "Keep my latest instruction." },
		];
		await prepare({
			agentId: "fixture",
			conversationId: "fixture",
			parentAgentId: null,
			iteration: 1,
			messages,
			apiMessages: messages,
			abortSignal: new AbortController().signal,
			systemPrompt: "Rules",
			tools: [],
			model: {
				id: "fixture",
				provider: "vllm",
				info: { id: "fixture", contextWindow: 100_000, maxInputTokens: 92_000 },
			},
		});
		expect(compact).toHaveBeenCalledTimes(1);
		const requestBudget = compact.mock.calls[0][0].budget.request;
		expect(requestBudget.summaryTokens).toBe(7_500);
		expect(requestBudget.targetTokens - requestBudget.overheadTokens).toBe(
			37_500,
		);
		expect(compact.mock.calls[0][0].budget.messages.targetTokens).toBe(37_500);
		expect(active.localInference?.compaction).toBeUndefined();
	});
	it.each([
		"vllm",
		"llamacpp",
	] as const)("retains the non-thinking template flag when %s reasoning support is disabled", async (provider) => {
		const manager = fixture(provider);
		const config = manager.getLocalModelProfileConfig(
			manager.getProviderConfig(provider)!,
			"p2",
		);
		const wire = transport();
		for await (const chunk of createHandler({
			...config,
			fetch: wire.fetch,
			thinking: true,
			localInference: {
				...config.localInference,
				supportsReasoning: false,
				thinking: true,
			},
		}).createMessage("Rules", [{ role: "user", content: "Reply" }])) {
			if (chunk.type === "done") expect(chunk.success).toBe(true);
		}
		expect(wire.requests).toHaveLength(1);
		expect(wire.requests[0]).toMatchObject({
			chat_template_kwargs: { enable_thinking: false },
		});
	});
	it.each([
		"vllm",
		"llamacpp",
	] as const)("uses saved %s sampling for automatic and manual compaction without switching chat", async (provider) => {
		const manager = fixture(provider);
		const active = manager.getProviderConfig(provider)!;
		const before = readFileSync(manager.getFilePath(), "utf8");
		for (const mode of ["auto", "manual"] as const) {
			const wire = transport();
			const diagnostics: unknown[] = [];
			const capture = (message: string, metadata?: Record<string, unknown>) => {
				diagnostics.push({ message, ...metadata });
			};
			const config = {
				providerId: provider,
				modelId: "fixture",
				providerConfig: { ...active, fetch: wire.fetch },
				compaction: { enabled: true, strategy: "agentic" as const },
				logger: { log: capture, debug: capture, error: capture, warn: capture },
			};
			const prepare = createContextCompactionPrepareTurn(config, {
				mode,
				providerSettingsManager: manager,
			})!;
			const messages = [
				...Array.from({ length: 10 }, (_, index) => ({
					role: index % 2 ? ("assistant" as const) : ("user" as const),
					content: `Round ${index}: ` + "Observed evidence. ".repeat(400),
				})),
				{ role: "user" as const, content: "Keep my latest instruction." },
				{ role: "assistant" as const, content: "Current reply" },
			];
			const result = await prepare({
				agentId: "fixture",
				conversationId: "fixture",
				parentAgentId: null,
				iteration: 1,
				messages,
				apiMessages: messages,
				previousRequestInputTokens: 29_000,
				abortSignal: new AbortController().signal,
				systemPrompt: "Rules",
				tools: [],
				model: { id: "fixture", provider, info: active.knownModels!.fixture },
			});
			expect(
				result?.messages.length,
				JSON.stringify({ mode, diagnostics }),
			).toBeGreaterThan(0);
			expect(wire.requests.length).toBeGreaterThan(0);
			for (const request of wire.requests) {
				expect(request).toMatchObject({
					temperature: 0.23,
					top_p: 0.63,
					top_k: 13,
					min_p: 0.04,
					presence_penalty: 0.2,
					reasoning_effort: "none",
					chat_template_kwargs: { enable_thinking: false },
				});
				expect(request.max_tokens).toBeLessThanOrEqual(900);
			}
		}
		expect(readFileSync(manager.getFilePath(), "utf8")).toBe(before);
		expect(active.localInference?.thinking).toBe(true);
		expect(manager.getLocalModelProfileId(provider)).toBe("default");
	});
	it.each([
		"vllm",
		"llamacpp",
	] as const)("locks manually selected %s requests even if a caller tries to enable reasoning", async (provider) => {
		const manager = fixture(provider);
		const config = manager.getLocalModelProfileConfig(
			manager.getProviderConfig(provider)!,
			"p2",
		);
		const wire = transport();
		for await (const chunk of createHandler({
			...config,
			fetch: wire.fetch,
			thinking: true,
			thinkingBudgetTokens: 500,
			localInference: {
				...config.localInference,
				thinking: true,
				thinkingBudgetTokens: 500,
				reasoningEffort: "high",
			},
		}).createMessage("Rules", [{ role: "user", content: "Reply" }])) {
			if (chunk.type === "done") expect(chunk.success).toBe(true);
		}
		expect(wire.requests).toHaveLength(1);
		expect(wire.requests[0]).toMatchObject({
			reasoning_effort: "none",
			chat_template_kwargs: { enable_thinking: false },
		});
		expect(
			wire.requests[0][
				provider === "vllm"
					? "thinking_token_budget"
					: "reasoning_budget_tokens"
			],
		).toBe(0);
		expect(config.localInference).toMatchObject({
			profileId: "p2",
			thinking: false,
			thinkingBudgetTokens: 0,
		});
	});
});
