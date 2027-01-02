import type {
	AgentConfig,
	AgentEvent,
	AgentHooks,
	AgentTool,
	BasicLogger,
	HookErrorMode,
	ToolApprovalRequest,
	ToolApprovalResult,
} from "@cline/shared";
import { SessionRuntime } from "../../../runtime/orchestration/session-runtime-orchestrator";
import type { SessionCompactionState } from "../../../session/models/session-compaction";
import {
	type ContextPipelinePrepareTurn,
	createCompactionStateAwarePrepareTurn,
} from "../../context/compaction";
import {
	buildSubAgentSystemPrompt,
	buildTeammateSystemPrompt,
} from "./subagent-prompts";

type AgentExtension = NonNullable<AgentConfig["extensions"]>[number];

export type DelegatedAgentConnectionConfig = Pick<
	AgentConfig,
	| "providerId"
	| "modelId"
	| "apiKey"
	| "baseUrl"
	| "headers"
	| "onAuthError"
	| "providerConfig"
	| "knownModels"
	| "thinking"
	| "reasoningEffort"
	| "thinkingBudgetTokens"
	| "maxTokensPerTurn"
	| "temperature"
	| "maxImageEdgePx"
>;

export interface DelegatedAgentRuntimeConfig
	extends DelegatedAgentConnectionConfig {
	cwd?: string;
	providerId: string;
	clinePlatform?: string;
	clineIdeName?: string;
	maxIterations?: number;
	hooks?: AgentHooks;
	extensions?: AgentExtension[];
	logger?: BasicLogger;
	workspaceMetadata?: string;
	/**
	 * Stable end-user identity inherited from the parent session so
	 * delegated-agent diagnostics (Langfuse `userId`) groups with the user.
	 */
	distinctId?: string;
	/**
	 * Root core session id inherited from the parent session so
	 * delegated-agent diagnostics (Langfuse `sessionId`) groups with it.
	 */
	sessionId?: string;
	/**
	 * Host-provided factory that builds a fresh compaction `prepareTurn` for
	 * each spawned delegated agent, resolved against the agent's effective
	 * provider/model. Returns `undefined` when compaction is disabled, in
	 * which case the agent runs without compaction exactly as before.
	 *
	 * Deliberately part of the runtime config and NOT the connection config:
	 * it is not a connection concern and must not leak through
	 * `getConnectionConfig()` (which feeds `updateConnectionDefaults` and
	 * auth-error refresh paths).
	 */
	compactionPrepareTurn?: DelegatedAgentCompactionFactory;
}

/**
 * Builds the per-spawn compaction prepare turn for a delegated agent
 * (spawn_agent sub-agent, configured agent, or team member). `providerId`
 * and `modelId` are the agent's effective connection values so budgets and
 * the summarizer match the model the agent actually runs; `agentId` gives
 * the turn a stable per-agent identity for diagnostics.
 */
export type DelegatedAgentCompactionFactory = (input: {
	providerId: string;
	modelId: string;
	agentId: string;
}) => ContextPipelinePrepareTurn | undefined;

export interface DelegatedAgentConfigProvider {
	getRuntimeConfig(): DelegatedAgentRuntimeConfig;
	getConnectionConfig(): DelegatedAgentConnectionConfig;
	updateConnectionDefaults(
		overrides: Partial<DelegatedAgentConnectionConfig>,
	): void;
}

export type DelegatedAgentKind = "subagent" | "teammate";

export interface BuildDelegatedAgentConfigOptions {
	kind: DelegatedAgentKind;
	prompt: string;
	tools: AgentTool[];
	configProvider: DelegatedAgentConfigProvider;
	parentAgentId?: string;
	maxIterations?: number;
	abortSignal?: AbortSignal;
	onEvent?: (event: AgentEvent) => void;
	hookErrorMode?: HookErrorMode;
	toolPolicies?: AgentConfig["toolPolicies"];
	requestToolApproval?: (
		request: ToolApprovalRequest,
	) => Promise<ToolApprovalResult> | ToolApprovalResult;
	role?: string;
	cwd?: string;
	/**
	 * Lazily resolves the `SessionRuntime` being constructed from this config.
	 * The compaction prepare turn uses it to estimate re-compaction against
	 * the runtime's API-safe message projection; it is only read once `run()`
	 * starts, after construction finished. Callers that build the config
	 * outside `createDelegatedAgent` (team-tools teammates) must wire this,
	 * or compaction preparation throws instead of silently mis-estimating.
	 */
	getSession?: () => SessionRuntime | undefined;
}

