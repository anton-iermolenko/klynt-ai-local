import { describe, expect, it } from "vitest";
import {
	DEFAULT_THINKING_BUDGET_RATIO,
	LocalInferenceSettingsSchema,
	localInferenceUserOverrides,
	resolveDefaultThinkingBudgetTokens,
	resolveLocalInferenceSettings,
} from "./local-inference";
import {
	COMPACTION_HISTORY_TARGET_RATIO,
	COMPACTION_RAW_HISTORY_RATIO,
	COMPACTION_SUMMARIZED_HISTORY_RATIO,
	COMPACTION_SUMMARY_CONTEXT_RATIO,
	DEFAULT_COMPACTION_BUFFER_TOKENS,
	DEFAULT_COMPACTION_CHUNK_SIZE_TOKENS,
	DEFAULT_COMPACTION_NOTES_TO_MERGE,
	DEFAULT_LOCAL_OUTPUT_TOKENS,
	DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS,
	ESTIMATED_INSTRUCTION_TOKENS,
	resolveAutoCompactionTargetTokens,
	resolveCompactionDefaults,
	resolveDefaultCompactionChunkSizeTokens,
	resolveEstimateCompactionBufferTokens,
	resolveExplicitCompactionMaxOutputTokens,
	resolveLocalInferenceInputTokens,
	resolveLocalModelBudget,
	resolveLocalModelLimits,
	resolvePluginCompactionBufferTokens,
} from "./local-model-budget";

