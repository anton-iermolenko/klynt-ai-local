import type {
	MessageWithMetadata,
	RequestInputTokenCount,
} from "@cline/shared";
import { describe, expect, it, vi } from "vitest";
import {
	type ContextPipelinePrepareTurnInput,
	createContextCompactionPrepareTurn,
} from "./compaction";

const measured = (tokens: number): RequestInputTokenCount => ({
	inputTokens: tokens,
	source: "tokenized",
	fingerprint: "prompt",
	budgetRevision: "profile",
	contextWindow: 81920,
	maxInputTokens: 73727,
	maxOutputTokens: 8192,
	compactionBufferTokens: 2048,
	serverBoundaryTokens: 1,
});
const prompt: MessageWithMetadata = {
	id: "current",
	role: "user",
	content: "Keep the current instruction verbatim.",
};
function turn(
	messages: MessageWithMetadata[],
	counter: ContextPipelinePrepareTurnInput["countRequestInputTokens"],
	notices = vi.fn(),
): ContextPipelinePrepareTurnInput {
	return {
		agentId: "test",
		conversationId: "test",
		parentAgentId: null,
		iteration: 1,
		messages,
		apiMessages: messages,
		systemPrompt: "System",
		tools: [],
		model: {
			id: "local",
			provider: "openai",
			info: {
				id: "local",
				contextWindow: 81920,
				maxInputTokens: 73728,
				maxTokens: 8192,
			},
		},
		abortSignal: new AbortController().signal,
		countRequestInputTokens: counter,
		emitStatusNotice: notices,
		previousRequestInputTokens: 80000,
	};
}
describe("measured compaction", () => {
	it.each([
		false,
		true,
	])("protects the latest native user input while allowing older inputs to be summarized (changes latest: %s)", async (changesLatest) => {
		const older: MessageWithMetadata = {
			id: "older",
			role: "user",
			content: "  Keep every original constraint.\n",
		};
		const original: MessageWithMetadata[] = [
			older,
			{ role: "assistant", content: "Completed work ".repeat(3000) },
			prompt,
		];
		const before = JSON.stringify(original);
		const prepare = createContextCompactionPrepareTurn({
			providerId: "vllm",
			modelId: "local",
			providerConfig: {
				providerId: "vllm",
				modelId: "local",
				localInference: { contextWindow: 81920, maxOutputTokens: 8192 },
			},
			compaction: {
				enabled: true,
				compact: async () => ({ messages: [changesLatest ? older : prompt] }),
			},
		})!;
		const result = prepare(
			turn(original, async (messages) =>
				measured(messages === original ? 72000 : 10000),
			),
		);
		if (changesLatest) {
			// A custom compactor that drops the current instruction produces
			// an invalid candidate: fail loudly instead of accepting it.
			await expect(result).rejects.toThrow(/Original context was preserved/);
		} else expect((await result)?.messages).toEqual([prompt]);
		expect(JSON.stringify(original)).toBe(before);
	});
	it("does not compact a measured 26K prompt because JSON or previous usage is large", async () => {
		const compact = vi.fn();
		const prepare = createContextCompactionPrepareTurn({
			providerId: "openai",
			modelId: "local",
			compaction: { enabled: true, compact },
		})!;
		const messages = [{ ...prompt, metadata: { summary: "x".repeat(300000) } }];
		expect(
			await prepare(turn(messages, async () => measured(26763))),
		).toBeUndefined();
		expect(compact).not.toHaveBeenCalled();
	});
	it("triggers at hard input minus 2048 and recounts the accepted result", async () => {
		const original = [
			{ role: "assistant" as const, content: "x".repeat(210000) },
			prompt,
		];
		const result = [{ role: "user" as const, content: "Checkpoint" }, prompt];
		const compact = vi.fn(
			async (_context: import("../../types/config").CoreCompactionContext) => ({
				messages: result,
			}),
		);
		const notices = vi.fn();
		const prepare = createContextCompactionPrepareTurn({
			providerId: "openai",
			modelId: "local",
			compaction: { enabled: true, compact },
		})!;
		const counter = vi.fn(async (messages: MessageWithMetadata[]) =>
			measured(messages === original ? 72000 : 26763),
		);
		const before = JSON.stringify(original);
		expect((await prepare(turn(original, counter, notices)))?.messages).toEqual(
			result,
		);
		expect(compact.mock.calls[0]?.[0]).toMatchObject({
			budget: { request: { maxInputTokens: 73727, triggerTokens: 71679 } },
		});
		expect(
			notices.mock.calls.find(([, meta]) => meta.phase === "completed")?.[1],
		).toMatchObject({
			tokensBefore: 72000,
			tokensAfter: 26763,
			countSource: "tokenized",
		});
		expect(JSON.stringify(original)).toBe(before);
	});
	it("preserves original context and emits no completion when candidate counting fails", async () => {
		const messages = [
			{ role: "assistant" as const, content: "Old work" },
			prompt,
		];
		const before = JSON.stringify(messages);
		const notices = vi.fn();
		const prepare = createContextCompactionPrepareTurn({
			providerId: "openai",
			modelId: "local",
			compaction: {
				enabled: true,
				compact: async () => ({ messages: [prompt] }),
			},
		})!;
		let calls = 0;
		await expect(
			prepare(
				turn(
					messages,
					async () => {
						if (++calls > 1) throw new Error("Counter unavailable");
						return measured(72000);
					},
					notices,
				),
			),
		).rejects.toThrow("Counter unavailable");
		expect(
			notices.mock.calls.some(([, meta]) => meta.phase === "completed"),
		).toBe(false);
		expect(JSON.stringify(messages)).toBe(before);
	});
	it("allows irreducible protected input below the hard limit without repeated compaction", async () => {
		const compact = vi.fn(async () => undefined);
		const notices = vi.fn();
		const prepare = createContextCompactionPrepareTurn({
			providerId: "openai",
			modelId: "local",
			compaction: { enabled: true, compact },
		})!;
		const input = turn([prompt], async () => measured(72000), notices);
		expect(await prepare(input)).toBeUndefined();
		expect(await prepare(input)).toBeUndefined();
		expect(compact).toHaveBeenCalledTimes(1);
		expect(
			notices.mock.calls.some(([, meta]) => meta.phase === "completed"),
		).toBe(false);
	});
	it("does not admit irreducible input above the hard limit", async () => {
		const prepare = createContextCompactionPrepareTurn({
			providerId: "openai",
			modelId: "local",
			compaction: { enabled: true },
		})!;
		await expect(
			prepare(turn([prompt], async () => measured(75000))),
		).rejects.toThrow("hard input allowance");
	});
});

