import type {
	Message,
	MessageWithMetadata,
	ToolResultContent,
} from "@cline/shared";
import { describe, expect, it } from "vitest";
import {
	collectFileActivity,
	extractFileAccess,
} from "../../extensions/context/compaction-shared";
import { FILE_ACTIVITY_URI } from "../../extensions/context/summary-format";
import { createFileReadExecutor } from "../../extensions/tools/executors/file-read";
import {
	createSessionCompactionState,
	deriveSessionCompactionState,
	projectSessionCompactionState,
} from "../models/session-compaction";
import {
	attachContextMemory,
	collectContextMemory,
	collectHumanInputs,
	EVIDENCE_HISTORY_URI,
	formatFileInventory,
	formatUserHistory,
	MAX_CONTINUITY_BYTES,
	USER_HISTORY_URI,
	withContextRecovery,
} from "./context-recovery";
import { MessageBuilder } from "./message-builder";

const human = (id: string, text: string, ts = 1): MessageWithMetadata => ({
	id,
	ts,
	role: "user",
	content: [
		{ type: "text", text: '<user_input mode="act">' + text + "</user_input>" },
	],
});
const summary = (): MessageWithMetadata => ({
	id: "summary",
	role: "user",
	content: [
		{ type: "text", text: "Context summary: finish the immediate work." },
	],
	metadata: {
		kind: "compaction_summary",
		displayRole: "system",
		userRunSpan: 2,
	},
});
const summaryWrapped = (): MessageWithMetadata => ({
	id: "summary",
	role: "user",
	content: `<contextSummary formatVersion="2" order="oldestFirst">\nContext summary: finish the immediate work.\n</contextSummary>`,
	metadata: {
		kind: "compaction_summary",
		displayRole: "system",
		userRunSpan: 2,
	},
});
function read(
	id: string,
	path: string,
	text: string,
	range?: [number, number],
	ts?: number,
): MessageWithMetadata[] {
	return [
		{
			role: "assistant",
			ts,
			content: [
				{
					type: "tool_use",
					id,
					name: "read_files",
					input: {
						files: [
							{
								path,
								...(range ? { start_line: range[0], end_line: range[1] } : {}),
							},
						],
					},
				},
			],
		},
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: id,
					name: "read_files",
					content: [
						{
							query: path + (range ? ":" + range[0] + "-" + range[1] : ""),
							result: text,
							success: true,
						},
					] as unknown as ToolResultContent["content"],
				},
			],
		},
	];
}
const serializedResult = (messages: Message[], id: string) =>
	JSON.stringify(
		messages
			.flatMap((m) => (typeof m.content === "string" ? [] : m.content))
			.find((b) => b.type === "tool_result" && b.tool_use_id === id),
	);
const noteText = (messages: Message[]) =>
	messages
		.map((m) =>
			typeof m.content === "string"
				? m.content
				: m.content
						.filter((b) => b.type === "text")
						.map((b) => b.text)
						.join("\n"),
		)
		.find((v) => v.includes("<contextContinuity>")) ?? "";
const summaryText = (m: MessageWithMetadata) =>
	typeof m.content === "string"
		? m.content
		: m.content
				.filter((b) => b.type === "text")
				.map((b) => (b as { text: string }).text)
				.join("\n");

