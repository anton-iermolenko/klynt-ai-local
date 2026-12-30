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
import {
	countWithPluginTokenCounter,
	listPluginTokenCounters,
} from "./plugin-token-counters";

let workspace: string;
const sampleRoot = resolve(__dirname, "../../../../examples/plugins");

const previousHome = process.env.HOME;
const previousClineDir = process.env.KLYNT_DIR;
const previousSamplePluginsDir = process.env.KLYNT_SAMPLE_PLUGINS_DIR;
beforeEach(() => {
	workspace = mkdtempSync(join(tmpdir(), "klynt-token-plugin-"));
	process.env.HOME = workspace;
	process.env.KLYNT_DIR = join(workspace, ".klynt");
	delete process.env.KLYNT_SAMPLE_PLUGINS_DIR;
	setHomeDir(workspace);
	const pluginsDir = join(workspace, ".klynt", "plugins");
	mkdirSync(pluginsDir, { recursive: true });
	copyFileSync(
		join(sampleRoot, "deepseek-v41-tokenizer.ts"),
		join(pluginsDir, "deepseek-v41-tokenizer.ts"),
	);
});

afterEach(() => {
	if (previousSamplePluginsDir === undefined) {
		delete process.env.KLYNT_SAMPLE_PLUGINS_DIR;
	} else {
		process.env.KLYNT_SAMPLE_PLUGINS_DIR = previousSamplePluginsDir;
	}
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

const DEEPSEEK_TEMPLATE_TOKENS = [
	"<｜begin▁of▁sentence｜>",
	"<｜User｜>",
	"<｜Assistant｜>",
	"<｜end▁of▁sentence｜>",
	"<｜tool▁calls▁begin｜>",
	"<｜tool▁call▁begin｜>",
	"<｜tool▁sep｜>",
	"<｜tool▁call▁end｜>",
	"<｜tool▁calls▁end｜>",
	"<｜tool▁outputs▁begin｜>",
	"<｜tool▁output▁begin｜>",
	"<｜tool▁output▁end｜>",
	"<｜tool▁outputs▁end｜>",
	"<think>",
	"</think>",
];

function byteLevelTable(): string[] {
	const bytes: number[] = [];
	const codePoints: number[] = [];
	for (let byte = 33; byte <= 126; byte++) {
		bytes.push(byte);
		codePoints.push(byte);
	}
	for (let byte = 161; byte <= 172; byte++) {
		bytes.push(byte);
		codePoints.push(byte);
	}
	for (let byte = 174; byte <= 255; byte++) {
		bytes.push(byte);
		codePoints.push(byte);
	}
	const assigned = new Set(bytes);
	let next = 256;
	for (let byte = 0; byte < 256; byte++) {
		if (assigned.has(byte)) continue;
		bytes.push(byte);
		codePoints.push(next);
		next++;
	}
	const table = new Array<string>(256);
	for (let index = 0; index < bytes.length; index++) {
		table[bytes[index]] = String.fromCodePoint(codePoints[index]);
	}
	return table;
}

/**
 * Minimal Hugging Face `tokenizers` BPE export in the same shape as DeepSeek's
 * `deepseek_v4_tokenizer/tokenizer.json`: ByteLevel pre-tokenization, one
 * merge (`"Ġt"`) and the v4.1 chat template tokens as added tokens.
 */
function writeDeepSeekTokenizerExport(
	path: string,
	overrides: Record<string, unknown> = {},
): void {
	const table = byteLevelTable();
	const vocab: Record<string, number> = {};
	for (let byte = 0; byte < 256; byte++) vocab[table[byte]] = byte;
	const leadingSpace = table[0x20];
	vocab[`${leadingSpace}t`] = 256;
	const addedTokens = DEEPSEEK_TEMPLATE_TOKENS.map((content, index) => ({
		id: 300 + index,
		content,
		single_word: false,
		lstrip: false,
		rstrip: false,
		normalized: false,
		special: content !== "<think>" && content !== "</think>",
	}));
	const tokenizer = {
		version: "1.0",
		truncation: null,
		padding: null,
		added_tokens: addedTokens,
		normalizer: { type: "Sequence", normalizers: [] },
		pre_tokenizer: {
			type: "Sequence",
			pretokenizers: [
				{
					type: "Split",
					pattern: { Regex: "\\p{N}{1,3}" },
					behavior: "Isolated",
					invert: false,
				},
				{
					type: "Split",
					pattern: {
						Regex: "[\\u4e00-\\u9fa5\\u3040-\\u309f\\u30a0-\\u30ff]+",
					},
					behavior: "Isolated",
					invert: false,
				},
				{
					type: "Split",
					pattern: {
						Regex:
							"[!\"#$%&'()*+,\\-./:;<=>?@\\[\\\\\\]^_`{|}~][A-Za-z]+|[^\\r\\n\\p{L}\\p{P}\\p{S}]?[\\p{L}\\p{M}]+| ?[\\p{P}\\p{S}]+[\\r\\n]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+",
					},
					behavior: "Isolated",
					invert: false,
				},
				{
					type: "ByteLevel",
					add_prefix_space: false,
					trim_offsets: true,
					use_regex: false,
				},
			],
		},
		post_processor: {
			type: "ByteLevel",
			add_prefix_space: true,
			trim_offsets: false,
			use_regex: true,
		},
		decoder: {
			type: "ByteLevel",
			add_prefix_space: true,
			trim_offsets: true,
			use_regex: true,
		},
		model: {
			type: "BPE",
			dropout: null,
			unk_token: null,
			continuing_subword_prefix: null,
			end_of_word_suffix: null,
			fuse_unk: false,
			byte_fallback: false,
			vocab,
			merges: [`${leadingSpace} t`],
		},
		...overrides,
	};
	mkdirSync(resolve(path, ".."), { recursive: true });
	writeFileSync(path, JSON.stringify(tokenizer));
}

describe("sample DeepSeek v4.1 token counting plugin", () => {
	it("lists the sample plugin and counts with a local tokenizer fixture", async () => {
		const tokenizerDir = join(workspace, "tokenizers", "deepseek-v41");
		mkdirSync(tokenizerDir, { recursive: true });
		copyFileSync(
			join(sampleRoot, "deepseek-v41-tokenizer", "tokenizer.json"),
			join(tokenizerDir, "tokenizer.json"),
		);
		process.env.DEEPSEEK_V41_TOKENIZER_PATH = join(
			tokenizerDir,
			"tokenizer.json",
		);
		try {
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
		} finally {
			delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		}
	});

	it("uses the fixture sibling of a bundled sample plugin without env config", async () => {
		rmSync(join(workspace, ".klynt", "plugins", "deepseek-v41-tokenizer.ts"));
		const bundledRoot = join(workspace, "bundled-samples");
		mkdirSync(join(bundledRoot, "deepseek-v41-tokenizer"), {
			recursive: true,
		});
		copyFileSync(
			join(sampleRoot, "deepseek-v41-tokenizer.ts"),
			join(bundledRoot, "deepseek-v41-tokenizer.ts"),
		);
		copyFileSync(
			join(sampleRoot, "deepseek-v41-tokenizer", "tokenizer.json"),
			join(bundledRoot, "deepseek-v41-tokenizer", "tokenizer.json"),
		);
		process.env.KLYNT_SAMPLE_PLUGINS_DIR = bundledRoot;
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
		const result = await countWithPluginTokenCounter({
			pluginId: "deepseek-v41",
			workspacePath: workspace,
			model: "deepseek-v4.1",
			engine: "qengine",
			messages: [{ role: "user", content: "bundled sample" }],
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
});
