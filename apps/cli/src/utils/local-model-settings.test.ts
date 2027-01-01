import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderSettingsManager } from "@cline/core";
import { afterEach, describe, expect, it } from "vitest";
import {
	applyLocalModelSettingsEdits,
	readLocalModelSettingsFieldValue,
	readLocalModelSettingsSnapshot,
	saveLocalModelSettings,
	syncConfigWithProviderSettings,
} from "./local-model-settings";
import type { Config } from "./types";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});

function fixture(providerId = "vllm") {
	const root = mkdtempSync(join(tmpdir(), "cline-cli-model-settings-"));
	roots.push(root);
	const manager = new ProviderSettingsManager({
		filePath: join(root, "providers.json"),
	});
	manager.saveProviderSettings({
		provider: providerId,
		model: "A",
		baseUrl: "http://fixture/v1",
		localInference: {
			contextWindow: 150000,
			maxOutputTokens: 8000,
			temperature: 0.4,
			compaction: { targetTokens: 60000, summaryTokens: 12000 },
		},
	});
	const config = {
		providerId,
		modelId: "A",
	} as Config;
	return { manager, config, root };
}

describe("applyLocalModelSettingsEdits", () => {
	it("stores numbers and records user overrides", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const next = applyLocalModelSettingsEdits(snapshot.settings, [
			{ key: "contextWindow", value: 128000 },
			{ key: "compaction.bufferTokens", value: 512 },
		]);
		expect(next.contextWindow).toBe(128000);
		expect(next.compaction?.bufferTokens).toBe(512);
		expect(next.userOverrides).toEqual(
			expect.arrayContaining(["contextWindow", "compaction.bufferTokens"]),
		);
	});

	it("keeps the stored value but disables the override when clearing defaults", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const next = applyLocalModelSettingsEdits(snapshot.settings, [
			{ key: "maxOutputTokens", value: undefined },
			{ key: "compaction.bufferTokens", value: undefined },
		]);
		expect(next.maxOutputTokens).toBe(8000);
		expect(next.disabledOverrides).toEqual(
			expect.arrayContaining(["maxOutputTokens", "compaction.bufferTokens"]),
		);
		expect(next.userOverrides).not.toContain("maxOutputTokens");
	});

	it("splits a legacy compaction targetTokens into independent budgets on first edit", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const next = applyLocalModelSettingsEdits(snapshot.settings, [
			{ key: "compaction.rawHistoryTokens", value: 5000 },
		]);
		expect(next.compaction?.targetTokens).toBeUndefined();
		expect(next.compaction?.rawHistoryTokens).toBe(5000);
		// The summary budget is pinned from the currently resolved budget.
		expect(next.compaction?.summaryTokens).toBe(12000);
		expect(next.userOverrides).toContain("compaction.rawHistoryTokens");
	});

	it("reads stored values through the shared field reader", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		expect(
			readLocalModelSettingsFieldValue(snapshot.settings, "temperature"),
		).toBe(0.4);
		expect(
			readLocalModelSettingsFieldValue(
				snapshot.settings,
				"compaction.summaryTokens",
			),
		).toBe(12000);
		expect(
			readLocalModelSettingsFieldValue(
				snapshot.settings,
				"compaction.bufferTokens",
			),
		).toBeUndefined();
	});

	it("stores and fully removes the max image edge override", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const withEdge = applyLocalModelSettingsEdits(snapshot.settings, [
			{ key: "maxImageEdgePx", value: 2048 },
		]);
		expect(withEdge.maxImageEdgePx).toBe(2048);
		expect(withEdge.userOverrides).toContain("maxImageEdgePx");

		// Unlike contextWindow/maxOutputTokens there is no server default to
		// restore, so clearing removes the stored value entirely.
		const cleared = applyLocalModelSettingsEdits(withEdge, [
			{ key: "maxImageEdgePx", value: undefined },
		]);
		expect(cleared.maxImageEdgePx).toBeUndefined();
		expect(cleared.userOverrides).not.toContain("maxImageEdgePx");
		expect(cleared.disabledOverrides).not.toContain("maxImageEdgePx");
	});
});

