import { describe, expect, it } from "vitest";
import {
	DEFAULT_MODEL_TOOL_ROUTING_RULES,
	resolveToolRoutingConfig,
} from "./model-tool-routing";

describe("model tool routing", () => {
	it("ships no default routing rules", () => {
		expect(DEFAULT_MODEL_TOOL_ROUTING_RULES).toEqual([]);
	});

	it("applies matching custom rules in order", () => {
		const config = resolveToolRoutingConfig(
			"anthropic",
			"claude-sonnet-4-6",
			"act",
			[
				{
					name: "claude-editor-off",
					mode: "act",
					modelIdIncludes: ["claude"],
					disableTools: ["editor"],
				},
				{
					name: "claude-skills-on",
					mode: "act",
					modelIdIncludes: ["claude"],
					enableTools: ["skills"],
				},
			],
		);

		expect(config.enableEditor).toBe(false);
		expect(config.enableSkills).toBe(true);
	});

	it("skips rules whose mode does not match", () => {
		const config = resolveToolRoutingConfig("openai", "gpt-5.4", "plan", [
			{
				name: "act-only",
				mode: "act",
				modelIdIncludes: ["gpt"],
				enableTools: ["skills"],
				disableTools: ["editor"],
			},
		]);

		expect(config).toEqual({});
	});

	it("returns empty config when no rules match", () => {
		const config = resolveToolRoutingConfig(
			"anthropic",
			"claude-sonnet-4-6",
			"act",
			[
				{
					mode: "act",
					modelIdIncludes: ["gpt"],
					enableTools: ["skills"],
				},
			],
		);

		expect(config).toEqual({});
	});

	it("can match provider-only rules", () => {
		const config = resolveToolRoutingConfig("openai", "o4-mini", "act", [
			{
				mode: "act",
				providerIdIncludes: ["openai"],
				enableTools: ["skills"],
				disableTools: ["editor"],
			},
		]);

		expect(config.enableSkills).toBe(true);
		expect(config.enableEditor).toBe(false);
	});
});
