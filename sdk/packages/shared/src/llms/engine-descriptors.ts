import type {
	LocalFirstProviderId,
	LocalInferenceEngine,
	LocalInferenceOverrideField,
	LocalInferenceSettings,
} from "./local-inference";

export type EngineApiStyle =
	| "openai-chat"
	| "anthropic-messages"
	| "ollama-chat";
export type TokenCountKind = "none" | "tokenized" | "bounded" | "plugin";
export type EngineTokenCountAdapter =
	| "openai-input-tokens"
	| "messages-count-tokens"
	| "vllm-tokenize"
	| "litellm-token-counter"
	| "llama-input-tokens";
export type EngineTokenCountContextSource =
	| "response"
	| "models"
	| "props"
	| "show"
	| "settings";
export type EngineThinkingOffMode =
	| "anthropic-thinking-object"
	| "enable-thinking-false"
	| "ollama-think-false"
	| "qengine-thinking-budget-zero";
export type EngineThinkingTransport =
	| "chat-template"
	| "generic-compatible"
	| "typed-messages"
	| "ollama";
export type EngineThinkingBudgetMode =
	| "anthropic-object"
	| "top-level-field"
	| "compatible-field";
export type EngineThinkingBudgetField =
	| "thinking_budget"
	| "thinking_token_budget"
	| "reasoning_budget_tokens"
	| "none";
export type EngineReasoningFormat = NonNullable<
	LocalInferenceSettings["reasoningFormat"]
>;
export type EngineSamplingField =
	| "temperature"
	| "topP"
	| "topK"
	| "minP"
	| "presencePenalty"
	| "frequencyPenalty"
	| "repeatPenalty";
export type EngineTransportAdapter =
	| "llama.cpp-tokenizer"
	| "litellm-bounded-counter"
	| "ollama-options";

export interface EngineTokenCountDescriptor {
	kind: TokenCountKind;
	route?: string;
	adapter?: EngineTokenCountAdapter;
	responseField?: "input_tokens" | "count" | "total_tokens";
	contextSource?: EngineTokenCountContextSource;
	bufferTokens: 128 | 2048;
}

export interface EngineThinkingDescriptor {
	offMode: EngineThinkingOffMode;
	transport: EngineThinkingTransport;
	budgetMode?: EngineThinkingBudgetMode;
	budgetField?: EngineThinkingBudgetField;
	minBudgetTokens?: number;
	supportsPreserveThinking?: boolean;
	supportsReasoningEffort?: boolean;
	supportsThinkingBudget?: boolean;
	defaultReasoningFormat?: EngineReasoningFormat;
	reasoningFormatOptions?: readonly EngineReasoningFormat[];
	loopGuard?: boolean;
	removeReasoningEffort?: boolean;
	effortField?: "output_config";
	normalizeOutputConfig?: boolean;
	rejectsReasoningEffort?: boolean;
}

export interface EngineSamplingDescriptor {
	fields: readonly EngineSamplingField[];
	repeatPenaltyWire?: "repeat_penalty" | "repetition_penalty";
	rejectUnsupported?: boolean;
}

export interface EngineDiscoveryDescriptor {
	modelsPath?: string;
	selectedModelPath?: string;
	selectedModelFallbackPath?: string;
	selectedModelQueryParams?: readonly string[];
	selectedModelAutoload?: boolean;
	selectedModelMethod?: "GET" | "POST";
	selectedModelCollection?: "lmstudio" | "litellm";
	urlStyle?: "local-inference" | "ollama";
	headers?: "anthropic-version";
	defaultSettings?: Partial<LocalInferenceSettings>;
}

export interface EngineDescriptorCapabilities {
	assistantContinuation?: boolean;
	stripsEmptyTools?: boolean;
}

export interface EngineDescriptor {
	providerId: LocalFirstProviderId;
	displayName: string;
	engine: LocalInferenceEngine;
	apiStyle: EngineApiStyle;
	inferencePath: "/v1/chat/completions" | "/v1/messages" | "/api/chat";
	tokenCount: EngineTokenCountDescriptor;
	thinking: EngineThinkingDescriptor;
	sampling: EngineSamplingDescriptor;
	engineDefinedSettings: readonly LocalInferenceOverrideField[];
	discovery?: EngineDiscoveryDescriptor;
	transportAdapter?: EngineTransportAdapter;
	capabilities?: EngineDescriptorCapabilities;
}

