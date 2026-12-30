import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setHomeDir } from "@cline/shared/storage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeDeepSeekTokenizerExport } from "./llms/deepseek-tokenizer.fixtures";
import {
	countWithPluginTokenCounter,
	listPluginTokenCounters,
} from "./plugin-token-counters";

let workspace: string;
const sampleRoot = resolve(__dirname, "../../../../examples/plugins");

const previousHome = process.env.HOME;
const previousClineDir = process.env.KLYNT_DIR;
beforeEach(() => {
	workspace = mkdtempSync(join(tmpdir(), "klynt-token-plugin-"));
	process.env.HOME = workspace;
	process.env.KLYNT_DIR = join(workspace, ".klynt");
	setHomeDir(workspace);
	const pluginsDir = join(workspace, ".klynt", "plugins");
	mkdirSync(pluginsDir, { recursive: true });
	copyFileSync(
		join(sampleRoot, "deepseek-v41-tokenizer.ts"),
		join(pluginsDir, "deepseek-v41-tokenizer.ts"),
	);
});

afterEach(() => {
	if (previousClineDir === undefined) {
		delete process.env.KLYNT_DIR;
	} else {
		process.env.KLYNT_DIR = previousClineDir;
	}
	setHomeDir(previousHome ?? "~");
	if (previousHome === undefined) delete process.env.HOME;
	else process.env.HOME = previousHome;
	rmSync(workspace, { recursive: true, force: true });
});

