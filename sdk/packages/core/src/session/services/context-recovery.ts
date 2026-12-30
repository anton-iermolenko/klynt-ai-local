import { createHash } from "node:crypto";
import type { ContentBlock, Message } from "@cline/shared";
import {
	compareFileActivityNewestFirst,
	extractFileAccess,
	extractFileOps,
	FILE_ACTIVITY_LEDGER_LIMIT,
	type FileAccessRecord,
	mergeFileAccessRecord,
	persistedFileActivity,
	upgradeCompactionSummary,
} from "../../extensions/context/compaction-shared";
import {
	escapeXml,
	FILE_ACTIVITY_URI,
} from "../../extensions/context/summary-format";

export const USER_HISTORY_URI = "klynt://history/user-inputs.txt";
export const CONTEXT_RECOVERY_KIND = "context_recovery_note";
const MAX_INPUT_CHARS = 10_000;
const MAX_SOURCES = 24;
export const MAX_CONTINUITY_BYTES = 2_400;
const MAX_NOTICE_CHARS = MAX_CONTINUITY_BYTES;
export const EVIDENCE_HISTORY_URI = "klynt://history/evidence.txt";
const SHORTENED_INPUT_NOTICE =
	"[Input excerpt shortened; retrieve canonical history for exact complete wording.]";

type StoredMessage = Message & {
	id?: string;
	ts?: number;
	metadata?: Record<string, unknown>;
};
interface HumanInput {
	id: string;
	order: number;
	text: string;
	originalChars?: number;
	ts?: number;
	kind: "request" | "clarification";
}
interface SourceRead {
	path: string;
	start?: number;
	end?: number;
	callId: string;
	hash: string;
}

function originalInputChars(input: HumanInput): number | undefined {
	// Older checkpoints shortened stored inputs without recording their full
	// length. Do not present the retained excerpt's length as the original.
	return (
		input.originalChars ??
		(input.text.includes(SHORTENED_INPUT_NOTICE)
			? undefined
			: Array.from(input.text).length)
	);
}
export interface ContextMemory {
	version: 1;
	inputs: HumanInput[];
	totalInputs: number;
	sources: SourceRead[];
	omittedInputs: boolean;
}

