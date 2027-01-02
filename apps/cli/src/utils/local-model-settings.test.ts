import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderSettingsManager } from "@cline/core";
import {
	resolveLocalInferenceSettings,
	resolveLocalModelBudget,
} from "@cline/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
	applyLocalModelSettingsEdits,
	buildInitialLocalModelSettingsDrafts,
	cycleLocalModelSettingsDraft,
	formatLocalModelSettingsFieldValue,
	LOCAL_MODEL_SETTINGS_FIELDS,
	parseLocalModelSettingsDrafts,
	readLocalModelSettingsFieldValue,
	readLocalModelSettingsSnapshot,
	resolveLocalModelSettingsDefaults,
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
describe("cycleLocalModelSettingsDraft", () => {
	it("cycles booleans through default, on and off", () => {
		const field = LOCAL_MODEL_SETTINGS_FIELDS.find(
			(candidate) => candidate.key === "supportsVision",
		)!;
		expect(cycleLocalModelSettingsDraft(field, "")).toBe("true");
		expect(cycleLocalModelSettingsDraft(field, "true")).toBe("false");
		expect(cycleLocalModelSettingsDraft(field, "false")).toBe("");
	});

	it("cycles enums through their options and wraps back to default", () => {
		const field = LOCAL_MODEL_SETTINGS_FIELDS.find(
			(candidate) => candidate.key === "reasoningFormat",
		)!;
		const options =
			field.type === "enum" && "options" in field ? field.options : [];
		expect(options.length).toBeGreaterThan(1);
		let draft = "";
		for (const option of options) {
			draft = cycleLocalModelSettingsDraft(field, draft)!;
			expect(draft).toBe(option);
		}
		expect(cycleLocalModelSettingsDraft(field, draft)).toBe("");
	});

	it("does not cycle numeric or text fields", () => {
		const numeric = LOCAL_MODEL_SETTINGS_FIELDS.find(
			(candidate) => candidate.key === "temperature",
		)!;
		expect(cycleLocalModelSettingsDraft(numeric, "1")).toBeUndefined();
		const text = LOCAL_MODEL_SETTINGS_FIELDS.find(
			(candidate) => candidate.key === "tokenCounterPlugin",
		)!;
		expect(cycleLocalModelSettingsDraft(text, "abc")).toBeUndefined();
	});
});

describe("buildInitialLocalModelSettingsDrafts", () => {
	it("formats stored values for every field type", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const seeded = applyLocalModelSettingsEdits(snapshot.settings, [
			{ key: "supportsVision", value: false },
			{ key: "reasoningFormat", value: "none" },
		]);
		const drafts = buildInitialLocalModelSettingsDrafts(seeded);
		expect(drafts.contextWindow).toBe("150000");
		expect(drafts.temperature).toBe("0.4");
		expect(drafts.supportsVision).toBe("false");
		expect(drafts.reasoningFormat).toBe("none");
		expect(drafts.thinking).toBe("");
		expect(drafts.tokenCounterPlugin).toBe("");
		expect(formatLocalModelSettingsFieldValue(true)).toBe("true");
		expect(formatLocalModelSettingsFieldValue(false)).toBe("false");
		expect(formatLocalModelSettingsFieldValue(undefined)).toBe("");
		expect(formatLocalModelSettingsFieldValue(12)).toBe("12");
	});
});

describe("parseLocalModelSettingsDrafts", () => {
	it("parses boolean, enum and text drafts into typed edits", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const parsed = parseLocalModelSettingsDrafts(snapshot, {
			supportsVision: "true",
			thinking: "false",
			reasoningFormat: "thinking",
			tokenCounterPlugin: "  my-plugin  ",
		});
		expect(parsed.error).toBeUndefined();
		// Edits follow field order: thinking tab before capabilities.
		expect(parsed.edits).toEqual([
			{ key: "thinking", value: false },
			{ key: "reasoningFormat", value: "thinking" },
			{ key: "supportsVision", value: true },
			{ key: "tokenCounterPlugin", value: "my-plugin" },
		]);
	});

	it("clears seeded fields and ignores empty drafts on unset fields", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const seeded = applyLocalModelSettingsEdits(snapshot.settings, [
			{ key: "supportsVision", value: true },
			{ key: "reasoningFormat", value: "thinking" },
		]);
		const parsed = parseLocalModelSettingsDrafts(
			{ ...snapshot, settings: seeded },
			{
				supportsVision: "",
				reasoningFormat: "",
				minP: "",
			},
		);
		expect(parsed.error).toBeUndefined();
		expect(parsed.edits).toEqual([
			{ key: "reasoningFormat", value: undefined },
			{ key: "supportsVision", value: undefined },
		]);
	});

	it("rejects malformed numbers with field-specific messages", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		expect(
			parseLocalModelSettingsDrafts(snapshot, { contextWindow: "abc" }),
		).toEqual({ edits: [], error: "Maximum context size must be a number." });
		expect(
			parseLocalModelSettingsDrafts(snapshot, { contextWindow: "1.5" }),
		).toEqual({
			edits: [],
			error: "Maximum context size must be a whole number.",
		});
		expect(
			parseLocalModelSettingsDrafts(snapshot, { temperature: "3" }),
		).toEqual({
			edits: [],
			error: "Temperature must be at most 2.",
		});
		expect(
			parseLocalModelSettingsDrafts(snapshot, {
				tokenEstimateCharsPerToken: "3.141",
			}),
		).toEqual({
			edits: [],
			error: "Estimate chars per token allows at most 2 decimals.",
		});
		expect(
			parseLocalModelSettingsDrafts(snapshot, {
				tokenEstimateCharsPerToken: "4.5",
			}),
		).toEqual({ edits: [{ key: "tokenEstimateCharsPerToken", value: 4.5 }] });
	});

	it("rejects unknown enum options and malformed booleans", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		expect(
			parseLocalModelSettingsDrafts(snapshot, { reasoningFormat: "bogus" }),
		).toEqual({ edits: [], error: "Reasoning format has an unknown option." });
		expect(
			parseLocalModelSettingsDrafts(snapshot, { supportsVision: "yes" }),
		).toEqual({ edits: [], error: "Vision support must be on or off." });
	});
});