describe("fresh evidence recovery", () => {
	it("does not invent an original length for legacy inputs already shortened in storage", () => {
		const state = attachContextMemory(
			[summary()],
			[human("u", "x".repeat(5000))],
		);
		const memory = state[0].metadata!.contextMemory as {
			inputs: { originalChars?: number }[];
		};
		delete memory.inputs[0].originalChars;
		const output = new MessageBuilder().buildForApi(state);
		expect(noteText(output)).toContain(
			"[truncated; original length unavailable]",
		);
		expect(noteText(output)).not.toContain("[truncated from");
	});
	it("labels sliced requests with their original character count and leaves short requests complete", () => {
		const long = "x".repeat(1881);
		const output = new MessageBuilder().buildForApi(
			attachContextMemory([summary()], [human("u", long)]),
		);
		expect(noteText(output)).toContain("[truncated from 1881 characters]");
		expect(noteText(output)).toContain("x".repeat(700));
		const short = new MessageBuilder().buildForApi(
			attachContextMemory([summary()], [human("u", "Keep the design.")]),
		);
		expect(noteText(short)).toContain("Keep the design.");
		expect(noteText(short)).not.toContain("[truncated from");
	});
	it("retains original length through memory truncation, restart and a constrained UTF-8 notice budget", () => {
		const canonical = [human("u", "😀".repeat(5000))];
		const state = JSON.parse(
			JSON.stringify(attachContextMemory([summary()], canonical)),
		);
		const output = new MessageBuilder().buildForApi(state);
		expect(noteText(output)).toContain("[truncated from 5000 characters]");
		expect(
			Buffer.byteLength(
				noteText(output).split("</contextContinuity>")[0] +
					"</contextContinuity>",
			),
		).toBeLessThanOrEqual(MAX_CONTINUITY_BYTES);
		expect(noteText(output)).not.toContain("\uFFFD");
	});
	it("retrieves the full inventory on demand beyond the bounded source index", async () => {
		const canonical = [
			...Array.from({ length: 30 }, (_, i) =>
				read("r" + i, "/input-" + i + ".md", "Reviewed input", undefined, i),
			).flat(),
			summary(),
		];
		const inventory = formatFileInventory(canonical);
		expect(inventory).toContain("/input-0.md");
		expect(inventory).toContain("/input-29.md");
		expect(inventory).toContain('lastOp="read"');
		const output = new MessageBuilder().buildForApi(
			attachContextMemory([summary()], canonical),
		);
		expect(noteText(output)).toContain(FILE_ACTIVITY_URI);
		expect(noteText(output)).not.toContain("/input-0.md");
		const result = await createFileReadExecutor()(
			{ path: FILE_ACTIVITY_URI, start_line: 1, end_line: 8 },
			{
				agentId: "a",
				iteration: 1,
				metadata: { readCanonicalHistory: () => canonical },
			},
		);
		expect(String(result)).toContain("<fileInventory>");
		// Newest first: the leading page starts with the most recent reads.
		expect(String(result)).toContain("/input-29.md");
		expect(String(result)).not.toContain("/input-0.md");
	});
	it("tastes the newest compacted file activity after the history", () => {
		const canonical = [
			...read("r1", "/old/a.ts", "a", undefined, 1000),
			...read("r2", "/old/b.ts", "b", undefined, 2000),
			...read("r3", "/old/c.ts", "c", undefined, 3000),
			...read("r4", "/old/d.ts", "d", undefined, 4000),
			...read("r5", "/old/e.ts", "e", undefined, 5000),
			...read("r6", "/old/f.ts", "f", undefined, 6000),
			summary(),
			...read("r7", "/live/g.ts", "g", undefined, 7000),
		];
		const once = withContextRecovery(
			attachContextMemory([summaryWrapped()], canonical),
			canonical,
		);
		const text = (m: MessageWithMetadata) =>
			typeof m.content === "string"
				? m.content
				: m.content
						.filter((b) => b.type === "text")
						.map((b) => (b as { text: string }).text)
						.join("\n");
		const first = text(once[0]);
		expect(first).toContain("<fileActivity>");
		expect(first).toContain("/old/f.ts");
		expect(first).not.toContain("/old/a.ts");
		expect(first).not.toContain("/live/g.ts");
		expect(first.indexOf("Context summary:")).toBeLessThan(
			first.indexOf("<fileActivity>"),
		);
		// The tasting lives inside the compacted-history wrapper, after the history.
		expect(first.indexOf("</fileActivity>")).toBeLessThan(
			first.lastIndexOf("</contextSummary>"),
		);
		const twice = withContextRecovery(once, canonical);
		expect(text(twice[0]).match(/<fileActivity>/g)).toHaveLength(1);
	});

	it("tastes the persisted ledger when canonical history carries no marker", () => {
		// Live-session shape: the window summary carries the ledger persisted at
		// compaction time; the canonical store is the marker-less full
		// transcript, so nothing in it is scannable as a compacted prefix.
		const ledger = Array.from({ length: 7 }, (_, i) => ({
			path: "/old/" + i + ".ts",
			ts: (i + 1) * 100,
			lastOp: i === 6 ? "edit" : "read",
			ops: i === 6 ? (["read", "edit"] as string[]) : ["read"],
		}));
		const windowSummary: MessageWithMetadata = {
			...summaryWrapped(),
			metadata: {
				...summaryWrapped().metadata,
				details: { fileActivity: ledger },
			},
		};
		const canonical = [
			human("u1", "Original request", 1),
			...read("r1", "/old/6.ts", "x", undefined, 700),
			human("u2", "Later", 800),
		];
		const once = withContextRecovery([windowSummary], canonical);
		const first = summaryText(once[0]);
		expect(first).toContain("<fileActivity>");
		// Top five of the persisted ledger, newest first.
		expect(first).toContain("/old/6.ts");
		expect(first).toContain("/old/2.ts");
		expect(first).not.toContain("/old/1.ts");
		expect(first).not.toContain("/old/0.ts");
		expect(first.indexOf("</fileActivity>")).toBeLessThan(
			first.lastIndexOf("</contextSummary>"),
		);
		const twice = withContextRecovery(once, canonical);
		expect(summaryText(twice[0]).match(/<fileActivity>/g)).toHaveLength(1);
	});

	it("serves the ledger from the in-band summary after restart", () => {
		const ledger = Array.from({ length: 6 }, (_, i) => ({
			path: "/old/" + i + ".ts",
			ts: (i + 1) * 100,
			lastOp: "read",
			ops: ["read"],
		}));
		const resumedSummary: MessageWithMetadata = {
			...summaryWrapped(),
			metadata: {
				...summaryWrapped().metadata,
				details: { fileActivity: ledger },
			},
		};
		// Resumed shape: the projected window leads with the summary, so the
		// marker is in-band and the ledger is harvested from the scan scope.
		const canonical = [resumedSummary, human("u", "Later", 900)];
		const once = withContextRecovery(canonical, canonical);
		expect(summaryText(once[0])).toContain("<fileActivity>");
		expect(summaryText(once[0])).toContain("/old/5.ts");
		const inventory = formatFileInventory(canonical);
		expect(inventory).toContain("/old/0.ts");
		expect(inventory).toContain('lastAccess="1970-01-01T00:00:00.100Z"');
	});

	it("serves the full persisted ledger for file-activity.txt without the marker", async () => {
		const persisted = Array.from({ length: 120 }, (_, i) => ({
			path: "/old/f" + String(i).padStart(3, "0") + ".ts",
			ts: i + 1,
			lastOp: "read",
			ops: ["read"],
		}));
		const canonical = [human("u", "x", 1)];
		const inventory = formatFileInventory(canonical, persisted);
		// Newest first, bounded by the ledger cap; the oldest entries drop off.
		expect(inventory.indexOf("/old/f119.ts")).toBeLessThan(
			inventory.indexOf("/old/f118.ts"),
		);
		expect(inventory).toContain("/old/f020.ts");
		expect(inventory).not.toContain("/old/f019.ts");
		const result = await createFileReadExecutor()(
			{ path: FILE_ACTIVITY_URI, start_line: 1, end_line: 3 },
			{
				agentId: "a",
				iteration: 1,
				metadata: {
					readCanonicalHistory: () => canonical,
					readCompactedFileActivity: () => persisted,
				},
			},
		);
		expect(String(result)).toContain("<fileInventory>");
		expect(String(result)).toContain("/old/f119.ts");
	});

	it("keeps legacy ts-less ledger paths out of the tasting tail", () => {
		const legacy: MessageWithMetadata = {
			...summaryWrapped(),
			metadata: {
				...summaryWrapped().metadata,
				details: {
					readFiles: ["/legacy/a.ts"],
					modifiedFiles: ["/legacy/b.ts"],
				},
			},
		};
		const once = withContextRecovery([legacy]);
		expect(summaryText(once[0])).not.toContain("<fileActivity>");
		const inventory = formatFileInventory([legacy]);
		expect(inventory).toContain("/legacy/a.ts");
		expect(inventory).toContain("/legacy/b.ts");
		expect(inventory).not.toContain("lastAccess=");
	});

	it("carries the persisted ledger forward across compaction generations", () => {
		const first: MessageWithMetadata = {
			...summary(),
			metadata: {
				...summary().metadata,
				details: {
					fileActivity: [
						{ path: "/old/a.ts", ts: 1000, lastOp: "read", ops: ["read"] },
						{
							path: "/old/b.ts",
							ts: 2000,
							lastOp: "edit",
							ops: ["read", "edit"],
						},
					],
				},
			},
		};
		const second = collectFileActivity([
			first,
			...read("r1", "/old/c.ts", "c", undefined, 3000),
			...read("r2", "/old/a.ts", "a again", undefined, 4000),
		]);
		expect(second.map((record) => record.path)).toEqual([
			"/old/a.ts",
			"/old/c.ts",
			"/old/b.ts",
		]);
		expect(second[0]).toMatchObject({ ts: 4000, lastOp: "read" });
		expect(second[1]).toMatchObject({ ts: 3000, lastOp: "read" });
		expect(second[2]).toMatchObject({
			ts: 2000,
			lastOp: "edit",
			ops: ["read", "edit"],
		});
	});

	it("records per-file access time and operation kinds", () => {
		const access = extractFileAccess([
			{
				role: "assistant",
				ts: 1000,
				content: [
					{
						type: "tool_use",
						id: "r1",
						name: "read_files",
						input: { files: [{ path: "/repo/a.ts" }] },
					},
				],
			},
			{
				role: "assistant",
				ts: 2000,
				content: [
					{
						type: "tool_use",
						id: "e1",
						name: "editor",
						input: { path: "/repo/b.ts" },
					},
				],
			},
			{
				role: "assistant",
				ts: 3000,
				content: [
					{
						type: "tool_use",
						id: "c1",
						name: "create_from_draft",
						input: { path: "/repo/a.ts" },
					},
				],
			},
		] as MessageWithMetadata[]);
		expect(access).toEqual([
			{
				path: "/repo/a.ts",
				ts: 3000,
				lastOp: "create",
				ops: ["create", "read"],
			},
			{ path: "/repo/b.ts", ts: 2000, lastOp: "edit", ops: ["edit"] },
		]);
	});

	it.each([
		0, 65536,
	])("keeps a newer ranged read after an older whole read at threshold %s", (threshold) => {
		const messages: Message[] = [human("u", "Read the API")];
		for (let i = 0; i < 10; i++)
			messages.push(...read("old" + i, "/f" + i, "x".repeat(7000)));
		messages.push(...read("full", "/API.md", "old complete reference"));
		for (let i = 0; i < 10; i++)
			messages.push(...read("new" + i, "/f" + i, "y".repeat(7000)));
		messages.push(...read("range", "/API.md", "GET /correct", [85, 93]));
		const builder = new MessageBuilder({ minOutdatedRewriteBytes: threshold });
		expect(serializedResult(builder.buildForApi(messages), "range")).toContain(
			"GET /correct",
		);
		expect(
			serializedResult(
				builder.buildPreviewForApi(JSON.parse(JSON.stringify(messages))),
				"range",
			),
		).toContain("GET /correct");
	});
	it("does not substitute a truncated whole read for a retained middle section", () => {
		const messages = [
			...read("middle", "/API.md", "IMPORTANT CONTRACT", [500, 505]),
			...read(
				"later-full",
				"/API.md",
				"h".repeat(10000) + "IMPORTANT CONTRACT" + "t".repeat(10000),
			),
		];
		const result = new MessageBuilder({
			minOutdatedRewriteBytes: 0,
		}).buildForApi(messages);
		expect(serializedResult(result, "middle")).toContain("IMPORTANT CONTRACT");
		expect(serializedResult(result, "later-full")).not.toContain(
			"IMPORTANT CONTRACT",
		);
	});
	it("still removes a superseded excerpt when a newer complete whole read covers it", () => {
		const result = new MessageBuilder({
			minOutdatedRewriteBytes: 0,
		}).buildForApi([
			...read("range", "/API.md", "old contract", [5, 8]),
			...read("full", "/API.md", "new complete contract"),
		]);
		expect(serializedResult(result, "range")).toContain("outdated");
		expect(serializedResult(result, "full")).toContain("new complete contract");
	});
	it("keeps the older section when the total budget trims the newer replacement", () => {
		const result = new MessageBuilder({
			minOutdatedRewriteBytes: 0,
			maxTotalTextBytes: 1100,
			maxToolResultChars: 20000,
		}).buildForApi([
			...read("range", "/API.md", "OLD NECESSARY SECTION", [500, 501]),
			...read("full", "/API.md", "x".repeat(10000)),
		]);
		expect(serializedResult(result, "range")).toContain(
			"OLD NECESSARY SECTION",
		);
	});
});

