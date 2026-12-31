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
export type EngineTransportAdapter = "llama.cpp-tokenizer" | "ollama-options";

export interface EngineTokenCountDescriptor {
	kind: TokenCountKind;
	route?: string;
	adapter?: EngineTokenCountAdapter;
	responseField?: "input_tokens" | "count" | "total_tokens";
	contextSource?: EngineTokenCountContextSource;
	bufferTokens: 128 | 2048;
	/**
	 * When set, count requests send only these body fields. Strict
	 * Anthropic-spec gateways reject inference-only fields on
	 * count_tokens with HTTP 400 ("Extra inputs are not permitted");
	 * engines whose own servers accept the full inference body leave this
	 * unset.
	 */
	countBodyFields?: readonly string[];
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
	/** Explicit capability: generic endpoints may select a transport; known engines are fixed. */
	selectableReasoningTransport?: boolean;
	budgetFieldOptions?: readonly EngineThinkingBudgetField[];
	offFormatOptions?: readonly EngineReasoningFormat[];
	defaultOffFormat?: EngineReasoningFormat;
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
	selectedModelCollection?: "lmstudio";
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
	/** Default response-header timeout when no per-provider override is set. */
	defaultTimeoutMs: number;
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

// Anthropic Messages count_tokens reads the prompt and tool definitions,
// never the output allowance or sampling controls. output_config,
// context_management, mcp_servers and cache_control are newer gateway fields
// that participate in the prompt and must survive the filter.
const ANTHROPIC_COUNT_BODY_FIELDS = [
	"model",
	"messages",
	"system",
	"tools",
	"tool_choice",
	"thinking",
	"output_config",
	"context_management",
	"mcp_servers",
	"cache_control",
] as const;

/** One descriptor per frozen local-first provider (D2). Pure and serializable. */
export const ENGINE_DESCRIPTORS = [
	{
		providerId: "ninfer-all",
		defaultTimeoutMs: 900_000,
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
		sampling: { fields: ALL_SAMPLING_FIELDS },
		engineDefinedSettings: [
			"reasoningFormat",
			"reasoningEffort",
			"thinkingBudgetField",
			"useServerTokenCounter",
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
		defaultTimeoutMs: 900_000,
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
		sampling: { fields: ALL_SAMPLING_FIELDS },
		engineDefinedSettings: [
			"reasoningFormat",
			"reasoningEffort",
			"thinkingBudgetField",
			"useServerTokenCounter",
			"preserveThinking",
		],
		discovery: {
			modelsPath: "/v1/models",
			defaultSettings: { inputTokenCounting: true, supportsTools: true },
		},
	} as const satisfies EngineDescriptor,
	{
		providerId: "seppia",
		defaultTimeoutMs: 900_000,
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
		defaultTimeoutMs: 900_000,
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
			fields: ALL_SAMPLING_FIELDS,
			rejectUnsupported: true,
		},
		engineDefinedSettings: ["reasoningFormat", "useServerTokenCounter"],
		discovery: { modelsPath: "/v1/models" },
	} as const satisfies EngineDescriptor,
	{
		providerId: "anthropic-compatible",
		defaultTimeoutMs: 900_000,
		displayName: "Anthropic-compatible",
		engine: "anthropic-compatible",
		apiStyle: "anthropic-messages",
		inferencePath: "/v1/messages",
		// The Messages API spec defines POST /v1/messages/count_tokens, and
		// Anthropic-style servers (Anthropic itself, ninfer, gateways) expose
		// it, so native counting is the declared default — matching the
		// pre-configured anthropic-messages engines. User-selected
		// Anthropic-compatible endpoints are the strictest about extra body
		// fields, so this engine declares the count body subset.
		tokenCount: {
			...MESSAGES_COUNT,
			countBodyFields: ANTHROPIC_COUNT_BODY_FIELDS,
		},
		thinking: {
			offMode: "anthropic-thinking-object",
			transport: "typed-messages",
			budgetMode: "anthropic-object",
			supportsReasoningEffort: true,
			supportsThinkingBudget: true,
			defaultReasoningFormat: "thinking",
			reasoningFormatOptions: ["thinking", "reasoning-effort", "none"],
			selectableReasoningTransport: true,
			offFormatOptions: ["thinking", "reasoning-effort", "none"],
			defaultOffFormat: "thinking",
			effortField: "output_config",
			normalizeOutputConfig: true,
		},
		sampling: {
			fields: ALL_SAMPLING_FIELDS,
			rejectUnsupported: true,
		},
		engineDefinedSettings: ["thinkingBudgetField", "useServerTokenCounter"],
		discovery: {
			modelsPath: "/v1/models",
			headers: "anthropic-version",
			// Servers that also speak the ninfer-style /props introspection
			// report per-model context windows; others 404 and discovery
			// degrades to listing-only defaults.
			selectedModelPath: "/props",
			selectedModelQueryParams: ["model"],
			selectedModelAutoload: false,
		},
	} as const satisfies EngineDescriptor,
	{
		providerId: "vllm",
		defaultTimeoutMs: 900_000,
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
		defaultTimeoutMs: 900_000,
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
		defaultTimeoutMs: 300_000,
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
		defaultTimeoutMs: 300_000,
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
		providerId: "openai-compatible",
		defaultTimeoutMs: 300_000,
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
			selectableReasoningTransport: true,
			budgetFieldOptions: [
				"none",
				"thinking_budget",
				"thinking_token_budget",
				"reasoning_budget_tokens",
			],
			offFormatOptions: [
				"chat-template",
				"thinking",
				"reasoning-effort",
				"reasoning-max-tokens",
				"none",
			],
			defaultOffFormat: "chat-template",
		},
		sampling: {
			fields: ALL_SAMPLING_FIELDS,
			repeatPenaltyWire: "repeat_penalty",
		},
		engineDefinedSettings: ["useServerTokenCounter", "preserveThinking"],
		discovery: { modelsPath: "/v1/models" },
	} as const satisfies EngineDescriptor,
] as const satisfies readonly EngineDescriptor[];

