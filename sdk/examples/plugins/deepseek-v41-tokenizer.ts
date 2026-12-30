/**
 * Klynt input token counting plugin for DeepSeek v4.1 endpoints.
 *
 * The plugin reads a tokenizer definition from disk (never the network),
 * renders the request the way DeepSeek v4.1 expects it, and reports the token
 * count for the rendered prompt.
 *
 * Two tokenizer definitions are understood:
 *
 * - DeepSeek's official tokenizer export (`deepseek_v4_tokenizer.zip`, linked
 *   from https://api-docs.deepseek.com/quick_start/token_usage/): a Hugging
 *   Face `tokenizers` BPE `tokenizer.json`. Place it at
 *   `<KLYNT_DIR>/data/tokenizers/deepseek-v41/tokenizer.json` (or point
 *   `DEEPSEEK_V41_TOKENIZER_PATH` at it). The plugin then runs the same BPE
 *   pipeline as DeepSeek's tokenizer (Rust-regex Split pre-tokenization,
 *   ByteLevel encoding, merge ranks, added tokens) over the DeepSeek v4.1
 *   chat template and returns the token count of the rendered prompt.
 * - The bundled `klynt-synthetic-deepseek-v41` fixture: a tiny 3 characters
 *   per token stand-in used by the sample tests. Not a real DeepSeek
 *   vocabulary.
 *
 * Install: published CLI/VSIX builds list this sample automatically from their
 * bundled `sample-plugins` folder, where the tokenizer fixture sits beside it.
 * In a source checkout, copy this file to
 * `<KLYNT_DIR>/plugins/deepseek-v41-tokenizer.ts` and copy the tokenizer
 * export to `<KLYNT_DIR>/data/tokenizers/deepseek-v41/tokenizer.json`.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SYNTHETIC_FORMAT = "klynt-synthetic-deepseek-v41";

type SyntheticMarkers = Record<
	| "system"
	| "user"
	| "assistant"
	| "tool"
	| "tools_open"
	| "tools_close"
	| "end",
	string
>;

type TranscriptInput = {
	model: string;
	messages: unknown;
	system?: string;
	tools?: unknown;
};

/**
 * DeepSeek v4.1 chat template markers (from the `chat_template` in DeepSeek's
 * tokenizer export). The server leads the prompt with the system prompt and
 * tool schemas, then wraps each turn with these tokens.
 */
const DEEPSEEK_V41_TEMPLATE = {
	bos: "<｜begin▁of▁sentence｜>",
	user: "<｜User｜>",
	assistant: "<｜Assistant｜>",
	endOfSentence: "<｜end▁of▁sentence｜>",
	toolCallsBegin: "<｜tool▁calls▁begin｜>",
	toolCallBegin: "<｜tool▁call▁begin｜>",
	toolSep: "<｜tool▁sep｜>",
	toolCallEnd: "<｜tool▁call▁end｜>",
	toolCallsEnd: "<｜tool▁calls▁end｜>",
	toolOutputsBegin: "<｜tool▁outputs▁begin｜>",
	toolOutputBegin: "<｜tool▁output▁begin｜>",
	toolOutputEnd: "<｜tool▁output▁end｜>",
	toolOutputsEnd: "<｜tool▁outputs▁end｜>",
	thinkOpen: "<think>",
	thinkClose: "</think>",
} as const;

const CODE_FENCE = "```";

function klyntDir(): string {
	return process.env.KLYNT_DIR || join(homedir(), ".klynt");
}

function tokenizerPath(): string {
	const configured = process.env.DEEPSEEK_V41_TOKENIZER_PATH?.trim();
	if (configured) return configured;
	const userPath = join(
		klyntDir(),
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

type LoadedTokenizer =
	| {
			kind: "synthetic";
			raw: Buffer;
			charsPerToken: number;
			markers: SyntheticMarkers;
	  }
	| { kind: "bpe"; raw: Buffer; tokenizer: DeepSeekBpeTokenizer };

let cachedTokenizer:
	| { path: string; size: number; mtimeMs: number; loaded: LoadedTokenizer }
	| undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function loadTokenizer(): LoadedTokenizer {
	const path = tokenizerPath();
	let stats: { size: number; mtimeMs: number };
	try {
		const stat = statSync(path);
		stats = { size: stat.size, mtimeMs: stat.mtimeMs };
	} catch {
		throw new Error(
			`DeepSeek v4.1 tokenizer needs tokenizer data at ${path}. Copy DeepSeek's tokenizer.json export (or the bundled fixture) there, or choose Fixed estimate.`,
		);
	}
	if (
		cachedTokenizer &&
		cachedTokenizer.path === path &&
		cachedTokenizer.size === stats.size &&
		cachedTokenizer.mtimeMs === stats.mtimeMs
	) {
		return cachedTokenizer.loaded;
	}
	const raw = readFileSync(path);
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw.toString("utf8"));
	} catch {
		throw new Error(
			`DeepSeek v4.1 tokenizer data at ${path} is not valid JSON.`,
		);
	}
	const loaded = parseTokenizer(parsed, path, raw);
	cachedTokenizer = { path, size: stats.size, mtimeMs: stats.mtimeMs, loaded };
	return loaded;
}

