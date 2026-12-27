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
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
} from "vitest";
import {
	countWithPluginTokenCounter,
	listPluginTokenCounters,
} from "./plugin-token-counters";

let workspace: string;
const sampleRoot = resolve(__dirname, "../../../../examples/plugins");

const previousHome = process.env.HOME;
const previousClineDir = process.env.CLINE_DIR;
const previousSamplePluginsDir = process.env.CLINE_SAMPLE_PLUGINS_DIR;
beforeEach(() => {
	workspace = mkdtempSync(join(tmpdir(), "klynt-token-plugin-"));
	process.env.HOME = workspace;
	process.env.CLINE_DIR = join(workspace, ".cline");
	delete process.env.CLINE_SAMPLE_PLUGINS_DIR;
	setHomeDir(workspace);
	const pluginsDir = join(workspace, ".cline", "plugins");
	mkdirSync(pluginsDir, { recursive: true });
	copyFileSync(
		join(sampleRoot, "deepseek-v41-tokenizer.ts"),
		join(pluginsDir, "deepseek-v41-tokenizer.ts"),
	);
});

afterEach(() => {
	if (previousSamplePluginsDir === undefined) {
		delete process.env.CLINE_SAMPLE_PLUGINS_DIR;
	} else {
		process.env.CLINE_SAMPLE_PLUGINS_DIR = previousSamplePluginsDir;
	}
	if (previousClineDir === undefined) {
		delete process.env.CLINE_DIR;
	} else {
		process.env.CLINE_DIR = previousClineDir;
	}
	setHomeDir(previousHome ?? "~");
	if (previousHome === undefined) delete process.env.HOME;
	else process.env.HOME = previousHome;
	rmSync(workspace, { recursive: true, force: true });
});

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
		rmSync(join(workspace, ".cline", "plugins", "deepseek-v41-tokenizer.ts"));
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
		writeFileSync(
			join(bundledRoot, "searxng-search.ts"),
			'export default { name: "searxng-search", setup() {} };\n',
		);
		process.env.CLINE_SAMPLE_PLUGINS_DIR = bundledRoot;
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
});
