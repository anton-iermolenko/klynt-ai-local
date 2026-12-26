import { isLocalHostingProvider } from "@cline/shared"
// Replaces classic manual-condense handling from src/core/task (see origin/main)
//
// Manual context compaction for the VSCode SDK adapter. This mirrors the CLI's
// apps/cli/src/runtime/interactive/compaction.ts (`compactInteractiveMessages`):
// it builds a manual-mode compaction `prepareTurn` via the SDK's
// `createContextCompactionPrepareTurn` and runs it against the current session
// transcript, returning the compacted working-context sidecar state.
//
// The VSCode coordinator persists that sidecar without replacing the canonical
// transcript, so the active session and later resumes use compacted working
// context while saved messages remain intact.

import {
	applyLocalModelLimits,
	type CoreSessionConfig,
	classifyCompactionError,
	createContextCompactionPrepareTurn,
	createSessionCompactionState,
	hasReducibleCompactionHistory,
	isTransientCompactionFailure,
	readGlobalSettings,
	type SessionCompactionState,
} from "@cline/core"
import type { Message as SdkMessage, ModelInfo as SdkModelInfo } from "@cline/llms"
import { Logger } from "@/shared/services/Logger"
import { getProviderSettingsManager } from "./provider-migration"

// When the active model does not declare a context window, fall back to a
// conservative input budget so manual compaction still has a target to shrink
// toward. Matches the CLI's FALLBACK_MANUAL_COMPACTION_MAX_INPUT_TOKENS.
const FALLBACK_MANUAL_COMPACTION_MAX_INPUT_TOKENS = 64_000

export interface CompactSessionMessagesInput {
	/** Provider/model/compaction config for the active session. */
	config: Pick<
		CoreSessionConfig,
		"providerConfig" | "providerId" | "modelId" | "knownModels" | "compaction" | "logger" | "systemPrompt"
	>
	/** The active session id (used for diagnostics keying). */
	sessionId: string
	tools?: unknown[]
	/** The conversation transcript to compact (SDK message shape). */
	messages: SdkMessage[]
	/**
	 * Receives the SDK's compaction status notices (started/completed/skipped
	 * with token + message counters) so the caller can drive progress UI.
	 */
	emitStatusNotice?: (message: string, metadata?: Record<string, unknown>) => void
	/** Delay before the single transient-failure retry (tests use a short delay). */
	retryDelayMs?: number
}

export interface CompactSessionMessagesResult {
	compacted: boolean
	messages: SdkMessage[]
	compactionState?: SessionCompactionState
	reason?: "nothing_to_compact"
}

/**
 * Run a manual context compaction over the supplied messages.
 *
 * Returns `{ compacted: false }` (with the original messages) when there is
 * nothing to compact or the configured strategy declines to compact.
 */
export async function compactSessionMessages(input: CompactSessionMessagesInput): Promise<CompactSessionMessagesResult> {
	if (input.messages.length === 0 || !hasReducibleCompactionHistory(input.messages)) {
		return { compacted: false, messages: input.messages, reason: "nothing_to_compact" }
	}

	applyLocalModelLimits(input.config)
	const modelInfo: SdkModelInfo | undefined = input.config.knownModels?.[input.config.modelId]
	const compactionModelInfo: SdkModelInfo = modelInfo
		? {
				...modelInfo,
				id: modelInfo.id ?? input.config.modelId,
			}
		: {
				id: input.config.modelId,
				maxInputTokens: FALLBACK_MANUAL_COMPACTION_MAX_INPUT_TOKENS,
			}

	const compact = createContextCompactionPrepareTurn(
		{
			providerConfig: input.config.providerConfig,
			providerId: input.config.providerId,
			modelId: input.config.modelId,
			// Compaction is always enabled and agentic; manual /compact uses the
			// same strategy and the configured budget overrides.
			compaction: {
				...readGlobalSettings().compaction,
				...input.config.compaction,
				enabled: true,
				strategy: "agentic",
			},
			logger: input.config.logger,

			sessionId: input.sessionId,
		},
		{
			mode: "manual",
			providerSettingsManager: isLocalHostingProvider(input.config.providerId) ? getProviderSettingsManager() : undefined,
		},
	)
	if (!compact) {
		Logger.warn("[SdkCompaction] Compaction prepareTurn unavailable; skipping manual compaction")
		return { compacted: false, messages: input.messages }
	}

	const runCompactionAttempt = () =>
		compact({
			agentId: "cline-vscode",
			conversationId: input.sessionId,
			parentAgentId: null,
			iteration: 0,
			messages: input.messages,
			apiMessages: input.messages,
			abortSignal: new AbortController().signal,
			systemPrompt: input.config.systemPrompt ?? "",
			tools: input.tools ?? [],
			model: {
				id: input.config.modelId,
				provider: input.config.providerId,
				info: compactionModelInfo,
			},
			emitStatusNotice: input.emitStatusNotice,
		})
	let result: Awaited<ReturnType<typeof runCompactionAttempt>>
	try {
		result = await runCompactionAttempt()
	} catch (error) {
		const failure = classifyCompactionError(error)
		if (!isTransientCompactionFailure(failure)) throw error
		Logger.warn("[SdkCompaction] Compaction failed transiently; retrying once", {
			failureClass: failure.failureClass,
			httpStatus: failure.httpStatus,
		})
		await new Promise((resolve) => setTimeout(resolve, input.retryDelayMs ?? 500))
		result = await runCompactionAttempt()
	}
	if (!result) {
		return { compacted: false, messages: input.messages }
	}
	return {
		compacted: true,
		messages: result.messages,
		compactionState: createSessionCompactionState({
			sourceMessages: input.messages,
			compactedMessages: result.messages,
			conversationId: input.sessionId,
			systemPrompt: result.systemPrompt,
		}),
	}
}
