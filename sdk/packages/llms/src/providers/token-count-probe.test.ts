import { describe, expect, it, vi } from "vitest";
import { probeLocalInferenceTokenCounting } from "./token-count-probe";

const settings = { contextWindow: 8_192, maxOutputTokens: 1_024 };

function ok(body: unknown) {
	return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("probeLocalInferenceTokenCounting", () => {
	it("reports present for a count-only endpoint without sending a generation request", async () => {
		const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
			expect(body.messages).toEqual([{ role: "user", content: "ping" }]);
			return ok({ input_tokens: 4, max_model_len: 8_192 });
		});
		const result = await probeLocalInferenceTokenCounting({
			engine: "qengine",
			baseUrl: "http://localhost:8080/v1",
			modelId: "local-model",
			settings,
			apiKey: "secret-key",
			fetcher: fetcher as unknown as typeof fetch,
		});
		expect(result.status).toBe("present");
		expect(result.source).toBe("tokenized");
		expect(result.route).toBe("/v1/messages/count_tokens");
		expect(fetcher.mock.calls[0]?.[0]).toContain("/v1/messages/count_tokens");
	});

	it("does not probe engines without a declared counter", async () => {
		const fetcher = vi.fn();
		const result = await probeLocalInferenceTokenCounting({
			engine: "ollama",
			baseUrl: "http://localhost:11434",
			modelId: "local-model",
			settings,
			fetcher: fetcher as unknown as typeof fetch,
		});
		expect(result.status).toBe("not_supported");
		expect(fetcher).not.toHaveBeenCalled();
	});

	it.each([
		[404, "not_supported"],
		[405, "not_supported"],
		[501, "not_supported"],
		[401, "auth_error"],
		[403, "auth_error"],
		[503, "unreachable"],
	] as const)("classifies HTTP %i as %s without retrying", async (status, expected) => {
		const fetcher = vi.fn(async () => new Response("nope", { status }));
		const result = await probeLocalInferenceTokenCounting({
			engine: "qengine",
			baseUrl: "http://localhost:8080/v1",
			modelId: "local-model",
			settings,
			fetcher: fetcher as unknown as typeof fetch,
		});
		expect(result.status).toBe(expected);
		expect(result.httpStatus).toBe(status);
		if (status >= 500) expect(fetcher.mock.calls.length).toBeLessThanOrEqual(2);
		else expect(fetcher).toHaveBeenCalledTimes(1);
	});

	it("treats malformed 2xx count responses as invalid_response", async () => {
		const fetcher = vi.fn(async () => ok({ input_tokens: -1, max_model_len: 8_192 }));
		const result = await probeLocalInferenceTokenCounting({
			engine: "qengine",
			baseUrl: "http://localhost:8080/v1",
			modelId: "local-model",
			settings,
			fetcher: fetcher as unknown as typeof fetch,
		});
		expect(result.status).toBe("invalid_response");
	});

	it("does not probe LiteLLM bounded counting unless enabled", async () => {
		const fetcher = vi.fn();
		const result = await probeLocalInferenceTokenCounting({
			engine: "litellm",
			baseUrl: "http://localhost:4000/v1",
			modelId: "local-model",
			settings,
			fetcher: fetcher as unknown as typeof fetch,
		});
		expect(result.status).toBe("not_supported");
		expect(fetcher).not.toHaveBeenCalled();
	});
});
