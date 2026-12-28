import type { ProviderSettings } from "@cline/core";
import { describe, expect, it } from "vitest";
import { isProviderConfigured, resolveCliProvider } from "./provider-auth";

describe("isProviderConfigured", () => {
	it("returns false when settings is undefined", () => {
		expect(isProviderConfigured("anthropic", undefined)).toBe(false);
	});

	it("returns false when api-key settings have no useful fields", () => {
		expect(
			isProviderConfigured("anthropic", {
				provider: "anthropic",
			} satisfies ProviderSettings),
		).toBe(false);
	});

	it("treats any persisted api key as configured", () => {
		expect(
			isProviderConfigured("anthropic", {
				provider: "anthropic",
				apiKey: "sk-test",
			} satisfies ProviderSettings),
		).toBe(true);
	});

	it("treats a persisted base URL as configured", () => {
		expect(
			isProviderConfigured("ollama", {
				provider: "ollama",
				baseUrl: "http://localhost:11434/v1",
			} satisfies ProviderSettings),
		).toBe(true);
	});

	it("treats a persisted model id as configured", () => {
		expect(
			isProviderConfigured("ollama", {
				provider: "ollama",
				model: "llama3.1",
			} satisfies ProviderSettings),
		).toBe(true);
	});

	it("treats lmstudio with model + base url as configured", () => {
		expect(
			isProviderConfigured("lmstudio", {
				provider: "lmstudio",
				model: "qwen2",
				baseUrl: "http://localhost:1234/v1",
			} satisfies ProviderSettings),
		).toBe(true);
	});

	it("requires an OAuth access token for cline", () => {
		expect(
			isProviderConfigured("cline", {
				provider: "cline",
			} satisfies ProviderSettings),
		).toBe(false);

		expect(
			isProviderConfigured("cline", {
				provider: "cline",
				auth: { accessToken: "workos:abc" },
			} satisfies ProviderSettings),
		).toBe(true);
	});
});


describe("resolveCliProvider", () => {
	it.each(["litellm", "github-copilot", "vscode-lm"])(
		"ignores saved config for removed provider %s",
		(raw) => {
			expect(resolveCliProvider(raw)).toEqual({
				provider: "openai-compatible",
				removedProvider: raw,
			});
		},
	);

	it("normalizes kept aliases without a removal notice", () => {
		expect(resolveCliProvider("openai")).toEqual({
			provider: "openai-compatible",
		});
		expect(resolveCliProvider("ninfer")).toEqual({ provider: "ninfer-all" });
	});
});
