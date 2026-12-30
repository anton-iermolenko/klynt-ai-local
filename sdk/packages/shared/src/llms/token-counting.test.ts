import { afterEach, describe, expect, it } from "vitest";
import { hasLocalInferenceTokenCounter } from "./local-inference";
import {
	clearTokenCountProbeCache,
	DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
	getTokenCountProbe,
	recordTokenCountProbe,
	resolvePluginTokenCounterId,
	resolveTokenCountMode,
	resolveTokenEstimateCharsPerToken,
	shouldUseNativeCountingFromProbe,
	usesNativeTokenBudget,
} from "./token-counting";
import { estimateRequestInputTokens, estimateTokens } from "./tokens";

afterEach(() => clearTokenCountProbeCache());

describe("token counting modes", () => {
	it("prefers explicit mode over legacy inputTokenCounting", () => {
		expect(
			resolveTokenCountMode({
				tokenCountMode: "plugin",
				inputTokenCounting: false,
			}),
		).toBe("plugin");
		expect(resolveTokenCountMode({ inputTokenCounting: false })).toBe(
			"estimate",
		);
		expect(resolveTokenCountMode({})).toBe("auto");
	});

	it("selects the counting plugin only for plugin mode with a plugin id", () => {
		expect(
			resolvePluginTokenCounterId({
				tokenCountMode: "plugin",
				tokenCounterPlugin: "deepseek-v41",
			}),
		).toBe("deepseek-v41");
		// Plugin mode without a selection stays unconfigured; the UI requires
		// a plugin before saving this mode.
		expect(
			resolvePluginTokenCounterId({ tokenCountMode: "plugin" }),
		).toBeUndefined();
		expect(
			resolvePluginTokenCounterId({
				tokenCountMode: "plugin",
				tokenCounterPlugin: "   ",
			}),
		).toBeUndefined();
		// Other modes never select a plugin, even with one stored.
		expect(
			resolvePluginTokenCounterId({
				tokenCountMode: "native",
				tokenCounterPlugin: "deepseek-v41",
			}),
		).toBeUndefined();
		expect(
			resolvePluginTokenCounterId({
				tokenCountMode: "estimate",
				tokenCounterPlugin: "deepseek-v41",
			}),
		).toBeUndefined();
		expect(
			resolvePluginTokenCounterId({ tokenCounterPlugin: "deepseek-v41" }),
		).toBeUndefined();
		expect(resolvePluginTokenCounterId({})).toBeUndefined();
		expect(resolvePluginTokenCounterId(undefined)).toBeUndefined();
	});

	it("uses native buffers for exact modes and estimate buffers for estimates", () => {
		expect(usesNativeTokenBudget({})).toBe(true);
		expect(usesNativeTokenBudget({ tokenCountMode: "plugin" })).toBe(true);
		expect(usesNativeTokenBudget({ inputTokenCounting: false })).toBe(false);
		expect(
			usesNativeTokenBudget({
				tokenCountMode: "estimate",
				inputTokenCounting: true,
			}),
		).toBe(false);
	});

	it("clamps editable chars per token to 1-16 with at most two decimals", () => {
		expect(resolveTokenEstimateCharsPerToken({})).toBe(
			DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
		);
		expect(
			resolveTokenEstimateCharsPerToken({ tokenEstimateCharsPerToken: 7 }),
		).toBe(7);
		expect(
			resolveTokenEstimateCharsPerToken({ tokenEstimateCharsPerToken: 0 }),
		).toBe(3);
		expect(
			resolveTokenEstimateCharsPerToken({ tokenEstimateCharsPerToken: 17 }),
		).toBe(3);
		expect(
			resolveTokenEstimateCharsPerToken({ tokenEstimateCharsPerToken: 2.5 }),
		).toBe(2.5);
		expect(
			resolveTokenEstimateCharsPerToken({ tokenEstimateCharsPerToken: 2.555 }),
		).toBe(3);
	});

	it("propagates density to request and message estimates", () => {
		const request = {
			systemPrompt: "abcdef",
			messages: [{ role: "user", content: "abcdef" }],
		};
		expect(estimateRequestInputTokens(request, 3)).toBeGreaterThan(
			estimateRequestInputTokens(request, 6),
		);
		expect(estimateTokens(12, 6)).toBe(2);
	});

	it("fails closed for plugin and estimate modes in native counting helpers", () => {
		expect(
			hasLocalInferenceTokenCounter("qengine", { tokenCountMode: "plugin" }),
		).toBe(false);
		expect(
			hasLocalInferenceTokenCounter("qengine", {
				tokenCountMode: "estimate",
				inputTokenCounting: true,
			}),
		).toBe(false);
		expect(
			hasLocalInferenceTokenCounter("qengine", {
				tokenCountMode: "native",
				inputTokenCounting: false,
			}),
		).toBe(true);
		expect(
			hasLocalInferenceTokenCounter(
				"qengine",
				{ tokenCountMode: "auto" },
				"not_supported",
			),
		).toBe(false);
		expect(
			hasLocalInferenceTokenCounter(
				"qengine",
				{ tokenCountMode: "auto" },
				"present",
			),
		).toBe(true);
		expect(
			hasLocalInferenceTokenCounter(
				"qengine",
				{ tokenCountMode: "auto" },
				"auth_error",
			),
		).toBe(true);
	});

	it("caches probes by provider, base url and model with FIFO eviction", () => {
		recordTokenCountProbe(
			{
				providerId: "qengine",
				baseUrl: "http://localhost:8080/v1/",
				modelId: "m",
			},
			{
				providerId: "qengine",
				engine: "qengine",
				modelId: "m",
				status: "present",
				elapsedMs: 1,
			},
		);
		expect(
			getTokenCountProbe("qengine", "http://localhost:8080/v1", "m")?.status,
		).toBe("present");
		expect(shouldUseNativeCountingFromProbe("not_supported")).toBe(false);
		expect(shouldUseNativeCountingFromProbe("unreachable")).toBe(true);
	});
});
