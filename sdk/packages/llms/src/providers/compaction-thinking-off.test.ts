import { describe, expect, it } from "vitest";
import { normalizeLocalInferenceRequest } from "./local-inference";

const body = {
	model: "fixture",
	messages: [{ role: "user", content: "hello" }],
	max_tokens: 4000,
};
const base = {
	contextWindow: 100_000,
	maxOutputTokens: 8000,
	compactionSummary: true as const,
	thinking: true,
	thinkingBudgetTokens: 500,
	reasoningEffort: "high",
};
const reasoningKeys = [
	"thinking",
	"reasoning_effort",
	"reasoning",
	"chat_template_kwargs",
	"output_config",
	"thinking_budget",
	"thinking_token_budget",
	"reasoning_budget_tokens",
];

const expectedOpenAi: Record<string, Record<string, unknown> | undefined> = {
	"chat-template": { chat_template_kwargs: { enable_thinking: false } },
	thinking: { thinking: { type: "disabled" } },
	"reasoning-effort": { reasoning_effort: "none" },
	"reasoning-max-tokens": { reasoning: { enabled: false } },
	none: undefined,
};

const expectedAnthropic: Record<string, Record<string, unknown> | undefined> = {
	thinking: { thinking: { type: "disabled" } },
	"reasoning-effort": { output_config: { effort: "none" } },
	none: undefined,
};

describe.each([
	["openai-compatible", expectedOpenAi],
	["anthropic-compatible", expectedAnthropic],
] as const)("%s compaction thinking-off wire shapes", (engine, expected) => {
	it.each(
		Object.entries(expected),
	)("sends exactly the %s shape", (format, shape) => {
		const result = normalizeLocalInferenceRequest(body, engine, {
			...base,
			reasoningFormat: format as keyof typeof expected,
		});
		for (const key of reasoningKeys) {
			if (shape && key in shape) expect(result[key]).toEqual(shape[key]);
			else expect(result).not.toHaveProperty(key);
		}
		if (format === "none") expect(result).not.toHaveProperty("output_config");
	});
});

it("keeps normal execution requests on the selected transport instead of compaction forcing", () => {
	const result = normalizeLocalInferenceRequest(body, "openai-compatible", {
		...base,
		compactionSummary: false,
		reasoningFormat: "reasoning-effort",
		thinking: true,
		thinkingBudgetTokens: undefined,
	});
	expect(result).toMatchObject({ reasoning_effort: "high" });
	expect(result).not.toHaveProperty("chat_template_kwargs");
});
