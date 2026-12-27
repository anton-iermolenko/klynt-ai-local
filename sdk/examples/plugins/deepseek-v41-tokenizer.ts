/**
 * Sample Klynt input token counting plugin for DeepSeek v4.1 endpoints.
 *
 * This plugin reads a local tokenizer definition from disk (never the
 * network), serializes the request in engine order (system, tools, messages),
 * and reports an exact token count. The bundled fixture is a tiny synthetic
 * tokenizer used for tests; replace it with a real DeepSeek tokenizer export
 * under the same path to count production traffic.
 *
 * Install: published CLI/VSIX builds list this sample automatically from their
 * bundled `sample-plugins` folder, where the tokenizer fixture sits beside it.
 * In a source checkout, copy this file to
 * `<CLINE_DIR>/plugins/deepseek-v41-tokenizer.ts` and copy `tokenizer.json` to
 * `<CLINE_DIR>/data/tokenizers/deepseek-v41/tokenizer.json` (or place the
 * fixture next to the plugin). Set `DEEPSEEK_V41_TOKENIZER_PATH` to override.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type MarkerSet = {
	format: string;
	charsPerToken: number;
	markers: Record<
		| "system"
		| "user"
		| "assistant"
		| "tool"
		| "tools_open"
		| "tools_close"
		| "end",
		string
	>;
};

function clineDir(): string {
	return process.env.CLINE_DIR || join(homedir(), ".cline");
}

function tokenizerPath(): string {
	const configured = process.env.DEEPSEEK_V41_TOKENIZER_PATH?.trim();
	if (configured) return configured;
	const userPath = join(
		clineDir(),
		"data",
		"tokenizers",
		"deepseek-v41",
		"tokenizer.json",
	);
	if (existsSync(userPath)) return userPath;
	try {
		const bundledPath = fileURLToPath(
			new URL("./deepseek-v41-tokenizer/tokenizer.json", import.meta.url),
		);
		if (existsSync(bundledPath)) return bundledPath;
	} catch {
		// A virtual module location without a file URL falls back to the error below.
	}
	return userPath;
}

function loadTokenizer(): { raw: Buffer; parsed: MarkerSet } {
	const path = tokenizerPath();
	let raw: Buffer;
	try {
		raw = readFileSync(path);
	} catch {
		throw new Error(
			`DeepSeek v4.1 tokenizer needs tokenizer data at ${path}. Copy the bundled fixture or a real tokenizer export there, or choose Fixed estimate.`,
		);
	}
	let parsed: MarkerSet;
	try {
		parsed = JSON.parse(raw.toString("utf8")) as MarkerSet;
	} catch {
		throw new Error(
			`DeepSeek v4.1 tokenizer data at ${path} is not valid JSON.`,
		);
	}
	if (
		parsed.format !== "klynt-synthetic-deepseek-v41" ||
		!Number.isSafeInteger(parsed.charsPerToken) ||
		parsed.charsPerToken < 1 ||
		!parsed.markers
	)
		throw new Error(
			`DeepSeek v4.1 tokenizer data at ${path} has an unsupported tokenizer format.`,
		);
	return { raw, parsed };
}

function roleContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (Array.isArray(content))
		return content
			.map((part) => {
				if (typeof part === "string") return part;
				if (part && typeof part === "object") {
					const block = part as { text?: unknown; content?: unknown };
					if (typeof block.text === "string") return block.text;
					if (typeof block.content === "string") return block.content;
					if (Array.isArray(block.content)) return roleContent(block.content);
				}
				return JSON.stringify(part ?? "");
			})
			.join("\n");
	if (content === undefined || content === null) return "";
	return JSON.stringify(content);
}

function renderTranscript(
	input: {
		model: string;
		messages: unknown;
		system?: string;
		tools?: unknown;
	},
	markers: MarkerSet["markers"],
): string {
	const parts: string[] = [`<｜model｜>${input.model}`];
	if (input.system)
		parts.push(`${markers.system}${input.system}${markers.end}`);
	if (input.tools !== undefined && input.tools !== null) {
		parts.push(
			`${markers.tools_open}${JSON.stringify(input.tools)}${markers.tools_close}`,
		);
	}
	const messages = Array.isArray(input.messages) ? input.messages : [];
	for (const entry of messages) {
		if (!entry || typeof entry !== "object") continue;
		const message = entry as {
			role?: string;
			content?: unknown;
			tool_calls?: unknown;
		};
		const role =
			message.role === "assistant"
				? markers.assistant
				: message.role === "tool"
					? markers.tool
					: markers.user;
		parts.push(
			`${role}${roleContent(message.content)}${
				message.tool_calls !== undefined
					? JSON.stringify(message.tool_calls)
					: ""
			}${markers.end}`,
		);
	}
	return parts.join("");
}

function countText(text: string, tokenizer: MarkerSet): number {
	const special = text.match(/<[｜/][^>]*>/g)?.length ?? 0;
	const withoutSpecials = text.replace(/<[｜/][^>]*>/g, "");
	const regular = Math.max(
		withoutSpecials.length === 0 ? 0 : 1,
		Math.ceil(withoutSpecials.length / tokenizer.charsPerToken),
	);
	return Math.max(0, regular + special);
}

const plugin = {
	name: "DeepSeek v4.1 Tokenizer",
	description:
		"Sample token counting plugin for DeepSeek v4.1-compatible chat endpoints.",
	manifest: {
		capabilities: ["tokenCounter"] as const,
	},
	setup(api: {
		registerTokenCounter: (counter: {
			id: string;
			displayName: string;
			engines?: string[];
			count: (input: Record<string, unknown>) => unknown;
		}) => void;
	}) {
		api.registerTokenCounter({
			id: "deepseek-v41",
			displayName: "DeepSeek v4.1 Tokenizer",
			engines: [
				"qengine",
				"ninfer",
				"vllm",
				"llama.cpp",
				"seppia",
				"omlx",
				"litellm",
				"ollama",
				"lmstudio",
				"openai-compatible",
				"anthropic-compatible",
			],
			count(input: Record<string, unknown>) {
				const { raw, parsed } = loadTokenizer();
				const text = renderTranscript(
					{
						model: String(input.model ?? ""),
						messages: input.messages,
						system: typeof input.system === "string" ? input.system : undefined,
						tools: input.tools,
					},
					parsed.markers,
				);
				return {
					inputTokens: countText(text, parsed),
					exact: true,
					fingerprint: `deepseek-v41@${createHash("sha256")
						.update(raw)
						.digest("hex")
						.slice(0, 12)}`,
				};
			},
		});
	},
};

export const name = plugin.name;
export const manifest = plugin.manifest;
export const setup = plugin.setup;
export default plugin;