export function createDelegatedAgentConfigProvider(
	initialConfig: DelegatedAgentRuntimeConfig,
): DelegatedAgentConfigProvider {
	let runtimeConfig: DelegatedAgentRuntimeConfig = { ...initialConfig };

	return {
		getRuntimeConfig: () => runtimeConfig,
		getConnectionConfig: () => ({
			providerId: runtimeConfig.providerId,
			modelId: runtimeConfig.modelId,
			apiKey: runtimeConfig.apiKey,
			baseUrl: runtimeConfig.baseUrl,
			headers: runtimeConfig.headers,
			onAuthError: runtimeConfig.onAuthError,
			providerConfig: runtimeConfig.providerConfig,
			knownModels: runtimeConfig.knownModels,
			thinking: runtimeConfig.thinking,
			reasoningEffort: runtimeConfig.reasoningEffort,
			thinkingBudgetTokens: runtimeConfig.thinkingBudgetTokens,
			maxTokensPerTurn: runtimeConfig.maxTokensPerTurn,
			temperature: runtimeConfig.temperature,
			maxImageEdgePx: runtimeConfig.maxImageEdgePx,
		}),
		updateConnectionDefaults: (overrides) => {
			runtimeConfig = {
				...runtimeConfig,
				...overrides,
			};
		},
	};
}

export function buildDelegatedAgentConfig(
	options: BuildDelegatedAgentConfigOptions,
): AgentConfig & { role?: string } {
	const runtimeConfig = options.configProvider.getRuntimeConfig();
	const systemPrompt =
		options.kind === "teammate"
			? buildTeammateSystemPrompt(options.prompt, runtimeConfig)
			: buildSubAgentSystemPrompt(options.prompt, runtimeConfig);

	// Compaction for delegated agents: the host-provided factory builds a
	// fresh prepare turn per spawn, resolved against the agent's effective
	// provider/model. Per-invocation closure state keeps parallel sub-agents
	// isolated and bounds re-compaction to the compacted projection plus the
	// canonical tail instead of re-summarizing the full transcript every turn.
	const prepareTurn = buildDelegatedCompactionPrepareTurn(
		options,
		runtimeConfig,
	);

	return {
		...options.configProvider.getConnectionConfig(),
		distinctId: runtimeConfig.distinctId,
		sessionId: runtimeConfig.sessionId,
		systemPrompt,
		tools: options.tools,
		maxIterations: options.maxIterations ?? runtimeConfig.maxIterations,
		parentAgentId: options.parentAgentId,
		abortSignal: options.abortSignal,
		onEvent: options.onEvent,
		hooks: runtimeConfig.hooks,
		extensions: runtimeConfig.extensions,
		hookErrorMode: options.hookErrorMode,
		toolPolicies: options.toolPolicies,
		requestToolApproval: options.requestToolApproval,
		logger: runtimeConfig.logger,
		role: options.role,
		prepareTurn,
	};
}

function buildDelegatedCompactionPrepareTurn(
	options: BuildDelegatedAgentConfigOptions,
	runtimeConfig: DelegatedAgentRuntimeConfig,
): ContextPipelinePrepareTurn | undefined {
	const factory = runtimeConfig.compactionPrepareTurn;
	if (!factory) {
		return undefined;
	}
	const compaction = factory({
		providerId: runtimeConfig.providerId,
		modelId: runtimeConfig.modelId,
		agentId: options.parentAgentId ?? options.kind,
	});
	if (!compaction) {
		return undefined;
	}
	let state: SessionCompactionState | undefined;
	return createCompactionStateAwarePrepareTurn({
		compact: compaction,
		getState: () => state,
		saveState: (next) => {
			state = next;
		},
		prepareApiMessages: (messages) => {
			// The SessionRuntime does not exist yet when the config is built;
			// prepareTurn first runs inside session.run(), after construction.
			const session = options.getSession?.();
			if (!session) {
				throw new Error(
					"Compaction prepareTurn ran before the delegated session runtime was created",
				);
			}
			return session.prepareProviderMessagesForApi(messages);
		},
	});
}

export function createDelegatedAgent(
	options: BuildDelegatedAgentConfigOptions,
): SessionRuntime {
	// Late binding for the compaction prepare turn: the runtime is not
	// available while its config is being built, but prepareTurn only runs
	// inside session.run(), after this assignment.
	let sessionRef: SessionRuntime | undefined;
	const config = buildDelegatedAgentConfig({
		...options,
		getSession: () => sessionRef,
	});
	const session = new SessionRuntime(config);
	sessionRef = session;
	if (config.onEvent) {
		session.subscribeEvents(config.onEvent);
	}
	return session;
}
