import {
	type AgentModel,
	type AgentModelEvent,
	type AgentModelRequest,
	getEngineDescriptor,
	type LocalInferenceSettings,
	type RequestInputTokenCount,
	resolveLocalInferenceSettings,
	resolvePluginTokenCounterId,
} from "@cline/shared";
import {
	countWithPluginTokenCounter,
	pluginTokenCountToMeasurement,
} from "../plugin-token-counters";

/** Counting inputs a plugin-mode profile contributes to its model. */
export interface PluginTokenCountModelConfig {
	pluginId: string;
	providerId: string;
	modelId: string;
	baseUrl: string;
	/** Resolved settings: disabled overrides applied, defaults projected. */
	settings: LocalInferenceSettings;
	workspacePath?: string;
	cwd?: string;
}

/**
 * Resolve plugin counting inputs from a provider's local inference profile.
 * Returns `undefined` unless plugin mode is explicitly selected with a plugin
 * id and a usable context window — every other mode (including `auto`) keeps
 * the native/estimate pipeline untouched.
 */
export function resolvePluginTokenCountConfig(input: {
	providerId: string;
	modelId: string;
	baseUrl?: string;
	localInference?: LocalInferenceSettings;
	workspacePath?: string;
	cwd?: string;
}): PluginTokenCountModelConfig | undefined {
	const pluginId = resolvePluginTokenCounterId(input.localInference);
	const localInference = input.localInference;
	if (!pluginId || !localInference) return undefined;
	const settings = resolveLocalInferenceSettings(localInference);
	// The measurement derives its input allowance from the profile's context
	// window; without one there is no allowance to count or check against.
	if (!settings.contextWindow || settings.contextWindow <= 0) return undefined;
	return {
		pluginId,
		providerId: input.providerId,
		modelId: input.modelId,
		baseUrl: input.baseUrl ?? "",
		settings,
		...(input.workspacePath ? { workspacePath: input.workspacePath } : {}),
		...(input.cwd ? { cwd: input.cwd } : {}),
	};
}

function resolveMaxOutputTokens(
	request: AgentModelRequest,
	config: PluginTokenCountModelConfig,
): number {
	const requested = request.options?.maxTokens;
	if (
		typeof requested === "number" &&
		Number.isSafeInteger(requested) &&
		requested > 0
	) {
		return requested;
	}
	const fromProfile = config.settings.maxOutputTokens;
	if (Number.isSafeInteger(fromProfile) && (fromProfile as number) > 0)
		return fromProfile as number;
	return 1;
}

async function countWithPlugin(
	request: AgentModelRequest,
	config: PluginTokenCountModelConfig,
): Promise<RequestInputTokenCount> {
	const modelId = config.modelId || "local-model";
	const counted = await countWithPluginTokenCounter({
		pluginId: config.pluginId,
		model: modelId,
		engine: getEngineDescriptor(config.providerId)?.engine ?? config.providerId,
		messages: request.messages,
		...(request.systemPrompt !== undefined
			? { system: request.systemPrompt }
			: {}),
		tools: request.tools,
		...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
		workspacePath: config.workspacePath,
		cwd: config.cwd ?? process.cwd(),
	});
	return pluginTokenCountToMeasurement(counted, {
		modelId,
		contextWindow: config.settings.contextWindow as number,
		maxOutputTokens: resolveMaxOutputTokens(request, config),
		compactionBufferTokens: config.settings.compaction?.bufferTokens,
	});
}

/**
 * Wrap a model so plugin-mode profiles count their own input tokens:
 *
 * - `countInputTokens` measures through the selected counting plugin, so
 *   compaction budgeting and the auto-compaction trigger evaluation run on
 *   the plugin's count instead of falling back to the fixed char estimate
 *   when no native counter is available.
 * - `stream` pre-flights the final request: the plugin measures the exact
 *   payload before it is sent, the measurement is emitted as an
 *   `input-token-count` event (parity with native counting), and a payload
 *   over the profile's input allowance fails as a `context_window_exceeded`
 *   finish error before the server is contacted.
 * - Count-only requests (`options.inputTokenCountOnly`) are answered from the
 *   plugin without touching the server.
 *
 * Plugin failures propagate: plugin mode is an explicit selection, and a
 * missing or broken plugin must surface loudly instead of silently degrading
 * to estimates.
 */
export function withPluginTokenCounting(
	model: AgentModel,
	config: PluginTokenCountModelConfig,
): AgentModel {
	async function* pluginStream(
		request: AgentModelRequest,
	): AsyncGenerator<AgentModelEvent> {
		const countOnly = request.options?.inputTokenCountOnly === true;
		let measurement: RequestInputTokenCount;
		try {
			measurement = await countWithPlugin(request, config);
		} catch (error) {
			if (countOnly) throw error;
			yield {
				type: "finish",
				reason: "error",
				error: error instanceof Error ? error.message : String(error),
				errorClass: "unknown",
				errorRetryable: false,
			};
			return;
		}
		if (countOnly) {
			yield { type: "input-token-count", measurement };
			yield { type: "finish", reason: "stop" };
			return;
		}
		if (measurement.inputTokens > measurement.maxInputTokens) {
			// Same shape as the native pre-flight rejection so the runtime's
			// overflow recovery treats both identically. The message matches
			// the context-window classification patterns by construction.
			yield {
				type: "finish",
				reason: "error",
				error: `Context window exceeded: measured input ${measurement.inputTokens} exceeds allowance ${measurement.maxInputTokens}`,
				errorClass: "context_window_exceeded",
				errorRetryable: false,
			};
			return;
		}
		const inner = await model.stream(request);
		yield { type: "input-token-count", measurement };
		yield* inner;
	}

	return {
		countInputTokens: async (request: AgentModelRequest) =>
			countWithPlugin(request, config),
		stream: (request: AgentModelRequest) => pluginStream(request),
	};
}
