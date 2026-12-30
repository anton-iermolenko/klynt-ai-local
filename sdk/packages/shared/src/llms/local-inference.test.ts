import { describe, expect, it } from "vitest";
import {
	applyCompactionSummaryProjection,
	hasLocalInferenceTokenCounter,
	isLocalHostingProvider,
	LOCAL_FIRST_PROVIDER_IDS,
	LOCAL_PROVIDER_ALIASES,
	LocalInferenceSettingsSchema,
	normalizeLocalProviderId,
	resolveLocalInferenceSettings,
} from "./local-inference";

describe("local-first provider keep list", () => {
	it("freezes exactly the D2 canonical provider set", () => {
		expect([...LOCAL_FIRST_PROVIDER_IDS].sort()).toEqual(
			[
				"anthropic-compatible",
				"llamacpp",
				"lmstudio",
				"ninfer-all",
				"ollama",
				"omlx",
				"openai-compatible",
				"qengine",
				"seppia",
				"vllm",
			].sort(),
		);
		expect(LOCAL_FIRST_PROVIDER_IDS).toHaveLength(10);
	});

	it("normalizes only the documented D2 aliases", () => {
		expect(LOCAL_PROVIDER_ALIASES).toEqual({
			openai: "openai-compatible",
			ninfer: "ninfer-all",
		});
		expect(normalizeLocalProviderId("openai")).toBe("openai-compatible");
		expect(normalizeLocalProviderId("ninfer")).toBe("ninfer-all");
		expect(normalizeLocalProviderId("  Ollama ")).toBe("ollama");
	});

	it("accepts only kept providers and their aliases as local hosting", () => {
		for (const id of LOCAL_FIRST_PROVIDER_IDS) {
			expect(isLocalHostingProvider(id)).toBe(true);
		}
		expect(isLocalHostingProvider("openai")).toBe(true);
		expect(isLocalHostingProvider("ninfer")).toBe(true);
		for (const removed of [
			"anthropic",
			"openrouter",
			"gemini",
			"bedrock",
			"vertex",
			"cline",
			"cline-pass",
			"openai-native",
			"openai-codex",
			"litellm",
			"mistral",
			"groq",
			"cerebras",
			"deepseek",
		]) {
			expect(isLocalHostingProvider(removed)).toBe(false);
		}
	});

	it("has native token counting for the required local runtimes", () => {
		for (const id of [
			"ninfer-all",
			"qengine",
			"seppia",
			"omlx",
			"vllm",
			"llamacpp",
		]) {
			expect(hasLocalInferenceTokenCounter(id)).toBe(true);
		}
	});
});
describe("compaction summary sampling projection", () => {
	it("lifts stored sampling overrides onto the profile fields", () => {
		const projected = applyCompactionSummaryProjection(
			{
				contextWindow: 100_000,
				temperature: 0.2,
				topP: 0.9,
				repeatPenalty: 1.05,
				compaction: {
					samplingTemperature: 0.6,
					samplingTopP: 0.95,
					samplingRepeatPenalty: 1.1,
				},
			},
			"vllm",
		);
		expect(projected.temperature).toBe(0.6);
		expect(projected.topP).toBe(0.95);
		expect(projected.repeatPenalty).toBe(1.1);
		expect(projected.compactionSummary).toBe(true);
		expect(projected.thinking).toBe(false);
	});

	it("keeps the profile sampling when no override is stored", () => {
		const projected = applyCompactionSummaryProjection(
			{ contextWindow: 100_000, temperature: 0.2, topP: 0.9 },
			"vllm",
		);
		expect(projected.temperature).toBe(0.2);
		expect(projected.topP).toBe(0.9);
	});

	it("ignores disabled overrides after resolution", () => {
		const resolved = resolveLocalInferenceSettings({
			contextWindow: 100_000,
			temperature: 0.2,
			compaction: { samplingTemperature: 0.6 },
			disabledOverrides: ["compaction.samplingTemperature"],
		});
		expect(resolved.compaction?.samplingTemperature).toBeUndefined();
		expect(applyCompactionSummaryProjection(resolved, "vllm").temperature).toBe(
			0.2,
		);
	});

	it("parses and validates the compaction sampling overrides", () => {
		const parsed = LocalInferenceSettingsSchema.parse({
			contextWindow: 100_000,
			userOverrides: [
				"compaction.samplingTemperature",
				"compaction.samplingRepeatPenalty",
			],
			compaction: {
				samplingTemperature: 0.6,
				samplingTopP: 0.95,
				samplingTopK: 40,
				samplingMinP: 0.05,
				samplingPresencePenalty: 0.1,
				samplingFrequencyPenalty: -0.2,
				samplingRepeatPenalty: 1.1,
			},
		});
		expect(parsed.compaction?.samplingRepeatPenalty).toBe(1.1);
		expect(parsed.userOverrides).toContain("compaction.samplingTemperature");
		expect(() =>
			LocalInferenceSettingsSchema.parse({
				compaction: { samplingRepeatPenalty: 0 },
			}),
		).toThrow();
		expect(() =>
			LocalInferenceSettingsSchema.parse({ compaction: { samplingTopP: 1.5 } }),
		).toThrow();
	});
});