export const DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS = 300_000;
export const DEFAULT_LOCAL_INFERENCE_TIMEOUT_MS = 900_000;

/** Effective default response-header timeout for a provider id (or alias). */
export function resolveProviderDefaultTimeoutMs(
	providerOrEngine: string | undefined,
): number {
	return (
		getEngineDescriptor(providerOrEngine)?.defaultTimeoutMs ??
		DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS
	);
}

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

export interface EngineThinkingArgumentsSummary {
	formatLabel: EngineReasoningFormat;
	budgetArgument?: string;
	enableArgument?: string;
}

/** Effective normal-turn transport format; stored values invalid for this engine fall back. */
export function resolveReasoningTransportFormat(
	descriptor: EngineDescriptor,
	requested?: EngineReasoningFormat,
): EngineReasoningFormat {
	const fallback =
		descriptor.thinking.defaultReasoningFormat ??
		(descriptor.thinking.transport === "typed-messages" ||
		descriptor.apiStyle === "anthropic-messages"
			? "thinking"
			: "chat-template");
	const options = descriptor.thinking.reasoningFormatOptions;
	if (
		descriptor.thinking.selectableReasoningTransport &&
		options?.length &&
		requested &&
		options.includes(requested)
	)
		return requested;
	return fallback;
}

/** Descriptor-derived wire arguments used to send a budget and toggle thinking. */
export function describeEngineThinkingArguments(
	providerOrEngine: string | undefined,
	settings?: Pick<LocalInferenceSettings, "thinkingBudgetField">,
): EngineThinkingArgumentsSummary {
	const descriptor = resolveEngineDescriptor(providerOrEngine);
	const thinking = descriptor.thinking;
	const formatLabel =
		thinking.defaultReasoningFormat ??
		(descriptor.apiStyle === "anthropic-messages"
			? "thinking"
			: "chat-template");
	let budgetArgument: string | undefined;
	if (thinking.supportsThinkingBudget !== false) {
		if (thinking.budgetMode === "anthropic-object") {
			budgetArgument = "thinking.budget_tokens";
		} else if (thinking.budgetMode === "top-level-field") {
			budgetArgument =
				thinking.budgetField && thinking.budgetField !== "none"
					? thinking.budgetField
					: undefined;
		} else if (thinking.budgetMode === "compatible-field") {
			const selected = settings?.thinkingBudgetField;
			const fixed = thinking.budgetField;
			budgetArgument =
				selected && selected !== "none"
					? selected
					: fixed && fixed !== "none"
						? fixed
						: undefined;
		}
	}
	let enableArgument: string | undefined;
	if (thinking.offMode === "ollama-think-false") {
		enableArgument = "think";
	} else if (thinking.transport === "generic-compatible") {
		enableArgument =
			formatLabel === "thinking"
				? "thinking"
				: formatLabel === "reasoning-effort"
					? "reasoning_effort"
					: formatLabel === "reasoning-max-tokens"
						? "reasoning"
						: "chat_template_kwargs.enable_thinking";
	} else if (thinking.transport === "chat-template") {
		enableArgument = "chat_template_kwargs.enable_thinking";
	} else {
		enableArgument = "thinking";
	}
	return { formatLabel, budgetArgument, enableArgument };
}

