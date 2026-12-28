import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	readModelsFileSync,
	writeModelsFileSync,
} from "../providers/local-provider-registry";
import { ProviderSettingsManager } from "./provider-settings-manager";

describe("persisted provider id aliases", () => {
	const tempDirs: string[] = [];

	function makeDataDir(): string {
		const dir = mkdtempSync(path.join(os.tmpdir(), "klynt-provider-upgrade-"));
		tempDirs.push(dir);
		mkdirSync(path.join(dir, "settings"), { recursive: true });
		return dir;
	}

	function writeProviders(dataDir: string, contents: unknown): void {
		writeFileSync(
			path.join(dataDir, "settings", "providers.json"),
			JSON.stringify(contents, null, 2),
		);
	}

	function writeLegacyState(
		dataDir: string,
		globalState: unknown,
		secrets: unknown,
	): void {
		writeFileSync(
			path.join(dataDir, "globalState.json"),
			JSON.stringify(globalState, null, 2),
		);
		writeFileSync(
			path.join(dataDir, "secrets.json"),
			JSON.stringify(secrets, null, 2),
		);
	}

	afterEach(() => {
		for (const dir of tempDirs.splice(0)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("normalizes a prior-release ninfer providers.json entry without reading legacy state", () => {
		const dataDir = makeDataDir();
		writeProviders(dataDir, {
			version: 1,
			lastUsedProvider: "ninfer",
			modes: {},
			providers: {
				ninfer: {
					settings: {
						provider: "ninfer",
						apiKey: "sk-ninfer-fixture-token",
						baseUrl: "https://10.0.0.144:18081/ninfer/v1",
						model: "ninfer-fixture-model",
					},
					updatedAt: "2026-12-19T00:00:00.000Z",
					tokenSource: "manual",
				},
			},
		});
		writeLegacyState(
			dataDir,
			{
				mode: "act",
				planModeApiProvider: "ninfer",
				actModeApiProvider: "openai",
				planModeOpenAiModelId: "legacy-plan-model",
				actModeOpenAiModelId: "legacy-act-model",
				openAiBaseUrl: "https://10.0.0.144:18081/v1",
				welcomeViewCompleted: true,
			},
			{ openAiApiKey: "sk-legacy-openai-fixture-token" },
		);

		const manager = new ProviderSettingsManager({
			filePath: path.join(dataDir, "settings", "providers.json"),
		});

		const state = manager.read();
		expect(Object.keys(state.providers).sort()).toEqual(["ninfer-all"]);
		expect(state.providers.ninfer).toBeUndefined();
		expect(state.providers.openai).toBeUndefined();
		expect(state.providers["openai-compatible"]).toBeUndefined();
		expect(state.lastUsedProvider).toBe("ninfer-all");

		expect(manager.getProviderSettings("ninfer")).toEqual({
			provider: "ninfer-all",
			apiKey: "sk-ninfer-fixture-token",
			baseUrl: "https://10.0.0.144:18081/ninfer/v1",
			model: "ninfer-fixture-model",
		});
		expect(manager.getProviderSettings("ninfer-all")).toEqual(
			manager.getProviderSettings("ninfer"),
		);
		expect(manager.getProviderConfig("ninfer-all")).toMatchObject({
			providerId: "ninfer-all",
			apiKey: "sk-ninfer-fixture-token",
			baseUrl: "https://10.0.0.144:18081/ninfer/v1",
		});

		expect(manager.getProviderSettings("openai-compatible")).toBeUndefined();
		expect(manager.getLastUsedProviderSettings()).toMatchObject({
			provider: "ninfer-all",
			apiKey: "sk-ninfer-fixture-token",
			baseUrl: "https://10.0.0.144:18081/ninfer/v1",
		});
	});

	it("recognises an old openai providers.json entry without dropping its saved token or server URL", () => {
		const dataDir = makeDataDir();
		writeProviders(dataDir, {
			version: 1,
			lastUsedProvider: "openai",
			modes: {},
			providers: {
				openai: {
					settings: {
						provider: "openai",
						apiKey: "sk-old-openai-fixture-token",
						baseUrl: "https://old-gateway.example.invalid/v1",
						model: "old-openai-model",
					},
					updatedAt: "2026-12-19T00:00:00.000Z",
					tokenSource: "manual",
				},
			},
		});
		writeLegacyState(
			dataDir,
			{
				mode: "act",
				actModeApiProvider: "openai",
				actModeOpenAiModelId: "legacy-model-ignored",
				openAiBaseUrl: "https://legacy.example.invalid/v1",
				welcomeViewCompleted: true,
			},
			{ openAiApiKey: "fixture-legacy-secret-ignored" },
		);

		const manager = new ProviderSettingsManager({
			filePath: path.join(dataDir, "settings", "providers.json"),
		});

		expect(manager.getProviderSettings("openai-compatible")).toEqual({
			provider: "openai-compatible",
			apiKey: "sk-old-openai-fixture-token",
			baseUrl: "https://old-gateway.example.invalid/v1",
			model: "old-openai-model",
		});
		expect(manager.getLastUsedProviderSettings()?.provider).toBe(
			"openai-compatible",
		);
	});

	it("merges canonical and alias entries without overwriting canonical values with empty ones", () => {
		const dataDir = makeDataDir();
		writeProviders(dataDir, {
			version: 1,
			lastUsedProvider: "ninfer",
			modes: {},
			providers: {
				"ninfer-all": {
					settings: {
						provider: "ninfer-all",
						model: "canonical-model",
						apiKey: "",
					},
					updatedAt: "2026-12-20T00:00:00.000Z",
					tokenSource: "manual",
				},
				ninfer: {
					settings: {
						provider: "ninfer",
						model: "alias-model",
						apiKey: "sk-alias-fixture-token",
						baseUrl: "https://alias.example.invalid/v1",
						headers: { "X-Alias": "1" },
					},
					updatedAt: "2026-12-19T00:00:00.000Z",
					tokenSource: "manual",
				},
				openai: {
					settings: {
						provider: "openai",
						apiKey: "fixture-openai-alias",
						model: "old-model",
					},
					updatedAt: "2026-12-19T00:00:00.000Z",
					tokenSource: "manual",
				},
				"openai-compatible": {
					settings: {
						provider: "openai-compatible",
						apiKey: "fixture-openai-canonical",
						model: "canonical-openai-model",
					},
					updatedAt: "2026-12-20T00:00:00.000Z",
					tokenSource: "manual",
				},
			},
		});

		const manager = new ProviderSettingsManager({
			filePath: path.join(dataDir, "settings", "providers.json"),
		});

		expect(manager.getProviderSettings("ninfer-all")).toEqual({
			provider: "ninfer-all",
			model: "canonical-model",
			apiKey: "sk-alias-fixture-token",
			baseUrl: "https://alias.example.invalid/v1",
			headers: { "X-Alias": "1" },
		});
		expect(manager.getProviderSettings("openai-compatible")).toEqual({
			provider: "openai-compatible",
			apiKey: "fixture-openai-canonical",
			model: "canonical-openai-model",
		});
		expect(manager.read().lastUsedProvider).toBe("ninfer-all");
	});

	it("normalizes and merges aliases in models.json", () => {
		const dataDir = makeDataDir();
		const modelsPath = path.join(dataDir, "settings", "models.json");
		writeFileSync(
			modelsPath,
			JSON.stringify({
				version: 1,
				providers: {
					ninfer: {
						provider: {
							name: "Ninfer",
							baseUrl: "https://alias.example.invalid/v1",
						},
						models: {
							"alias-model": { id: "alias-model", name: "Alias Model" },
						},
					},
					"ninfer-all": {
						provider: {
							name: "Ninfer All",
							baseUrl: "",
							defaultModelId: "canonical-model",
						},
						models: {
							"canonical-model": {
								id: "canonical-model",
								name: "Canonical Model",
							},
						},
					},
				},
			}),
		);

		const models = readModelsFileSync(modelsPath);
		expect(Object.keys(models.providers)).toEqual(["ninfer-all"]);
		expect(models.providers["ninfer-all"].provider).toMatchObject({
			name: "Ninfer All",
			baseUrl: "https://alias.example.invalid/v1",
		});
		expect(
			Object.keys(models.providers["ninfer-all"].models ?? {}).sort(),
		).toEqual(["alias-model", "canonical-model"]);

		writeModelsFileSync(modelsPath, models);
		const persisted = JSON.parse(readFileSync(modelsPath, "utf8")) as {
			providers: Record<string, unknown>;
		};
		expect(Object.keys(persisted.providers)).toEqual(["ninfer-all"]);
	});

	it("loads a saved removed-provider entry without rewriting it", () => {
		const dataDir = makeDataDir();
		const settingsPath = path.join(dataDir, "settings", "providers.json");
		writeProviders(dataDir, {
			version: 1,
			lastUsedProvider: "litellm",
			modes: {},
			providers: {
				litellm: {
					settings: {
						provider: "litellm",
						apiKey: "sk-removed-fixture-token",
						baseUrl: "https://removed.example.invalid/v1",
						model: "gpt-4.1",
						timeout: 45_000,
						azure: { apiVersion: "2025-01-01-preview", useIdentity: true },
					},
					updatedAt: "2026-12-20T00:00:00.000Z",
					tokenSource: "manual",
				},
			},
		});
		const before = readFileSync(settingsPath, "utf8");

		const manager = new ProviderSettingsManager({ filePath: settingsPath });

		expect(manager.getLastUsedProviderSettings()).toMatchObject({
			provider: "litellm",
			baseUrl: "https://removed.example.invalid/v1",
			timeout: 45_000,
		});
		expect(manager.getProviderSettings("litellm")).not.toHaveProperty("azure");
		expect(readFileSync(settingsPath, "utf8")).toBe(before);
	});
});
