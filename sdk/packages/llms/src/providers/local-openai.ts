import {
	type EngineDescriptor,
	type LocalInferenceSettings,
	resolveReasoningTransportFormat,
} from "@cline/shared";
import { isOpenAIReasoningEraModelId } from "./model-facts";
import { encodeCompatibleNestedReasoning } from "./routing/reasoning-codecs";

/** Shared OpenAI-compatible request codec, driven only by the engine descriptor. */
export function normalizeOpenAiChatRequest(
	body: Record<string, unknown>,
	descriptor: EngineDescriptor,
	settings: LocalInferenceSettings,
	continueAssistantMessage = false,
): Record<string, unknown> {
	const out = { ...body };
	applyOpenAiStyleControls(out, descriptor, settings, continueAssistantMessage);
	return out;
}

/** Shared reasoning, sampling and output controls for chat-template style local APIs. */
export function applyOpenAiStyleControls(
	out: Record<string, unknown>,
	descriptor: EngineDescriptor,
	settings: LocalInferenceSettings,
	continueAssistantMessage = false,
): void {
	if (continueAssistantMessage) {
		const messages = out.messages as
			| { role?: string; content?: unknown }[]
			| undefined;
		const last = messages?.at(-1);
		if (
			!descriptor.capabilities?.assistantContinuation ||
			last?.role !== "assistant" ||
			typeof last.content !== "string" ||
			!last.content
		)
			throw new Error(
				"Assistant continuation requires an intact final assistant text prefix on native vLLM",
			);
		out.continue_final_message = true;
		out.add_generation_prompt = false;
	}

	const kwargs = {
		...((out.chat_template_kwargs as Record<string, unknown>) ?? {}),
	};
	const samplingWire: Record<string, string> = {
		temperature: "temperature",
		topP: "top_p",
		topK: "top_k",
		minP: "min_p",
		presencePenalty: "presence_penalty",
		frequencyPenalty: "frequency_penalty",
		repeatPenalty: descriptor.sampling.repeatPenaltyWire ?? "repeat_penalty",
	};
	for (const key of descriptor.sampling.fields) {
		const value = settings[key as keyof LocalInferenceSettings];
		const wire = samplingWire[key];
		if (wire && value !== undefined && out[wire] === undefined)
			out[wire] = value;
	}
	const supplied =
		out.max_completion_tokens ?? out.max_tokens ?? settings.maxOutputTokens;
	if (typeof supplied === "number") {
		// OpenAI's reasoning-era models reject `max_tokens` and require
		// `max_completion_tokens`; the vendor wire transform already renamed
		// the allowance for matching model ids. Keep the completion-token
		// spelling for those ids instead of collapsing back, so an
		// OpenAI-compatible gateway does not receive a body it must reject.
		// Every other engine keeps its historical `max_tokens` wire format.
		if (
			typeof out.model === "string" &&
			isOpenAIReasoningEraModelId(out.model)
		) {
			out.max_completion_tokens = Math.min(
				supplied,
				settings.maxOutputTokens ?? supplied,
			);
			delete out.max_tokens;
		} else {
			out.max_tokens = Math.min(supplied, settings.maxOutputTokens ?? supplied);
			delete out.max_completion_tokens;
		}
	}

	const compatible = descriptor.thinking.transport === "generic-compatible";
	const selectableOffFormat =
		(descriptor.thinking.offFormatOptions?.length ?? 0) > 0;
	const format = resolveReasoningTransportFormat(
		descriptor,
		settings.reasoningFormat,
	);
	if (
		settings.supportsReasoning === false ||
		(compatible && format === "none")
	) {
		// Keep stored controls recoverable without sending unsupported parameters.
		delete out.thinking;
		delete out.reasoning_effort;
		delete out.reasoning;
		delete out.thinking_token_budget;
		delete out.thinking_budget;
		delete out.reasoning_budget_tokens;
		delete kwargs.enable_thinking;
		delete kwargs.reasoning_effort;
	} else if (
		(selectableOffFormat || compatible) &&
		settings.compactionSummary === true
	) {
		// Compaction selects exactly one thinking-off wire shape.
		delete out.thinking;
		delete out.reasoning_effort;
		delete out.reasoning;
		delete out.thinking_token_budget;
		delete out.thinking_budget;
		delete out.reasoning_budget_tokens;
		delete kwargs.enable_thinking;
		delete kwargs.reasoning_effort;
		if (format === "chat-template") kwargs.enable_thinking = false;
		else if (format === "thinking") out.thinking = { type: "disabled" };
		else if (format === "reasoning-effort") out.reasoning_effort = "none";
		else if (format === "reasoning-max-tokens")
			out.reasoning = { enabled: false };
	} else if (compatible && format === "reasoning-max-tokens") {
		delete out.thinking;
		delete out.reasoning_effort;
		delete out.thinking_token_budget;
		delete out.thinking_budget;
		delete out.reasoning_budget_tokens;
		delete kwargs.enable_thinking;
		delete kwargs.reasoning_effort;
		delete out.reasoning;
		const reasoning = encodeCompatibleNestedReasoning(settings, out.max_tokens);
		if (reasoning) out.reasoning = reasoning;
	} else {
		const effort =
			settings.reasoningEffort ??
			(settings.thinking === true && out.reasoning_effort === "none"
				? undefined
				: out.reasoning_effort);
		const enabled =
			settings.compactionSummary === true
				? false
				: (settings.thinking ??
					(effort === "none" || settings.thinkingBudgetTokens === 0
						? false
						: undefined));
		if (enabled !== undefined && (!compatible || format === "chat-template"))
			kwargs.enable_thinking = enabled;
		if (effort !== undefined) {
			out.reasoning_effort = enabled === false ? "none" : effort;
			// vLLM merges this field during chat inference; tokenize has no top-level effort.
			if (!compatible || format === "chat-template")
				kwargs.reasoning_effort = out.reasoning_effort;
		}
		if (enabled === false) {
			out.reasoning_effort = "none";
			if (!compatible || format === "chat-template")
				kwargs.reasoning_effort = "none";
		}
		if (
			compatible &&
			format === "thinking" &&
			enabled === true &&
			settings.thinkingBudgetTokens === undefined
		)
			throw new Error(
				"Thinking-object format requires a positive token budget to enable thinking",
			);
		if (
			compatible &&
			format === "reasoning-effort" &&
			enabled === true &&
			effort === undefined
		)
			throw new Error(
				"Choose a supported reasoning effort to enable thinking on this server",
			);
		if (settings.thinkingBudgetTokens !== undefined || enabled === false) {
			const budget = enabled === false ? 0 : settings.thinkingBudgetTokens!;
			if (
				typeof out.max_tokens === "number" &&
				budget >= out.max_tokens &&
				budget > 0
			)
				throw new Error(
					"Thinking budget must leave room within the total output allowance",
				);
			const budgetMode = descriptor.thinking.budgetMode;
			if (budgetMode === "anthropic-object") {
				if (budget > 0) {
					if (
						descriptor.thinking.minBudgetTokens !== undefined &&
						budget < descriptor.thinking.minBudgetTokens
					)
						throw new Error(
							`${descriptor.displayName} Messages thinking budget must be at least ${descriptor.thinking.minBudgetTokens.toLocaleString("en-US")} tokens`,
						);
					out.thinking = { type: "enabled", budget_tokens: budget };
				} else out.thinking = { type: "disabled" };
			} else if (budgetMode === "compatible-field") {
				if (format === "thinking")
					out.thinking =
						enabled === false
							? { type: "disabled" }
							: { type: "enabled", budget_tokens: budget };
				else if (
					settings.thinkingBudgetField &&
					settings.thinkingBudgetField !== "none"
				)
					out[settings.thinkingBudgetField] = budget;
				else if (budget > 0)
					throw new Error(
						"Select a supported provider thinking budget field before setting a token budget",
					);
			} else if (
				descriptor.thinking.budgetField &&
				descriptor.thinking.budgetField !== "none"
			) {
				out[descriptor.thinking.budgetField] = budget;
			}
		}
	}
	if (descriptor.thinking.removeReasoningEffort) {
		delete out.reasoning_effort;
		if (settings.thinking === false) out.thinking = { type: "disabled" };
		if (
			descriptor.thinking.supportsPreserveThinking &&
			settings.preserveThinking !== undefined
		)
			kwargs.preserve_thinking = settings.preserveThinking;
	}
	if (compatible && format === "thinking") delete out.reasoning_effort;
	if (
		settings.compactionSummary === true &&
		(!compatible || format === "chat-template")
	)
		kwargs.enable_thinking = false;
	// OpenAI rejects sampling parameters on reasoning-era models unless the
	// wire effort is explicitly "none" (GPT-5.1+/GPT-6 Sol/Luna accept them
	// only there; gpt-5, gpt-5-mini/nano and GPT-6 Astra reject them at any
	// setting). Omit the fields rather than substituting the default — some
	// models reject the parameter at any value. Local engines never serve
	// these model ids, so this only affects OpenAI-compatible gateways.
	if (
		typeof out.model === "string" &&
		isOpenAIReasoningEraModelId(out.model) &&
		out.reasoning_effort !== "none"
	) {
		delete out.temperature;
		delete out.top_p;
		delete out.logprobs;
		delete out.top_logprobs;
	}
	if (Object.keys(kwargs).length) out.chat_template_kwargs = kwargs;
	else delete out.chat_template_kwargs;
	if (
		descriptor.capabilities?.stripsEmptyTools &&
		Array.isArray(out.tools) &&
		out.tools.length === 0
	) {
		if (out.tool_choice && out.tool_choice !== "none")
			throw new Error("Tool choice requires nonempty tools");
		delete out.tools;
	}
	if (
		["truncate_prompt_tokens", "kv_transfer_params", "ec_transfer_params"].some(
			(key) => out[key] != null,
		)
	)
		throw new Error(
			"Prompt truncation and transferred prompt inputs are unsupported by native preflight counting",
		);
}
