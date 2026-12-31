import {
	type EngineDescriptor,
	type LocalInferenceSettings,
	resolveReasoningTransportFormat,
} from "@cline/shared";
import { applyOpenAiStyleControls } from "./local-openai";
import { claudeRejectsDisabledThinking } from "./model-facts";

/** Shared Anthropic Messages codec, driven by the engine descriptor. */
export function normalizeAnthropicMessagesRequest(
	body: Record<string, unknown>,
	descriptor: EngineDescriptor,
	settings: LocalInferenceSettings,
): Record<string, unknown> {
	const out = { ...body };
	if (descriptor.thinking.transport === "chat-template") {
		// Native Messages endpoints that still accept chat-template controls.
		delete out.thinking;
		if (descriptor.thinking.loopGuard !== undefined)
			out.loop_guard = descriptor.thinking.loopGuard;
		applyOpenAiStyleControls(out, descriptor, settings, false);
		return out;
	}
	return normalizeTypedMessagesRequest(out, descriptor, settings);
}

/** Typed Messages controls: thinking objects, output_config effort and OpenAI samplers. */
function normalizeTypedMessagesRequest(
	out: Record<string, unknown>,
	descriptor: EngineDescriptor,
	settings: LocalInferenceSettings,
): Record<string, unknown> {
	const supplied =
		out.max_completion_tokens ?? out.max_tokens ?? settings.maxOutputTokens;
	if (typeof supplied === "number")
		out.max_tokens = Math.min(supplied, settings.maxOutputTokens ?? supplied);
	delete out.max_completion_tokens;
	// SDK defaults must not override an unknown local model's thinking default.
	delete out.thinking;
	delete out.reasoning_effort;
	const format = resolveReasoningTransportFormat(
		descriptor,
		settings.reasoningFormat,
	);
	if (descriptor.thinking.normalizeOutputConfig) {
		delete out.reasoning;
		if (out.output_config && typeof out.output_config === "object") {
			const outputConfig = {
				...(out.output_config as Record<string, unknown>),
			};
			delete outputConfig.effort;
			if (Object.keys(outputConfig).length) out.output_config = outputConfig;
			else delete out.output_config;
		}
	}
	const kwargs = {
		...((out.chat_template_kwargs as Record<string, unknown>) ?? {}),
	};
	// Compaction's shared serializer may already have supplied this toggle.
	const templateThinking = kwargs.enable_thinking;
	delete kwargs.enable_thinking;
	delete kwargs.reasoning_effort;
	if (Object.keys(kwargs).length)
		throw new Error(
			`${descriptor.engine} counted Messages does not support per-request chat template overrides`,
		);
	delete out.chat_template_kwargs;

	const locked = settings.compactionSummary === true;
	// These models cannot turn thinking off; low effort is the closest request.
	const alwaysThinks = claudeRejectsDisabledThinking(
		typeof out.model === "string" ? out.model : undefined,
	);
	const effort = settings.reasoningEffort;
	const enabled = locked
		? false
		: (settings.thinking ??
			(effort === "none" ||
			effort === "off" ||
			settings.thinkingBudgetTokens === 0
				? false
				: typeof templateThinking === "boolean"
					? templateThinking
					: undefined));
	if (locked && format === "reasoning-effort") {
		// Compaction selection: Anthropic-compatible effort-off uses output_config
		// and never sends a thinking object alongside it.
		delete out.thinking;
		delete out.reasoning_effort;
		if (
			descriptor.thinking.effortField === "output_config" ||
			descriptor.thinking.normalizeOutputConfig
		)
			out.output_config = {
				...((out.output_config as Record<string, unknown> | undefined) ?? {}),
				effort: alwaysThinks ? "low" : "none",
			};
	} else if (
		format !== "none" &&
		(locked || settings.supportsReasoning !== false)
	) {
		const budget =
			enabled === false || format === "reasoning-effort"
				? 0
				: settings.thinkingBudgetTokens;
		if (
			descriptor.thinking.normalizeOutputConfig &&
			budget &&
			effort &&
			!["none", "off"].includes(effort)
		)
			throw new Error(
				"Choose either a thinking token budget or a reasoning effort; sending both can override the budget",
			);
		if (
			budget &&
			typeof out.max_tokens === "number" &&
			budget >= out.max_tokens
		)
			throw new Error(
				"Thinking budget must leave room within the total output allowance",
			);
		if (enabled === false && alwaysThinks)
			out.output_config = {
				...((out.output_config as object) ?? {}),
				effort: "low",
			};
		else if (enabled === false) out.thinking = { type: "disabled" };
		else if (budget) out.thinking = { type: "enabled", budget_tokens: budget };
		else if (enabled === true) out.thinking = { type: "adaptive" };
		if (enabled !== false && effort && !["none", "off"].includes(effort)) {
			if (descriptor.thinking.rejectsReasoningEffort)
				throw new Error(
					`${descriptor.displayName} Messages supports thinking on/off and a budget, not reasoning effort`,
				);
			if (descriptor.thinking.effortField === "output_config")
				out.output_config = {
					...((out.output_config as object) ?? {}),
					effort,
				};
		}
	}
	const samplingWire: Record<string, string> = {
		temperature: "temperature",
		topP: "top_p",
		topK: "top_k",
		minP: "min_p",
		presencePenalty: "presence_penalty",
		frequencyPenalty: "frequency_penalty",
		repeatPenalty: descriptor.sampling.repeatPenaltyWire ?? "repeat_penalty",
	};
	for (const [key, wire] of Object.entries(samplingWire)) {
		const value = settings[key as keyof LocalInferenceSettings];
		if (
			descriptor.sampling.fields.includes(
				key as (typeof descriptor.sampling.fields)[number],
			)
		) {
			if (value !== undefined) out[wire] = value;
		} else if (
			descriptor.sampling.rejectUnsupported &&
			(value !== undefined || out[wire] !== undefined)
		)
			throw new Error(
				`${descriptor.displayName} Messages does not support ${wire}; configure it on the server instead`,
			);
	}
	return out;
}
