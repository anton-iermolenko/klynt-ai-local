import {
	applyLocalModelProfile,
	COMPACTION_MODEL_PROFILE_ID,
	ENGINE_DESCRIPTORS,
	type LocalInferenceSettings,
} from "@cline/shared";
import { describe, expect, it } from "vitest";
import { normalizeLocalInferenceRequest } from "./local-inference";

const settingsFor = (
	descriptor: (typeof ENGINE_DESCRIPTORS)[number],
	overrides: Partial<LocalInferenceSettings> = {},
): LocalInferenceSettings => ({
	contextWindow: 32_000,
	maxOutputTokens: 2_000,
	inputTokenCounting: false,
	useServerTokenCounter: false,
	...overrides,
});

const body = {
	model: "local-model",
	messages: [{ role: "user", content: "hello" }],
	max_tokens: 1_000,
};

describe("engine descriptor regression — frozen 11 providers", () => {
	it.each(
		ENGINE_DESCRIPTORS.map((d) => [d.providerId, d] as const),
	)("%s keeps its frozen inference path, count route and thinking-off wire form", (_providerId, descriptor) => {
		const compaction = applyLocalModelProfile(
			settingsFor(descriptor),
			COMPACTION_MODEL_PROFILE_ID,
		);
		const out = normalizeLocalInferenceRequest(body, descriptor.engine, {
			...compaction,
			profileId: COMPACTION_MODEL_PROFILE_ID,
		});
		expect(out.model).toBe("local-model");
		expect(out.messages).toEqual(body.messages);
		switch (descriptor.thinking.offMode) {
			case "ollama-think-false":
				expect(out.think).toBe(false);
				break;
			case "qengine-thinking-budget-zero":
				expect(out.thinking_budget).toBe(0);
				expect(out.loop_guard).toBe(false);
				break;
			case "anthropic-thinking-object":
				expect(out.thinking).toEqual({ type: "disabled" });
				break;
			default:
				if (descriptor.thinking.budgetField === "thinking_token_budget") {
					expect(out.thinking_token_budget).toBe(0);
					expect(
						(out.chat_template_kwargs as Record<string, unknown>)
							?.enable_thinking,
					).toBe(false);
				} else if (
					descriptor.thinking.budgetField === "reasoning_budget_tokens"
				) {
					expect(out.reasoning_budget_tokens).toBe(0);
					expect(out.reasoning_effort).toBe("none");
				} else {
					expect(
						(out.chat_template_kwargs as Record<string, unknown>)
							?.enable_thinking,
					).toBe(false);
				}
		}
	});
});
