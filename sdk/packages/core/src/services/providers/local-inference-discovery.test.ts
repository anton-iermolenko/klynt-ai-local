import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderConfig } from "@cline/llms";
import { toGatewayModelCapabilities } from "@cline/llms";
import {
	hasLocalInferenceTokenCounter,
	type ModelInfo,
	modelSupportsImageInput,
	modelSupportsToolCalling,
} from "@cline/shared";
import { describe, expect, it } from "vitest";
import { ProviderSettingsManager } from "../storage/provider-settings-manager";
import {
	discoverLocalInferenceModels,
	getLocalModelDefaults,
	localInferenceModelInfo,
} from "./local-inference-discovery";

describe.each([
	"openai-compatible",
	"anthropic-compatible",
])("%s generic discovery", (providerId) => {
	it("reads the routed catalog and retains the declared counting default and advertised tools", async () => {
		const baseUrl = "http://gateway-fixture/mount/v1";
		const models = await discoverLocalInferenceModels({
			providerId,
			modelId: "peer/model",
			baseUrl,
			apiKey: "fixture-key",
			fetch: async (url, init) => {
				expect(String(url)).toBe(`${baseUrl}/models`);
				expect(new Headers(init?.headers).get("authorization")).toBe(
					"Bearer fixture-key",
				);
				return Response.json({
					data: [
						{
							id: "peer/model",
							context_length: 100000,
							top_provider: { max_completion_tokens: 16000 },
							supported_parameters: ["tools", "reasoning_effort"],
						},
					],
				});
			},
		});
		expect(models["peer/model"]).toMatchObject({
			contextWindow: 100000,
			maxTokens: 16000,
		});
		expect(models["peer/model"].capabilities).toEqual(
			expect.arrayContaining(["tools", "reasoning"]),
		);
		// anthropic-compatible declares native /v1/messages/count_tokens counting
		// as its default (engine descriptor); openai-compatible keeps the
		// estimated-counting default. Both retain the advertised tools.
		const nativeCounting = providerId === "anthropic-compatible";
		const stored = getLocalModelDefaults(baseUrl, "peer/model", providerId);
		expect(stored?.inputTokenCounting).toBe(nativeCounting ? undefined : false);
		expect(hasLocalInferenceTokenCounter(providerId)).toBe(nativeCounting);
	});
});

describe.each(["seppia", "omlx"])("%s native model discovery", (providerId) => {
	it("retains native counting and only the server's reported model settings", async () => {
		const baseUrl = `http://${providerId}-fixture/mount/v1`;
		const models = await discoverLocalInferenceModels({
			providerId,
			baseUrl,
			fetch: async (url: string | URL | Request) => {
				expect(String(url)).toBe(`${baseUrl}/models`);
				return Response.json({
					data: [
						{
							id: "fixture",
							max_model_len: 64000,
							...(providerId === "seppia"
								? {
										input_modalities: ["text", "image"],
										sampling_defaults: { top_k: 12, temperature: 0.7 },
									}
								: {}),
						},
					],
				});
			},
		} as ProviderConfig);
		const defaults = getLocalModelDefaults(baseUrl, "fixture", providerId)!;
		expect(defaults.contextWindow).toBe(64000);
		expect(hasLocalInferenceTokenCounter(providerId, defaults)).toBe(true);
		expect(defaults.supportsReasoning).toBeUndefined();
		if (providerId === "seppia") {
			expect(defaults).toMatchObject({
				topK: 12,
				temperature: 0.7,
				supportsVision: true,
			});
			expect(models.fixture.capabilities).toContain("images");
		} else expect(defaults.supportsVision).toBeUndefined();
	});
});
describe("capability projection", () => {
	it("keeps every capability enabled while it is unset (Server default / unknown)", () => {
		// The discovery baseline for a model whose server declares nothing:
		// a fabricated "streaming" list is scaffolding, not an authoritative
		// catalog, and must not read as a denial at any capability gate.
		const previous: ModelInfo = { id: "fixture", capabilities: ["streaming"] };
		const unknown = localInferenceModelInfo("fixture", {}, previous);
		expect(unknown.capabilities).toEqual(
			expect.arrayContaining(["streaming", "images", "tools", "reasoning"]),
		);
		expect(modelSupportsToolCalling(unknown)).toBe(true);
		expect(modelSupportsImageInput(unknown)).toBe(true);
		const gateway = toGatewayModelCapabilities(unknown.capabilities);
		expect(gateway).toEqual(
			expect.arrayContaining(["text", "images", "tools", "reasoning"]),
		);

		// A profile saved before any discovery ran keeps the same fail-open
		// state instead of collapsing to an empty tool-less list.
		const fresh = localInferenceModelInfo("fixture", {});
		expect(modelSupportsToolCalling(fresh)).toBe(true);
		expect(modelSupportsImageInput(fresh)).toBe(true);

		// An explicit "Unsupported" (saved override or server-declared denial)
		// stays authoritative and revokes exactly that capability.
		const noTools = localInferenceModelInfo(
			"fixture",
			{ supportsTools: false },
			previous,
		);
		expect(modelSupportsToolCalling(noTools)).toBe(false);
		expect(modelSupportsImageInput(noTools)).toBe(true);
		const noVision = localInferenceModelInfo(
			"fixture",
			{ supportsVision: false },
			previous,
		);
		expect(modelSupportsImageInput(noVision)).toBe(false);
		expect(modelSupportsToolCalling(noVision)).toBe(true);
		const noReasoning = localInferenceModelInfo(
			"fixture",
			{ supportsReasoning: false },
			previous,
		);
		expect(toGatewayModelCapabilities(noReasoning.capabilities)).not.toContain(
			"reasoning",
		);
		expect(toGatewayModelCapabilities(noVision.capabilities)).not.toContain(
			"images",
		);
	});

	it("projects a saved profile without capability declarations into fail-open runtime metadata", () => {
		const dir = mkdtempSync(join(tmpdir(), "klynt-unknown-capabilities-"));
		try {
			const manager = new ProviderSettingsManager({
				filePath: join(dir, "providers.json"),
			});
			// The settings form's "Server default / unknown" state: a saved
			// profile exists, but no capability booleans were ever set.
			manager.saveProviderSettings({
				provider: "openai-compatible",
				model: "fixture",
				baseUrl: "http://fixture/v1",
				localInference: { contextWindow: 32000, maxOutputTokens: 4000 },
			});
			const model =
				manager.getProviderConfig("openai-compatible")?.knownModels?.fixture;
			expect(modelSupportsToolCalling(model ?? {})).toBe(true);
			expect(modelSupportsImageInput(model ?? {})).toBe(true);
			expect(toGatewayModelCapabilities(model?.capabilities)).toEqual(
				expect.arrayContaining(["text", "images", "tools", "reasoning"]),
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
