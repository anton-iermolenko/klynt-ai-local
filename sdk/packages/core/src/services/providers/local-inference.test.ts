import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	resolveLocalInferenceSettings,
	resolveLocalModelBudget,
} from "@cline/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveSummarizerConfig } from "../../extensions/context/compaction-shared";
import { ProviderSettingsManager } from "../storage/provider-settings-manager";
import {
	discoverLocalInferenceModels,
	getLocalModelDefaults,
	parseLocalModelDefaults,
} from "./local-inference-discovery";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
	vi.unstubAllGlobals();
});
function manager() {
	const dir = mkdtempSync(join(tmpdir(), "cline-native-settings-"));
	dirs.push(dir);
	return new ProviderSettingsManager({ filePath: join(dir, "providers.json") });
}
describe("native local model profiles", () => {
	it.each([
		"openai-compatible",
		"anthropic-compatible",
	])("restores %s buffers and projects them onto the summary request only", (provider) => {
		const store = manager();
		store.saveProviderSettings({
			provider,
			model: "peer/model",
			baseUrl: "http://gateway-fixture/v1",
			localInference: {
				contextWindow: 40000,
				maxOutputTokens: 8000,
				thinking: true,
				thinkingBudgetTokens: 2048,
				compaction: { bufferTokens: 4096 },
			},
		});
		// The anthropic-compatible descriptor declares native /v1/messages/count_tokens
		// counting, so the manager no longer injects the estimated-counting flag for
		// it; openai-compatible keeps the flag.
		const nativeCounting = provider === "anthropic-compatible";
		const config = store.getProviderConfig(provider)!;
		expect(config.localInference).toMatchObject({
			compaction: { bufferTokens: 4096 },
		});
		expect(config.localInference?.inputTokenCounting).toBe(
			nativeCounting ? undefined : false,
		);
		const summary = resolveSummarizerConfig({ activeProviderConfig: config });
		expect(summary.localInference).toMatchObject({
			compactionSummary: true,
			thinking: false,
			thinkingBudgetTokens: 0,
			reasoningEffort: "none",
			compaction: { bufferTokens: 4096 },
		});
		expect(summary.localInference?.inputTokenCounting).toBe(
			nativeCounting ? undefined : false,
		);
		expect(store.getProviderConfig(provider)?.localInference?.thinking).toBe(
			true,
		);
		const fresh = new ProviderSettingsManager({
			filePath: store.getFilePath(),
		});
		expect(
			fresh.getProviderConfig(provider)?.localInference?.compaction
				?.bufferTokens,
		).toBe(4096);
	});
	it("keeps stored legacy compaction overrides and applies new defaults only when absent", () => {
		const store = manager();
		store.saveProviderSettings({
			provider: "vllm",
			model: "legacy",
			baseUrl: "http://fixture/v1",
			localInference: {
				contextWindow: 150000,
				maxOutputTokens: 8000,
				compaction: { summaryTokens: 14000 },
			},
		});
		const fresh = new ProviderSettingsManager({
			filePath: store.getFilePath(),
		});
		const settings = fresh.getProviderConfig("vllm")?.localInference;
		expect(settings?.maxOutputTokens).toBe(8000);
		expect(settings?.compaction).toEqual({ summaryTokens: 14000 });
		expect(settings?.compaction?.chunkSizeTokens).toBeUndefined();
		expect(settings?.compaction?.notesToMerge).toBeUndefined();
		expect(resolveLocalModelBudget(settings ?? {})).toMatchObject({
			maxOutputTokens: 8000,
			summaryTokens: 14000,
			targetTokens: 69000,
			recentTokens: 45000,
		});
		const raw = JSON.parse(readFileSync(store.getFilePath(), "utf8"));
		expect(raw.providers.vllm.settings.localInference.compaction).toEqual({
			summaryTokens: 14000,
		});
		const newStore = manager();
		newStore.saveProviderSettings({
			provider: "vllm",
			model: "fresh",
			baseUrl: "http://fixture/v1",
			localInference: { contextWindow: 200000 },
		});
		const freshSettings = newStore.getProviderConfig("vllm")?.localInference;
		expect(freshSettings?.maxOutputTokens).toBe(10000);
		expect(
			resolveLocalInferenceSettings(freshSettings ?? {}).maxOutputTokens,
		).toBe(10000);
		const freshRaw = JSON.parse(readFileSync(newStore.getFilePath(), "utf8"));
		expect(
			freshRaw.providers.vllm.settings.localInference.maxOutputTokens,
		).toBeUndefined();
	});
	it("restores a complete profile after A -> B -> A and never copies credentials", () => {
		const store = manager();
		const a = {
			contextWindow: 10000,
			maxOutputTokens: 2000,
			thinkingBudgetTokens: 500,
			temperature: 0.7,
			compaction: { bufferTokens: 100, targetTokens: 3000 },
		};
		store.saveProviderSettings({
			provider: "vllm",
			model: "A",
			baseUrl: "http://server/v1",
			apiKey: "fixture-secret",
			localInference: a,
		});
		store.saveProviderSettings({
			...store.getProviderSettings("vllm"),
			model: "B",
		});
		expect(store.getProviderSettings("vllm")?.localInference).toEqual({});
		store.saveProviderSettings({
			...store.getProviderSettings("vllm"),
			localInference: {
				contextWindow: 20000,
				maxOutputTokens: 4000,
				thinking: false,
			},
		});
		store.saveProviderSettings({
			...store.getProviderSettings("vllm"),
			model: "A",
		});
		expect(store.getProviderSettings("vllm")?.localInference).toEqual(a);
		expect(store.getLastUsedProviderSettings()?.model).toBe("A");
		expect(
			JSON.stringify(store.read().providers.vllm.localModelProfiles),
		).not.toContain("fixture-secret");
		const fresh = new ProviderSettingsManager({
			filePath: store.getFilePath(),
		});
		expect(fresh.getProviderConfig("vllm")).toMatchObject({
			modelId: "A",
			maxOutputTokens: 2000,
			localInference: a,
		});
	});
	it("scopes configurations to provider, endpoint and model and preserves URL-specific profiles", () => {
		const store = manager();
		store.saveProviderSettings({
			provider: "vllm",
			model: "same",
			baseUrl: "http://one/v1",
			localInference: { maxOutputTokens: 100 },
		});
		store.saveProviderSettings({
			...store.getProviderSettings("vllm"),
			baseUrl: "http://two/v1",
		});
		expect(store.getProviderSettings("vllm")?.localInference).toEqual({});
		store.saveProviderSettings({
			...store.getProviderSettings("vllm"),
			baseUrl: "http://one/v1",
		});
		expect(
			store.getProviderSettings("vllm")?.localInference?.maxOutputTokens,
		).toBe(100);
		store.saveProviderSettings({
			provider: "llamacpp",
			model: "same",
			baseUrl: "http://one/v1",
		});
		expect(store.getProviderSettings("llamacpp")?.localInference).toEqual({});
		expect(readFileSync(store.getFilePath(), "utf8")).not.toContain(
			"slow_response_guard",
		);
	});
	it("initializes from available server metadata without filtering engines or inventing unknown defaults", async () => {
		const fetcher = vi.fn(
			async (_input: Parameters<typeof fetch>[0]) =>
				new Response(
					JSON.stringify({
						data: [
							{
								id: "discovered",
								context_window: 153600,
								meta: { llamaswap: { engine: "something-else" } },
								capabilities: { vision: true, function_calling: true },
								default_generation_settings: {
									params: { temperature: 0.6, max_tokens: 7000 },
								},
							},
							{ id: "unknown" },
						],
					}),
					{ headers: { "Content-Type": "application/json" } },
				),
		);
		const config = {
			providerId: "vllm" as const,
			modelId: "discovered",
			baseUrl: "http://discovery/v1",
			fetch: fetcher as unknown as typeof fetch,
		};
		const models = await discoverLocalInferenceModels(config);
		expect(Object.keys(models)).toEqual(["discovered", "unknown"]);
		expect(getLocalModelDefaults(config.baseUrl, "unknown", "vllm")).toEqual(
			{},
		);
		const store = manager();
		store.saveProviderSettings({
			provider: "vllm",
			baseUrl: config.baseUrl,
			model: "discovered",
		});
		expect(store.getProviderSettings("vllm")?.localInference).toMatchObject({
			contextWindow: 153600,
			maxOutputTokens: 7000,
			temperature: 0.6,
		});
		store.saveProviderSettings({
			provider: "vllm",
			baseUrl: config.baseUrl,
			model: "discovered",
			localInference: {},
		});
		expect(store.getProviderConfig("vllm")?.localInference).toMatchObject({
			contextWindow: 153600,
			maxOutputTokens: 7000,
		});
		expect(store.getProviderSettings("vllm")?.localInference).toEqual({});
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(String(fetcher.mock.calls[0]?.[0])).toBe(
			"http://discovery/v1/models",
		);
	});
	it("ignores invalid/unlimited defaults individually and preserves reported counter absence", () => {
		expect(
			parseLocalModelDefaults({
				context_window: 4096,
				input_token_counting: false,
				default_generation_settings: {
					params: { n_predict: -1, temperature: 0 },
				},
			}),
		).toEqual({
			contextWindow: 4096,
			inputTokenCounting: false,
			temperature: 0,
		});
	});
});

