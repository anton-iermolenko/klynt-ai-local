import { createAgentRuntime } from "@cline/agents";
import type {
	AgentModel,
	AgentPrepareTurnContext,
	MessageWithMetadata,
} from "@cline/shared";
import { describe, expect, it, vi } from "vitest";
import { SessionRuntime } from "../../../runtime/orchestration/session-runtime-orchestrator";
import type { ProviderConfig } from "../../../types/provider-settings";
import {
	type ContextPipelinePrepareTurnInput,
	createContextCompactionPrepareTurn,
} from "../../context/compaction";
import { buildAgentRuntimeConfig } from "./configured-agent-tool";
import {
	buildDelegatedAgentConfig,
	createDelegatedAgentConfigProvider,
	type DelegatedAgentCompactionFactory,
} from "./delegated-agent";
import { AgentTeamsRuntime } from "./multi-agent";

describe("buildDelegatedAgentConfig", () => {
	it("inherits the parent distinctId and sessionId for telemetry grouping", () => {
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
			distinctId: "user-123",
			sessionId: "sess-parent",
		});

		const config = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "review the diff",
			tools: [],
			configProvider,
			parentAgentId: "agent-lead",
		});

		expect(config.distinctId).toBe("user-123");
		expect(config.sessionId).toBe("sess-parent");
		expect(config.parentAgentId).toBe("agent-lead");
	});

	it("leaves identity fields undefined when the parent has none", () => {
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
		});

		const config = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "review the diff",
			tools: [],
			configProvider,
		});

		expect(config.distinctId).toBeUndefined();
		expect(config.sessionId).toBeUndefined();
	});
});
// ---------------------------------------------------------------------------
// Delegated agent compaction. The host supplies a
// `DelegatedAgentCompactionFactory` through the runtime config;
// buildDelegatedAgentConfig turns it into a state-aware `prepareTurn` with
// per-spawn isolated closure state.
// ---------------------------------------------------------------------------

function makeMessage(
	text: string,
	role: "user" | "assistant" = "user",
): MessageWithMetadata {
	return { role, content: [{ type: "text", text }] };
}

function messageText(message: MessageWithMetadata | undefined): string {
	const content = message?.content;
	if (typeof content === "string") return content;
	const first = content?.[0];
	return first && first.type === "text" ? first.text : "";
}

function makePrepareTurnInput(
	messages: MessageWithMetadata[],
): AgentPrepareTurnContext {
	return {
		agentId: "agent_sub",
		conversationId: "conv_sub",
		parentAgentId: "agent_lead",
		iteration: 1,
		messages,
		apiMessages: messages,
		abortSignal: new AbortController().signal,
		systemPrompt: "system",
		tools: [],
		model: { id: "test-model", provider: "test-provider" },
	};
}

