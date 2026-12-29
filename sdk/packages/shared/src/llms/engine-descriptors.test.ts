import { describe, expect, it } from "vitest";
import {
	assertEngineDescriptorInvariants,
	DEFAULT_LOCAL_INFERENCE_TIMEOUT_MS,
	DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS,
	describeEngineThinkingArguments,
	describeThinkingOffArguments,
	ENGINE_DESCRIPTOR_BY_PROVIDER_ID,
	ENGINE_DESCRIPTORS,
	formatEngineThinkingOffParameters,
	getEngineDescriptor,
	resolveEngineDescriptor,
	resolveProviderDefaultTimeoutMs,
	resolveThinkingOffFormat,
} from "./engine-descriptors";
import { LOCAL_FIRST_PROVIDER_IDS } from "./local-inference";

describe("engine descriptors", () => {
	it("covers exactly the frozen 10 providers and is serializable", () => {
		expect(ENGINE_DESCRIPTORS).toHaveLength(10);
		assertEngineDescriptorInvariants(LOCAL_FIRST_PROVIDER_IDS);
		expect([...ENGINE_DESCRIPTORS.map((d) => d.providerId)].sort()).toEqual(
			[...LOCAL_FIRST_PROVIDER_IDS].sort(),
		);
		for (const descriptor of ENGINE_DESCRIPTORS) {
			expect(JSON.parse(JSON.stringify(descriptor))).toEqual(descriptor);
			expect(ENGINE_DESCRIPTOR_BY_PROVIDER_ID[descriptor.providerId]).toBe(
				descriptor,
			);
		}
	});

	it("declares an effective default request timeout per provider", () => {
		for (const descriptor of ENGINE_DESCRIPTORS) {
			expect(descriptor.defaultTimeoutMs).toBeGreaterThan(0);
		}
		for (const id of [
			"vllm",
			"llamacpp",
			"seppia",
			"omlx",
			"ninfer-all",
			"qengine",
			"anthropic-compatible",
		]) {
			expect(resolveProviderDefaultTimeoutMs(id)).toBe(
				DEFAULT_LOCAL_INFERENCE_TIMEOUT_MS,
			);
		}
		for (const id of ["openai-compatible", "ollama", "lmstudio"]) {
			expect(resolveProviderDefaultTimeoutMs(id)).toBe(
				DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS,
			);
		}
		expect(resolveProviderDefaultTimeoutMs("unknown-provider")).toBe(
			DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS,
		);
	});

	it.each([
		[
			"ninfer-all",
			"anthropic-messages",
			"/v1/messages",
			"/v1/messages/count_tokens",
		],
		[
			"qengine",
			"anthropic-messages",
			"/v1/messages",
			"/v1/messages/count_tokens",
		],
		[
			"seppia",
			"anthropic-messages",
			"/v1/messages",
			"/v1/messages/count_tokens",
		],
		["omlx", "anthropic-messages", "/v1/messages", "/v1/messages/count_tokens"],
		[
			"anthropic-compatible",
			"anthropic-messages",
			"/v1/messages",
			"/v1/messages/count_tokens",
		],
		["vllm", "openai-chat", "/v1/chat/completions", "/tokenize"],
		[
			"llamacpp",
			"openai-chat",
			"/v1/chat/completions",
			"/v1/chat/completions/input_tokens",
		],
		["ollama", "ollama-chat", "/api/chat", undefined],
		["lmstudio", "openai-chat", "/v1/chat/completions", undefined],
		["openai-compatible", "openai-chat", "/v1/chat/completions", undefined],
	] as const)("%s keeps its API style, inference path and count route", (providerId, apiStyle, inferencePath, route) => {
		const descriptor = ENGINE_DESCRIPTOR_BY_PROVIDER_ID[providerId];
		expect(descriptor.apiStyle).toBe(apiStyle);
		expect(descriptor.inferencePath).toBe(inferencePath);
		expect(descriptor.tokenCount.route).toBe(route);
	});

	it("keeps thinking-off forms distinct per engine", () => {
		expect(formatEngineThinkingOffParameters("vllm")).toBe(
			'thinking_token_budget: 0, chat_template_kwargs: { "enable_thinking": false }',
		);
		expect(formatEngineThinkingOffParameters("llamacpp")).toBe(
			'reasoning_budget_tokens: 0, chat_template_kwargs: { "enable_thinking": false }',
		);
		expect(formatEngineThinkingOffParameters("qengine")).toBe(
			'thinking_budget: 0, chat_template_kwargs: { "enable_thinking": false }',
		);
		expect(formatEngineThinkingOffParameters("ollama")).toBe("think: false");
		expect(formatEngineThinkingOffParameters("ninfer-all")).toBe(
			'thinking: { type: "disabled" }, chat_template_kwargs: { "enable_thinking": false }',
		);
		for (const id of ["seppia", "omlx", "anthropic-compatible"])
			expect(formatEngineThinkingOffParameters(id)).toBe(
				'thinking: { type: "disabled" }',
			);
	});

	it("offers transport and thinking-off selection only for generic compatible endpoints", () => {
		for (const id of ["openai-compatible", "anthropic-compatible"] as const) {
			const descriptor = ENGINE_DESCRIPTOR_BY_PROVIDER_ID[id];
			expect(descriptor.thinking.selectableReasoningTransport).toBe(true);
			expect(descriptor.thinking.offFormatOptions?.length).toBeGreaterThan(0);
		}
		for (const descriptor of ENGINE_DESCRIPTORS) {
			if (
				descriptor.providerId === "openai-compatible" ||
				descriptor.providerId === "anthropic-compatible"
			)
				continue;
			expect(descriptor.thinking.selectableReasoningTransport).toBeUndefined();
			expect(descriptor.thinking.offFormatOptions).toBeUndefined();
			expect(
				resolveThinkingOffFormat(descriptor, { thinkingOffFormat: "none" })
					.format,
			).toBe(
				descriptor.thinking.offFormatOptions?.[0] ??
					resolveThinkingOffFormat(descriptor).defaultFormat,
			);
		}
	});

	it("derives selected JSON arguments and thinking-off summaries from descriptors", () => {
		expect(describeEngineThinkingArguments("vllm")).toMatchObject({
			formatLabel: "chat-template",
			budgetArgument: "thinking_token_budget",
			enableArgument: "chat_template_kwargs.enable_thinking",
		});
		expect(describeEngineThinkingArguments("ollama")).toMatchObject({
			enableArgument: "think",
		});
		expect(
			describeEngineThinkingArguments("ollama").budgetArgument,
		).toBeUndefined();
		expect(describeEngineThinkingArguments("qengine")).toMatchObject({
			budgetArgument: "thinking_budget",
		});
		expect(
			describeEngineThinkingArguments("openai-compatible", {
				thinkingBudgetField: "reasoning_budget_tokens",
			}),
		).toMatchObject({
			budgetArgument: "reasoning_budget_tokens",
		});

		const openai = ENGINE_DESCRIPTOR_BY_PROVIDER_ID["openai-compatible"];
		const anthropic = ENGINE_DESCRIPTOR_BY_PROVIDER_ID["anthropic-compatible"];
		expect(
			resolveThinkingOffFormat(openai, {
				thinkingOffFormat: "reasoning-effort",
			}),
		).toMatchObject({
			selectable: true,
			format: "reasoning-effort",
			defaultFormat: "chat-template",
		});
		expect(
			resolveThinkingOffFormat(openai, { thinkingOffFormat: "none" }),
		).toMatchObject({ format: "none" });
		expect(
			resolveThinkingOffFormat(anthropic, {
				thinkingOffFormat: "reasoning-effort",
			}),
		).toMatchObject({
			selectable: true,
			format: "reasoning-effort",
		});
		expect(
			resolveThinkingOffFormat(ENGINE_DESCRIPTOR_BY_PROVIDER_ID.vllm, {
				thinkingOffFormat: "none",
			}),
		).toMatchObject({
			selectable: false,
			format: "chat-template",
		});

		expect(describeThinkingOffArguments(openai, "chat-template")).toEqual({
			arguments: 'chat_template_kwargs: { "enable_thinking": false }',
		});
		expect(describeThinkingOffArguments(openai, "thinking")).toEqual({
			arguments: 'thinking: { "type": "disabled" }',
		});
		expect(describeThinkingOffArguments(openai, "reasoning-effort")).toEqual({
			arguments: 'reasoning_effort: "none"',
		});
		expect(describeThinkingOffArguments(anthropic, "reasoning-effort")).toEqual(
			{
				arguments: 'output_config: { "effort": "none" }',
			},
		);
		expect(
			describeThinkingOffArguments(openai, "reasoning-max-tokens"),
		).toEqual({
			arguments: 'reasoning: { "enabled": false }',
		});
		expect(describeThinkingOffArguments(openai, "none").warning).toMatch(
			/endpoint default/,
		);
	});

	it("offers every sampling field across all engine descriptors", () => {
		const all = [
			"temperature",
			"topP",
			"topK",
			"minP",
			"presencePenalty",
			"frequencyPenalty",
			"repeatPenalty",
		];
		for (const descriptor of Object.values(ENGINE_DESCRIPTOR_BY_PROVIDER_ID)) {
			expect(descriptor.sampling.fields).toEqual(all);
		}
		// The penalties are user-editable everywhere now; they are no longer
		// hidden as engine-defined settings.
		for (const id of [
			"ninfer-all",
			"qengine",
			"omlx",
			"anthropic-compatible",
		] as const) {
			const descriptor = ENGINE_DESCRIPTOR_BY_PROVIDER_ID[id];
			for (const field of [
				"minP",
				"presencePenalty",
				"frequencyPenalty",
				"repeatPenalty",
			]) {
				expect(descriptor.engineDefinedSettings).not.toContain(field);
			}
		}
		for (const id of ["omlx", "anthropic-compatible"] as const) {
			expect(
				ENGINE_DESCRIPTOR_BY_PROVIDER_ID[id].sampling.rejectUnsupported,
			).toBe(true);
		}
		expect(
			ENGINE_DESCRIPTOR_BY_PROVIDER_ID.vllm.sampling.repeatPenaltyWire,
		).toBe("repetition_penalty");
	});

	it("resolves aliases and falls back by declared protocol", () => {
		expect(getEngineDescriptor("ninfer")?.providerId).toBe("ninfer-all");
		expect(getEngineDescriptor("openai")?.providerId).toBe("openai-compatible");
		expect(getEngineDescriptor("llama.cpp")?.providerId).toBe("llamacpp");
		expect(resolveEngineDescriptor("custom").providerId).toBe(
			"openai-compatible",
		);
		expect(
			resolveEngineDescriptor("custom", { apiStyle: "anthropic-messages" })
				.providerId,
		).toBe("anthropic-compatible");
	});
});