describe("native per-model configuration slots", () => {
	it("migrates a legacy Compaction slot into Default and Profile 1 without overwriting model settings", () => {
		const store = manager();
		store.saveProviderSettings({
			provider: "vllm",
			model: "A",
			baseUrl: "http://fixture/v1",
			localInference: {
				contextWindow: 150000,
				maxOutputTokens: 8000,
				temperature: 0.4,
				thinking: true,
			},
		});
		store.saveProviderSettings(store.getProviderSettings("vllm"), {
			localModelProfile: "p1",
		});
		store.saveProviderSettings({
			...store.getProviderSettings("vllm"),
			localInference: {
				contextWindow: 100000,
				maxOutputTokens: 6000,
				temperature: 0.9,
			},
		});
		const raw = JSON.parse(readFileSync(store.getFilePath(), "utf8"));
		const slots = raw.providers.vllm.localModelProfileSlots;
		const slotKey = Object.keys(slots)[0];
		slots[slotKey].p2 = {
			contextWindow: 150000,
			maxOutputTokens: 900,
			temperature: 0.23,
			thinking: true,
			compaction: {
				rawHistoryTokens: 30000,
				summaryTokens: 7500,
				chunkSizeTokens: 15000,
			},
			userOverrides: [
				"maxOutputTokens",
				"compaction.rawHistoryTokens",
				"compaction.summaryTokens",
				"compaction.chunkSizeTokens",
				"temperature",
			],
		};
		writeFileSync(store.getFilePath(), JSON.stringify(raw));
		const migrated = new ProviderSettingsManager({
			filePath: store.getFilePath(),
		});
		expect(migrated.getLocalModelProfileId("vllm")).toBe("p1");
		expect(migrated.hasPendingLocalInferenceP2MigrationNotice()).toBe(true);
		expect(migrated.acknowledgeLocalInferenceP2MigrationNotice()).toBe(true);
		expect(migrated.hasPendingLocalInferenceP2MigrationNotice()).toBe(false);
		const migratedRaw = JSON.parse(
			readFileSync(migrated.getFilePath(), "utf8"),
		);
		const migratedSlots =
			migratedRaw.providers.vllm.localModelProfileSlots[slotKey];
		expect(migratedSlots.p2).toBeUndefined();
		// Profile 1 keeps its own model settings and gains the compaction settings.
		const p1 = migratedSlots.p1;
		expect(p1).toMatchObject({
			contextWindow: 100000,
			maxOutputTokens: 6000,
			temperature: 0.9,
			compaction: {
				rawHistoryTokens: 30000,
				summaryTokens: 7500,
				chunkSizeTokens: 15000,
				maxOutputTokens: 900,
			},
		});
		expect(p1.userOverrides ?? []).toEqual(
			expect.arrayContaining([
				"compaction.rawHistoryTokens",
				"compaction.summaryTokens",
				"compaction.chunkSizeTokens",
				"compaction.maxOutputTokens",
			]),
		);
		expect(p1.userOverrides ?? []).not.toContain("maxOutputTokens");
		expect(p1.userOverrides ?? []).not.toContain("temperature");
		// Profile 1 stays active with its own model settings plus the migrated
		// compaction settings.
		expect(migrated.getProviderConfig("vllm")?.localInference).toMatchObject({
			contextWindow: 100000,
			maxOutputTokens: 6000,
			temperature: 0.9,
			compaction: {
				rawHistoryTokens: 30000,
				summaryTokens: 7500,
				chunkSizeTokens: 15000,
				maxOutputTokens: 900,
			},
		});
		// Default kept its own model settings and received the same compaction
		// settings.
		expect(
			migratedRaw.providers.vllm.localModelProfiles[slotKey],
		).toMatchObject({
			contextWindow: 150000,
			maxOutputTokens: 8000,
			temperature: 0.4,
			thinking: true,
			compaction: {
				rawHistoryTokens: 30000,
				summaryTokens: 7500,
				chunkSizeTokens: 15000,
				maxOutputTokens: 900,
			},
		});
		migrated.saveProviderSettings(migrated.getProviderSettings("vllm"), {
			localModelProfile: "default",
		});
		expect(migrated.getProviderConfig("vllm")?.localInference).toMatchObject({
			contextWindow: 150000,
			maxOutputTokens: 8000,
			temperature: 0.4,
			compaction: {
				rawHistoryTokens: 30000,
				summaryTokens: 7500,
				maxOutputTokens: 900,
			},
		});
	});
	it("moves a legacy selected Compaction slot to Default and keeps profile thinking settings", () => {
		const store = manager();
		store.saveProviderSettings({
			provider: "vllm",
			model: "A",
			baseUrl: "http://fixture/v1",
			localInference: {
				contextWindow: 150000,
				temperature: 0.4,
				thinking: true,
				reasoningEffort: "high",
			},
		});
		store.saveProviderSettings(store.getProviderSettings("vllm"), {
			localModelProfile: "p1",
		});
		const raw = JSON.parse(readFileSync(store.getFilePath(), "utf8"));
		const slots = raw.providers.vllm.localModelProfileSlots;
		const slotKey = Object.keys(slots)[0];
		slots[slotKey].selected = "p2";
		slots[slotKey].p2 = {
			contextWindow: 150000,
			temperature: 0.17,
			thinking: true,
			thinkingBudgetTokens: 3000,
			reasoningEffort: "high",
			compaction: { summaryTokens: 12000 },
		};
		writeFileSync(store.getFilePath(), JSON.stringify(raw));
		const migrated = new ProviderSettingsManager({
			filePath: store.getFilePath(),
		});
		expect(migrated.getLocalModelProfileId("vllm")).toBe("default");
		expect(migrated.hasPendingLocalInferenceP2MigrationNotice()).toBe(true);
		const config = migrated.getProviderConfig("vllm")!;
		expect(config.localInference).toMatchObject({
			temperature: 0.4,
			thinking: true,
			reasoningEffort: "high",
			compaction: { summaryTokens: 12000 },
		});
		// Thinking controls are no longer locked in storage; only the summary
		// request projection forces thinking off.
		expect(
			resolveSummarizerConfig({ activeProviderConfig: config }).localInference,
		).toMatchObject({
			compactionSummary: true,
			thinking: false,
			thinkingBudgetTokens: 0,
			reasoningEffort: "none",
		});
		migrated.saveProviderSettings({
			...migrated.getProviderSettings("vllm"),
			localInference: {
				contextWindow: 150000,
				thinking: true,
				reasoningEffort: "high",
			},
		});
		expect(migrated.getProviderConfig("vllm")?.localInference?.thinking).toBe(
			true,
		);
	});
	it.each([
		"vllm",
		"llamacpp",
	])("isolates Default and Profile 1 and exposes the active %s slot to a fresh CLI manager", (provider) => {
		const store = manager();
		store.saveProviderSettings({
			provider,
			model: "A",
			baseUrl: "http://fixture/v1",
			apiKey: "fixture-secret",
			localInference: {
				contextWindow: 150000,
				maxOutputTokens: 8000,
				temperature: 0.4,
			},
		});
		const save = (patch: Record<string, unknown>) =>
			store.saveProviderSettings({
				...store.getProviderSettings(provider),
				...patch,
			});
		const activate = (slot: "default" | "p1") =>
			store.saveProviderSettings(store.getProviderSettings(provider), {
				localModelProfile: slot,
			});
		activate("p1");
		expect(store.getLocalModelProfileId(provider)).toBe("p1");
		expect(
			store.getProviderSettings(provider)?.localInference?.temperature,
		).toBe(0.4);
		save({
			localInference: {
				contextWindow: 150000,
				maxOutputTokens: 16000,
				temperature: 0.7,
				compaction: { targetTokens: 61000 },
			},
		});
		expect(store.getLocalModelProfileId(provider)).toBe("p1");
		expect(store.getProviderSettings(provider)?.localInference).toMatchObject({
			temperature: 0.7,
			maxOutputTokens: 16000,
			compaction: { targetTokens: 61000 },
		});
		activate("default");
		expect(store.getProviderSettings(provider)?.localInference).toMatchObject({
			temperature: 0.4,
			maxOutputTokens: 8000,
		});
		expect(
			store.getProviderSettings(provider)?.localInference?.compaction,
		).toBeUndefined();
		activate("p1");
		expect(
			store.getProviderSettings(provider)?.localInference?.maxOutputTokens,
		).toBe(16000);
		const fresh = new ProviderSettingsManager({
			filePath: store.getFilePath(),
		});
		expect(fresh.getLocalModelProfileId(provider)).toBe("p1");
		expect(fresh.getLastUsedProviderConfig()).toMatchObject({
			modelId: "A",
			maxOutputTokens: 16000,
			localInference: {
				temperature: 0.7,
				compaction: { targetTokens: 61000 },
			},
		});
		save({ model: "B" });
		expect(store.getLocalModelProfileId(provider)).toBe("default");
		expect(store.getLocalModelSettings(provider, "A")?.temperature).toBe(0.7);
		save({ model: "A" });
		expect(store.getLocalModelProfileId(provider)).toBe("p1");
		expect(
			store.getProviderSettings(provider)?.localInference?.temperature,
		).toBe(0.7);
		save({ baseUrl: "http://other/v1" });
		expect(store.getLocalModelProfileId(provider)).toBe("default");
		save({ baseUrl: "http://fixture/v1" });
		expect(store.getLocalModelProfileId(provider)).toBe("p1");
		expect(
			store.getProviderConfig(provider)?.localInference?.compaction,
		).toMatchObject({ targetTokens: 61000 });
		expect(store.getLocalModelProfileId(provider)).toBe("p1");
		const entry = store.read().providers[provider];
		expect(JSON.stringify(entry.localModelProfileSlots)).not.toContain("p2");
		expect(JSON.stringify(entry.localModelProfileSlots)).not.toContain(
			"fixture-secret",
		);
		expect(JSON.stringify(entry.localModelProfiles)).not.toContain(
			"fixture-secret",
		);
	});
	it("caps summaries by compaction output, never the profile output allowance", () => {
		for (const includeOverrides of [true, false]) {
			const store = manager();
			store.saveProviderSettings({
				provider: "vllm",
				model: "A",
				baseUrl: "http://fixture/v1",
				localInference: {
					contextWindow: 300000,
					maxOutputTokens: 16000,
					temperature: 0.5,
					...(includeOverrides
						? { userOverrides: ["maxOutputTokens", "temperature"] }
						: {}),
				},
			});
			expect(
				resolveSummarizerConfig({
					activeProviderConfig: store.getProviderConfig("vllm")!,
					summaryTokens: 22500,
				}).maxOutputTokens,
			).toBe(22500);
			store.saveProviderSettings({
				...store.getProviderSettings("vllm"),
				localInference: {
					contextWindow: 300000,
					maxOutputTokens: 16000,
					temperature: 0.5,
					compaction: {
						maxOutputTokens: 2400,
						rawHistoryTokens: 30000,
						summaryTokens: 22500,
					},
				},
			});
			expect(
				resolveSummarizerConfig({
					activeProviderConfig: store.getProviderConfig("vllm")!,
					summaryTokens: 22500,
				}).maxOutputTokens,
			).toBe(2400);
			expect(
				JSON.stringify(
					store.read().providers.vllm.localModelProfileSlots ?? {},
				),
			).not.toContain("p2");
		}
	});
	it("rejects activation without context or unknown profiles before modifying persisted state", () => {
		const store = manager();
		store.saveProviderSettings({
			provider: "vllm",
			model: "unknown",
			baseUrl: "http://fixture/v1",
		});
		const before = readFileSync(store.getFilePath(), "utf8");
		expect(() =>
			store.saveProviderSettings(store.getProviderSettings("vllm"), {
				localModelProfile: "p1",
			}),
		).toThrow("Maximum context size is required");
		expect(() =>
			store.saveProviderSettings(store.getProviderSettings("vllm"), {
				localModelProfile: "p3" as "p1",
			}),
		).toThrow();
		expect(readFileSync(store.getFilePath(), "utf8")).toBe(before);
	});
});