export interface ResolvedThinkingOffFormat {
	selectable: boolean;
	format: EngineReasoningFormat;
	defaultFormat: EngineReasoningFormat;
	options?: readonly EngineReasoningFormat[];
}

/** Effective compaction thinking-off format; known engines ignore stored selections. */
export function resolveThinkingOffFormat(
	descriptor: EngineDescriptor,
	compaction?: { thinkingOffFormat?: EngineReasoningFormat },
): ResolvedThinkingOffFormat {
	const options = descriptor.thinking.offFormatOptions;
	const selectable = options !== undefined && options.length > 0;
	const defaultFormat =
		descriptor.thinking.defaultOffFormat ??
		descriptor.thinking.defaultReasoningFormat ??
		(descriptor.apiStyle === "anthropic-messages"
			? "thinking"
			: "chat-template");
	const requested = compaction?.thinkingOffFormat;
	const format =
		selectable && requested && options.includes(requested)
			? requested
			: defaultFormat;
	return {
		selectable,
		format,
		defaultFormat,
		...(selectable ? { options } : {}),
	};
}

export interface ThinkingOffArgumentsSummary {
	arguments: string;
	warning?: string;
}

/** Wire fields sent for a selected thinking-off format, independent of provider id. */
export function describeThinkingOffArguments(
	descriptor: EngineDescriptor,
	format: EngineReasoningFormat,
): ThinkingOffArgumentsSummary {
	switch (format) {
		case "chat-template":
			return {
				arguments: 'chat_template_kwargs: { "enable_thinking": false }',
			};
		case "thinking":
			return { arguments: 'thinking: { "type": "disabled" }' };
		case "reasoning-effort":
			return descriptor.thinking.effortField === "output_config" ||
				descriptor.thinking.normalizeOutputConfig
				? { arguments: 'output_config: { "effort": "none" }' }
				: { arguments: 'reasoning_effort: "none"' };
		case "reasoning-max-tokens":
			return { arguments: 'reasoning: { "enabled": false }' };
		case "none":
			return {
				arguments: "None",
				warning:
					"No thinking-off fields are sent; the endpoint default may allow reasoning during compaction.",
			};
	}
}

/** Human-readable form of the engine-owned thinking-off wire controls. */
export function formatEngineThinkingOffParameters(
	providerOrEngine: string | undefined,
): string {
	const descriptor = resolveEngineDescriptor(providerOrEngine);
	const thinking = descriptor.thinking;
	if (thinking.offMode === "ollama-think-false") return "think: false";
	const parts: string[] = [];
	if (thinking.budgetMode === "anthropic-object")
		parts.push('thinking: { type: "disabled" }');
	else if (
		thinking.budgetMode === "top-level-field" &&
		thinking.budgetField &&
		thinking.budgetField !== "none"
	)
		parts.push(`${thinking.budgetField}: 0`);
	if (thinking.transport === "chat-template")
		parts.push('chat_template_kwargs: { "enable_thinking": false }');
	if (!parts.length) return 'enable_thinking: false, reasoning_effort: "none"';
	return parts.join(", ");
}

/** Test-time invariant: every frozen provider has exactly one coherent descriptor. */
export function assertEngineDescriptorInvariants(
	expectedProviderIds: readonly string[],
): void {
	const descriptors: readonly EngineDescriptor[] = ENGINE_DESCRIPTORS;
	const ids = descriptors.map((descriptor) => descriptor.providerId);
	if (new Set(ids).size !== ids.length)
		throw new Error("Duplicate engine descriptor provider id");
	const expected = [...expectedProviderIds].sort();
	const actual = [...ids].sort();
	if (JSON.stringify(expected) !== JSON.stringify(actual))
		throw new Error(
			"Engine descriptors must cover exactly the frozen provider ids",
		);
	for (const descriptor of descriptors) {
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
		if (
			descriptor.thinking.selectableReasoningTransport &&
			!descriptor.thinking.reasoningFormatOptions?.length
		)
			throw new Error(
				`${descriptor.providerId} selectable transport needs format options`,
			);
		if (descriptor.thinking.offFormatOptions) {
			if (!descriptor.thinking.offFormatOptions.length)
				throw new Error(
					`${descriptor.providerId} off-format options are empty`,
				);
			if (
				descriptor.thinking.defaultOffFormat &&
				!descriptor.thinking.offFormatOptions.includes(
					descriptor.thinking.defaultOffFormat,
				)
			)
				throw new Error(
					`${descriptor.providerId} default off format must be selectable`,
				);
			if (!descriptor.thinking.selectableReasoningTransport)
				throw new Error(
					`${descriptor.providerId} off-format options need selectable transport`,
				);
		}
	}
}
