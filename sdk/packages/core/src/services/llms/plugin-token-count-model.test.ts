import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
	AgentModel,
	AgentModelEvent,
	AgentModelRequest,
} from "@cline/shared";
import { setHomeDir } from "@cline/shared/storage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	resolvePluginTokenCountConfig,
	withPluginTokenCounting,
} from "./plugin-token-count-model";

let workspace: string;
const sampleRoot = resolve(__dirname, "../../../../../examples/plugins");

const previousHome = process.env.HOME;
const previousKlyntDir = process.env.KLYNT_DIR;
const previousTokenizerPath = process.env.DEEPSEEK_V41_TOKENIZER_PATH;
const previousSamplePluginsDir = process.env.KLYNT_SAMPLE_PLUGINS_DIR;
beforeEach(() => {
	workspace = mkdtempSync(join(tmpdir(), "klynt-plugin-model-"));
	process.env.HOME = workspace;
	process.env.KLYNT_DIR = join(workspace, ".klynt");
	delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
	delete process.env.KLYNT_SAMPLE_PLUGINS_DIR;
	setHomeDir(workspace);
	const pluginsDir = join(workspace, ".klynt", "plugins");
	mkdirSync(pluginsDir, { recursive: true });
	copyFileSync(
		join(sampleRoot, "deepseek-v41-tokenizer.ts"),
		join(pluginsDir, "deepseek-v41-tokenizer.ts"),
	);
	// The sample plugin reads its tokenizer from <KLYNT_DIR>/data/tokenizers;
	// the bundled synthetic fixture keeps counts deterministic (3 chars/token).
	const tokenizerDir = join(
		workspace,
		".klynt",
		"data",
		"tokenizers",
		"deepseek-v41",
	);
	mkdirSync(tokenizerDir, { recursive: true });
	copyFileSync(
		join(sampleRoot, "deepseek-v41-tokenizer", "tokenizer.json"),
		join(tokenizerDir, "tokenizer.json"),
	);
});

afterEach(() => {
	if (previousHome === undefined) delete process.env.HOME;
	else process.env.HOME = previousHome;
	if (previousKlyntDir === undefined) delete process.env.KLYNT_DIR;
	else process.env.KLYNT_DIR = previousKlyntDir;
	if (previousTokenizerPath === undefined)
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH;
	else process.env.DEEPSEEK_V41_TOKENIZER_PATH = previousTokenizerPath;
	if (previousSamplePluginsDir === undefined)
		delete process.env.KLYNT_SAMPLE_PLUGINS_DIR;
	else process.env.KLYNT_SAMPLE_PLUGINS_DIR = previousSamplePluginsDir;
	setHomeDir(previousHome ?? "~");
	rmSync(workspace, { recursive: true, force: true });
});

function userMessage(text: string): AgentModelRequest["messages"][number] {
	return {
		id: `msg-${text.length}`,
		createdAt: 0,
		role: "user",
		content: [{ type: "text" as const, text }],
	};
}

function recordingInnerModel(seen: { streams: number }): AgentModel {
	return {
		stream: async () => {
			seen.streams += 1;
			return (async function* () {
				yield { type: "text-delta", text: "ok" } satisfies AgentModelEvent;
				yield { type: "finish", reason: "stop" } satisfies AgentModelEvent;
			})() as AsyncIterable<AgentModelEvent>;
		},
	};
}

function pluginConfig(
	overrides: {
		contextWindow?: number;
		maxOutputTokens?: number;
		pluginId?: string;
	} = {},
) {
	const config = resolvePluginTokenCountConfig({
		providerId: "qengine",
		modelId: "deepseek-v4.1",
		baseUrl: "http://127.0.0.1:9/v1",
		localInference: {
			tokenCountMode: "plugin",
			tokenCounterPlugin: overrides.pluginId ?? "deepseek-v41",
			contextWindow: overrides.contextWindow ?? 8192,
			maxOutputTokens: overrides.maxOutputTokens ?? 1024,
		},
		workspacePath: workspace,
		cwd: workspace,
	});
	if (!config) throw new Error("expected plugin counting config to resolve");
	return config;
}

function modelRequest(
	overrides: Partial<AgentModelRequest> = {},
): AgentModelRequest {
	return {
		systemPrompt: "You are helpful.",
		messages: [userMessage("hello world")],
		tools: [],
		...overrides,
	};
}

async function collect(
	stream:
		| AsyncIterable<AgentModelEvent>
		| Promise<AsyncIterable<AgentModelEvent>>,
): Promise<AgentModelEvent[]> {
	const events: AgentModelEvent[] = [];
	for await (const event of await stream) events.push(event);
	return events;
}

