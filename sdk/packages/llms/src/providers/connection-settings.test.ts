import type { GatewayStreamRequest } from "@cline/shared";
import { describe, expect, it } from "vitest";
import { createGateway } from "./gateway";
import { resolveProviderRequestTimeoutMs, withResponseTimeout } from "./http";

async function captureRequestHeaders(
	providerId: "openai-compatible" | "anthropic-compatible",
): Promise<Headers> {
	let captured: Headers | undefined;
	const fetchStub = (async (_input: RequestInfo | URL, init?: RequestInit) => {
		captured = new Headers(init?.headers);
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