it("discovers QEngine limits and vision, persists separate profiles and enables native counting", async () => {
	const config = {
		providerId: "qengine",
		baseUrl: "http://qengine-fixture/v1",
		modelId: "fixture",
		fetch: vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						data: [
							{
								id: "fixture",
								max_model_len: 262144,
								max_output_tokens: null,
								input_modalities: ["text", "image"],
							},
						],
					}),
				),
		) as typeof fetch,
	};
	const models = await discoverLocalInferenceModels(config);
	expect(models.fixture.contextWindow).toBe(262144);
	expect(models.fixture.capabilities).toEqual(
		expect.arrayContaining(["streaming", "tools", "images"]),
	);
	const store = manager();
	store.saveProviderSettings({
		provider: "qengine",
		baseUrl: config.baseUrl,
		model: "fixture",
	});
	expect(store.getProviderConfig("qengine")?.localInference).toMatchObject({
		contextWindow: 262144,
		inputTokenCounting: true,
	});
	store.saveProviderSettings(
		{
			...store.getProviderSettings("qengine"),
			localInference: {
				contextWindow: 262144,
				maxOutputTokens: 4000,
				thinking: true,
			},
		},
		{ localModelProfile: "p1" },
	);
	store.saveProviderSettings({
		...store.getProviderSettings("qengine"),
		localInference: {
			...store.getProviderSettings("qengine")?.localInference,
			maxOutputTokens: 4000,
			thinking: true,
		},
	});
	const fresh = new ProviderSettingsManager({ filePath: store.getFilePath() });
	expect(fresh.getLocalModelProfileId("qengine")).toBe("p1");
	expect(fresh.getProviderConfig("qengine")?.localInference).toMatchObject({
		inputTokenCounting: true,
		maxOutputTokens: 4000,
	});
	expect(
		resolveSummarizerConfig({
			activeProviderConfig: fresh.getProviderConfig("qengine")!,
		}).localInference,
	).toMatchObject({
		compactionSummary: true,
		thinking: false,
		thinkingBudgetTokens: 0,
		inputTokenCounting: true,
	});
});
