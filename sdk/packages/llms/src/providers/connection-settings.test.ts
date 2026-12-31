import type { GatewayStreamRequest } from "@cline/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { createGateway } from "./gateway";
import { resolveProviderRequestTimeoutMs, withResponseTimeout } from "./http";
import { clearModelListingCache } from "./local-inference";

// The model-listing cache in local-inference.ts is module state; drop it
// between cases so the counter's catalog consultation is exercised per test.
beforeEach(() => {
	clearModelListingCache();
});

async function captureRequestHeaders(
	providerId: "openai-compatible" | "anthropic-compatible",
): Promise<Headers> {
	let captured: Headers | undefined;
	const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
		// The local-inference request builder may carry headers inside the
		// Request itself instead of the fetch init.
		const request = input instanceof Request ? input : undefined;
		const url =
			request?.url ??
			(typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url);
		captured = request?.headers ?? new Headers(init?.headers);
		// The Messages counter consults the count route and, for context
		// capacity, the model catalog before generation.
		if (url.endsWith("/count_tokens"))
			return new Response(JSON.stringify({ input_tokens: 5 }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		if (url.endsWith("/models"))
			return new Response(
				JSON.stringify({
					data: [{ id: "fixture-model", max_model_len: 40_000 }],
				}),
				{
					status: 200,
					headers: { "content-type": "application/json" },
				},
			);
		return new Response(JSON.stringify({ error: { message: "stub" } }), {
			status: 400,
			headers: { "content-type": "application/json" },
		});
	}) as typeof fetch;
	const gateway = createGateway({
		providerConfigs: [
			{
				providerId,
				apiKey: "test-key",
				baseUrl: "http://fixture.local/v1",
				headers: { "X-Custom-Header": "custom-secret-value" },
				// The Messages route verifies native context capacity against
				// the configured window before generating.
				options: { localInference: { contextWindow: 40_000 } },
				fetch: fetchStub,
			},
		],
	});
	const request: GatewayStreamRequest = {
		providerId,
		modelId: "fixture-model",
		maxTokens: 16,
		messages: [
			{
				id: "m1",
				role: "user",
				content: [{ type: "text", text: "hi" }],
				createdAt: 0,
			},
		],
	};
	for await (const _event of await gateway.stream(request)) {
		// drain
	}
	if (!captured) throw new Error("stub fetch was not called");
	return captured;
}

describe("provider connection settings", () => {
	it.each([
		"openai-compatible",
		"anthropic-compatible",
	] as const)("sends configured custom headers for %s", async (providerId) => {
		const headers = await captureRequestHeaders(providerId);
		expect(headers.get("x-custom-header")).toBe("custom-secret-value");
	});

	it("defaults an absent request timeout to 300000 ms", () => {
		expect(resolveProviderRequestTimeoutMs(undefined)).toBe(300_000);
		expect(resolveProviderRequestTimeoutMs(0)).toBe(300_000);
		expect(resolveProviderRequestTimeoutMs(45_000)).toBe(45_000);
	});

	it("aborts a request when response headers do not arrive before the timeout", async () => {
		const baseFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () =>
					reject(init.signal?.reason),
				);
			})) as typeof fetch;
		const wrapped = withResponseTimeout(baseFetch, 15);
		await expect(
			wrapped("http://fixture.local/v1/chat/completions"),
		).rejects.toThrow("timed out");
	});

	it("clears the timer once response headers arrive", async () => {
		const baseFetch = (async () => new Response("ok")) as typeof fetch;
		const wrapped = withResponseTimeout(baseFetch, 15);
		const response = await wrapped("http://fixture.local/v1/chat/completions");
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(response.status).toBe(200);
	});
});
