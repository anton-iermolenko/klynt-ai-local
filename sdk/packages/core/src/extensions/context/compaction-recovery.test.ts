import assert from "node:assert/strict";
import type { MessageWithMetadata } from "@cline/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoreCompactionContext } from "../../types/config";
import { runAgenticCompaction } from "./agentic-compaction";
import { createContextCompactionPrepareTurn } from "./compaction";
import {
	buildSummaryMessage,
	createTokenEstimator,
	isTurnStartMessage,
} from "./compaction-shared";

const createHandlerMock = vi.hoisted(() => vi.fn());
vi.mock("@cline/llms", async (importOriginal) => ({
	...(await importOriginal<typeof import("@cline/llms")>()),
	createHandlerAsync: (config: unknown) => createHandlerMock(config),
}));
const estimate = createTokenEstimator();
const total = (messages: MessageWithMetadata[]) =>
	messages.reduce((n, m) => n + estimate(m), 0);
const summary = () =>
	buildSummaryMessage({
		summary: "Keep the approved plan and validate the edited files.",
		fileOps: { readFiles: [], modifiedFiles: [] },
		tokensBefore: 10000,
		userRunSpan: 1,
	});
function toolPair(id: string, size: number): MessageWithMetadata[] {
	return [
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id,
					name: "read_files",
					input: { file_paths: ["/tmp/test.ts"] },
				},
			],
		},
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: id,
					name: "read_files",
					content: "x".repeat(size),
				},
			],
		},
	];
}
function prepare(
	messages: MessageWithMetadata[],
	mode: "auto" | "manual" = "auto",
) {
	const handler = createContextCompactionPrepareTurn(
		{
			providerId: "openai",
			modelId: "local",
			compaction: { enabled: true, preserveRecentTokens: 200 },
		},
		{ mode },
	);
	assert(handler);
	return handler({
		agentId: "test",
		conversationId: "test",
		parentAgentId: null,
		iteration: 1,
		abortSignal: new AbortController().signal,
		systemPrompt: "",
		tools: [],
		messages,
		apiMessages: messages,
		model: {
			id: "local",
			provider: "openai",
			info: { id: "local", maxInputTokens: 2000, maxTokens: 1000 },
		},
	});
}
function mockSummary(text: string) {
	createHandlerMock.mockResolvedValue({
		async *createMessage() {
			if (text) yield { type: "text", text };
			yield { type: "done", success: true };
		},
	});
}
describe("summary-only compaction recovery", () => {
	beforeEach(() => {
		createHandlerMock.mockReset();
		mockSummary("");
	});
	it.each([
		"empty",
		"throw",
		"oversized",
	])("recovers after an agentic summary when the next summarizer is %s", async (failure) => {
		mockSummary("Keep the approved plan and validate the edited files.");
		const initial: MessageWithMetadata[] = [
			{ role: "user", content: "Follow the approved plan" },
			...toolPair("old", 18000),
			...toolPair("recent", 30),
		];
		const first = await runAgenticCompaction({
			context: {
				messages: initial,
				budget: {
					request: {
						maxInputTokens: 2000,
						triggerTokens: 1800,
						targetTokens: 1400,
						overheadTokens: 0,
						inputTokens: total(initial),
					},
					messages: { targetTokens: 1400 },
				},
			} as CoreCompactionContext,
			providerConfig: { providerId: "openai", modelId: "local" },
			preserveRecentTokens: 200,
			estimateMessageTokens: estimate,
		});
		assert(first?.messages);
		expect(first.messages.some(isTurnStartMessage)).toBe(true);
		// Simulate legacy sidecars that contain only the summary and tool tail.
		const summaryOnly = first.messages.filter(
			(message) => !isTurnStartMessage(message),
		);
		if (failure === "throw")
			createHandlerMock.mockRejectedValue(new Error("summarizer unavailable"));
		else mockSummary(failure === "oversized" ? "s".repeat(18000) : "");
		// A single agentic method owns compaction: a failed or degenerate
		// summarizer call fails the turn instead of silently folding.
		await expect(
			prepare([
				...summaryOnly,
				...toolPair("large", 18000),
				...toolPair("latest", 30),
			]),
		).rejects.toThrow(/original context was preserved/i);
	});
	it("bounds an oversized manual compaction instead of reporting an oversized summary as success", async () => {
		mockSummary("s".repeat(18000));
		await expect(
			prepare(
				[summary(), ...toolPair("large", 18000), ...toolPair("latest", 30)],
				"manual",
			),
		).rejects.toThrow(/original context was preserved/i);
	});
	it.each([
		"auto",
		"manual",
	] as const)("reports measured oversized summary in %s mode without erasing it", async (mode) => {
		const anchor = summary();
		anchor.content = "s".repeat(18000);
		await expect(
			prepare([anchor, ...toolPair("latest", 30)], mode),
		).rejects.toThrow(
			/nothing reducible but the request exceeds the trigger|Original context was preserved/,
		);
	});
	it("distinguishes a missing fallback anchor from an oversized protected prompt", async () => {
		await expect(prepare(toolPair("large", 18000))).rejects.toThrow(
			/nothing reducible but the request exceeds the trigger|Original context was preserved/,
		);
	});
});