describe("recovery notice budget pressure", () => {
	it("keeps the only excerpt when reserving notice space trims its newer replacement", () => {
		const reads = [
			...read("range", "/API.md", "OLD NECESSARY SECTION", [500, 501]),
			...read("full", "/API.md", "x".repeat(1000)),
		];
		const canonical = [human("goal", "Check the contract"), ...reads];
		const output = new MessageBuilder({
			getCanonicalMessages: () => canonical,
			minOutdatedRewriteBytes: 0,
			maxTotalTextBytes: 1200,
		}).buildForApi([summary(), ...reads]);
		expect(serializedResult(output, "range")).toContain(
			"OLD NECESSARY SECTION",
		);
		expect(serializedResult(output, "full")).toContain("truncated");
	});
	it("recovers long multilingual human inputs with exact whitespace", () => {
		const text =
			"first  line\n\n" +
			'日本語 😀 \\ and quotes: " '.repeat(300) +
			"\nfinal  ";
		const formatted = formatUserHistory([human("u", text)]);
		const chunks = formatted
			.split("\n")
			.filter((line) => line.startsWith('"'))
			.map((line) => JSON.parse(line));
		expect(chunks.join("")).toEqual(text);
		expect(formatted.split("\n").every((line) => line.length < 1000)).toBe(
			true,
		);
		const memory = collectContextMemory([
			human("u", text),
			human("later", "LATEST CORRECTION"),
		]);
		expect(memory.inputs.some((v) => v.id === "u")).toBe(true);
		expect(memory.inputs.some((v) => v.text === "LATEST CORRECTION")).toBe(
			true,
		);
		expect(memory.omittedInputs).toBe(true);
	});
});

