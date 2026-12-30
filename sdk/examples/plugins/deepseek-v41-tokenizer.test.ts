import { describe, expect, it } from "vitest";
import {
	createDeepSeekBpeTokenizer,
	renderDeepSeekTranscript,
} from "./deepseek-v41-tokenizer";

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

describe("DeepSeek v4.1 tokenizer plugin", () => {
	it("applies Hugging Face BPE merges, ByteLevel encoding and added tokens", () => {
		const table = byteLevelTable();
		const vocab: Record<string, number> = {};
		for (let byte = 0; byte < 256; byte++) vocab[table[byte]] = byte;
		const space = table[0x20];
		vocab[`${space}t`] = 256;
		vocab["12"] = 257;
		const byteId = (char: string) => vocab[table[char.charCodeAt(0)]];
		const tokenizer = createDeepSeekBpeTokenizer({
			normalizer: { type: "Sequence", normalizers: [] },
			added_tokens: [
				{
					id: 300,
					content: "<｜User｜>",
					single_word: false,
					lstrip: false,
					rstrip: false,
					normalized: false,
					special: true,
				},
			],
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
						type: "ByteLevel",
						add_prefix_space: false,
						trim_offsets: true,
						use_regex: false,
					},
				],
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
				merges: [`${space} t`, "1 2"],
			},
		});
		expect(tokenizer.encode("<｜User｜>hi")).toEqual([
			300,
			byteId("h"),
			byteId("i"),
		]);
		// " there" merges to "Ġt" + h + e + r + e.
		expect(tokenizer.encode("hi there")).toEqual([
			byteId("h"),
			byteId("i"),
			256,
			byteId("h"),
			byteId("e"),
			byteId("r"),
			byteId("e"),
		]);
		// The Split pre-tokenizer cuts digits into groups of three, then "1 2"
		// merges inside the group.
		expect(tokenizer.encode("1234")).toEqual([257, byteId("3"), byteId("4")]);
	});

	it("renders DeepSeek v4.1 tool-call and tool-output turns", () => {
		const transcript = renderDeepSeekTranscript({
			system: "sys",
			messages: [
				{ role: "user", content: "weather?" },
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "call-1",
							name: "get_weather",
							input: { city: "Hangzhou" },
						},
					],
				},
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "call-1",
							name: "get_weather",
							content: "sunny",
						},
					],
				},
			],
		});
		expect(transcript).toBe(
			[
				"<｜begin▁of▁sentence｜>",
				"sys",
				"<｜User｜>weather?",
				'<｜Assistant｜><｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>get_weather\n```json\n{"city":"Hangzhou"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜><｜end▁of▁sentence｜>',
				"<｜tool▁outputs▁begin｜><｜tool▁output▁begin｜>sunny<｜tool▁output▁end｜><｜tool▁outputs▁end｜>",
				"<｜Assistant｜>",
			].join(""),
		);
	});
});
