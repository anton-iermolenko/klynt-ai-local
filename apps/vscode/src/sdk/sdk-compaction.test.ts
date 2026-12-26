import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const createContextCompactionPrepareTurn = vi.fn()
const createSessionCompactionState = vi.fn((input: unknown) => ({ version: 1, input }))
const hasReducibleCompactionHistory = vi.fn(() => true)
const classifyCompactionError = vi.fn((error: unknown) => ({
	failureClass: "internal",
	message: error instanceof Error ? error.message : String(error),
	retryable: false,
}))
const isTransientCompactionFailure = vi.fn((failure: { retryable?: boolean }) => failure.retryable === true)
vi.mock("@cline/core", () => ({
	applyLocalModelLimits: vi.fn(),
	readGlobalSettings: () => ({ compaction: { targetTokens: 61000, maxTargetTokens: 94000 } }),
	createContextCompactionPrepareTurn: (...args: unknown[]) =>
		(createContextCompactionPrepareTurn as (...args: unknown[]) => unknown)(...args),
	createSessionCompactionState: (input: unknown) => createSessionCompactionState(input),
	hasReducibleCompactionHistory: (...args: unknown[]) =>
		(hasReducibleCompactionHistory as (...args: unknown[]) => unknown)(...args),
	classifyCompactionError: (...args: unknown[]) => (classifyCompactionError as (...args: unknown[]) => unknown)(...args),
	isTransientCompactionFailure: (...args: unknown[]) =>
		(isTransientCompactionFailure as (...args: unknown[]) => unknown)(...args),
}))

vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() },
}))

let compactSessionMessages: typeof import("./sdk-compaction").compactSessionMessages

const baseConfig = {
	providerConfig: { providerId: "anthropic", modelId: "claude" },
	providerId: "anthropic",
	modelId: "claude",
	knownModels: { claude: { id: "claude", maxInputTokens: 200_000 } },
	compaction: undefined,
	logger: undefined,

	systemPrompt: "Exact active system prompt",
} as unknown as Parameters<typeof compactSessionMessages>[0]["config"]

describe("compactSessionMessages", () => {
	beforeAll(async () => {
		;({ compactSessionMessages } = await import("./sdk-compaction"))
	})

	beforeEach(() => {
		vi.clearAllMocks()
		hasReducibleCompactionHistory.mockReturnValue(true)
		classifyCompactionError.mockImplementation((error: unknown) => ({
			failureClass: "internal",
			message: error instanceof Error ? error.message : String(error),
			retryable: false,
		}))
		isTransientCompactionFailure.mockImplementation((failure: { retryable?: boolean }) => failure.retryable === true)
	})

	it("returns compacted=false without invoking the SDK when there are no messages", async () => {
		const result = await compactSessionMessages({ config: baseConfig, sessionId: "s1", messages: [] })

		expect(result).toEqual({ compacted: false, messages: [], reason: "nothing_to_compact" })
		expect(createContextCompactionPrepareTurn).not.toHaveBeenCalled()
	})

	it("skips a tiny exchange without calling the model", async () => {
		hasReducibleCompactionHistory.mockReturnValue(false)
		const messages = [
			{ role: "user" as const, content: "hi" },
			{ role: "assistant" as const, content: "hello" },
		]
		const result = await compactSessionMessages({ config: baseConfig, sessionId: "s1", messages })

		expect(result).toEqual({ compacted: false, messages, reason: "nothing_to_compact" })
		expect(createContextCompactionPrepareTurn).not.toHaveBeenCalled()
	})

	it("retries a transient compaction failure once", async () => {
		const compact = vi
			.fn()
			.mockRejectedValueOnce(Object.assign(new Error("rate limit"), { status: 429 }))
			.mockResolvedValueOnce({ messages: [{ role: "user", content: "summary" }], systemPrompt: "rewritten" })
		createContextCompactionPrepareTurn.mockReturnValueOnce(compact)
		classifyCompactionError.mockReturnValueOnce({ failureClass: "provider_transient", message: "retry", retryable: true })
		isTransientCompactionFailure.mockReturnValueOnce(true)

		const result = await compactSessionMessages({
			config: baseConfig,
			sessionId: "s1",
			messages: [{ role: "user", content: "long context" }],
			retryDelayMs: 1,
		})

		expect(compact).toHaveBeenCalledTimes(2)
		expect(result.compacted).toBe(true)
	})

	it("builds a manual-mode prepareTurn and force-enables compaction", async () => {
		const compact = vi
			.fn()
			.mockResolvedValue({ messages: [{ role: "user", content: "summary" }], systemPrompt: "rewritten system" })
		createContextCompactionPrepareTurn.mockReturnValueOnce(compact)

		const messages = [
			{ role: "user" as const, content: "1" },
			{ role: "assistant" as const, content: "2" },
		]
		const result = await compactSessionMessages({ config: baseConfig, sessionId: "s1", messages })

		// Manual mode + enabled compaction + telemetry keying.
		expect(createContextCompactionPrepareTurn).toHaveBeenCalledWith(
			expect.objectContaining({
				providerId: "anthropic",
				modelId: "claude",
				compaction: expect.objectContaining({ enabled: true, targetTokens: 61000, maxTargetTokens: 94000 }),
				sessionId: "s1",
			}),
			{ mode: "manual" },
		)
		expect(compact).toHaveBeenCalledWith(expect.objectContaining({ systemPrompt: "Exact active system prompt" }))
		expect(compact).toHaveBeenCalledOnce()
		expect(createSessionCompactionState).toHaveBeenCalledWith({
			sourceMessages: messages,
			compactedMessages: [{ role: "user", content: "summary" }],
			conversationId: "s1",
			systemPrompt: "rewritten system",
		})
		expect(result).toEqual({
			compacted: true,
			messages: [{ role: "user", content: "summary" }],
			compactionState: { version: 1, input: expect.anything() },
		})
	})

	it("preserves context-only model limits for the shared resolver", async () => {
		const compact = vi.fn().mockResolvedValue({ messages: [{ role: "user", content: "summary" }] })
		createContextCompactionPrepareTurn.mockReturnValueOnce(compact)
		const contextOnlyConfig = {
			...baseConfig,
			knownModels: { claude: { id: "claude", contextWindow: 400_000 } },
		} as unknown as Parameters<typeof compactSessionMessages>[0]["config"]

		await compactSessionMessages({
			config: contextOnlyConfig,
			sessionId: "s-context-only",
			messages: [{ role: "user", content: "long context" }],
		})

		expect(compact).toHaveBeenCalledWith(
			expect.objectContaining({
				model: expect.objectContaining({
					info: { id: "claude", contextWindow: 400_000 },
				}),
			}),
		)
	})

	it("returns compacted=false when prepareTurn is unavailable", async () => {
		createContextCompactionPrepareTurn.mockReturnValueOnce(undefined)

		const messages = [{ role: "user" as const, content: "1" }]
		const result = await compactSessionMessages({ config: baseConfig, sessionId: "s1", messages })

		expect(result).toEqual({ compacted: false, messages })
	})

	it("returns compacted=false when the strategy declines (returns undefined)", async () => {
		const compact = vi.fn().mockResolvedValue(undefined)
		createContextCompactionPrepareTurn.mockReturnValueOnce(compact)

		const messages = [{ role: "user" as const, content: "1" }]
		const result = await compactSessionMessages({ config: baseConfig, sessionId: "s1", messages })

		expect(result).toEqual({ compacted: false, messages })
	})
})