const ALL_SAMPLING_FIELDS = [
	"temperature",
	"topP",
	"topK",
	"minP",
	"presencePenalty",
	"frequencyPenalty",
	"repeatPenalty",
] as const satisfies readonly EngineSamplingField[];

const MESSAGES_COUNT = {
	kind: "tokenized",
	route: "/v1/messages/count_tokens",
	adapter: "messages-count-tokens",
	responseField: "input_tokens",
	contextSource: "models",
	bufferTokens: 128,
} as const satisfies EngineTokenCountDescriptor;

const NO_COUNT_ESTIMATE = {
	kind: "none",
	contextSource: "settings",
	bufferTokens: 2048,
} as const satisfies EngineTokenCountDescriptor;

/** One descriptor per frozen local-first provider (D2). Pure and serializable. */
export const ENGINE_DESCRIPTORS = [
	{
		providerId: "ninfer-all",
		displayName: "ninfer-all",
		engine: "ninfer",
		apiStyle: "anthropic-messages",
		inferencePath: "/v1/messages",
		tokenCount: MESSAGES_COUNT,
		thinking: {
			offMode: "anthropic-thinking-object",
			transport: "chat-template",
			budgetMode: "anthropic-object",
			minBudgetTokens: 1024,
			supportsPreserveThinking: true,
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "chat-template",
			removeReasoningEffort: true,
		},
		sampling: { fields: ["temperature", "topP", "topK"] },
		engineDefinedSettings: [
			"reasoningFormat",
			"reasoningEffort",
			"thinkingBudgetField",
			"useServerTokenCounter",
			"repeatPenalty",
		],
		discovery: {
			modelsPath: "/v1/models",
			selectedModelPath: "/props",
			selectedModelQueryParams: ["model"],
			selectedModelAutoload: false,
		},
	} as const satisfies EngineDescriptor,
	{
		providerId: "qengine",
		displayName: "QEngine",
		engine: "qengine",
		apiStyle: "anthropic-messages",
		inferencePath: "/v1/messages",
		tokenCount: MESSAGES_COUNT,
		thinking: {
			offMode: "qengine-thinking-budget-zero",
			transport: "chat-template",
			budgetMode: "top-level-field",
			budgetField: "thinking_budget",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "chat-template",
			loopGuard: false,
		},
		sampling: { fields: ["temperature", "topP", "topK"] },
		engineDefinedSettings: [
			"reasoningFormat",
			"reasoningEffort",
			"thinkingBudgetField",
			"useServerTokenCounter",
			"preserveThinking",
			"repeatPenalty",
		],
		discovery: {
			modelsPath: "/v1/models",
			defaultSettings: { inputTokenCounting: true, supportsTools: true },
		},
	} as const satisfies EngineDescriptor,
	{
		providerId: "seppia",
		displayName: "Seppia",
		engine: "seppia",
		apiStyle: "anthropic-messages",
		inferencePath: "/v1/messages",
		tokenCount: MESSAGES_COUNT,
		thinking: {
			offMode: "anthropic-thinking-object",
			transport: "typed-messages",
			budgetMode: "anthropic-object",
			supportsReasoningEffort: false,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "thinking",
			rejectsReasoningEffort: true,
		},
		sampling: { fields: ALL_SAMPLING_FIELDS },
		engineDefinedSettings: [
			"reasoningFormat",
			"reasoningEffort",
			"thinkingBudgetField",
			"useServerTokenCounter",
		],
		discovery: { modelsPath: "/v1/models" },
	} as const satisfies EngineDescriptor,
	{
		providerId: "omlx",
		displayName: "oMLX",
		engine: "omlx",
		apiStyle: "anthropic-messages",
		inferencePath: "/v1/messages",
		tokenCount: MESSAGES_COUNT,
		thinking: {
			offMode: "anthropic-thinking-object",
			transport: "typed-messages",
			budgetMode: "anthropic-object",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "thinking",
			effortField: "output_config",
		},
		sampling: {
			fields: ["temperature", "topP", "topK"],
			rejectUnsupported: true,
		},
		engineDefinedSettings: [
			"reasoningFormat",
			"repeatPenalty",
			"minP",
			"presencePenalty",
			"frequencyPenalty",
			"useServerTokenCounter",
		],
		discovery: { modelsPath: "/v1/models" },
	} as const satisfies EngineDescriptor,
	{
		providerId: "anthropic-compatible",
		displayName: "Anthropic-compatible",
		engine: "anthropic-compatible",
		apiStyle: "anthropic-messages",
		inferencePath: "/v1/messages",
		tokenCount: NO_COUNT_ESTIMATE,
		thinking: {
			offMode: "anthropic-thinking-object",
			transport: "typed-messages",
			budgetMode: "anthropic-object",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "thinking",
			reasoningFormatOptions: ["thinking", "reasoning-effort", "none"],
			effortField: "output_config",
			normalizeOutputConfig: true,
		},
		sampling: {
			fields: ["temperature", "topP", "topK"],
			rejectUnsupported: true,
		},
		engineDefinedSettings: [
			"thinkingBudgetField",
			"useServerTokenCounter",
			"minP",
			"presencePenalty",
			"frequencyPenalty",
			"repeatPenalty",
		],
		discovery: {
			modelsPath: "/v1/models",
			headers: "anthropic-version",
		},
	} as const satisfies EngineDescriptor,
	{
		providerId: "vllm",
		displayName: "vLLM",
		engine: "vllm",
		apiStyle: "openai-chat",
		inferencePath: "/v1/chat/completions",
		tokenCount: {
			kind: "tokenized",
			route: "/tokenize",
			adapter: "vllm-tokenize",
			responseField: "count",
			contextSource: "response",
			bufferTokens: 128,
		},
		thinking: {
			offMode: "enable-thinking-false",
			transport: "chat-template",
			budgetMode: "top-level-field",
			budgetField: "thinking_token_budget",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "chat-template",
		},
		sampling: {
			fields: ALL_SAMPLING_FIELDS,
			repeatPenaltyWire: "repetition_penalty",
		},
		engineDefinedSettings: [
			"reasoningFormat",
			"thinkingBudgetField",
			"useServerTokenCounter",
		],
		discovery: { modelsPath: "/v1/models" },
		capabilities: { assistantContinuation: true, stripsEmptyTools: true },
	} as const satisfies EngineDescriptor,
	{
		providerId: "llamacpp",
		displayName: "llama.cpp",
		engine: "llama.cpp",
		apiStyle: "openai-chat",
		inferencePath: "/v1/chat/completions",
		tokenCount: {
			kind: "tokenized",
			route: "/v1/chat/completions/input_tokens",
			adapter: "llama-input-tokens",
			responseField: "input_tokens",
			contextSource: "models",
			bufferTokens: 128,
		},
		thinking: {
			offMode: "enable-thinking-false",
			transport: "chat-template",
			budgetMode: "top-level-field",
			budgetField: "reasoning_budget_tokens",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "chat-template",
		},
		sampling: {
			fields: ALL_SAMPLING_FIELDS,
			repeatPenaltyWire: "repeat_penalty",
		},
		engineDefinedSettings: [
			"reasoningFormat",
			"thinkingBudgetField",
			"useServerTokenCounter",
		],
		discovery: {
			modelsPath: "/v1/models",
			selectedModelPath: "/props",
			selectedModelQueryParams: ["model"],
			selectedModelAutoload: false,
		},
		transportAdapter: "llama.cpp-tokenizer",
	} as const satisfies EngineDescriptor,
	{
		providerId: "ollama",
		displayName: "Ollama",
		engine: "ollama",
		apiStyle: "ollama-chat",
		inferencePath: "/api/chat",
		tokenCount: {
			kind: "none",
			contextSource: "show",
			bufferTokens: 2048,
		},
		thinking: {
			offMode: "ollama-think-false",
			transport: "ollama",
			supportsReasoningEffort: true,
			supportsThinkingBudget: false,
		},
		sampling: { fields: ALL_SAMPLING_FIELDS },
		engineDefinedSettings: [
			"reasoningFormat",
			"thinkingBudgetField",
			"thinkingBudgetTokens",
			"preserveThinking",
			"useServerTokenCounter",
		],
		discovery: {
			modelsPath: "/api/tags",
			selectedModelPath: "/api/show",
			selectedModelMethod: "POST",
			urlStyle: "ollama",
		},
		transportAdapter: "ollama-options",
	} as const satisfies EngineDescriptor,
	{
		providerId: "lmstudio",
		displayName: "LM Studio",
		engine: "lmstudio",
		apiStyle: "openai-chat",
		inferencePath: "/v1/chat/completions",
		tokenCount: {
			kind: "none",
			contextSource: "models",
			bufferTokens: 2048,
		},
		thinking: {
			offMode: "enable-thinking-false",
			transport: "generic-compatible",
			budgetMode: "compatible-field",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "chat-template",
			reasoningFormatOptions: [
				"chat-template",
				"thinking",
				"reasoning-effort",
				"reasoning-max-tokens",
				"none",
			],
		},
		sampling: {
			fields: ALL_SAMPLING_FIELDS,
			repeatPenaltyWire: "repeat_penalty",
		},
		engineDefinedSettings: ["useServerTokenCounter", "preserveThinking"],
		discovery: {
			modelsPath: "/v1/models",
			selectedModelPath: "/api/v1/models",
			selectedModelFallbackPath: "/api/v0/models",
			selectedModelCollection: "lmstudio",
		},
	} as const satisfies EngineDescriptor,
	{
		providerId: "litellm",
		displayName: "LiteLLM",
		engine: "litellm",
		apiStyle: "openai-chat",
		inferencePath: "/v1/chat/completions",
		tokenCount: {
			kind: "bounded",
			route: "/utils/token_counter",
			adapter: "litellm-token-counter",
			responseField: "total_tokens",
			contextSource: "settings",
			bufferTokens: 2048,
		},
		thinking: {
			offMode: "anthropic-thinking-object",
			transport: "generic-compatible",
			budgetMode: "compatible-field",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "thinking",
			reasoningFormatOptions: [
				"chat-template",
				"thinking",
				"reasoning-effort",
				"reasoning-max-tokens",
				"none",
			],
		},
		sampling: {
			fields: ALL_SAMPLING_FIELDS,
			repeatPenaltyWire: "repeat_penalty",
		},
		engineDefinedSettings: ["preserveThinking"],
		discovery: {
			modelsPath: "/v1/models",
			selectedModelPath: "/model/info",
			selectedModelQueryParams: ["model"],
			selectedModelCollection: "litellm",
		},
		transportAdapter: "litellm-bounded-counter",
	} as const satisfies EngineDescriptor,
	{
		providerId: "openai-compatible",
		displayName: "OpenAI Compatible",
		engine: "openai-compatible",
		apiStyle: "openai-chat",
		inferencePath: "/v1/chat/completions",
		tokenCount: NO_COUNT_ESTIMATE,
		thinking: {
			offMode: "enable-thinking-false",
			transport: "generic-compatible",
			budgetMode: "compatible-field",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "chat-template",
			reasoningFormatOptions: [
				"chat-template",
				"thinking",
				"reasoning-effort",
				"reasoning-max-tokens",
				"none",
			],
		},
		sampling: {
			fields: ALL_SAMPLING_FIELDS,
			repeatPenaltyWire: "repeat_penalty",
		},
		engineDefinedSettings: ["useServerTokenCounter", "preserveThinking"],
		discovery: { modelsPath: "/v1/models" },
	} as const satisfies EngineDescriptor,
] as const satisfies readonly EngineDescriptor[];