describe("saveLocalModelSettings with non-numeric fields", () => {
	it("persists boolean, enum and text edits through the settings manager", () => {
		const { manager } = fixture();
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;
		const result = saveLocalModelSettings({
			manager,
			providerId: "vllm",
			snapshot,
			edits: [
				{ key: "supportsVision", value: true },
				{ key: "reasoningFormat", value: "thinking" },
				{ key: "tokenCounterPlugin", value: "my-plugin" },
			],
		});
		expect(result).toEqual({ providerId: "vllm", modelId: "A" });
		const fresh = new ProviderSettingsManager({
			filePath: manager.getFilePath(),
		});
		const stored = fresh.getLocalModelSettings("vllm", "A");
		expect(stored?.supportsVision).toBe(true);
		expect(stored?.reasoningFormat).toBe("thinking");
		expect(stored?.tokenCounterPlugin).toBe("my-plugin");
		expect(stored?.userOverrides).toEqual(
			expect.arrayContaining([
				"supportsVision",
				"reasoningFormat",
				"tokenCounterPlugin",
			]),
		);
	});
});
describe("server defaults are placeholders, not phantom edits", () => {
	it("leaves unstored fields empty when the server provides defaults", () => {
		const root = mkdtempSync(join(tmpdir(), "cline-cli-model-defaults-"));
		roots.push(root);
		const manager = new ProviderSettingsManager({
			filePath: join(root, "providers.json"),
		});
		manager.saveProviderSettings({
			provider: "vllm",
			model: "A",
			baseUrl: "http://fixture/v1",
			localInference: {
				serverDefaults: { contextWindow: 220000, maxOutputTokens: 11000 },
			},
		});
		const snapshot = readLocalModelSettingsSnapshot(manager, "vllm", "A")!;

		// Drafts seed empty for unstored fields; the resolved defaults surface
		// as placeholders instead of phantom set values.
		const drafts = buildInitialLocalModelSettingsDrafts(snapshot.settings);
		expect(drafts.contextWindow).toBe("");
		expect(drafts.maxOutputTokens).toBe("");

		// Opening and saving untouched drafts must produce no edits, in
		// particular no clears against server-resolved defaults.
		const parsed = parseLocalModelSettingsDrafts(snapshot, drafts);
		expect(parsed.error).toBeUndefined();
		expect(parsed.edits).toEqual([]);

		// The effective settings still carry the defaults for the budget
		// preview and the runtime.
		const resolved = resolveLocalInferenceSettings(snapshot.settings);
		expect(resolved.contextWindow).toBe(220000);
		expect(resolved.maxOutputTokens).toBe(11000);
	});
});

