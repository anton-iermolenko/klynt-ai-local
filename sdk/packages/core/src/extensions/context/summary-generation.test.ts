import type { ApiStreamChunk } from "@cline/llms";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderConfig } from "../../types/provider-settings";
import { generateSummary } from "./summary-generation";

const { createHandlerMock, createMessageMock } = vi.hoisted(() => ({
	createHandlerMock: vi.fn(),
	createMessageMock: vi.fn(),
}));

vi.mock("@cline/llms", async (importOriginal) => ({
	...(await importOriginal<typeof import("@cline/llms")>()),
	createHandlerAsync: createHandlerMock,
}));

const config: ProviderConfig = {
	providerId: "anthropic-compatible",
	modelId: "claude-sonnet-5-6",
	apiKey: "fresh-token",
};

describe("generateSummary", () => {
	beforeEach(() => {
		createHandlerMock.mockReset();
		createMessageMock.mockReset();
		createHandlerMock.mockResolvedValue({ createMessage: createMessageMock });
		createMessageMock.mockImplementation(async function* () {
			yield* [
				{ type: "text", id: "summary", text: "summary" } as ApiStreamChunk,
			];
		});
	});

	it("never spends prompt-cache writes on compaction summaries", async () => {
		await generateSummary({
			providerConfig: { ...config, promptCache: true },
			request: "summarize this conversation",
			systemPrompt: "system prompt",
		});

		// The provider-level force toggle must not leak into compaction:
		// summary calls are one-shot unique inputs that never read their
		// cache writes back.
		expect(createHandlerMock).toHaveBeenCalledWith(
			expect.objectContaining({ promptCache: false }),
		);
		expect(createMessageMock).toHaveBeenCalledWith(
			"system prompt",
			expect.any(Array),
		);
	});

	it("keeps the provider config otherwise intact", async () => {
		await generateSummary({
			providerConfig: { ...config, modelId: "claude-opus-5" },
			request: "summarize",
			systemPrompt: "system prompt",
		});

		expect(createHandlerMock).toHaveBeenCalledWith(
			expect.objectContaining({
				providerId: "anthropic-compatible",
				modelId: "claude-opus-5",
				apiKey: "fresh-token",
				promptCache: false,
			}),
		);
	});
});