describe("compaction awareness and provenance", () => {
	it("upgrades a legacy saved projection on reopen without rewriting canonical history", () => {
		const canonical = [human("u", "Finish the design review.")];
		const legacy = {
			...summary(),
			metadata: {
				...summary().metadata,
				summary:
					"### Next chronological history section (rounds 1–4)\n\n<!-- compaction-merge-level: 3 -->\n\n- Review pending.\n\nAnd these are all the notes from rounds 1–4.\n\n## Files\nRead:\n- /design/spec.md\nModified:\n- /design/review.md",
			},
		};
		const state = createSessionCompactionState({
			sourceMessages: canonical,
			compactedMessages: [legacy],
		});
		// Simulate a checkpoint written before format v2 existed.
		state.messages = [legacy];
		const original = JSON.stringify({ canonical, state });
		const restored = projectSessionCompactionState(
			JSON.parse(JSON.stringify(state)),
			canonical,
		)!;
		expect(JSON.stringify(restored[0].content)).toContain("contextSummary");
		expect(String(restored[0].metadata!.summary)).toContain('mergeLevel="3"');
		expect(formatFileInventory(restored)).toContain("/design/review.md");
		expect(JSON.stringify(restored[0].content)).not.toContain(
			"/design/spec.md",
		);
		expect(JSON.stringify({ canonical, state })).toBe(original);
		expect(
			projectSessionCompactionState(
				{ ...state, messages: restored },
				canonical,
			),
		).toEqual(restored);
	});
	it("retains original requirements and later corrections without inventing a summarization request", () => {
		const canonical = [
			human("first", "Append events; preserve the log."),
			summary(),
			human("correction", "Use kv_store instead of input_text."),
		];
		const memory = collectContextMemory(canonical);
		expect(memory.inputs.map((v) => v.id)).toEqual(["first", "correction"]);
		const result = new MessageBuilder({
			getCanonicalMessages: () => canonical,
		}).buildForApi([
			...attachContextMemory([summary()], canonical),
			canonical[2],
		]);
		const text = noteText(result);
		expect(text).toContain("SAME conversation");
		expect(text).toContain("not a new user request");
		expect(text).toContain("Append events; preserve the log.");
		expect(text).toContain("Use kv_store instead");
		expect(text).toContain(USER_HISTORY_URI);
		expect(
			result.filter(
				(m) =>
					(m as MessageWithMetadata).metadata?.kind === "context_recovery_note",
			),
		).toHaveLength(0);
	});

	it.each([
		true,
		false,
	])("preserves the compacted request prefix across new user messages (snapshot=%s)", (withSnapshot) => {
		let canonical = [human("original", "Keep the original requirement")];
		const stored = withSnapshot
			? attachContextMemory([summary()], canonical)
			: [summary()];
		const original = JSON.stringify(stored);
		const builder = new MessageBuilder({
			getCanonicalMessages: () => canonical,
		});
		const before = builder.buildForApi(stored);
		canonical = [...canonical, human("followup", "LATEST FOLLOW-UP")];
		const after = builder.buildForApi([...stored, canonical.at(-1)!]);
		expect(after.slice(0, before.length)).toEqual(before);
		expect(after.at(-1)).toMatchObject({
			id: "followup",
			role: "user",
			content: [{ type: "text", text: "LATEST FOLLOW-UP" }],
		});
		expect(noteText(after)).not.toContain("LATEST FOLLOW-UP");
		canonical = [...canonical, human("second", "SECOND FOLLOW-UP")];
		const working = [...stored, ...canonical.slice(1)];
		const next = builder.buildForApi(working);
		expect(next.slice(0, after.length)).toEqual(after);
		expect(builder.buildPreviewForApi(working)).toEqual(next);
		const restarted = new MessageBuilder({
			getCanonicalMessages: () => canonical,
		});
		expect(restarted.buildForApi(JSON.parse(JSON.stringify(working)))).toEqual(
			next,
		);
		expect(JSON.stringify(stored)).toEqual(original);
		if (withSnapshot)
			expect(noteText(next)).toContain("Keep the original requirement");
	});
	it("changes the continuity snapshot only when a new compaction captures later corrections", () => {
		const original = [human("original", "Initial requirement")];
		const first = attachContextMemory([summary()], original);
		const canonical = [...original, human("correction", "NEW CORRECTION")];
		const builder = new MessageBuilder({
			getCanonicalMessages: () => canonical,
		});
		expect(noteText(builder.buildForApi(first))).not.toContain(
			"NEW CORRECTION",
		);
		const second = attachContextMemory([summary()], canonical);
		expect(noteText(builder.buildForApi(second))).toContain("NEW CORRECTION");
	});
	it("reconstructs legacy memory from only the compacted source boundary", () => {
		const canonical = [human("original", "Original preserved instruction")];
		const state = createSessionCompactionState({
			sourceMessages: canonical,
			compactedMessages: [summary()],
		});
		delete state.messages[0].metadata!.contextMemory;
		const original = JSON.stringify(state);
		const before = new MessageBuilder().buildForApi(
			projectSessionCompactionState(state, canonical)!,
		);
		const next = [...canonical, human("later", "LATER INSTRUCTION")];
		const after = new MessageBuilder().buildForApi(
			projectSessionCompactionState(state, next)!,
		);
		expect(after.slice(0, before.length)).toEqual(before);
		expect(noteText(after)).toContain("Original preserved instruction");
		expect(noteText(after)).not.toContain("LATER INSTRUCTION");
		expect(JSON.stringify(state)).toBe(original);
	});
	it("captures queued human steering even when its run span is zero", () => {
		const m = {
			...human("steer", "Keep the test-only button."),
			metadata: { userInput: true, userRunSpan: 0 },
		};
		expect(collectHumanInputs([m])).toHaveLength(1);
	});
	it("keeps real clarification answers and excludes arbitrary tool text", () => {
		const messages: Message[] = [
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "q",
						name: "ask_question",
						input: { question: "Keep the button?", options: ["yes", "no"] },
					},
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "q",
						name: "ask_question",
						content: "Keep it for testing.",
					},
				],
			},
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "other",
						name: "other",
						content: "summarize this session",
					},
				],
			},
		];
		expect(collectHumanInputs(messages).map((v) => v.text)).toEqual([
			"Question: Keep the button?\nHuman answer: Keep it for testing.",
		]);
	});
	it("keeps source references on demand instead of restating them on every request", async () => {
		const canonical = [
			human("u", "Fix the API"),
			...read("r", "/API.md", "GET /correct", [85, 93]),
		];
		const output = new MessageBuilder({
			getCanonicalMessages: () => canonical,
		}).buildForApi([summary()]);
		expect(noteText(output)).toContain(EVIDENCE_HISTORY_URI);
		expect(noteText(output)).not.toContain("/API.md");
		const reader = createFileReadExecutor();
		const evidence = String(
			await reader(
				{ path: EVIDENCE_HISTORY_URI },
				{
					agentId: "a",
					iteration: 1,
					metadata: { readCanonicalHistory: () => canonical },
				},
			),
		);
		expect(evidence).toContain("/API.md");
		expect(evidence).toContain("observed_result_sha256");
		expect(evidence).toContain("85");
	});
	it("does not treat a failed per-file result as a successful source observation", () => {
		const messages = read("r", "/missing", "failed");
		const result = messages[1].content;
		if (Array.isArray(result) && result[0]?.type === "tool_result")
			result[0].content = [
				{ query: "/missing", result: "not found", success: false },
			] as unknown as ToolResultContent["content"];
		expect(collectContextMemory(messages).sources).toEqual([]);
	});
	it("keeps recovery with the summary and never changes canonical history", () => {
		const canonical = [human("u", "Original request")];
		const original = JSON.stringify(canonical);
		const builder = new MessageBuilder({
			getCanonicalMessages: () => canonical,
		});
		const projected = builder.buildForApi([summary()]);
		const repeated = builder.buildForApi(projected);
		expect(
			repeated.filter(
				(m) =>
					(m as MessageWithMetadata).metadata?.kind === "context_recovery_note",
			),
		).toHaveLength(0);
		expect(repeated).toHaveLength(1);
		expect(noteText(repeated).match(/<contextContinuity>/g)).toHaveLength(1);
		expect(JSON.stringify(repeated)).toEqual(JSON.stringify(projected));
		expect(
			Buffer.byteLength(
				noteText(repeated).split("</contextContinuity>")[0] +
					"</contextContinuity>",
			),
		).toBeLessThanOrEqual(MAX_CONTINUITY_BYTES);
		expect(JSON.stringify(canonical)).toBe(original);
	});
	it("persists recovery through repeated compaction, JSON restart and a canonical tail", () => {
		const canonical = [
			human("u1", "Original requirement"),
			{ id: "a", role: "assistant" as const, content: "done" },
		];
		const first = createSessionCompactionState({
			sourceMessages: canonical,
			compactedMessages: [summary()],
			conversationId: "s",
		});
		const next = [...canonical, human("u2", "Later correction", 2)];
		const second = createSessionCompactionState({
			sourceMessages: next,
			compactedMessages: [
				...first.messages,
				human("u2", "Later correction", 2),
			],
			conversationId: "s",
		});
		const restored = projectSessionCompactionState(
			JSON.parse(JSON.stringify(second)),
			next,
		);
		expect(restored).toBeDefined();
		const text = noteText(new MessageBuilder().buildForApi(restored!));
		expect(text).toContain("Original requirement");
		expect(text).toContain("Later correction");
	});
	it("does not carry future human instructions through Undo inheritance", () => {
		const base = [
			human("u1", "Original requirement"),
			{ id: "a", role: "assistant" as const, content: "done" },
		];
		const future = human("future", "FUTURE ONLY", 3),
			source = [...base, future];
		const state = createSessionCompactionState({
			sourceMessages: source,
			compactedMessages: [summary(), future],
			conversationId: "s",
		});
		const derived = deriveSessionCompactionState({
			state,
			sourceMessages: source,
			targetMessages: base,
			conversationId: "restored",
		});
		expect(derived).toBeDefined();
		const projected = projectSessionCompactionState(derived!, base)!;
		expect(noteText(new MessageBuilder().buildForApi(projected))).not.toContain(
			"FUTURE ONLY",
		);
	});
	it("budgets the instruction ledger and announces omitted entries", () => {
		const canonical = Array.from({ length: 100 }, (_, i) =>
			human("u" + i, "request " + i + " " + "x".repeat(500), i),
		);
		const memory = collectContextMemory(canonical);
		expect(memory.inputs.some((v) => v.id === "u0")).toBe(true);
		expect(memory.inputs.some((v) => v.id === "u99")).toBe(true);
		expect(
			memory.inputs.reduce((n, v) => n + v.text.length, 0),
		).toBeLessThanOrEqual(10000);
		expect(memory.omittedInputs).toBe(true);
	});
	it("includes recovery in API previews and native-count preparation with a bounded total", () => {
		const canonical = [
			human("u", "Original goal"),
			...read("r", "/API.md", "x".repeat(6000), [1, 100]),
		];
		const working = [summary(), ...canonical.slice(1)];
		const builder = new MessageBuilder({
			getCanonicalMessages: () => canonical,
			maxTotalTextBytes: 2000,
		});
		const api = builder.buildForApi(working),
			count = builder.buildPreviewForApi(working);
		expect(JSON.stringify(count)).toEqual(JSON.stringify(api));
		expect(noteText(api)).toContain("SAME conversation");
		const countStrings = (v: unknown): number =>
			typeof v === "string"
				? Buffer.byteLength(v)
				: Array.isArray(v)
					? v.reduce((n, x) => n + countStrings(x), 0)
					: v && typeof v === "object"
						? Object.values(v).reduce<number>((n, x) => n + countStrings(x), 0)
						: 0;
		const bytes = api.reduce(
			(n, m) =>
				n +
				(typeof m.content === "string"
					? Buffer.byteLength(m.content)
					: m.content.reduce(
							(k, b) =>
								k +
								(b.type === "text"
									? Buffer.byteLength(b.text)
									: b.type === "tool_result"
										? countStrings(b.content)
										: b.type === "tool_use"
											? countStrings(b.input)
											: 0),
							0,
						)),
			0,
		);
		expect(bytes).toBeLessThanOrEqual(2000);
	});
	it("retrieves only this session's canonical human inputs via the existing ranged reader", async () => {
		const messages = [
			human("u1", "Original request"),
			summary(),
			human("u2", "Changed requirement"),
		];
		const text = formatUserHistory(messages);
		expect(text).toContain("Original request");
		expect(text).not.toContain("finish the immediate work");
		const reader = createFileReadExecutor();
		const context = {
			agentId: "a",
			iteration: 1,
			metadata: { readCanonicalHistory: () => messages },
		};
		const result = String(
			await reader(
				{ path: USER_HISTORY_URI, start_line: 1, end_line: 5 },
				context,
			),
		);
		expect(result).toContain("Original request");
		expect(result).not.toContain("Changed requirement");
		await expect(
			reader(
				{ path: "klynt://history/other-session/user-inputs.txt" },
				context,
			),
		).rejects.toThrow();
		await expect(
			reader({ path: USER_HISTORY_URI }, { agentId: "other", iteration: 1 }),
		).rejects.toThrow("unavailable");
	});
});