export type EngineDescriptorProviderId =
	(typeof ENGINE_DESCRIPTORS)[number]["providerId"];

export const ENGINE_DESCRIPTOR_BY_PROVIDER_ID = Object.fromEntries(
	ENGINE_DESCRIPTORS.map((descriptor) => [descriptor.providerId, descriptor]),
) as unknown as Readonly<Record<EngineDescriptorProviderId, EngineDescriptor>>;

/** Canonical provider id -> descriptor. `llama.cpp` and alias inputs are accepted. */
export function getEngineDescriptor(
	providerOrEngine: string | undefined,
): EngineDescriptor | undefined {
	if (!providerOrEngine) return undefined;
	const normalized = providerOrEngine.trim().toLowerCase();
	const direct =
		ENGINE_DESCRIPTOR_BY_PROVIDER_ID[normalized as EngineDescriptorProviderId];
	if (direct) return direct;
	if (normalized === "openai")
		return ENGINE_DESCRIPTOR_BY_PROVIDER_ID["openai-compatible"];
	if (normalized === "ninfer")
		return ENGINE_DESCRIPTOR_BY_PROVIDER_ID["ninfer-all"];
	return ENGINE_DESCRIPTORS.find(
		(descriptor) => descriptor.engine === normalized,
	);
}

/** Unknown custom providers use the OpenAI descriptor unless Anthropic is declared. */
export function resolveEngineDescriptor(
	providerOrEngine: string | undefined,
	options: { apiStyle?: EngineApiStyle } = {},
): EngineDescriptor {
	return (
		getEngineDescriptor(providerOrEngine) ??
		(options.apiStyle === "anthropic-messages"
			? ENGINE_DESCRIPTOR_BY_PROVIDER_ID["anthropic-compatible"]
			: ENGINE_DESCRIPTOR_BY_PROVIDER_ID["openai-compatible"])
	);
}

