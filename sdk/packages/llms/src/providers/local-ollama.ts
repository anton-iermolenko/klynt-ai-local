import type { EngineDescriptor, LocalInferenceSettings } from "@cline/shared";

/** Ollama's /api/chat options object is independent of OpenAI sampler fields. */
export function normalizeOllamaRequest(
	body: Record<string, unknown>,
	descriptor: EngineDescriptor,
	settings: LocalInferenceSettings,
): Record<string, unknown> {
	const out = { ...body };
	const options = { ...((body.options as Record<string, unknown>) ?? {}) };
	const optionWire: Record<string, string> = {
		temperature: "temperature",
		topP: "top_p",
		topK: "top_k",
		minP: "min_p",
		repeatPenalty: "repeat_penalty",
		presencePenalty: "presence_penalty",
		frequencyPenalty: "frequency_penalty",
	};
	for (const [key, wire] of Object.entries({
		contextWindow: "num_ctx",
		maxOutputTokens: "num_predict",
	})) {
		const value = settings[key as keyof LocalInferenceSettings];
		if (value !== undefined) options[wire] = value;
	}
	for (const key of descriptor.sampling.fields) {
		const value = settings[key as keyof LocalInferenceSettings];
		if (value !== undefined) options[optionWire[key] ?? key] = value;
	}
	if (settings.supportsReasoning !== false) {
		if (
			settings.thinking === false ||
			settings.reasoningEffort === "none" ||
			settings.thinkingBudgetTokens === 0
		)
			out.think = false;
		else if (settings.reasoningEffort) out.think = settings.reasoningEffort;
		else if (settings.thinking !== undefined) out.think = settings.thinking;
		if (settings.thinkingBudgetTokens && settings.thinking !== false)
			throw new Error(
				"Ollama does not expose a thinking token budget; use thinking or reasoning effort",
			);
	} else delete out.think;
	return { ...out, options };
}