describe("effective defaults expose calculated values for placeholders", () => {
	it("derives compaction budget defaults when the fields are unstored", () => {
		const settings = { contextWindow: 220000 };
		const budget = resolveLocalModelBudget(settings);
		const defaults = resolveLocalModelSettingsDefaults(settings, "ninfer-all");
		// Calculated, not server-provided: the 5% output default tracks the
		// context window.
		expect(defaults.maxOutputTokens).toEqual({
			value: budget.maxOutputTokens,
			source: "default",
		});
		expect(defaults.maxOutputTokens?.value).toBe(11000);
		expect(defaults.maxInputTokens?.value).toBe(budget.inputTokens);
		expect(defaults["compaction.bufferTokens"]?.value).toBe(
			budget.marginTokens,
		);
		expect(defaults["compaction.rawHistoryTokens"]?.value).toBe(
			budget.rawHistoryTokens,
		);
		expect(defaults["compaction.summaryTokens"]?.value).toBe(
			budget.summaryTokens,
		);
		expect(defaults["compaction.maxTargetTokens"]?.value).toBe(
			budget.hardCapTokens,
		);
		// The summarizer generation allowance defaults to the summary budget.
		expect(defaults["compaction.maxOutputTokens"]?.value).toBe(
			budget.summaryTokens,
		);
		// Unset, the compaction cut keeps the target minus the summary reserve.
		expect(defaults["compaction.preserveRecentTokens"]?.value).toBe(
			budget.targetTokens - budget.summaryTokens,
		);
		// The chunk default scales with the window: max(12000, 10% of context).
		expect(defaults["compaction.chunkSizeTokens"]).toEqual({
			value: 22000,
			source: "default",
		});
		expect(defaults["compaction.notesToMerge"]).toEqual({
			value: 3,
			source: "default",
		});
		// Engine-catalog metadata defaults for ninfer (chat-template transport).
		expect(defaults["compaction.thinkingOffFormat"]).toEqual({
			value: "chat-template",
			source: "default",
		});
		expect(defaults.reasoningFormat).toEqual({
			value: "chat-template",
			source: "default",
		});
		// Thinking budget derives from the output allowance: 65% of 11000.
		expect(defaults.thinkingBudgetTokens).toEqual({
			value: 7150,
			source: "default",
		});
	});

	it("leaves the thinking budget neutral when thinking is off", () => {
		const defaults = resolveLocalModelSettingsDefaults(
			{ contextWindow: 220000, thinking: false },
			"ninfer-all",
		);
		expect(defaults.thinkingBudgetTokens).toBeUndefined();
	});

	it("shows the per-image byte budget while image resizing is off", () => {
		const defaults = resolveLocalModelSettingsDefaults(
			{ contextWindow: 220000 },
			"ninfer-all",
		);
		// The runtime's real per-image cap: resolveMediaBudget() with no
		// overrides reads DEFAULT_MAX_IMAGE_ENCODED_BYTES (5 MB base64).
		expect(defaults.maxImageEdgePx).toEqual({
			value: "<= 5MB base64",
			source: "default",
		});
	});

	it("keeps stored values ahead of calculated defaults", () => {
		const settings = {
			contextWindow: 128000,
			compaction: { summaryTokens: 5000, bufferTokens: 321 },
		};
		const defaults = resolveLocalModelSettingsDefaults(settings, "vllm");
		expect(defaults["compaction.summaryTokens"]?.value).toBe(5000);
		expect(defaults["compaction.bufferTokens"]?.value).toBe(321);
	});

	it("exposes counting defaults for the capabilities fields", () => {
		const defaults = resolveLocalModelSettingsDefaults(
			{ contextWindow: 100000 },
			"vllm",
		);
		expect(defaults.tokenCountMode).toEqual({
			value: "auto",
			source: "default",
		});
		expect(defaults.tokenEstimateCharsPerToken).toEqual({
			value: 3,
			source: "default",
		});
	});

	it("merges engine default settings (qengine exposes tools)", () => {
		const defaults = resolveLocalModelSettingsDefaults(
			{ contextWindow: 220000 },
			"qengine",
		);
		expect(defaults.supportsTools).toEqual({
			value: true,
			source: "default",
		});
		// Engines without discovery defaults stay on the neutral label.
		const ninferDefaults = resolveLocalModelSettingsDefaults(
			{ contextWindow: 220000 },
			"ninfer-all",
		);
		expect(ninferDefaults.supportsTools).toBeUndefined();
	});

	it("labels values read from the server as Server defaults", () => {
		const defaults = resolveLocalModelSettingsDefaults(
			{
				contextWindow: 50000,
				serverDefaults: { contextWindow: 220000, maxOutputTokens: 12000 },
				disabledOverrides: ["contextWindow"],
			},
			"vllm",
		);
		// A disabled override falls back to the server value, which then
		// renders as Server (…) instead of Default (…).
		expect(defaults.contextWindow).toEqual({
			value: 220000,
			source: "server",
		});
		expect(defaults.maxOutputTokens).toEqual({
			value: 12000,
			source: "server",
		});
	});

	it("degrades gracefully without a context window", () => {
		const defaults = resolveLocalModelSettingsDefaults({}, "vllm");
		expect(defaults.contextWindow).toBeUndefined();
		expect(defaults["compaction.bufferTokens"]).toBeUndefined();
		expect(defaults["compaction.summaryTokens"]).toBeUndefined();
		// Context-independent defaults still resolve.
		expect(defaults["compaction.chunkSizeTokens"]).toEqual({
			value: 12000,
			source: "default",
		});
		expect(defaults["compaction.notesToMerge"]?.value).toBe(3);
		expect(defaults.tokenCountMode?.value).toBe("auto");
	});
});