describe("DeepSeek v4.1 token counting plugin", () => {
	it("lists the plugin and counts with a local tokenizer export", async () => {
		writeDeepSeekTokenizerExport(
			join(
				workspace,
				".klynt",
				"data",
				"tokenizers",
				"deepseek-v41",
				"tokenizer.json",
			),
		);
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		const listed = await listPluginTokenCounters({
			workspacePath: workspace,
		});
		expect(listed).toEqual([
			expect.objectContaining({
				id: "deepseek-v41",
				displayName: "DeepSeek v4.1 Tokenizer",
			}),
		]);
		const result = await countWithPluginTokenCounter({
			pluginId: "deepseek-v41",
			workspacePath: workspace,
			model: "deepseek-v4.1",
			engine: "qengine",
			messages: [{ role: "user", content: "hello world" }],
		});
		expect(result.inputTokens).toBeGreaterThan(0);
		expect(result.exact).toBe(true);
		expect(result.fingerprint).toMatch(/^deepseek-v41@[0-9a-f]{12}$/);
	});

	it("counts with the tokenizer export beside the plugin file without env config", async () => {
		// The plugin also reads a `deepseek-v41-tokenizer/tokenizer.json`
		// folder beside the plugin file (the source-checkout layout).
		writeDeepSeekTokenizerExport(
			join(
				workspace,
				".klynt",
				"plugins",
				"deepseek-v41-tokenizer",
				"tokenizer.json",
			),
		);
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		const result = await countWithPluginTokenCounter({
			pluginId: "deepseek-v41",
			workspacePath: workspace,
			model: "deepseek-v4.1",
			engine: "qengine",
			messages: [{ role: "user", content: "beside the plugin" }],
		});
		expect(result.inputTokens).toBeGreaterThan(0);
		expect(result.exact).toBe(true);
		expect(result.fingerprint).toMatch(/^deepseek-v41@[0-9a-f]{12}$/);
	});

	it("reports an actionable error when tokenizer data is missing", async () => {
		process.env.DEEPSEEK_V41_TOKENIZER_PATH = join(
			workspace,
			"missing-tokenizer.json",
		);
		try {
			await expect(
				countWithPluginTokenCounter({
					pluginId: "deepseek-v41",
					workspacePath: workspace,
					model: "deepseek-v4.1",
					engine: "qengine",
					messages: [{ role: "user", content: "hi" }],
				}),
			).rejects.toThrow(/needs tokenizer data/);
		} finally {
			delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		}
	});

	it("rejects the retired synthetic fixture format", async () => {
		const tokenizerPath = join(workspace, "synthetic-tokenizer.json");
		writeFileSync(
			tokenizerPath,
			JSON.stringify({
				format: "klynt-synthetic-deepseek-v41",
				charsPerToken: 3,
				markers: {},
			}),
		);
		process.env.DEEPSEEK_V41_TOKENIZER_PATH = tokenizerPath;
		try {
			await expect(
				countWithPluginTokenCounter({
					pluginId: "deepseek-v41",
					workspacePath: workspace,
					model: "deepseek-v4.1",
					engine: "qengine",
					messages: [{ role: "user", content: "hi" }],
				}),
			).rejects.toThrow(/unsupported tokenizer format/);
		} finally {
			delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		}
	});

	it("counts with a Hugging Face DeepSeek tokenizer export from the user tokenizer directory", async () => {
		writeDeepSeekTokenizerExport(
			join(
				workspace,
				".klynt",
				"data",
				"tokenizers",
				"deepseek-v41",
				"tokenizer.json",
			),
		);
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		const result = await countWithPluginTokenCounter({
			pluginId: "deepseek-v41",
			workspacePath: workspace,
			model: "deepseek-v4.1",
			engine: "anthropic-compatible",
			system: "sys",
			messages: [{ role: "user", content: "hi there" }],
		});
		// Template markers (BOS, <｜User｜>, <｜Assistant｜>) + "sys" (3 bytes) +
		// "hi" (2) + " there" (5, including the "Ġt" merge).
		expect(result.inputTokens).toBe(3 + 3 + 2 + 5);
		expect(result.exact).toBe(true);
		expect(result.fingerprint).toMatch(/^deepseek-v41@[0-9a-f]{12}$/);
	});

	it("counts with tool definitions that carry host functions", async () => {
		writeDeepSeekTokenizerExport(
			join(
				workspace,
				".klynt",
				"data",
				"tokenizers",
				"deepseek-v41",
				"tokenizer.json",
			),
		);
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		const request = {
			pluginId: "deepseek-v41",
			workspacePath: workspace,
			model: "deepseek-v4.1",
			engine: "anthropic-compatible",
			system: "sys",
			messages: [{ role: "user", content: "hi there" }],
		};
		const withoutTools = await countWithPluginTokenCounter(request);
		const withTools = await countWithPluginTokenCounter({
			...request,
			tools: [
				{
					name: "get_weather",
					description: "Get the weather",
					inputSchema: { type: "object" },
					execute: async () => "sunny",
				},
			],
		});
		expect(withTools.inputTokens).toBeGreaterThan(withoutTools.inputTokens);
		expect(withTools.exact).toBe(true);
	});
	it("rejects tokenizer exports with unsupported features", async () => {
		writeDeepSeekTokenizerExport(
			join(
				workspace,
				".klynt",
				"data",
				"tokenizers",
				"deepseek-v41",
				"tokenizer.json",
			),
			{ normalizer: { type: "NFKC" } },
		);
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		await expect(
			countWithPluginTokenCounter({
				pluginId: "deepseek-v41",
				workspacePath: workspace,
				model: "deepseek-v4.1",
				engine: "anthropic-compatible",
				messages: [{ role: "user", content: "hi" }],
			}),
		).rejects.toThrow(
			/unsupported tokenizer format: normalizer is not supported/,
		);
	});

	it("counts AgentMessage reasoning, tool-call and tool-result parts like canonical blocks", async () => {
		writeDeepSeekTokenizerExport(
			join(
				workspace,
				".klynt",
				"data",
				"tokenizers",
				"deepseek-v41",
				"tokenizer.json",
			),
		);
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		const request = {
			pluginId: "deepseek-v41",
			workspacePath: workspace,
			model: "deepseek-v4.1",
			engine: "anthropic-compatible",
			system: "sys",
		};
		const reasoning = "Let me read the file before answering the question.";
		const fileBody = [{ type: "text", text: "file body contents" }];
		const canonical = [
			{ role: "user", content: [{ type: "text", text: "read it" }] },
			{
				role: "assistant",
				content: [
					{ type: "thinking", thinking: reasoning },
					{ type: "text", text: "Reading it." },
					{
						type: "tool_use",
						id: "t1",
						name: "read_files",
						input: { files: [{ path: "a.txt" }] },
					},
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "t1",
						name: "read_files",
						content: fileBody,
					},
				],
			},
		];
		const agentShaped = [
			{ role: "user", content: [{ type: "text", text: "read it" }] },
			{
				role: "assistant",
				content: [
					{ type: "reasoning", text: reasoning },
					{ type: "text", text: "Reading it." },
					{
						type: "tool-call",
						toolCallId: "t1",
						toolName: "read_files",
						input: { files: [{ path: "a.txt" }] },
					},
				],
			},
			{
				role: "tool",
				content: [
					{
						type: "tool-result",
						toolCallId: "t1",
						toolName: "read_files",
						output: fileBody,
					},
				],
			},
		];
		const canonicalCount = await countWithPluginTokenCounter({
			...request,
			messages: canonical,
		});
		const agentCount = await countWithPluginTokenCounter({
			...request,
			messages: agentShaped,
		});
		const withoutReasoning = await countWithPluginTokenCounter({
			...request,
			messages: canonical.map((message) =>
				message.role === "assistant"
					? {
							...message,
							content: (message.content as { type: string }[]).filter(
								(block) => block.type !== "thinking",
							),
						}
					: message,
			),
		});
		expect(agentCount.inputTokens).toBe(canonicalCount.inputTokens);
		expect(agentCount.inputTokens).toBeGreaterThan(
			withoutReasoning.inputTokens,
		);
	});
});