describe("measured target and protected prompt regressions", () => {
	it("does not accept a candidate that shrinks below the hard limit but misses the target", async () => {
		const original: MessageWithMetadata[] = [
			{ role: "assistant", content: "x".repeat(250000) },
			prompt,
		];
		const notices = vi.fn();
		const prepare = createContextCompactionPrepareTurn({
			providerId: "openai",
			modelId: "local",
			compaction: {
				enabled: true,
				compact: async () => ({ messages: [prompt] }),
			},
		})!;
		await expect(
			prepare(
				turn(
					original,
					async (messages) => measured(messages === original ? 78000 : 60000),
					notices,
				),
			),
		).rejects.toThrow("target_not_reached");
		expect(
			notices.mock.calls.some(([, meta]) => meta.phase === "completed"),
		).toBe(false);
	});
});

describe("re-compaction with an existing checkpoint", () => {
	const checkpoint = (text: string): MessageWithMetadata => ({
		role: "user",
		content: [{ type: "text", text }],
		metadata: {
			kind: "compaction_summary",
			displayRole: "system",
			userRunSpan: 2,
			summary: text,
			details: { readFiles: [], modifiedFiles: [] },
			tokensBefore: 70000,
			generatedAt: 1,
		},
	});
	const originalWithCheckpoint = (): MessageWithMetadata[] => [
		checkpoint("<contextSummary>old notes</contextSummary>"),
		{ role: "assistant", content: "work ".repeat(3000) },
		prompt,
	];
	const prepareWith = (compact: () => MessageWithMetadata[]) =>
		createContextCompactionPrepareTurn({
			providerId: "openai",
			modelId: "local",
			compaction: {
				enabled: true,
				compact: async () => ({ messages: compact() }),
			},
		})!;

	it("accepts a merged replacement for the existing checkpoint", async () => {
		// Regression (2026-12-29 backend-session failure): the agentic strategy
		// folds the latest checkpoint into a newly merged summary message. The
		// measured gate must accept that replacement although it is not
		// verbatim, instead of failing the turn as target_not_reached.
		const _old = checkpoint("<contextSummary>old notes</contextSummary>");
		const merged = checkpoint(
			"<contextSummary>old notes merged with newer work</contextSummary>",
		);
		const original = originalWithCheckpoint();
		const result = await prepareWith(() => [merged, prompt])(
			turn(original, async (messages) =>
				messages === original ? measured(72000) : measured(10000),
			),
		);
		expect(result?.messages).toEqual([merged, prompt]);
	});

	it("still accepts a candidate that keeps the checkpoint verbatim", async () => {
		const old = checkpoint("<contextSummary>old notes</contextSummary>");
		const original = originalWithCheckpoint();
		const result = await prepareWith(() => [old, prompt])(
			turn(original, async (messages) =>
				messages === original ? measured(72000) : measured(10000),
			),
		);
		expect(result?.messages).toEqual([old, prompt]);
	});

	it("rejects a candidate that drops the checkpoint entirely", async () => {
		const original = originalWithCheckpoint();
		await expect(
			prepareWith(() => [prompt])(
				turn(original, async (messages) =>
					messages === original ? measured(72000) : measured(10000),
				),
			),
		).rejects.toThrow("checkpoint_lost");
	});
});