describe("readLocalModelSettingsSnapshot", () => {
	it("returns undefined for non-local providers and missing models", () => {
		const { manager } = fixture();
		expect(
			readLocalModelSettingsSnapshot(manager, "anthropic", "A"),
		).toBeUndefined();
		expect(
			readLocalModelSettingsSnapshot(manager, "vllm", undefined),
		).toBeUndefined();
	});

	it("captures provider, model, profile and scope for a configured model", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		expect(snapshot.providerId).toBe("vllm");
		expect(snapshot.modelId).toBe("A");
		expect(snapshot.profile).toBe("default");
		expect(snapshot.settings.contextWindow).toBe(150000);
		expect(snapshot.scope).toContain("http://fixture/v1");
	});
});

describe("saveLocalModelSettings", () => {
	it("rejects non-local providers", () => {
		const { manager } = fixture("anthropic");
		manager.saveProviderSettings({
			provider: "anthropic",
			model: "A",
			apiKey: "sk-test",
		});
		expect(() =>
			saveLocalModelSettings({
				manager,
				providerId: "anthropic",
				snapshot: {
					providerId: "anthropic",
					modelId: "A",
					profile: "default",
					scope: "[]",
					settings: {},
				},
				edits: [{ key: "contextWindow", value: 1000 }],
			}),
		).toThrow(/local provider/i);
	});

	it("rejects stale snapshots when the model, scope or profile changed", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		manager.saveProviderSettings({
			...manager.getProviderSettings("vllm"),
			model: "B",
			localInference: { contextWindow: 100000, maxOutputTokens: 4000 },
		});
		expect(() =>
			saveLocalModelSettings({
				manager,
				providerId: "vllm",
				snapshot,
				edits: [{ key: "contextWindow", value: 128000 }],
			}),
		).toThrow(/model changed/i);
		manager.saveProviderSettings({
			...manager.getProviderSettings("vllm"),
			model: "A",
			baseUrl: "http://other/v1",
			localInference: { contextWindow: 100000, maxOutputTokens: 4000 },
		});
		expect(() =>
			saveLocalModelSettings({
				manager,
				providerId: "vllm",
				snapshot,
				edits: [{ key: "contextWindow", value: 128000 }],
			}),
		).toThrow(/endpoint changed/i);
	});

	it("rejects edits that cannot resolve a valid budget", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		expect(() =>
			saveLocalModelSettings({
				manager,
				providerId: "vllm",
				snapshot,
				edits: [{ key: "contextWindow", value: 1000 }],
			}),
		).toThrow();
	});

	it("persists edited settings with provenance for a fresh manager", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const result = saveLocalModelSettings({
			manager,
			providerId: "vllm",
			snapshot,
			edits: [
				{ key: "contextWindow", value: 128000 },
				{ key: "compaction.bufferTokens", value: 512 },
			],
		});
		expect(result).toEqual({ providerId: "vllm", modelId: "A" });
		const fresh = new ProviderSettingsManager({
			filePath: manager.getFilePath(),
		});
		const stored = fresh.getLocalModelSettings("vllm", "A");
		expect(stored?.contextWindow).toBe(128000);
		expect(stored?.compaction?.bufferTokens).toBe(512);
		expect(stored?.userOverrides).toEqual(
			expect.arrayContaining(["contextWindow", "compaction.bufferTokens"]),
		);
		expect(readFileSync(manager.getFilePath(), "utf8")).toContain("128000");
	});
});

describe("syncConfigWithProviderSettings", () => {
	it("refreshes the in-memory config from persisted settings", () => {
		const { manager, config } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		saveLocalModelSettings({
			manager,
			providerId: "vllm",
			snapshot,
			edits: [{ key: "temperature", value: 0.9 }],
		});
		syncConfigWithProviderSettings(config, manager, "vllm");
		expect(config.providerConfig?.localInference?.temperature).toBe(0.9);
		expect(config.providerConfig?.modelId).toBe("A");
		expect(config.apiKey).toBe("");
	});

	it("syncs the max image edge cap from persisted local inference settings", () => {
		const { manager, config } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		saveLocalModelSettings({
			manager,
			providerId: "vllm",
			snapshot,
			edits: [{ key: "maxImageEdgePx", value: 2048 }],
		});
		syncConfigWithProviderSettings(config, manager, "vllm");
		expect(config.maxImageEdgePx).toBe(2048);
		expect(config.providerConfig?.localInference?.maxImageEdgePx).toBe(2048);
	});
});