function parseTokenizer(
	parsed: unknown,
	path: string,
	raw: Buffer,
): LoadedTokenizer {
	if (isRecord(parsed) && parsed.format === SYNTHETIC_FORMAT) {
		if (
			!Number.isSafeInteger(parsed.charsPerToken) ||
			(parsed.charsPerToken as number) < 1 ||
			!isRecord(parsed.markers)
		) {
			throw new Error(
				`DeepSeek v4.1 tokenizer data at ${path} has an unsupported tokenizer format.`,
			);
		}
		return {
			kind: "synthetic",
			raw,
			charsPerToken: parsed.charsPerToken as number,
			markers: parsed.markers as unknown as SyntheticMarkers,
		};
	}
	try {
		return { kind: "bpe", raw, tokenizer: createDeepSeekBpeTokenizer(parsed) };
	} catch (error) {
		throw new Error(
			`DeepSeek v4.1 tokenizer data at ${path} has an unsupported tokenizer format: ${errorMessage(error)}`,
		);
	}
}

function roleContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (content === undefined || content === null) return "";
	if (Array.isArray(content)) {
		return content.map((part) => roleContent(part)).join("\n");
	}
	if (isRecord(content)) {
		if (typeof content.text === "string") return content.text;
		if (typeof content.content === "string") return content.content;
		if (Array.isArray(content.content)) return roleContent(content.content);
	}
	return JSON.stringify(content);
}

function renderSyntheticTranscript(
	input: TranscriptInput,
	markers: SyntheticMarkers,
): string {
	const parts: string[] = [`<｜model｜>${input.model}`];
	if (input.system) {
		parts.push(`${markers.system}${input.system}${markers.end}`);
	}
	if (input.tools !== undefined && input.tools !== null) {
		parts.push(
			`${markers.tools_open}${JSON.stringify(input.tools)}${markers.tools_close}`,
		);
	}
	const messages = Array.isArray(input.messages) ? input.messages : [];
	for (const entry of messages) {
		if (!isRecord(entry)) continue;
		const role =
			entry.role === "assistant"
				? markers.assistant
				: entry.role === "tool"
					? markers.tool
					: markers.user;
		parts.push(
			`${role}${roleContent(entry.content)}${
				entry.tool_calls !== undefined ? JSON.stringify(entry.tool_calls) : ""
			}${markers.end}`,
		);
	}
	return parts.join("");
}

function countSyntheticText(text: string, charsPerToken: number): number {
	const special = text.match(/<[｜/][^>]*>/g)?.length ?? 0;
	const withoutSpecials = text.replace(/<[｜/][^>]*>/g, "");
	const regular = Math.max(
		withoutSpecials.length === 0 ? 0 : 1,
		Math.ceil(withoutSpecials.length / charsPerToken),
	);
	return Math.max(0, regular + special);
}

type DeepSeekBpeTokenizer = {
	/** Returns the token ids DeepSeek's tokenizer produces for `text`. */
	encode(text: string): number[];
};

const PAIR_SEPARATOR = "\u0000";
const WORD_CACHE_LIMIT = 8192;

// DeepSeek's tokenizer export was built for Rust's regex engine, where `\s` is
// the Unicode White_Space property. JavaScript's `\s` also matches U+FEFF and
// misses U+0085, so `\s`/`\S` are expanded to the exact Unicode White_Space
// set before compiling the exported Split patterns.
const UNICODE_WHITESPACE_BODY =
	"\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

