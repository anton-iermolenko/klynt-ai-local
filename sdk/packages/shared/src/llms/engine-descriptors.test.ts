import { describe, expect, it } from "vitest";
import {
	assertEngineDescriptorInvariants,
	ENGINE_DESCRIPTOR_BY_PROVIDER_ID,
	ENGINE_DESCRIPTORS,
	formatEngineThinkingOffParameters,
	getEngineDescriptor,
	resolveEngineDescriptor,
} from "./engine-descriptors";
import { LOCAL_FIRST_PROVIDER_IDS } from "./local-inference";

describe("engine descriptors", () => {
	it("covers exactly the frozen 11 providers and is serializable", () => {
		expect(ENGINE_DESCRIPTORS).toHaveLength(11);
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
		["anthropic-compatible", "anthropic-messages", "/v1/messages", undefined],
		["vllm", "openai-chat", "/v1/chat/completions", "/tokenize"],
		[
			"llamacpp",
			"openai-chat",
			"/v1/chat/completions",
			"/v1/chat/completions/input_tokens",
		],
		["ollama", "ollama-chat", "/api/chat", undefined],
		["lmstudio", "openai-chat", "/v1/chat/completions", undefined],
		["litellm", "openai-chat", "/v1/chat/completions", "/utils/token_counter"],
		["openai-compatible", "openai-chat", "/v1/chat/completions", undefined],
	] as const)("%s keeps its API style, inference path and count route", (providerId, apiStyle, inferencePath, route) => {
		const descriptor = ENGINE_DESCRIPTOR_BY_PROVIDER_ID[providerId];
		expect(descriptor.apiStyle).toBe(apiStyle);
		expect(descriptor.inferencePath).toBe(inferencePath);
		expect(descriptor.tokenCount.route).toBe(route);
	});

	it("keeps thinking-off forms distinct per engine", () => {
		expect(formatEngineThinkingOffParameters("vllm")).toBe(
			"thinking_token_budget: 0, enable_thinking: false",
		);
		expect(formatEngineThinkingOffParameters("llamacpp")).toBe(
			"reasoning_budget_tokens: 0",
		);
		expect(formatEngineThinkingOffParameters("qengine")).toBe(
			"thinking_budget: 0",
		);
		expect(formatEngineThinkingOffParameters("ollama")).toBe("think: false");
		for (const id of ["ninfer-all", "seppia", "omlx", "anthropic-compatible"])
			expect(formatEngineThinkingOffParameters(id)).toBe(
				'thinking: { type: "disabled" }',
			);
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