export function isEngineDefinedSetting(
	descriptor: EngineDescriptor | undefined,
	field: LocalInferenceOverrideField,
): boolean {
	return descriptor?.engineDefinedSettings.includes(field) ?? false;
}

/** Count-only and normal transports share this route suffix check. */
export function engineInferenceSuffix(descriptor: EngineDescriptor): string {
	return descriptor.inferencePath.replace(/^\/(?:v1|api)/, "");
}

/** Human-readable form of the engine-owned thinking-off wire controls. */
export function formatEngineThinkingOffParameters(
	providerOrEngine: string | undefined,
): string {
	const descriptor = resolveEngineDescriptor(providerOrEngine);
	switch (descriptor.thinking.offMode) {
		case "ollama-think-false":
			return "think: false";
		case "qengine-thinking-budget-zero":
			return "thinking_budget: 0";
		case "anthropic-thinking-object":
			return 'thinking: { type: "disabled" }';
		default:
			if (descriptor.thinking.budgetField === "thinking_token_budget")
				return "thinking_token_budget: 0, enable_thinking: false";
			if (descriptor.thinking.budgetField === "reasoning_budget_tokens")
				return "reasoning_budget_tokens: 0";
			return 'enable_thinking: false, reasoning_effort: "none"';
	}
}

/** Test-time invariant: every frozen provider has exactly one coherent descriptor. */
export function assertEngineDescriptorInvariants(
	expectedProviderIds: readonly string[],
): void {
	const ids = ENGINE_DESCRIPTORS.map((descriptor) => descriptor.providerId);
	if (new Set(ids).size !== ids.length)
		throw new Error("Duplicate engine descriptor provider id");
	const expected = [...expectedProviderIds].sort();
	const actual = [...ids].sort();
	if (JSON.stringify(expected) !== JSON.stringify(actual))
		throw new Error(
			"Engine descriptors must cover exactly the frozen provider ids",
		);
	for (const descriptor of ENGINE_DESCRIPTORS) {
		const tokenCount = descriptor.tokenCount;
		if (tokenCount.kind === "tokenized" || tokenCount.kind === "bounded") {
			if (!tokenCount.route)
				throw new Error(
					`${descriptor.providerId} token counter requires a route`,
				);
			if (!tokenCount.adapter || !tokenCount.responseField)
				throw new Error(
					`${descriptor.providerId} token counter requires an adapter and response field`,
				);
		}
		if (
			descriptor.apiStyle === "ollama-chat" &&
			descriptor.thinking.offMode !== "ollama-think-false"
		)
			throw new Error(
				`${descriptor.providerId} Ollama needs the Ollama thinking adapter`,
			);
	}
}
