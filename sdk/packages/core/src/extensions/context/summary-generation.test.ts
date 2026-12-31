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

	it("overrides the forced prompt-cache toggle with the off policy", async () => {
		await generateSummary({
			providerConfig: { ...config, promptCache: true },
			request: "summarize this conversation",
			systemPrompt: "system prompt",
		});

		// The "Force prompt caching" toggle never applies to compaction:
		// summary calls carry the off policy so no cache markers or cache
		// writes are spent on one-shot unique inputs.
		expect(createHandlerMock).toHaveBeenCalledWith(
			expect.objectContaining({ promptCache: false }),
		);
		expect(createMessageMock).toHaveBeenCalledWith(
			"system prompt",
			expect.any(Array),
		);
	});

	it("sends the off policy even when the provider config omits it", async () => {
		await generateSummary({
			providerConfig: { ...config },
			request: "summarize",
			systemPrompt: "system prompt",
		});

		const handlerConfig = createHandlerMock.mock.calls[0]?.[0] as
			| Record<string, unknown>
			| undefined;
		expect(handlerConfig).toMatchObject({
			providerId: "anthropic-compatible",
			modelId: "claude-sonnet-5-6",
			apiKey: "fresh-token",
			promptCache: false,
		});
	});
});