function buildByteToUnicodeTable(): string[] {
	// GPT-2 style bytes-to-unicode map used by the ByteLevel pre-tokenizer.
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

function expandWhitespaceEscapes(pattern: string): string {
	let expanded = "";
	let index = 0;
	while (index < pattern.length) {
		const char = pattern.charAt(index);
		if (char === "\\" && index + 1 < pattern.length) {
			const next = pattern.charAt(index + 1);
			if (next === "s") {
				expanded += `[${UNICODE_WHITESPACE_BODY}]`;
				index += 2;
				continue;
			}
			if (next === "S") {
				expanded += `[^${UNICODE_WHITESPACE_BODY}]`;
				index += 2;
				continue;
			}
			expanded += char + next;
			index += 2;
			continue;
		}
		expanded += char;
		index += 1;
	}
	return expanded;
}

function compileSplitRegex(pattern: string): RegExp {
	try {
		return new RegExp(expandWhitespaceEscapes(pattern), "gu");
	} catch (error) {
		throw new Error(`unsupported Split regex: ${errorMessage(error)}`);
	}
}

function compilePreTokenizer(spec: unknown): {
	splits: RegExp[];
	byteLevel: boolean;
} {
	const splits: RegExp[] = [];
	let byteLevel = false;
	const visit = (node: unknown): void => {
		if (!isRecord(node)) throw new Error("unsupported pre_tokenizer");
		if (node.type === "Sequence") {
			if (!Array.isArray(node.pretokenizers)) {
				throw new Error("unsupported pre_tokenizer sequence");
			}
			for (const child of node.pretokenizers) visit(child);
			return;
		}
		if (node.type === "Split") {
			if (byteLevel) {
				throw new Error("ByteLevel must be the final pre_tokenizer step");
			}
			if (node.invert === true) {
				throw new Error("inverted Split pre_tokenizer is not supported");
			}
			if (node.behavior !== "Isolated") {
				throw new Error(`unsupported Split behavior ${String(node.behavior)}`);
			}
			const pattern = node.pattern;
			if (!isRecord(pattern) || typeof pattern.Regex !== "string") {
				throw new Error("unsupported Split pattern");
			}
			splits.push(compileSplitRegex(pattern.Regex));
			return;
		}
		if (node.type === "ByteLevel") {
			if (byteLevel) throw new Error("duplicate ByteLevel pre_tokenizer");
			if (node.use_regex === true) {
				throw new Error("ByteLevel use_regex=true is not supported");
			}
			if (node.add_prefix_space === true) {
				throw new Error("ByteLevel add_prefix_space=true is not supported");
			}
			byteLevel = true;
			return;
		}
		throw new Error(`unsupported pre_tokenizer type ${String(node.type)}`);
	};
	if (spec !== undefined && spec !== null) visit(spec);
	return { splits, byteLevel };
}

type AddedTokenMatcher = {
	ids: Map<string, number>;
	lengths: number[];
	firstChars: Set<string>;
};

function compileAddedTokens(value: unknown): AddedTokenMatcher {
	const ids = new Map<string, number>();
	if (value !== undefined && value !== null) {
		if (!Array.isArray(value)) throw new Error("invalid added_tokens");
		for (const entry of value) {
			if (
				!isRecord(entry) ||
				typeof entry.content !== "string" ||
				!Number.isSafeInteger(entry.id)
			) {
				throw new Error("invalid added token");
			}
			if (
				entry.lstrip === true ||
				entry.rstrip === true ||
				entry.single_word === true
			) {
				throw new Error(
					"added token lstrip/rstrip/single_word are not supported",
				);
			}
			if (entry.content.length === 0) continue;
			ids.set(entry.content, entry.id as number);
		}
	}
	const contents = [...ids.keys()];
	const lengths = [...new Set(contents.map((content) => content.length))].sort(
		(left, right) => right - left,
	);
	const firstChars = new Set(contents.map((content) => content.charAt(0)));
	return { ids, lengths, firstChars };
}

type TextSegment = { text: string; tokenId?: undefined } | { tokenId: number };

function splitAddedTokens(
	text: string,
	added: AddedTokenMatcher,
): TextSegment[] {
	if (added.ids.size === 0) return [{ text }];
	const segments: TextSegment[] = [];
	let start = 0;
	let index = 0;
	while (index < text.length) {
		if (added.firstChars.has(text.charAt(index))) {
			let matchedLength = 0;
			let matchedId: number | undefined;
			for (const length of added.lengths) {
				if (index + length > text.length) continue;
				const id = added.ids.get(text.slice(index, index + length));
				if (id !== undefined) {
					matchedLength = length;
					matchedId = id;
					break;
				}
			}
			if (matchedId !== undefined) {
				if (index > start) segments.push({ text: text.slice(start, index) });
				segments.push({ tokenId: matchedId });
				index += matchedLength;
				start = index;
				continue;
			}
		}
		index += 1;
	}
	if (start < text.length) segments.push({ text: text.slice(start) });
	return segments;
}

function splitIsolated(text: string, regex: RegExp): string[] {
	const pieces: string[] = [];
	regex.lastIndex = 0;
	let last = 0;
	let match = regex.exec(text);
	while (match !== null) {
		const matched = match[0];
		if (matched.length === 0) {
			regex.lastIndex += 1;
		} else {
			if (match.index > last) pieces.push(text.slice(last, match.index));
			pieces.push(matched);
			last = match.index + matched.length;
		}
		match = regex.exec(text);
	}
	if (last < text.length) pieces.push(text.slice(last));
	return pieces;
}
function toByteLevel(text: string, table: string[]): string {
	const bytes = Buffer.from(text, "utf8");
	let encoded = "";
	for (let index = 0; index < bytes.length; index++) {
		encoded += table[bytes[index]];
	}
	return encoded;
}

/**
 * Byte-pair encoding over one pre-tokenized word: repeatedly merge the
 * lowest-ranked merge pair (all of its occurrences, as DeepSeek's GPT-2 style
 * BPE does) until no merge applies, then map symbols to vocabulary ids.
 */
function bpeWord(
	word: string,
	vocab: Map<string, number>,
	ranks: Map<string, number>,
	cache: Map<string, number[]>,
): number[] {
	const cached = cache.get(word);
	if (cached) return cached;
	let symbols = Array.from(word);
	while (symbols.length > 1) {
		let bestRank = Number.POSITIVE_INFINITY;
		let bestIndex = -1;
		for (let index = 0; index < symbols.length - 1; index++) {
			const rank = ranks.get(
				symbols[index] + PAIR_SEPARATOR + symbols[index + 1],
			);
			if (rank !== undefined && rank < bestRank) {
				bestRank = rank;
				bestIndex = index;
			}
		}
		if (bestIndex === -1) break;
		const left = symbols[bestIndex];
		const right = symbols[bestIndex + 1];
		const merged: string[] = [];
		for (let index = 0; index < symbols.length; index++) {
			if (symbols[index] === left && symbols[index + 1] === right) {
				merged.push(left + right);
				index++;
			} else {
				merged.push(symbols[index]);
			}
		}
		symbols = merged;
	}
	const ids = symbols.map((symbol) => {
		const id = vocab.get(symbol);
		if (id === undefined) {
			throw new Error(`vocabulary is missing token ${JSON.stringify(symbol)}`);
		}
		return id;
	});
	if (cache.size >= WORD_CACHE_LIMIT) cache.clear();
	cache.set(word, ids);
	return ids;
}

/**
 * Build a tokenizer from a Hugging Face `tokenizers` BPE export such as
 * DeepSeek's `deepseek_v4_tokenizer/tokenizer.json`. Only the feature set that
 * export uses is accepted; anything else throws so counts never silently drift.
 */
export function createDeepSeekBpeTokenizer(
	parsed: unknown,
): DeepSeekBpeTokenizer {
	if (!isRecord(parsed)) {
		throw new Error("tokenizer definition must be a JSON object");
	}
	const normalizer = parsed.normalizer;
	if (normalizer !== undefined && normalizer !== null) {
		const emptySequence =
			isRecord(normalizer) &&
			normalizer.type === "Sequence" &&
			Array.isArray(normalizer.normalizers) &&
			normalizer.normalizers.length === 0;
		if (!emptySequence) throw new Error("normalizer is not supported");
	}
	const model = parsed.model;
	if (!isRecord(model)) throw new Error("missing BPE model");
	if (model.type !== "BPE") {
		throw new Error(`unsupported model type ${String(model.type)}`);
	}
	if (model.dropout !== undefined && model.dropout !== null) {
		throw new Error("BPE dropout is not supported");
	}
	if (model.unk_token !== undefined && model.unk_token !== null) {
		throw new Error("BPE unk_token is not supported");
	}
	if (
		model.continuing_subword_prefix !== undefined &&
		model.continuing_subword_prefix !== null
	) {
		throw new Error("BPE continuing_subword_prefix is not supported");
	}
	if (
		model.end_of_word_suffix !== undefined &&
		model.end_of_word_suffix !== null
	) {
		throw new Error("BPE end_of_word_suffix is not supported");
	}
	if (model.fuse_unk === true) throw new Error("BPE fuse_unk is not supported");
	if (model.byte_fallback === true) {
		throw new Error("BPE byte_fallback is not supported");
	}
	if (!isRecord(model.vocab)) throw new Error("missing BPE vocabulary");
	const vocab = new Map<string, number>();
	for (const [token, id] of Object.entries(model.vocab)) {
		if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) {
			throw new Error(`invalid vocabulary id for ${JSON.stringify(token)}`);
		}
		vocab.set(token, id);
	}
	if (vocab.size === 0) throw new Error("empty BPE vocabulary");
	if (!Array.isArray(model.merges)) throw new Error("missing BPE merges");
	const ranks = new Map<string, number>();
	for (let index = 0; index < model.merges.length; index++) {
		const entry: unknown = model.merges[index];
		let left: string;
		let right: string;
		if (typeof entry === "string") {
			const spaceIndex = entry.indexOf(" ");
			if (spaceIndex <= 0 || spaceIndex === entry.length - 1) {
				throw new Error(`invalid merge entry at index ${index}`);
			}
			left = entry.slice(0, spaceIndex);
			right = entry.slice(spaceIndex + 1);
		} else if (
			Array.isArray(entry) &&
			entry.length === 2 &&
			typeof entry[0] === "string" &&
			typeof entry[1] === "string"
		) {
			left = entry[0];
			right = entry[1];
		} else {
			throw new Error(`invalid merge entry at index ${index}`);
		}
		ranks.set(left + PAIR_SEPARATOR + right, index);
	}
	const addedTokens = compileAddedTokens(parsed.added_tokens);
	const { splits, byteLevel } = compilePreTokenizer(parsed.pre_tokenizer);
	const byteTable = byteLevel ? buildByteToUnicodeTable() : undefined;
	const wordCache = new Map<string, number[]>();

	const encode = (text: string): number[] => {
		const ids: number[] = [];
		if (text.length === 0) return ids;
		for (const segment of splitAddedTokens(text, addedTokens)) {
			if (segment.tokenId !== undefined) {
				ids.push(segment.tokenId);
				continue;
			}
			let pieces = [segment.text];
			for (const regex of splits) {
				const next: string[] = [];
				for (const piece of pieces) next.push(...splitIsolated(piece, regex));
				pieces = next;
			}
			for (const piece of pieces) {
				if (piece.length === 0) continue;
				const word = byteTable ? toByteLevel(piece, byteTable) : piece;
				ids.push(...bpeWord(word, vocab, ranks, wordCache));
			}
		}
		return ids;
	};
	return { encode };
}