function metadata(message: Message): Record<string, unknown> {
	return (message as StoredMessage).metadata ?? {};
}
function textOf(message: Message): string {
	return typeof message.content === "string"
		? message.content
		: message.content
				.filter((b) => b.type === "text")
				.map((b) => b.text)
				.join("\n");
}
function humanText(message: Message): string | undefined {
	if (message.role !== "user") return;
	const meta = metadata(message);
	if (
		meta.displayOnly ||
		meta.displayRole === "system" ||
		meta.displayRole === "status" ||
		meta.displayRole === "error" ||
		(typeof meta.kind === "string" && meta.kind !== "human_input")
	)
		return;
	const text = textOf(message);
	if (
		!text.trim() ||
		/^\s*(?:Context summary:|<contextSummary\b|<contextContinuity>|<workSummary>|<SYSTEM_NOTICE>|\[TASK RESUMPTION\])/.test(
			text,
		)
	)
		return;
	if (meta.userRunSpan === 0 && meta.userInput !== true) return;
	if (
		Array.isArray(message.content) &&
		message.content.some((b) => b.type === "tool_result")
	)
		return;
	return text
		.replace(/^\s*<user_input\b[^>]*>/, "")
		.replace(/<\/user_input>\s*$/, "");
}
function resultText(value: unknown, depth = 0): string {
	if (depth > 8 || value == null) return "";
	if (typeof value === "string") {
		if (/^\s*[[{]/.test(value)) {
			try {
				return resultText(JSON.parse(value), depth + 1);
			} catch {}
		}
		return value;
	}
	if (Array.isArray(value))
		return value.map((v) => resultText(v, depth + 1)).join("\n");
	if (typeof value !== "object") return String(value);
	const v = value as Record<string, unknown>;
	if (v.type === "image") return "[image]";
	for (const key of ["result", "text", "content"])
		if (v[key] !== undefined) return resultText(v[key], depth + 1);
	return "";
}
function failedResult(value: unknown): boolean {
	if (typeof value === "string" && /^\s*[[{]/.test(value)) {
		try {
			return failedResult(JSON.parse(value));
		} catch {
			return false;
		}
	}
	if (Array.isArray(value)) return value.some(failedResult);
	if (!value || typeof value !== "object") return false;
	const v = value as Record<string, unknown>;
	return v.success === false || v.isError === true || v.is_error === true;
}
function hash(value: unknown): string {
	return createHash("sha256").update(resultText(value)).digest("hex");
}
export function hasCompactedContext(messages: readonly Message[]): boolean {
	return messages.some((m) => {
		const kind = metadata(m).kind;
		return (
			kind === "compaction" ||
			kind === "compaction_summary" ||
			kind === "compaction_work_summary" ||
			metadata(m).contextMemory !== undefined
		);
	});
}

/**
 * Messages folded into compaction: the canonical prefix up to and including
 * the newest compaction marker. Rounds after that marker are still verbatim in
 * the model window, so they need no retrieval index.
 */
function compactedScope(messages: readonly Message[]): Message[] {
	let boundary = -1;
	messages.forEach((message, index) => {
		if (hasCompactedContext([message])) boundary = index;
	});
	return boundary < 0 ? [] : messages.slice(0, boundary + 1);
}
function storedMemory(messages: readonly Message[]): ContextMemory | undefined {
	for (const message of messages) {
		const value = metadata(message).contextMemory as
			| Partial<ContextMemory>
			| undefined;
		if (
			value?.version !== 1 ||
			!Array.isArray(value.inputs) ||
			!Array.isArray(value.sources)
		)
			continue;
		if (
			!value.inputs.every(
				(v) => v && typeof v.text === "string" && typeof v.id === "string",
			) ||
			!value.sources.every(
				(v) =>
					v &&
					typeof v.path === "string" &&
					typeof v.callId === "string" &&
					typeof v.hash === "string",
			)
		)
			continue;
		return value as ContextMemory;
	}
	return undefined;
}

/** Human provenance comes from canonical messages, never summarizer instructions. */
export function collectHumanInputs(messages: readonly Message[]): HumanInput[] {
	const entries: HumanInput[] = [];
	const questions = new Map<string, string>();
	for (let i = 0; i < messages.length; i++) {
		const message = messages[i] as StoredMessage;
		const text = humanText(message);
		if (text !== undefined)
			entries.push({
				id: message.id ?? "source-message-" + (i + 1),
				order: i,
				text,
				ts: message.ts,
				kind: "request",
			});
		if (!Array.isArray(message.content)) continue;
		for (const block of message.content) {
			if (block.type === "tool_use" && block.name === "ask_question") {
				const question = (block.input as Record<string, unknown>)?.question;
				if (typeof question === "string") questions.set(block.id, question);
			}
			if (
				block.type === "tool_result" &&
				!block.is_error &&
				questions.has(block.tool_use_id)
			) {
				const answer = resultText(block.content);
				if (answer.trim())
					entries.push({
						id: message.id ?? "answer-" + block.tool_use_id,
						order: i,
						ts: message.ts,
						kind: "clarification",
						text:
							"Question: " +
							questions.get(block.tool_use_id) +
							"\nHuman answer: " +
							answer,
					});
			}
		}
	}
	return entries;
}
export function collectContextMemory(
	messages: readonly Message[],
): ContextMemory {
	const all = collectHumanInputs(messages);
	const seed = storedMemory(messages);
	const byId = new Map((seed?.inputs ?? []).map((v) => [v.id, v]));
	for (const entry of all) byId.set(entry.id, entry);
	const candidates = [...byId.values()].sort((a, b) => a.order - b.order);
	const selected: HumanInput[] = [];
	let used = 0;
	let omittedInputs = seed?.omittedInputs === true;
	// Original objective gets first claim, then recent corrections in reverse order.
	for (const entry of candidates.length
		? [candidates[0], ...candidates.slice(1).reverse()]
		: []) {
		const characters = Array.from(entry.text);
		const text =
			characters.length > 3_500
				? characters.slice(0, 3_350).join("") + `\n${SHORTENED_INPUT_NOTICE}`
				: entry.text;
		if (text !== entry.text) omittedInputs = true;
		if (used + text.length > MAX_INPUT_CHARS) continue;
		selected.push({
			...entry,
			text,
			originalChars: originalInputChars(entry),
		});
		used += text.length;
	}
	selected.sort((a, b) => a.order - b.order);
	const sources = new Map<string, SourceRead>();
	for (const entry of seed?.sources ?? [])
		sources.set(entry.path + ":" + entry.start + ":" + entry.end, entry);
	const calls = new Map<
		string,
		{ path: string; start?: number; end?: number }[]
	>();
	for (const message of messages) {
		if (!Array.isArray(message.content)) continue;
		for (const block of message.content) {
			if (
				block.type === "tool_use" &&
				block.name.split("__").at(-1) === "read_files"
			) {
				const input = block.input as Record<string, unknown>;
				const files = Array.isArray(input.files) ? input.files : [input];
				const reads = files.flatMap((item) => {
					const f =
						typeof item === "string"
							? { path: item }
							: (item as Record<string, unknown>);
					return typeof f?.path === "string" && !f.path.startsWith("klynt:")
						? [
								{
									path: f.path,
									start:
										typeof f.start_line === "number" ? f.start_line : undefined,
									end: typeof f.end_line === "number" ? f.end_line : undefined,
								},
							]
						: [];
				});
				calls.set(block.id, reads);
			}
			if (
				block.type !== "tool_result" ||
				block.is_error ||
				failedResult(block.content)
			)
				continue;
			for (const read of calls.get(block.tool_use_id) ?? []) {
				const key = read.path + ":" + read.start + ":" + read.end;
				sources.delete(key);
				sources.set(key, {
					...read,
					callId: block.tool_use_id,
					hash: hash(block.content),
				});
			}
		}
	}
	return {
		version: 1,
		inputs: selected,
		totalInputs: Math.max(seed?.totalInputs ?? 0, candidates.length),
		omittedInputs: selected.length < candidates.length || omittedInputs,
		sources: [...sources.values()].slice(-MAX_SOURCES),
	};
}

/** Persist only bounded metadata; canonical text and source anchors are untouched. */
export function attachContextMemory<T extends Message>(
	messages: T[],
	canonical: readonly Message[],
): T[] {
	if (!messages.length || !hasCompactedContext(messages)) return messages;
	const memory = collectContextMemory(canonical);
	return messages.map((m, i) =>
		i === 0 ? { ...m, metadata: { ...metadata(m), contextMemory: memory } } : m,
	);
}
export function formatUserHistory(messages: readonly Message[]): string {
	const entries = collectHumanInputs(messages);
	return [
		"Canonical human inputs from this same conversation. Internal summaries and tool output are excluded.",
		"Later corrections take precedence; entries include completed/superseded requests. Text is JSON string chunks: concatenate the decoded strings within each entry to recover exact whitespace and newlines.",
		...entries.flatMap((v) => [
			"",
			"[" +
				v.kind +
				"; message " +
				v.id +
				(typeof v.ts === "number" && Number.isFinite(v.ts)
					? "; " + new Date(v.ts).toISOString()
					: "") +
				"]",
			// Bound each encoded line below the ordinary reader cap without altering text.
			...(
				Array.from(v.text)
					.join("")
					.match(/[\s\S]{1,160}/gu) ?? [""]
			).map((chunk) => JSON.stringify(chunk)),
		]),
	].join("\n");
}

const CONTINUITY_PATTERN =
	/<(?:CONTEXT_CONTINUITY|contextContinuity)>[\s\S]*?<\/(?:CONTEXT_CONTINUITY|contextContinuity)>\n?|<fileActivity>[\s\S]*?<\/fileActivity>\n?/g;

/** Strip request-only projections before rebuilding; durable history is untouched. */
export function clearContextRecovery(messages: Message[]): Message[] {
	return messages
		.filter((m) => metadata(m).kind !== CONTEXT_RECOVERY_KIND)
		.map((original) => {
			const m = upgradeCompactionSummary(original);
			if (!hasCompactedContext([m])) return m;
			if (typeof m.content === "string")
				return { ...m, content: m.content.replace(CONTINUITY_PATTERN, "") };
			return {
				...m,
				content: m.content.flatMap((b): ContentBlock[] => {
					if (b.type !== "text") return [b];
					const text = b.text.replace(CONTINUITY_PATTERN, "");
					return text ? [{ ...b, text }] : [];
				}),
			};
		});
}

export function formatEvidenceHistory(messages: readonly Message[]): string {
	const memory = collectContextMemory(messages);
	return [
		"Previously consulted sources in this conversation. These are retrieval references, not a request to reread them.",
		"Use retained evidence; reopen only a specific missing or changed detail. Hashes identify prior retrieved results, not current file versions.",
		...memory.sources.map((read) =>
			JSON.stringify({
				path: read.path,
				start_line: read.start,
				end_line: read.end,
				tool_call_id: read.callId,
				observed_result_sha256: read.hash,
			}),
		),
	].join("\n");
}

/**
 * Per-file access records for the compacted prefix, deduplicated by path.
 * `extraSummaries` adds compaction-summary messages living outside `messages`
 * (a live session's window summary, when the canonical history carries no
 * marker) whose persisted ledger still describes the folded rounds.
 */
function fileAccessRecords(
	messages: readonly Message[],
	extraSummaries: readonly Message[] = [],
): FileAccessRecord[] {
	// Only activity folded into compaction is listed; rounds still verbatim in
	// the model window need no retrieval index.
	const scoped = compactedScope(messages);
	const access = new Map<string, FileAccessRecord>();
	for (const record of extractFileAccess(scoped))
		mergeFileAccessRecord(access, record);
	// The persisted ledger is the authoritative record of folded-round activity:
	// it survives in the summary metadata even when the folded rounds are no
	// longer in any scannable source, and carries forward across generations.
	for (const record of persistedFileActivity([...scoped, ...extraSummaries]))
		mergeFileAccessRecord(access, record);
	// Legacy summaries and tool activity can carry paths without access
	// metadata; keep them as a ts-less floor beneath timestamped records.
	const files = extractFileOps(scoped);
	for (const path of files.readFiles) {
		if (!access.has(path))
			access.set(path, { path, lastOp: "read", ops: ["read"] });
	}
	for (const path of files.modifiedFiles) {
		const existing = access.get(path);
		if (existing) {
			if (!existing.ops.includes("edit")) existing.ops.push("edit");
			continue;
		}
		access.set(path, { path, lastOp: "edit", ops: ["edit"] });
	}
	return [...access.values()];
}

const FILE_ACTIVITY_RECORD_LIMIT = 5;

function newestFirst(records: FileAccessRecord[]): FileAccessRecord[] {
	return records
		.filter(
			(record) => typeof record.ts === "number" && Number.isFinite(record.ts),
		)
		.sort((a, b) => (b.ts as number) - (a.ts as number));
}

function renderFileRecord(record: FileAccessRecord): string {
	const lastAccess =
		typeof record.ts === "number" && Number.isFinite(record.ts)
			? ` lastAccess="${new Date(record.ts).toISOString()}"`
			: "";
	return `<file path="${escapeXml(record.path)}"${lastAccess} lastOp="${escapeXml(record.lastOp)}" ops="${escapeXml(record.ops.join(","))}" />`;
}

/** Tasting section: the most recent compacted file operations, after the history itself. */
function renderFileActivity(records: readonly FileAccessRecord[]): string {
	const recent = records.slice(0, FILE_ACTIVITY_RECORD_LIMIT);
	if (!recent.length) return "";
	return [
		"<fileActivity>",
		`File operations within the compacted history recognized from file tools (read, edit, create, attach with last access time and kinds), most recent first. Full inventory of the compacted history: ${FILE_ACTIVITY_URI}`,
		...recent.map(renderFileRecord),
		"</fileActivity>",
	].join("\n");
}

/**
 * Full recognized file activity of the compacted history with per-file access
 * metadata, retrieved only on explicit demand. `persisted` adds ledger records
 * from the current compaction summary when the scanned history carries no
 * marker (a live session's canonical history is the marker-less transcript).
 */
export function formatFileInventory(
	messages: readonly Message[],
	persisted: readonly FileAccessRecord[] = [],
): string {
	const ledger = new Map<string, FileAccessRecord>();
	for (const record of fileAccessRecords(messages))
		mergeFileAccessRecord(ledger, record);
	for (const record of persisted) mergeFileAccessRecord(ledger, record);
	return [
		"<fileInventory>",
		"<inventoryNotice>File activity within the compacted history, recognized from file tools, newest first, with last access time and operation kinds (read, edit, create, attach); not proof of current contents, full read coverage, or pending changes. Retrieve only a needed reference.</inventoryNotice>",
		...[...ledger.values()]
			.sort(compareFileActivityNewestFirst)
			.slice(0, FILE_ACTIVITY_LEDGER_LIMIT)
			.map(renderFileRecord),
		"</fileInventory>",
	].join("\n");
}

/** Enrich the existing summary; never append a synthetic user turn after tools. */
/**
 * The activity tasting belongs inside the compacted-history wrapper, after the
 * history itself; a wrapper-less summary just gets the block appended.
 */
function nestTail(
	bounded: string,
	content: Message["content"],
	tail: string,
): Message["content"] {
	if (!tail) {
		return typeof content === "string"
			? bounded + "\n" + content
			: [{ type: "text" as const, text: bounded }, ...content];
	}
	const place = (text: string): string => {
		const closing = text.lastIndexOf("</contextSummary>");
		return closing < 0
			? text + "\n" + tail
			: text.slice(0, closing) + tail + "\n" + text.slice(closing);
	};
	if (typeof content === "string") return bounded + "\n" + place(content);
	let index = -1;
	for (let i = content.length - 1; i >= 0; i -= 1) {
		const block = content[i];
		if (
			block.type === "text" &&
			(block as { text: string }).text.includes("</contextSummary>")
		) {
			index = i;
			break;
		}
	}
	if (index < 0) {
		return [
			{ type: "text" as const, text: bounded },
			...content,
			{ type: "text" as const, text: tail },
		];
	}
	return [
		{ type: "text" as const, text: bounded },
		...content.map((block, i) =>
			i === index && block.type === "text"
				? { ...block, text: place((block as { text: string }).text) }
				: block,
		),
	];
}

export function withContextRecovery(
	messages: Message[],
	canonical?: readonly Message[],
	maxNoticeBytes = MAX_NOTICE_CHARS,
): Message[] {
	const clean = clearContextRecovery(messages);
	const index = clean.findIndex((m) => hasCompactedContext([m]));
	if (index < 0 || maxNoticeBytes <= 0) return clean;
	// The note lives at the beginning of the prompt. Reading live canonical
	// inputs here rewrites that prefix on every user turn and invalidates KV
	// reuse for the entire retained transcript. Only use the immutable memory
	// captured by compaction; newer instructions already follow in the tail.
	// Legacy summaries without memory keep the static retrieval guidance.
	const memory = storedMemory(clean);
	const recent = (memory?.inputs ?? []).slice(-2);
	const limit = Math.min(MAX_NOTICE_CHARS, maxNoticeBytes);
	if (limit < 400) return clean;
	// The activity tasting follows the compacted history itself: the agent reads
	// the history first, then the file operations closest to its end. The
	// projection alone does not carry the folded rounds; canonical history does.
	// The window summary persists the folded-round ledger, so pass it explicitly:
	// a live session's canonical history carries no compaction marker.
	const recordSource = canonical ?? clean;
	let tailRecords = newestFirst(
		fileAccessRecords(recordSource, [clean[index]]),
	);
	let tail = renderFileActivity(tailRecords);
	let headLimit = limit - Buffer.byteLength(tail);
	while (headLimit < 400 && tailRecords.length) {
		tailRecords = tailRecords.slice(0, -1);
		tail = renderFileActivity(tailRecords);
		headLimit = limit - Buffer.byteLength(tail);
	}
	const render = (chars: number) =>
		[
			"<contextContinuity>",
			"Generated context from the SAME conversation, not a new user request. Continue remaining work. Completed edits and checks stay completed unless invalidated. Use retained evidence; retrieve only a missing or changed detail.",
			`All user inputs in this conversation (requests and clarification answers): ${USER_HISTORY_URI}. Active index of every source consulted so far, including reads still in the current window, with line ranges and observed result hashes: ${EVIDENCE_HISTORY_URI}. Later messages take precedence.`,
			...recent.map((v) => {
				const points = Array.from(v.text);
				const originalChars = originalInputChars(v);
				const truncated =
					points.length > chars ||
					originalChars === undefined ||
					originalChars > points.length;
				const notice =
					originalChars === undefined
						? " [truncated; original length unavailable]"
						: ` [truncated from ${originalChars} characters]`;
				return `<userInput kind="${v.kind}" messageId="${escapeXml(v.id)}">${escapeXml(JSON.stringify(points.slice(0, chars).join("")))}${truncated ? notice : ""}</userInput>`;
			}),
			"</contextContinuity>",
		].join("\n");
	let chars = 700;
	let bounded = render(chars);
	while (Buffer.byteLength(bounded) > headLimit && chars > 0) {
		chars = Math.max(0, chars - 25);
		bounded = render(chars);
	}
	// Drop whole records if needed; never cut an XML tag or escaped entity.
	while (Buffer.byteLength(bounded) > headLimit && recent.length) {
		recent.shift();
		bounded = render(chars);
	}
	if (Buffer.byteLength(bounded) > headLimit)
		bounded = `<contextContinuity>Generated context from the SAME conversation, not a new user request. Continue remaining work. All user inputs: ${USER_HISTORY_URI}. Consulted sources: ${EVIDENCE_HISTORY_URI}.</contextContinuity>`;
	const summary = clean[index];
	const content = nestTail(bounded, summary.content, tail);
	return clean.map((m, i) => (i === index ? { ...m, content } : m));
}
