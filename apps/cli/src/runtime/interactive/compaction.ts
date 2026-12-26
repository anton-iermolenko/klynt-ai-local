import {
	applyLocalModelLimits,
	classifyCompactionError,
	createContextCompactionPrepareTurn,
	createSessionCompactionState,
	hasReducibleCompactionHistory,
	isTransientCompactionFailure,
	type ProviderConfig,
	type ProviderSettings,
	type ProviderSettingsManager,
	type ReasoningSettings,
	type SessionCompactionState,
	toProviderConfig,
} from "@cline/core";
import type { MessageWithMetadata } from "@cline/shared";
import type { Config } from "../../utils/types";

const FALLBACK_MANUAL_COMPACTION_MAX_INPUT_TOKENS = 64_000;

function resolveCompactionReasoningSettings(
	config: Config,
	stored: ProviderSettings | undefined,
): ReasoningSettings | undefined {
	if (config.reasoningEffort) {
		return { enabled: true, effort: config.reasoningEffort };
	}
	return stored?.reasoning;
}

export function resolveCompactionProviderConfig(
	config: Config,
	providerSettingsManager: ProviderSettingsManager,
): ProviderConfig {
	const stored = providerSettingsManager.getProviderSettings(config.providerId);
	const providerConfig = toProviderConfig({
		...(stored ?? {}),
		provider: config.providerId,
		model: config.modelId,
		apiKey: config.apiKey || stored?.apiKey,
		baseUrl: config.baseUrl ?? stored?.baseUrl,
		headers: config.headers ?? stored?.headers,
		reasoning: resolveCompactionReasoningSettings(config, stored),
	} satisfies ProviderSettings);
	const base = {
		...providerConfig,
		...(config.providerConfig ?? {}),
	};
	return {
		...base,
		providerId: base.providerId ?? config.providerId,
		modelId: base.modelId ?? config.modelId,
		knownModels: base.knownModels ?? config.knownModels,
	};
}

export async function compactInteractiveMessages(input: {
	config: Config;
	providerSettingsManager: ProviderSettingsManager;
	sessionId: string;
	messages: MessageWithMetadata[];
	abortSignal?: AbortSignal;
	/** Prepared host tool schemas, when available for manual compaction. */
	tools?: unknown[];
}): Promise<{
	compacted: boolean;
	canonicalMessages: MessageWithMetadata[];
	compactionState?: SessionCompactionState;
	reason?: "nothing_to_compact";
}> {
	// Manual compaction intentionally summarizes the full canonical transcript
	// instead of reusing a prior sidecar summary, which avoids summary-of-summary
	// drift across repeated `/compact` calls.
	const conversationMessages = input.messages.filter(
		(message) => message.metadata?.displayOnly !== true,
	);
	if (!hasReducibleCompactionHistory(conversationMessages)) {
		return {
			compacted: false,
			canonicalMessages: input.messages,
			reason: "nothing_to_compact",
		};
	}
	applyLocalModelLimits(input.config, input.providerSettingsManager);
	const modelInfo = input.config.knownModels?.[input.config.modelId];
	const compactionModelInfo = modelInfo
		? {
				...modelInfo,
				id: modelInfo.id ?? input.config.modelId,
			}
		: {
				id: input.config.modelId,
				maxInputTokens: FALLBACK_MANUAL_COMPACTION_MAX_INPUT_TOKENS,
			};
	const compact = createContextCompactionPrepareTurn(
		{
			providerConfig: resolveCompactionProviderConfig(
				input.config,
				input.providerSettingsManager,
			),
			providerId: input.config.providerId,
			modelId: input.config.modelId,
			compaction: {
				...input.config.compaction,
				enabled: true,
				strategy: "agentic",
			},
			logger: input.config.logger,

			sessionId: input.sessionId,
		},
		{ mode: "manual", providerSettingsManager: input.providerSettingsManager },
	);
	if (!compact) {
		return { compacted: false, canonicalMessages: input.messages };
	}
	const runCompactionAttempt = () =>
		compact({
			agentId: "cli",
			conversationId: input.sessionId,
			parentAgentId: null,
			iteration: 0,
			messages: conversationMessages,
			apiMessages: conversationMessages,
			abortSignal: input.abortSignal ?? new AbortController().signal,
			systemPrompt: input.config.systemPrompt ?? "",
			tools: input.tools ?? [],
			model: {
				id: input.config.modelId,
				provider: input.config.providerId,
				info: compactionModelInfo,
			},
		});
	let result: Awaited<ReturnType<typeof runCompactionAttempt>>;
	try {
		result = await runCompactionAttempt();
	} catch (error) {
		const failure = classifyCompactionError(error);
		if (!isTransientCompactionFailure(failure)) throw error;
		input.config.logger?.log?.("Compaction failed transiently; retrying once", {
			severity: "warn",
			failureClass: failure.failureClass,
			httpStatus: failure.httpStatus,
		});
		await new Promise((resolve) => setTimeout(resolve, 500));
		result = await runCompactionAttempt();
	}
	if (!result?.messages) {
		return { compacted: false, canonicalMessages: input.messages };
	}
	return {
		compacted: true,
		canonicalMessages: input.messages,
		compactionState: createSessionCompactionState({
			sourceMessages: input.messages,
			compactedMessages: result.messages,
			conversationId: input.sessionId,
			systemPrompt: result.systemPrompt,
		}),
	};
}