type DeepSeekToolCall = { type: string; name: string; arguments: string };

type DeepSeekTranscriptEntry =
	| { role: "user"; content: string }
	| { role: "assistant"; content: string; toolCalls: DeepSeekToolCall[] }
	| { role: "tool"; content: string };

function toDeepSeekEntries(message: unknown): DeepSeekTranscriptEntry[] {
	if (!isRecord(message)) return [];
	const role = typeof message.role === "string" ? message.role : "user";
	const content = message.content;
	const blocks: unknown[] =
		typeof content === "string"
			? [content]
			: Array.isArray(content)
				? content
				: [];
	if (role === "assistant") {
		const textParts: string[] = [];
		const toolCalls: DeepSeekToolCall[] = [];
		for (const block of blocks) {
			if (typeof block === "string") {
				textParts.push(block);
				continue;
			}
			if (!isRecord(block)) continue;
			if (block.type === "text" && typeof block.text === "string") {
				textParts.push(block.text);
			} else if (
				block.type === "thinking" &&
				typeof block.thinking === "string"
			) {
				textParts.push(
					`${DEEPSEEK_V41_TEMPLATE.thinkOpen}${block.thinking}${DEEPSEEK_V41_TEMPLATE.thinkClose}`,
				);
			} else if (block.type === "tool_use") {
				toolCalls.push({
					type: "function",
					name: typeof block.name === "string" ? block.name : "",
					arguments: JSON.stringify(block.input ?? {}),
				});
			}
		}
		return [{ role: "assistant", content: textParts.join("\n"), toolCalls }];
	}
	const entries: DeepSeekTranscriptEntry[] = [];
	let pendingText: string[] = [];
	const flushText = () => {
		if (pendingText.length === 0) return;
		entries.push({ role: "user", content: pendingText.join("\n") });
		pendingText = [];
	};
	for (const block of blocks) {
		if (typeof block === "string") {
			pendingText.push(block);
			continue;
		}
		if (!isRecord(block)) continue;
		if (block.type === "tool_result") {
			flushText();
			entries.push({ role: "tool", content: roleContent(block.content) });
			continue;
		}
		if (block.type === "text" && typeof block.text === "string") {
			pendingText.push(block.text);
			continue;
		}
		if (block.type === "thinking" && typeof block.thinking === "string") {
			pendingText.push(
				`${DEEPSEEK_V41_TEMPLATE.thinkOpen}${block.thinking}${DEEPSEEK_V41_TEMPLATE.thinkClose}`,
			);
		}
	}
	flushText();
	if (role === "tool" && entries.length === 0) {
		entries.push({ role: "tool", content: roleContent(message.content) });
	}
	return entries;
}

