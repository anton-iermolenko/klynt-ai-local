import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Shared fixtures for the DeepSeek v4.1 token counting plugin tests (not a
// test file itself).

export const DEEPSEEK_TEMPLATE_TOKENS = [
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
export function writeDeepSeekTokenizerExport(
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