describe("percentage local compaction budgets", () => {
	it.each([
		// C, summary 7.5%, recent 30%, history 37.5%, target 10k + history, output 5%, thinking 65% output, reserve ceil(2C/15), hard cap
		[32_000, 2_400, 9_600, 12_000, 22_000, 1_600, 1_040, 4_267, 26_004],
		[64_000, 4_800, 19_200, 24_000, 34_000, 3_200, 2_080, 8_534, 52_137],
		[100_000, 7_500, 30_000, 37_500, 47_500, 5_000, 3_250, 13_334, 81_537],
		[128_000, 9_600, 38_400, 48_000, 58_000, 6_400, 4_160, 17_067, 104_404],
		[150_000, 11_250, 45_000, 56_250, 66_250, 7_500, 4_875, 20_000, 122_371],
		[200_000, 15_000, 60_000, 75_000, 85_000, 10_000, 6_500, 26_667, 163_204],
		[208_000, 15_600, 62_400, 78_000, 88_000, 10_400, 6_760, 27_734, 169_737],
		[256_000, 19_200, 76_800, 96_000, 106_000, 12_800, 8_320, 34_134, 208_937],
	])("matches the architecture table at %i context tokens", (contextWindow, summaryTokens, recentTokens, historyBudgetTokens, targetTokens, maxOutputTokens, thinkingCap, iterationReserveTokens, hardCapTokens) => {
		const b = resolveLocalModelBudget({ contextWindow });
		expect(b).toMatchObject({
			contextWindow,
			summaryTokens,
			recentTokens,
			historyBudgetTokens,
			targetTokens,
			maxOutputTokens,
			marginTokens: 128,
			boundaryTokens: 1,
			iterationReserveTokens,
			hardCapTokens,
		});
		// 37.5% is inclusive of the 7.5% summary; the 10K instruction
		// overhead is additive, so the target subtotal is 10K + 37.5% C.
		expect(b.historyBudgetTokens).toBe(b.summaryTokens + b.recentTokens);
		expect(b.targetTokens).toBe(10_000 + b.summaryTokens + b.recentTokens);
		expect(b.summaryTokens / contextWindow).toBeCloseTo(0.075, 4);
		expect(b.historyBudgetTokens / contextWindow).toBeCloseTo(0.375, 4);
		expect(b.maxOutputTokens).toBe(
			Math.max(1, Math.floor(contextWindow * 0.05)),
		);
		expect(resolveDefaultThinkingBudgetTokens(b.maxOutputTokens)).toBe(
			thinkingCap,
		);
		expect(thinkingCap).toBeLessThan(b.maxOutputTokens);
		expect(DEFAULT_THINKING_BUDGET_RATIO).toBe(0.65);
		expect(b.hardCapTokens + b.iterationReserveTokens).toBe(b.inputCapTokens);
		expect(b.growthTokens).toBeGreaterThanOrEqual(b.iterationReserveTokens);
		expect(
			10_000 +
				b.summaryTokens +
				b.recentTokens +
				b.maxOutputTokens +
				b.marginTokens +
				b.boundaryTokens +
				b.growthTokens,
		).toBe(contextWindow);
	});

	it("uses the legacy 8K output fallback only when the context window is unknown", () => {
		expect(DEFAULT_LOCAL_OUTPUT_TOKENS).toBe(8_000);
		expect(resolveLocalInferenceSettings({}).maxOutputTokens).toBe(8_000);
		expect(
			resolveLocalInferenceSettings({ contextWindow: 150_000 }).maxOutputTokens,
		).toBe(7_500);
		expect(
			resolveLocalInferenceSettings({
				serverDefaults: { contextWindow: 150_000 },
			}).maxOutputTokens,
		).toBe(7_500);
	});

	it("keeps the 12K chunk floor and derives an editable 10% default", () => {
		expect(resolveDefaultCompactionChunkSizeTokens(undefined)).toBe(
			DEFAULT_COMPACTION_CHUNK_SIZE_TOKENS,
		);
		expect(resolveDefaultCompactionChunkSizeTokens(64_000)).toBe(12_000);
		expect(resolveDefaultCompactionChunkSizeTokens(100_000)).toBe(12_000);
		expect(resolveDefaultCompactionChunkSizeTokens(150_000)).toBe(15_000);
		expect(resolveDefaultCompactionChunkSizeTokens(208_000)).toBe(20_800);
		expect(DEFAULT_COMPACTION_NOTES_TO_MERGE).toBe(3);
	});

	it("enforces a growing minimum reserve without changing the compaction trigger", () => {
		for (const contextWindow of [
			16_000, 32_000, 40_000, 64_000, 100_000, 150_000, 200_000, 300_000,
			1_000_000,
		]) {
			const defaults = resolveLocalModelBudget({
				contextWindow,
				maxOutputTokens: 2_000,
			});
			const full = resolveLocalModelBudget({
				contextWindow,
				maxOutputTokens: 2_000,
				compaction: { targetTokens: defaults.hardCapTokens },
			});
			expect(full.growthTokens).toBe(full.iterationReserveTokens);
			expect(() =>
				resolveLocalModelBudget({
					contextWindow,
					maxOutputTokens: 2_000,
					compaction: { targetTokens: defaults.hardCapTokens + 1 },
				}),
			).toThrow("hard cap");
		}
		const b = resolveLocalModelBudget({
			contextWindow: 150_000,
			maxOutputTokens: 8_000,
		});
		expect(b).toMatchObject({
			inputCapTokens: 141_871,
			hardCapTokens: 121_871,
			iterationReserveTokens: 20_000,
			targetTokens: 66_250,
			growthTokens: 75_621,
		});
		const next = resolveLocalModelBudget({
			contextWindow: 150_001,
			maxOutputTokens: 8_000,
		});
		expect(
			next.iterationReserveTokens - b.iterationReserveTokens,
		).toBeLessThanOrEqual(1);
		expect(() =>
			resolveLocalModelBudget({
				contextWindow: 10_000,
				maxOutputTokens: 9_000,
			}),
		).toThrow("iteration reserve");
	});

	it("uses integer floor percentages without old anchor plateaus", () => {
		expect(resolveCompactionDefaults(82_000)).toEqual({
			rawHistoryTokens: 24_600,
			summaryTokens: 6_150,
			recentTokens: 24_600,
			historyBudgetTokens: 30_750,
			targetTokens: 40_750,
			maxOutputTokens: 4_100,
		});
		let previous = resolveCompactionDefaults(39_000).targetTokens;
		for (let c = 40_000; c <= 301_000; c += 1_000) {
			const next = resolveCompactionDefaults(c).targetTokens;
			expect(next).toBeGreaterThanOrEqual(previous);
			expect(next - previous).toBeLessThan(1_000);
			previous = next;
		}
		expect(resolveCompactionDefaults(201_000).targetTokens).toBeGreaterThan(
			resolveCompactionDefaults(200_000).targetTokens,
		);
		expect(COMPACTION_SUMMARY_CONTEXT_RATIO).toBe(0.075);
	});

	it("keeps legacy anchor targets for non-local providers", () => {
		expect(
			resolveAutoCompactionTargetTokens({
				maxInputTokens: 272_000,
				modelMaxTokens: 128_000,
				triggerTokens: 244_800,
			}),
		).toBe(86_000);
		expect(
			resolveAutoCompactionTargetTokens({
				maxInputTokens: 100_000,
				contextWindow: 100_000,
				triggerTokens: 90_000,
			}),
		).toBe(45_000);
	});

	it("clamps the default target to the hard cap at tiny contexts while keeping summary below target", () => {
		const b = resolveLocalModelBudget({ contextWindow: 12_000 });
		expect(b.maxOutputTokens).toBe(600);
		expect(b.summaryTokens).toBeGreaterThanOrEqual(1);
		expect(b.summaryTokens).toBeLessThan(b.targetTokens);
		expect(b.targetTokens).toBeLessThanOrEqual(b.hardCapTokens);
		expect(b.hardCapTokens).toBeGreaterThanOrEqual(1);
		const tiny = resolveLocalModelBudget({ contextWindow: 3_000 });
		expect(tiny).toMatchObject({
			summaryTokens: 225,
			hardCapTokens: 2_321,
			targetTokens: 2_321,
		});
		expect(tiny.targetTokens).toBeLessThanOrEqual(tiny.hardCapTokens);
	});

	it("normal output changes growth space without changing summary or fresh-history defaults", () => {
		const a = resolveLocalModelBudget({
			contextWindow: 150_000,
			maxOutputTokens: 8_000,
		});
		const b = resolveLocalModelBudget({
			contextWindow: 150_000,
			maxOutputTokens: 16_000,
		});
		expect([a.summaryTokens, a.recentTokens, a.targetTokens]).toEqual([
			b.summaryTokens,
			b.recentTokens,
			b.targetTokens,
		]);
		expect(a.growthTokens - b.growthTokens).toBe(8_000);
		// 5% of 150K; explicit overrides stay intact.
		expect(a.maxOutputTokens).toBe(8_000);
		expect(b.maxOutputTokens).toBe(16_000);
	});

	it("replaces the preview overhead with real overhead at runtime", () => {
		const raw = {
			contextWindow: 150_000,
			maxOutputTokens: 8_000,
			compaction: { targetTokens: 61_000, summaryTokens: 14_000 },
		};
		expect(resolveLocalModelBudget(raw).recentTokens).toBe(37_000);
		expect(
			resolveLocalModelBudget(raw, { overheadTokens: 12_345 }).recentTokens,
		).toBe(34_655);
	});

	it("migrates legacy profiles safely: missing fields use new defaults, explicit overrides persist", () => {
		const legacy = LocalInferenceSettingsSchema.parse({
			contextWindow: 150_000,
			maxOutputTokens: 8_000,
			compaction: { targetTokens: 50_000, summaryTokens: 12_000 },
		});
		const budget = resolveLocalModelBudget(legacy);
		expect(budget).toMatchObject({
			maxOutputTokens: 8_000,
			targetTokens: 50_000,
			summaryTokens: 12_000,
			recentTokens: 28_000,
		});
		// New knobs were absent from old files and pick up defaults without being stored.
		expect(legacy.compaction?.chunkSizeTokens).toBeUndefined();
		expect(legacy.compaction?.notesToMerge).toBeUndefined();
		expect(resolveDefaultCompactionChunkSizeTokens(budget.contextWindow)).toBe(
			15_000,
		);
		const edited = LocalInferenceSettingsSchema.parse({
			contextWindow: 150_000,
			compaction: { chunkSizeTokens: 9_000, notesToMerge: 4 },
		});
		expect(resolveLocalInferenceSettings(edited).compaction).toMatchObject({
			chunkSizeTokens: 9_000,
			notesToMerge: 4,
		});
		// New default profile without stored overrides uses 5% output.
		expect(
			resolveLocalModelBudget({ contextWindow: 150_000 }).maxOutputTokens,
		).toBe(7_500);
	});

	it("rejects invalid chunk and notes-to-merge values during budget validation", () => {
		expect(() =>
			resolveLocalModelBudget({
				contextWindow: 150_000,
				compaction: { chunkSizeTokens: 0 },
			}),
		).toThrow("Compaction chunk size must be a positive whole number.");
		expect(() =>
			resolveLocalModelBudget({
				contextWindow: 150_000,
				compaction: { notesToMerge: 1 },
			}),
		).toThrow("Compaction notesToMerge must be a whole number from 2 to 8");
		expect(() =>
			resolveLocalModelBudget({
				contextWindow: 150_000,
				compaction: { notesToMerge: 9 },
			}),
		).toThrow("Compaction notesToMerge must be a whole number from 2 to 8");
	});
	it("rejects invalid chunk and notes-to-merge values at the schema boundary", () => {
		expect(() =>
			LocalInferenceSettingsSchema.parse({
				compaction: { chunkSizeTokens: 0 },
			}),
		).toThrow();
		expect(() =>
			LocalInferenceSettingsSchema.parse({ compaction: { notesToMerge: 1 } }),
		).toThrow();
		expect(() =>
			LocalInferenceSettingsSchema.parse({ compaction: { notesToMerge: 9 } }),
		).toThrow();
		expect(
			LocalInferenceSettingsSchema.parse({ compaction: { notesToMerge: 2 } })
				.compaction?.notesToMerge,
		).toBe(2);
		expect(
			LocalInferenceSettingsSchema.parse({ compaction: { notesToMerge: 8 } })
				.compaction?.notesToMerge,
		).toBe(8);
	});

	it("rejects unknown capacity and budgets beyond available context", () => {
		expect(() => resolveLocalModelBudget({ maxOutputTokens: 8_000 })).toThrow(
			"Maximum context size is required",
		);
		expect(() =>
			resolveLocalModelBudget({
				contextWindow: 40_000,
				maxOutputTokens: 40_000,
			}),
		).toThrow("no usable input");
		expect(() =>
			resolveLocalModelBudget({
				contextWindow: 40_000,
				maxOutputTokens: 8_000,
				compaction: { targetTokens: 35_000 },
			}),
		).toThrow("hard cap");
		expect(() =>
			resolveLocalModelBudget({
				contextWindow: 40_000,
				compaction: { targetTokens: 20_000, summaryTokens: 20_000 },
			}),
		).toThrow("smaller");
	});

	it("keeps explicit inactive values recoverable and restores reported context/output", () => {
		const raw = LocalInferenceSettingsSchema.parse({
			contextWindow: 120_000,
			maxOutputTokens: 16_000,
			serverDefaults: { contextWindow: 150_000, maxOutputTokens: 8_000 },
			compaction: { targetTokens: 50_000, summaryTokens: 12_000 },
			userOverrides: [
				"contextWindow",
				"maxOutputTokens",
				"compaction.targetTokens",
				"compaction.summaryTokens",
			],
			disabledOverrides: [
				"contextWindow",
				"maxOutputTokens",
				"compaction.targetTokens",
			],
		});
		const b = resolveLocalModelBudget(raw);
		expect(b).toMatchObject({
			contextWindow: 150_000,
			maxOutputTokens: 8_000,
			targetTokens: 67_000,
			summaryTokens: 12_000,
			recentTokens: 45_000,
		});
		expect(raw.compaction?.targetTokens).toBe(50_000);
		expect(raw.contextWindow).toBe(120_000);
		expect(
			resolveLocalModelBudget({ ...raw, disabledOverrides: [] }).targetTokens,
		).toBe(50_000);
	});

	it("allows zero margin and reserves thinking once through total normal output", () => {
		expect(
			resolveLocalModelBudget({
				contextWindow: 100_000,
				maxOutputTokens: 8_000,
				thinkingBudgetTokens: 2_000,
				compaction: { bufferTokens: 0 },
			}).inputCapTokens,
		).toBe(91_999);
		expect(
			resolveLocalInferenceInputTokens({
				contextWindow: 100,
				maxOutputTokens: 20,
				nativeCounting: true,
			}),
		).toBe(79);
	});
});

