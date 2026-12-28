import { getGeneratedModelsForProvider } from "@cline/llms";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	clearLiveModelsCatalogCache,
	getLiveModelsCatalog,
	resolveProviderConfig,
} from "./provider-defaults";

afterEach(() => {
	clearLiveModelsCatalogCache();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("live catalog request bounds", () => {
	it("aborts stalled sources and returns a fallback catalog", async () => {
		const controllers: AbortController[] = [];
		const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
			const controller = new AbortController();
			controllers.push(controller);
			return controller.signal;
		});
		vi.stubGlobal(
			"fetch",
			vi.fn(
				(_input, init: RequestInit) =>
					new Promise((_resolve, reject) => {
						init.signal?.addEventListener(
							"abort",
							() => reject(init.signal?.reason),
							{ once: true },
						);
					}),
			),
		);
		const pending = getLiveModelsCatalog();
		expect(controllers.length).toBeGreaterThan(0);
		expect(timeout).toHaveBeenCalledWith(5_000);
		for (const controller of controllers) controller.abort();
		await expect(pending).resolves.toEqual({});
	});

});

describe("resolveProviderConfig", () => {











	it("authenticates live model sources and isolates cached catalogs by credentials", async () => {
		const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
			const headers = new Headers(init.headers);
			return new Response(
				JSON.stringify({
					models: [
						{
							name: `${headers.get("authorization")}:${headers.get("x-tenant")}`,
						},
					],
				}),
			);
		});
		vi.stubGlobal("fetch", fetchMock);
		for (const [apiKey, tenant] of [
			["first", "a"],
			["second", "a"],
			["second", "b"],
		]) {
			const resolved = await resolveProviderConfig(
				"ollama",
				{ cacheTtlMs: 60_000 },
				{
					providerId: "ollama",
					modelId: "",
					baseUrl: "https://local.example/v1",
					apiKey,
					headers: { "X-Tenant": tenant },
				},
			);
			expect(Object.keys(resolved?.knownModels ?? {})).toEqual([
				`Bearer ${apiKey}:${tenant}`,
			]);
		}
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it.each([
		"anthropic-compatible",
		"seppia",
		"omlx",
	])("discovers %s models through the configured mounted URL", async (providerId) => {
		const fetchMock = vi.fn(async (url: unknown, init: RequestInit) => {
			expect(String(url)).toBe("https://gateway.test/mount/v1/models");
			expect(new Headers(init.headers).get("authorization")).toBe(
				"Bearer fixture-key",
			);
			if (providerId === "anthropic-compatible")
				expect(new Headers(init.headers).get("x-api-key")).toBe("fixture-key");
			return Response.json({
				data: [
					{
						id: "peer/model",
						context_length: 100000,
						supported_parameters: ["tools", "reasoning"],
					},
				],
			});
		});
		vi.stubGlobal("fetch", fetchMock);
		const resolved = await resolveProviderConfig(
			providerId,
			{ cacheTtlMs: 0, failOnError: true },
			{
				providerId,
				modelId: "peer/model",
				baseUrl: "https://gateway.test/mount/v1",
				apiKey: "fixture-key",
			},
		);
		expect(resolved?.knownModels?.["peer/model"]).toMatchObject({
			contextWindow: 100000,
			capabilities: expect.arrayContaining(["tools", "reasoning"]),
		});
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it("uses built-in modelsSourceUrl for keyless local provider models", async () => {
		const fetchMock = vi.fn(async () => {
			return new Response(
				JSON.stringify({ models: [{ name: "local-llama" }] }),
				{
					status: 200,
					headers: { "content-type": "application/json" },
				},
			);
		});
		vi.stubGlobal("fetch", fetchMock);

		const resolved = await resolveProviderConfig(
			"ollama",
			{ failOnError: false, cacheTtlMs: 0 },
			{
				providerId: "ollama",
				modelId: "",
				baseUrl: "http://tailscale-host:11434/v1",
			},
		);

		expect(fetchMock).toHaveBeenCalledWith(
			"http://tailscale-host:11434/api/tags",
			{ method: "GET", signal: expect.any(AbortSignal) },
		);
		expect(Object.keys(resolved?.knownModels ?? {})).toEqual(["local-llama"]);
	});


});