function renderToolCalls(calls: DeepSeekToolCall[]): string {
	const template = DEEPSEEK_V41_TEMPLATE;
	let rendered = template.toolCallsBegin;
	for (let index = 0; index < calls.length; index++) {
		const call = calls[index];
		if (index > 0) rendered += "\n";
		rendered += `${template.toolCallBegin}${call.type}${template.toolSep}${call.name}\n${CODE_FENCE}json\n${call.arguments}\n${CODE_FENCE}${template.toolCallEnd}`;
	}
	return rendered + template.toolCallsEnd;
}

/**
 * Render the request with DeepSeek's v4.1 chat template: BOS, the system
 * prompt, the tool schemas (which the API folds into the leading prompt), the
 * conversation turns, and the assistant generation prompt.
 */
export function renderDeepSeekTranscript(input: {
	messages: unknown;
	system?: string;
	tools?: unknown;
}): string {
	const template = DEEPSEEK_V41_TEMPLATE;
	const parts: string[] = [template.bos];
	if (typeof input.system === "string" && input.system.length > 0) {
		parts.push(input.system);
	}
	if (Array.isArray(input.tools) && input.tools.length > 0) {
		parts.push(JSON.stringify(input.tools));
	}
	const messages = Array.isArray(input.messages) ? input.messages : [];
	let toolOutputsOpen = false;
	// The v4.1 template sets `is_output_first` once and never resets it: only
	// the conversation's first tool output opens the tool-outputs group.
	let outputsOpened = false;
	for (const message of messages) {
		for (const entry of toDeepSeekEntries(message)) {
			if (entry.role === "user") {
				parts.push(`${template.user}${entry.content}`);
				toolOutputsOpen = false;
				continue;
			}
			if (entry.role === "tool") {
				if (!outputsOpened) {
					parts.push(
						`${template.toolOutputsBegin}${template.toolOutputBegin}${entry.content}${template.toolOutputEnd}`,
					);
					outputsOpened = true;
				} else {
					parts.push(
						`\n${template.toolOutputBegin}${entry.content}${template.toolOutputEnd}`,
					);
				}
				toolOutputsOpen = true;
				continue;
			}
			const hasToolCalls = entry.toolCalls.length > 0;
			if (toolOutputsOpen) {
				parts.push(
					`${template.toolOutputsEnd}${entry.content}${template.endOfSentence}`,
				);
				toolOutputsOpen = false;
				if (hasToolCalls) {
					parts.push(
						`${template.assistant}${renderToolCalls(entry.toolCalls)}${template.endOfSentence}`,
					);
				}
				continue;
			}
			parts.push(`${template.assistant}${entry.content}`);
			if (hasToolCalls) parts.push(renderToolCalls(entry.toolCalls));
			parts.push(template.endOfSentence);
		}
	}
	if (toolOutputsOpen) parts.push(template.toolOutputsEnd);
	parts.push(template.assistant);
	return parts.join("");
}

const plugin = {
	name: "DeepSeek v4.1 Tokenizer",
	description:
		"Token counting plugin for DeepSeek v4.1 models using DeepSeek's tokenizer export (or the bundled synthetic fixture).",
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
				const loaded = loadTokenizer();
				const transcriptInput: TranscriptInput = {
					model: String(input.model ?? ""),
					messages: input.messages,
					system: typeof input.system === "string" ? input.system : undefined,
					tools: input.tools,
				};
				const inputTokens =
					loaded.kind === "synthetic"
						? countSyntheticText(
								renderSyntheticTranscript(transcriptInput, loaded.markers),
								loaded.charsPerToken,
							)
						: loaded.tokenizer.encode(renderDeepSeekTranscript(transcriptInput))
								.length;
				return {
					inputTokens,
					exact: true,
					fingerprint: `deepseek-v41@${createHash("sha256")
						.update(loaded.raw)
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