describe("setting provenance", () => {
	it("keeps explicit same-value overrides and infers legacy differences", () => {
		expect(
			localInferenceUserOverrides(
				{ temperature: 0.7, userOverrides: ["temperature"] },
				{ temperature: 0.7 },
			),
		).toEqual(["temperature"]);
		expect(
			localInferenceUserOverrides(
				{ temperature: 0.7, topP: 0.9 },
				{ temperature: 0.7 },
			),
		).toEqual(["topP"]);
	});
	it("projects inactive settings without mutating stored values", () => {
		const raw = {
			contextWindow: 100_000,
			compaction: { targetTokens: 50_000 },
			disabledOverrides: ["compaction.targetTokens" as const],
		};
		expect(
			resolveLocalInferenceSettings(raw).compaction?.targetTokens,
		).toBeUndefined();
		expect(raw.compaction.targetTokens).toBe(50_000);
	});
});

it("rejects non-integral capacities and restores a cleared manual context from the server default", () => {
	expect(() => resolveLocalModelBudget({ contextWindow: Infinity })).toThrow(
		"whole number",
	);
	expect(() => resolveLocalModelBudget({ contextWindow: 150_000.5 })).toThrow(
		"whole number",
	);
	expect(
		resolveLocalInferenceSettings({
			serverDefaults: { contextWindow: 150_000, maxOutputTokens: 8_000 },
		}).contextWindow,
	).toBe(150_000);
});