describe("plugin token counting model config", () => {
	it("stays out of the way unless plugin mode selects a usable plugin", () => {
		const base = { providerId: "qengine", modelId: "m" };
		expect(resolvePluginTokenCountConfig(base)).toBeUndefined();
		expect(
			resolvePluginTokenCountConfig({ ...base, localInference: {} }),
		).toBeUndefined();
		// Native/estimate/auto modes never select the plugin decorator.
		expect(
			resolvePluginTokenCountConfig({
				...base,
				localInference: {
					tokenCountMode: "native",
					tokenCounterPlugin: "deepseek-v41",
					contextWindow: 8192,
				},
			}),
		).toBeUndefined();
		// Plugin mode without a plugin id or context window is not countable.
		expect(
			resolvePluginTokenCountConfig({
				...base,
				localInference: { tokenCountMode: "plugin" },
			}),
		).toBeUndefined();
		expect(
			resolvePluginTokenCountConfig({
				...base,
				localInference: {
					tokenCountMode: "plugin",
					tokenCounterPlugin: "deepseek-v41",
				},
			}),
		).toBeUndefined();
		const config = pluginConfig();
		expect(config.pluginId).toBe("deepseek-v41");
		expect(config.providerId).toBe("qengine");
		expect(config.modelId).toBe("deepseek-v4.1");
		expect(config.settings.contextWindow).toBe(8192);
	});
});

describe("plugin token counting model", () => {
	it("measures through the plugin with a native-style allowance", async () => {
		const seen = { streams: 0 };
		const model = withPluginTokenCounting(
			recordingInnerModel(seen),
			pluginConfig(),
		);
		const measurement = await model.countInputTokens?.(modelRequest());
		expect(measurement?.source).toBe("plugin");
		expect(measurement?.inputTokens).toBeGreaterThan(0);
		expect(measurement?.contextWindow).toBe(8192);
		expect(measurement?.maxOutputTokens).toBe(1024);
		// Exact plugin counts keep the native margin: window - output - 1.
		expect(measurement?.maxInputTokens).toBe(8192 - 1024 - 1);
		expect(measurement?.compactionBufferTokens).toBe(128);
		expect(measurement?.serverBoundaryTokens).toBe(1);
		// Counting never delegates to the wrapped model.
		expect(seen.streams).toBe(0);
	});

	it("preflights the request and emits the measurement before delegating", async () => {
		const seen = { streams: 0 };
		const model = withPluginTokenCounting(
			recordingInnerModel(seen),
			pluginConfig(),
		);
		const events = await collect(model.stream(modelRequest()));
		expect(events[0]).toMatchObject({ type: "input-token-count" });
		expect(
			(events[0] as Extract<AgentModelEvent, { type: "input-token-count" }>)
				.measurement.source,
		).toBe("plugin");
		expect(events.at(-1)).toMatchObject({ type: "finish", reason: "stop" });
		expect(seen.streams).toBe(1);
	});

	it("rejects an over-allowance request before contacting the server", async () => {
		const seen = { streams: 0 };
		// 1000-token window minus a 100-token output leaves 899 input tokens;
		// the synthetic fixture counts ~3 chars per token, so 3000 chars overflow.
		const model = withPluginTokenCounting(
			recordingInnerModel(seen),
			pluginConfig({ contextWindow: 1000, maxOutputTokens: 100 }),
		);
		const events = await collect(
			model.stream(modelRequest({ messages: [userMessage("x".repeat(3000))] })),
		);
		const finish = events.at(-1);
		expect(finish).toMatchObject({
			type: "finish",
			reason: "error",
			errorClass: "context_window_exceeded",
		});
		expect((finish as { error?: string }).error).toMatch(
			/Context window exceeded: measured input \d+ exceeds allowance \d+/,
		);
		// The request was pre-flighted away: the server was never contacted.
		expect(seen.streams).toBe(0);
	});

	it("answers count-only requests from the plugin without delegating", async () => {
		const seen = { streams: 0 };
		const model = withPluginTokenCounting(
			recordingInnerModel(seen),
			pluginConfig(),
		);
		const events = await collect(
			model.stream(modelRequest({ options: { inputTokenCountOnly: true } })),
		);
		expect(events[0]).toMatchObject({ type: "input-token-count" });
		expect(events.at(-1)).toMatchObject({ type: "finish", reason: "stop" });
		expect(seen.streams).toBe(0);
	});

	it("surfaces plugin failures loudly instead of degrading to estimates", async () => {
		const seen = { streams: 0 };
		const model = withPluginTokenCounting(
			recordingInnerModel(seen),
			pluginConfig({ pluginId: "missing-plugin" }),
		);
		await expect(model.countInputTokens?.(modelRequest())).rejects.toThrow(
			/not installed or not enabled/,
		);
		const events = await collect(model.stream(modelRequest()));
		expect(events.at(-1)).toMatchObject({
			type: "finish",
			reason: "error",
			errorClass: "unknown",
		});
		expect(seen.streams).toBe(0);
	});
});