describe("delegated agent compaction", () => {
	it("builds prepareTurn from the factory with the effective provider, model, and agent id", async () => {
		const compact = vi.fn(async () => undefined);
		const factory = vi.fn(() => compact);
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "openai-compatible",
			modelId: "local-model",
			compactionPrepareTurn: factory,
		});

		const config = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "review the diff",
			tools: [],
			configProvider,
			parentAgentId: "agent-lead",
		});

		expect(factory).toHaveBeenCalledWith({
			providerId: "openai-compatible",
			modelId: "local-model",
			agentId: "agent-lead",
		});
		expect(config.prepareTurn).toBeTypeOf("function");
		// A declining compact (below threshold) passes through as undefined.
		const result = await config.prepareTurn?.(
			makePrepareTurnInput([makeMessage("m1")]),
		);
		expect(compact).toHaveBeenCalledTimes(1);
		expect(result).toBeUndefined();
	});

	it("falls back to the delegation kind when there is no parent agent id", () => {
		const factory = vi.fn(() => undefined);
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
			compactionPrepareTurn: factory,
		});

		buildDelegatedAgentConfig({
			kind: "teammate",
			prompt: "write the haiku",
			tools: [],
			configProvider,
		});

		expect(factory).toHaveBeenCalledWith({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
			agentId: "teammate",
		});
	});

	it("leaves prepareTurn undefined when the factory is absent or declines", () => {
		const absent = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
		});
		const declined = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
			compactionPrepareTurn: () => undefined,
		});

		expect(
			buildDelegatedAgentConfig({
				kind: "subagent",
				prompt: "p",
				tools: [],
				configProvider: absent,
			}).prepareTurn,
		).toBeUndefined();
		expect(
			buildDelegatedAgentConfig({
				kind: "subagent",
				prompt: "p",
				tools: [],
				configProvider: declined,
			}).prepareTurn,
		).toBeUndefined();
	});

	it("factory turns honor the main-session enabled gate and provider compaction merge", () => {
		// Mirrors the LocalRuntimeHost factory: the merge/gate lives in
		// createContextCompactionPrepareTurn, so pin its contract here.
		const hostStyleFactory =
			(
				compaction: { enabled?: boolean } | undefined,
				localInference: unknown,
			): DelegatedAgentCompactionFactory =>
			({ providerId, modelId, agentId }) =>
				createContextCompactionPrepareTurn(
					{
						providerConfig: { localInference } as ProviderConfig,
						providerId,
						modelId,
						compaction: compaction ?? {},
						sessionId: `sess:delegated:${agentId}`,
					},
					{},
				);

		const input = {
			providerId: "openai-compatible",
			modelId: "m",
			agentId: "a",
		};

		// Disabled everywhere: no turn.
		expect(hostStyleFactory(undefined, undefined)(input)).toBeUndefined();
		expect(hostStyleFactory({}, {})(input)).toBeUndefined();
		// Enabled through the provider local inference merge.
		expect(
			hostStyleFactory(undefined, {
				compaction: { enabled: true, bufferTokens: 1234 },
			})(input),
		).toBeTypeOf("function");
		// Explicit user config enablement.
		expect(hostStyleFactory({ enabled: true }, undefined)(input)).toBeTypeOf(
			"function",
		);
		// A disabled override strips the provider-enabled flag.
		expect(
			hostStyleFactory(undefined, {
				compaction: { enabled: true },
				disabledOverrides: ["compaction.enabled"],
			})(input),
		).toBeUndefined();
	});

	it("delegated session recovers from context overflow through prepareTurn", async () => {
		const overflowFlags: (boolean | undefined)[] = [];
		const compact = vi.fn(async (context: ContextPipelinePrepareTurnInput) => {
			overflowFlags.push(context.overflowRecovery);
			return context.overflowRecovery
				? { messages: [makeMessage("Compacted context")] }
				: undefined;
		});
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-3-5-sonnet",
			compactionPrepareTurn: () => compact,
		});
		const config = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "review the diff",
			tools: [],
			configProvider,
		});
		const requests: { messages: readonly unknown[] }[] = [];
		const model: AgentModel = {
			async stream(request) {
				requests.push({ messages: request.messages });
				if (requests.length === 1) {
					return (async function* () {
						yield {
							type: "finish" as const,
							reason: "error" as const,
							errorRetryable: false,
							error: "Context window exceeded",
							errorClass: "context_window_exceeded" as const,
						};
					})();
				}
				return (async function* () {
					yield { type: "text-delta" as const, text: "Done" };
					yield { type: "finish" as const, reason: "stop" as const };
				})();
			},
		};
		const session = new SessionRuntime(config, {
			createAgentRuntimeImpl: (runtimeConfig) =>
				createAgentRuntime({ ...runtimeConfig, model }),
		});

		const result = await session.run("go");

		expect(result.text).toBe("Done");
		expect(requests).toHaveLength(2);
		expect(overflowFlags).toContain(true);
		// The retry request carried the compacted transcript instead of the
		// one that overflowed.
		expect(
			JSON.stringify(requests[1]?.messages ?? []).includes("Compacted context"),
		).toBe(true);
	});

	it("delegated session surfaces the terminal overflow message when compaction is absent", async () => {
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-3-5-sonnet",
		});
		const config = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "review the diff",
			tools: [],
			configProvider,
		});
		const model: AgentModel = {
			async stream() {
				return (async function* () {
					yield {
						type: "finish" as const,
						reason: "error" as const,
						errorRetryable: false,
						error: "Context window exceeded",
						errorClass: "context_window_exceeded" as const,
					};
				})();
			},
		};
		const session = new SessionRuntime(config, {
			createAgentRuntimeImpl: (runtimeConfig) =>
				createAgentRuntime({ ...runtimeConfig, model }),
		});

		// Message copied from CONTEXT_WINDOW_OVERFLOW_NO_RECOVERY_MESSAGE
		// (@cline/agents), which the package root does not re-export. The
		// runtime converts the overflow error into a failed result whose text
		// is the terminal message.
		const result = await session.run("go");
		expect(result.text).toContain(
			"The conversation exceeds the model's context window",
		);
		expect(result.text).not.toBe("Done");
	});

	it("keeps compaction state isolated between parallel delegated agents", async () => {
		const compactA = vi.fn(async () => ({
			messages: [makeMessage("Summary A")],
		}));
		let compactBContext: ContextPipelinePrepareTurnInput | undefined;
		const compactB = vi.fn(async (context: ContextPipelinePrepareTurnInput) => {
			compactBContext = context;
			return { messages: [makeMessage("Summary B")] };
		});
		let next = 0;
		const factory: DelegatedAgentCompactionFactory = () =>
			next++ === 0 ? compactA : compactB;
		const providerA = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-3-5-sonnet",
			compactionPrepareTurn: factory,
		});
		const providerB = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-3-5-sonnet",
			compactionPrepareTurn: factory,
		});
		const configA = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "a",
			tools: [],
			configProvider: providerA,
		});
		const configB = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "b",
			tools: [],
			configProvider: providerB,
		});

		const input1 = makePrepareTurnInput([makeMessage("m1"), makeMessage("m2")]);
		const input2 = makePrepareTurnInput([
			makeMessage("m1"),
			makeMessage("m2"),
			makeMessage("m3"),
		]);

		// Agent A compacts and persists its state...
		await configA.prepareTurn?.(input1);
		// ...and agent B, sharing the same factory, must not see it: B's first
		// turn compacts against its own raw transcript, never A's projection.
		await configB.prepareTurn?.(input2);

		expect(compactB).toHaveBeenCalledTimes(1);
		expect(compactBContext?.messages).toEqual(input2.messages);
		expect(messageText(compactBContext?.messages[0])).toBe("m1");
	});

	it("requires the late-bound session runtime for re-compaction estimation", async () => {
		let lastCompactContext: ContextPipelinePrepareTurnInput | undefined;
		const compact = vi.fn(async (context: ContextPipelinePrepareTurnInput) => {
			lastCompactContext = context;
			return messageText(context.messages[0]) === "m1"
				? { messages: [makeMessage("Summary")] }
				: undefined;
		});
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-3-5-sonnet",
			compactionPrepareTurn: () => compact,
		});
		const input1 = makePrepareTurnInput([makeMessage("m1"), makeMessage("m2")]);
		const input2 = makePrepareTurnInput([
			makeMessage("m1"),
			makeMessage("m2"),
			makeMessage("m3"),
		]);

		// Without a bound session, the first turn works (no projection yet)...
		const unwired = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "p",
			tools: [],
			configProvider,
		});
		await unwired.prepareTurn?.(input1);
		// ...but re-compaction needs the runtime's API-safe projection and
		// fails loudly instead of silently mis-estimating.
		await expect(unwired.prepareTurn?.(input2)).rejects.toThrow(
			/before the delegated session runtime was created/,
		);

		// With the runtime bound (as createDelegatedAgent and spawnTeammate do),
		// the second turn re-compacts against the saved projection plus tail.
		const fakeSession = {
			prepareProviderMessagesForApi: async (messages: MessageWithMetadata[]) =>
				messages,
		} as unknown as SessionRuntime;
		const sessionRef: SessionRuntime | undefined = fakeSession;
		const wired = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "p",
			tools: [],
			configProvider,
			getSession: () => sessionRef,
		});
		await wired.prepareTurn?.(input1);
		const result = await wired.prepareTurn?.(input2);

		const secondCall = lastCompactContext;
		expect(messageText(secondCall?.messages[0])).toBe("Summary");
		expect(messageText(secondCall?.messages.at(-1))).toBe("m3");
		expect(messageText(result?.messages?.[0])).toBe("Summary");
	});

	it("spawnTeammate late-binds the constructed session for the config's getSession", () => {
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
			compactionPrepareTurn: () => undefined,
		});
		let teammateSession: SessionRuntime | undefined;
		const config = buildDelegatedAgentConfig({
			kind: "teammate",
			prompt: "write the haiku",
			tools: [],
			configProvider,
			getSession: () => teammateSession,
		});
		const runtime = new AgentTeamsRuntime({ teamName: "test-team" });
		let created: SessionRuntime | undefined;

		runtime.spawnTeammate({
			agentId: "python-poet",
			config,
			onSessionCreated: (session) => {
				created = session;
				teammateSession = session;
			},
		});

		expect(created).toBeInstanceOf(SessionRuntime);
		expect(teammateSession).toBe(created);
	});

	it("configured agent provider/model overrides reach the compaction factory", () => {
		const factory = vi.fn(() => undefined);
		const base = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
			compactionPrepareTurn: factory,
		}).getRuntimeConfig();
		const overridden = buildAgentRuntimeConfig(base, {
			name: "researcher",
			description: "research agent",
			systemPrompt: "research",
			providerId: "custom-local",
			modelId: "llama-3-70b",
		});
		const configProvider = createDelegatedAgentConfigProvider(overridden);

		buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "investigate",
			tools: [],
			configProvider,
			parentAgentId: "agent-lead",
		});

		expect(factory).toHaveBeenCalledWith({
			providerId: "custom-local",
			modelId: "llama-3-70b",
			agentId: "agent-lead",
		});
	});
});