it("uses 128 tokens for native, 3% of context for plugins and 10% when counts are estimated", () => {
	const base = { contextWindow: 150_000, maxOutputTokens: 8_000 };
	expect(resolveLocalModelBudget(base).marginTokens).toBe(128);
	expect(
		resolveLocalModelBudget({ ...base, tokenCountMode: "plugin" }).marginTokens,
	).toBe(4_500);
	expect(
		resolveLocalModelBudget({ ...base, inputTokenCounting: false }),
	).toMatchObject({
		marginTokens: 15_000,
		boundaryTokens: 0,
		inputCapTokens: 127_000,
		hardCapTokens: 107_000,
	});
	expect(
		resolveLocalModelBudget({
			...base,
			inputTokenCounting: false,
			compaction: { bufferTokens: 256 },
		}).marginTokens,
	).toBe(256);
});

it("scales default plugin and estimate margins with the context window", () => {
	expect(resolvePluginCompactionBufferTokens(320_000)).toBe(9_600);
	expect(resolvePluginCompactionBufferTokens(undefined)).toBe(
		DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS,
	);
	expect(resolvePluginCompactionBufferTokens(0)).toBe(
		DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS,
	);
	expect(resolveEstimateCompactionBufferTokens(320_000)).toBe(32_000);
	expect(resolveEstimateCompactionBufferTokens(undefined)).toBe(
		DEFAULT_COMPACTION_BUFFER_TOKENS,
	);
	expect(resolveEstimateCompactionBufferTokens(-5)).toBe(
		DEFAULT_COMPACTION_BUFFER_TOKENS,
	);
});

describe("Option B target field and summarized history budget", () => {
	it("derives the summary default from an explicit history target and honors overrides", () => {
		expect(COMPACTION_HISTORY_TARGET_RATIO).toBe(0.375);
		expect(COMPACTION_RAW_HISTORY_RATIO).toBe(0.3);
		expect(COMPACTION_SUMMARIZED_HISTORY_RATIO).toBe(0.075);
		const contextWindow = 300_000;
		const targetField = Math.floor(contextWindow * 0.375);
		const targetTokens = ESTIMATED_INSTRUCTION_TOKENS + targetField;
		const b = resolveLocalModelBudget({
			contextWindow,
			compaction: { targetTokens },
		});
		expect(b.targetTokens).toBe(122_500);
		expect(b.summaryTokens).toBe(22_500);
		expect(b.recentTokens).toBe(90_000);
		expect(b.historyBudgetTokens).toBe(112_500);
		expect(
			10_000 +
				b.summaryTokens +
				b.recentTokens +
				b.maxOutputTokens +
				b.marginTokens +
				b.boundaryTokens +
				b.growthTokens,
		).toBe(contextWindow);

		const raised = resolveLocalModelBudget({
			contextWindow,
			compaction: { targetTokens: 130_000 },
		});
		expect(raised.summaryTokens).toBe(22_500);
		expect(raised.recentTokens).toBe(97_500);
		const runtime = resolveLocalModelBudget(
			{
				contextWindow,
				compaction: { targetTokens: 130_000 },
			},
			{ overheadTokens: 75 },
		);
		expect(runtime.summaryTokens).toBe(22_500);
		expect(runtime.overheadTokens).toBe(75);
		expect(runtime.recentTokens).toBe(107_425);

		const overridden = resolveLocalModelBudget({
			contextWindow,
			compaction: { targetTokens: 130_000, summaryTokens: 15_000 },
		});
		expect(overridden.summaryTokens).toBe(15_000);
		expect(overridden.recentTokens).toBe(105_000);
	});

	it("resolves independent raw and summarized history budgets and clears legacy target on edit", () => {
		const contextWindow = 300_000;
		const defaultBudget = resolveLocalModelBudget({ contextWindow });
		expect(defaultBudget).toMatchObject({
			rawHistoryTokens: 90_000,
			recentTokens: 90_000,
			summaryTokens: 22_500,
			historyBudgetTokens: 112_500,
			targetTokens: 122_500,
		});
		const editedRaw = resolveLocalModelBudget({
			contextWindow,
			compaction: { rawHistoryTokens: 100_000, summaryTokens: 22_500 },
		});
		expect(editedRaw).toMatchObject({
			rawHistoryTokens: 100_000,
			recentTokens: 100_000,
			summaryTokens: 22_500,
			targetTokens: 132_500,
		});
		const editedSummary = resolveLocalModelBudget({
			contextWindow,
			compaction: { rawHistoryTokens: 90_000, summaryTokens: 30_000 },
		});
		expect(editedSummary).toMatchObject({
			rawHistoryTokens: 90_000,
			summaryTokens: 30_000,
			targetTokens: 130_000,
		});
		expect(
			LocalInferenceSettingsSchema.parse({
				contextWindow,
				compaction: { rawHistoryTokens: 100_000, thinkingOffFormat: "none" },
			}).compaction,
		).toEqual({ rawHistoryTokens: 100_000, thinkingOffFormat: "none" });
	});

	it("resolves an explicit compaction max output cap only when overridden", () => {
		expect(
			resolveExplicitCompactionMaxOutputTokens({
				compaction: { maxOutputTokens: 15_000 },
			}),
		).toBe(15_000);
		expect(
			resolveExplicitCompactionMaxOutputTokens({
				compaction: { maxOutputTokens: 15_000, bufferTokens: 128 },
			}),
		).toBe(15_000);
		expect(
			resolveExplicitCompactionMaxOutputTokens({
				compaction: { maxOutputTokens: 15_000 },
				disabledOverrides: ["compaction.maxOutputTokens"],
			}),
		).toBeUndefined();
		expect(
			resolveExplicitCompactionMaxOutputTokens({
				compaction: { bufferTokens: 512 },
			}),
		).toBeUndefined();
		expect(
			resolveExplicitCompactionMaxOutputTokens({
				compaction: { maxOutputTokens: 0 },
			}),
		).toBeUndefined();
		expect(resolveExplicitCompactionMaxOutputTokens(undefined)).toBeUndefined();
	});

	it("keeps compaction settings out of normal model limits", () => {
		const plain = resolveLocalModelLimits({
			contextWindow: 200_000,
			maxOutputTokens: 10_000,
		});
		const withCompaction = resolveLocalModelLimits({
			contextWindow: 200_000,
			maxOutputTokens: 10_000,
			compaction: {
				bufferTokens: 4096,
				maxOutputTokens: 2_000,
				rawHistoryTokens: 50_000,
				summaryTokens: 2_000,
				chunkSizeTokens: 8_000,
			},
		});
		expect(withCompaction).toEqual(plain);
		expect(plain).toEqual({
			contextWindow: 200_000,
			maxOutputTokens: 10_000,
			inputTokens: 189_999,
		});
		const noCounting = resolveLocalModelLimits({
			contextWindow: 200_000,
			maxOutputTokens: 10_000,
			inputTokenCounting: false,
			compaction: { bufferTokens: 4096 },
		});
		expect(noCounting.inputTokens).toBe(190_000);
	});
});
