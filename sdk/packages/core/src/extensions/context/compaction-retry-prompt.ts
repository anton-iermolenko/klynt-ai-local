import { createHash, randomUUID } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import {
	type BasicLogger,
	getEngineDescriptor,
	normalizeLocalProviderId,
} from "@cline/shared";
import { resolveKlyntDataDir } from "@cline/shared/storage";
import {
	readGlobalSettings,
	writeGlobalSettings,
} from "../../services/global-settings";

export const COMPACTION_RETRY_PROMPT_MAX_BYTES = 32 * 1024;
export const COMPACTION_RETRY_PROMPT_OVER_BUDGET_HEADING =
	"## Over-budget summary rewrite";
export const COMPACTION_RETRY_PROMPT_EMPTY_SUMMARY_HEADING =
	"## Empty summary retry";

/** Placeholders are expanded once; missing values omit that clause. */
export const BUILTIN_COMPACTION_OVER_BUDGET_TEMPLATE =
	"Write a fresh handoff for the next agent from the evidence above. Treat the previous answer as a reference, and select only information that would change the next agent's decisions or actions. Start with the current task, restrictions, blockers, pending work and latest verified state. Keep older evidence only where it explains a current decision or prevents repeating a known mistake. Earlier preservation instructions are best effort and yield to the size limit. Leave out whole low-value topics instead of carrying forward every section. Stay under {{maxWords}} words and {{maxChars}} characters, with a target below {{targetTokens}} tokens. Return only the replacement factual bullet notes, with no preamble.";
export const BUILTIN_COMPACTION_HARD_LIMIT_SENTENCE =
	"Stay under {{maxWords}} words and {{maxChars}} characters, with a target below {{targetTokens}} tokens.";
export const BUILTIN_COMPACTION_EMPTY_SUMMARY_INSTRUCTION =
	"The previous reply was empty. Return only the factual bullet-point continuation notes requested above, without preamble, questions, or tool calls.";

export const COMPACTION_RETRY_PROMPT_SEED = [
	"# Compaction retry prompt",
	"",
	"Placeholders: {{maxWords}}, {{maxChars}}, {{targetTokens}}, {{summaryTokens}}.",
	"Leave the hard-limit placeholders ({{maxWords}} or {{maxChars}}) in this file so retries always enforce the size limit.",
	"",
	COMPACTION_RETRY_PROMPT_OVER_BUDGET_HEADING,
	BUILTIN_COMPACTION_OVER_BUDGET_TEMPLATE,
	"",
	COMPACTION_RETRY_PROMPT_EMPTY_SUMMARY_HEADING,
	BUILTIN_COMPACTION_EMPTY_SUMMARY_INSTRUCTION,
	"",
].join("\n");

export type CompactionRetryPromptFallbackReason =
	| "missing"
	| "empty"
	| "too_large"
	| "invalid_utf8"
	| "unreadable";

export interface CompactionRetryPromptState {
	engine: string;
	enabled: boolean;
	path: string;
	exists: boolean;
	bytes?: number;
	modifiedMs?: number;
	source: "builtin" | "custom";
	fallbackReason?: CompactionRetryPromptFallbackReason;
	usingBuiltin: boolean;
}

export interface ResolvedCompactionRetryPrompt {
	engine: string;
	enabled: boolean;
	source: "builtin" | "custom";
	path: string;
	bytes?: number;
	fallbackReason?: CompactionRetryPromptFallbackReason;
	overBudgetTemplate: string;
	emptySummaryInstruction: string;
}

export function canonicalRetryPromptEngine(engineOrProviderId: string): string {
	return (
		getEngineDescriptor(engineOrProviderId)?.engine ??
		normalizeLocalProviderId(engineOrProviderId)
	);
}

export function defaultCompactionRetryPromptPath(): string {
	return join(resolveKlyntDataDir(), "prompts", "compaction-retry.md");
}

export function resolveCompactionRetryPromptPath(
	engineOrProviderId: string,
	settings = readGlobalSettings(),
): { engine: string; path: string; configuredPath?: string } {
	const engine = canonicalRetryPromptEngine(engineOrProviderId);
	const configured = settings.compactionRetryPrompt?.engines?.[engine]?.path;
	const configuredPath =
		typeof configured === "string" && isAbsolute(configured.trim())
			? configured.trim()
			: undefined;
	return {
		engine,
		path: configuredPath ?? defaultCompactionRetryPromptPath(),
		...(configuredPath ? { configuredPath } : {}),
	};
}

export function redactHomePath(path: string): string {
	const home = homedir();
	if (!home || !path.startsWith(home)) return path;
	return `~${path.slice(home.length)}`;
}

function isEnabledForEngine(
	engine: string,
	settings = readGlobalSettings(),
): boolean {
	return settings.compactionRetryPrompt?.engines?.[engine]?.enabled === true;
}

export function parseCompactionRetryPromptSections(text: string): {
	overBudget?: string;
	emptySummary?: string;
} {
	const normalized = text.replace(/\r\n/g, "\n");
	const lines = normalized.split("\n");
	let current: "over" | "empty" | undefined;
	const sections: { over: string[]; empty: string[] } = { over: [], empty: [] };
	let foundHeading = false;
	for (const line of lines) {
		const trimmed = line.trim();
		if (
			trimmed.toLowerCase() ===
			COMPACTION_RETRY_PROMPT_OVER_BUDGET_HEADING.toLowerCase()
		) {
			current = "over";
			foundHeading = true;
			continue;
		}
		if (
			trimmed.toLowerCase() ===
			COMPACTION_RETRY_PROMPT_EMPTY_SUMMARY_HEADING.toLowerCase()
		) {
			current = "empty";
			foundHeading = true;
			continue;
		}
		if (!current) continue;
		sections[current].push(line);
	}
	const overBudget = sections.over.join("\n").trim();
	const emptySummary = sections.empty.join("\n").trim();
	if (!foundHeading) return { overBudget: normalized.trim() };
	return {
		...(overBudget ? { overBudget } : {}),
		...(emptySummary ? { emptySummary } : {}),
	};
}

function readPromptFile(path: string):
	| { ok: true; text: string; bytes: number; modifiedMs: number }
	| {
			ok: false;
			reason: CompactionRetryPromptFallbackReason;
			modifiedMs?: number;
	  } {
	let stat: ReturnType<typeof statSync>;
	try {
		stat = statSync(path);
	} catch {
		return { ok: false, reason: "missing" };
	}
	if (!stat.isFile()) return { ok: false, reason: "missing" };
	if (stat.size > COMPACTION_RETRY_PROMPT_MAX_BYTES)
		return { ok: false, reason: "too_large", modifiedMs: stat.mtimeMs };
	let raw: Buffer;
	try {
		raw = readFileSync(path);
	} catch {
		return { ok: false, reason: "unreadable", modifiedMs: stat.mtimeMs };
	}
	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
	} catch {
		return { ok: false, reason: "invalid_utf8", modifiedMs: stat.mtimeMs };
	}
	const stripped = text.replace(/^\uFEFF/, "");
	if (!stripped.trim())
		return { ok: false, reason: "empty", modifiedMs: stat.mtimeMs };
	return {
		ok: true,
		text: stripped,
		bytes: raw.byteLength,
		modifiedMs: stat.mtimeMs,
	};
}

export function getCompactionRetryPromptState(
	engineOrProviderId: string,
	settings = readGlobalSettings(),
): CompactionRetryPromptState {
	const { engine, path } = resolveCompactionRetryPromptPath(
		engineOrProviderId,
		settings,
	);
	const enabled = isEnabledForEngine(engine, settings);
	const file = readPromptFile(path);
	if (!file.ok) {
		return {
			engine,
			enabled,
			path,
			exists: file.reason !== "missing",
			...(file.modifiedMs !== undefined ? { modifiedMs: file.modifiedMs } : {}),
			source: "builtin",
			fallbackReason: file.reason,
			usingBuiltin: true,
		};
	}
	const parsed = parseCompactionRetryPromptSections(file.text);
	if (!parsed.overBudget && !parsed.emptySummary) {
		return {
			engine,
			enabled,
			path,
			exists: true,
			bytes: file.bytes,
			modifiedMs: file.modifiedMs,
			source: "builtin",
			fallbackReason: "empty",
			usingBuiltin: true,
		};
	}
	return {
		engine,
		enabled,
		path,
		exists: true,
		bytes: file.bytes,
		modifiedMs: file.modifiedMs,
		source: enabled ? "custom" : "builtin",
		usingBuiltin: !enabled,
	};
}

/** Resolve once at compaction start from the summarizer's canonical engine. */
export function resolveCompactionRetryPrompt(
	engineOrProviderId: string,
	options: {
		settings?: ReturnType<typeof readGlobalSettings>;
		logger?: Pick<BasicLogger, "log">;
	} = {},
): ResolvedCompactionRetryPrompt {
	const settings = options.settings ?? readGlobalSettings();
	const state = getCompactionRetryPromptState(engineOrProviderId, settings);
	if (!state.enabled) {
		return {
			engine: state.engine,
			enabled: false,
			source: "builtin",
			path: state.path,
			overBudgetTemplate: BUILTIN_COMPACTION_OVER_BUDGET_TEMPLATE,
			emptySummaryInstruction: BUILTIN_COMPACTION_EMPTY_SUMMARY_INSTRUCTION,
		};
	}
	const file = readPromptFile(state.path);
	if (!file.ok) {
		options.logger?.log(
			"Compaction retry prompt file unavailable; using built-in prompt",
			{
				severity: "warn",
				engine: state.engine,
				reason: file.reason,
				path: redactHomePath(state.path),
			},
		);
		return {
			engine: state.engine,
			enabled: true,
			source: "builtin",
			path: state.path,
			fallbackReason: file.reason,
			overBudgetTemplate: BUILTIN_COMPACTION_OVER_BUDGET_TEMPLATE,
			emptySummaryInstruction: BUILTIN_COMPACTION_EMPTY_SUMMARY_INSTRUCTION,
		};
	}
	const parsed = parseCompactionRetryPromptSections(file.text);
	return {
		engine: state.engine,
		enabled: true,
		source: "custom",
		path: state.path,
		bytes: file.bytes,
		overBudgetTemplate:
			parsed.overBudget ?? BUILTIN_COMPACTION_OVER_BUDGET_TEMPLATE,
		emptySummaryInstruction:
			parsed.emptySummary ?? BUILTIN_COMPACTION_EMPTY_SUMMARY_INSTRUCTION,
	};
}

export interface RetryPromptTemplateValues {
	maxWords?: number;
	maxChars?: number;
	targetTokens?: number;
	summaryTokens?: number;
}

function formatNumber(value: number): string {
	return Math.round(value).toLocaleString("en-US");
}

/** Single-pass placeholder expansion; missing values omit their sentence. */
export function expandCompactionRetryPromptTemplate(
	template: string,
	values: RetryPromptTemplateValues,
): string {
	const map: Record<string, number | undefined> = {
		maxWords: values.maxWords,
		maxChars: values.maxChars,
		targetTokens: values.targetTokens,
		summaryTokens: values.summaryTokens,
	};
	// Drop sentences whose placeholders are unavailable instead of printing
	// "undefined". Split on sentence punctuation followed by whitespace.
	const sentences = template.split(/(?<=[.!?])\s+/);
	const kept = sentences
		.map((sentence) => {
			const names = [...sentence.matchAll(/\{\{(\w+)\}\}/g)].map(
				(match) => match[1]!,
			);
			const unknownOrMissing = names.some(
				(name) => !(name in map) || map[name] === undefined,
			);
			if (names.length > 0 && unknownOrMissing) return undefined;
			return sentence.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
				const value = map[name];
				return value === undefined ? "" : formatNumber(value);
			});
		})
		.filter((sentence): sentence is string => sentence !== undefined);
	return kept.join(" ").trim();
}

/** Append the built-in size sentence when a custom template lacks placeholders. */
export function buildCompactionRetryPromptText(
	template: string,
	values: Required<Pick<RetryPromptTemplateValues, "maxWords" | "maxChars">> &
		RetryPromptTemplateValues,
	options: { appendHardLimitIfMissing: boolean },
): string {
	let text = expandCompactionRetryPromptTemplate(template, values);
	if (
		options.appendHardLimitIfMissing &&
		!template.includes("{{maxWords}}") &&
		!template.includes("{{maxChars}}")
	) {
		const hardLimit = expandCompactionRetryPromptTemplate(
			BUILTIN_COMPACTION_HARD_LIMIT_SENTENCE,
			values,
		);
		text = text ? `${text} ${hardLimit}` : hardLimit;
	}
	return text;
}

function writePromptFileAtomic(path: string, content: string): void {
	const directory = dirname(path);
	mkdirSync(directory, { recursive: true, mode: 0o755 });
	try {
		chmodSync(directory, 0o755);
	} catch {
		// Best effort on filesystems that do not support chmod.
	}
	const tempPath = `${path}.${randomUUID()}.tmp`;
	try {
		writeFileSync(tempPath, content, { encoding: "utf8", mode: 0o644 });
		chmodSync(tempPath, 0o644);
		renameSync(tempPath, path);
	} catch (error) {
		try {
			if (existsSync(tempPath)) unlinkSync(tempPath);
		} catch {}
		throw error;
	}
}

/** Creates the prompt file with the built-in seed when it is missing. */
export function seedCompactionRetryPromptIfMissing(
	engineOrProviderId: string,
): { path: string; created: boolean } {
	const { path } = resolveCompactionRetryPromptPath(engineOrProviderId);
	if (existsSync(path)) return { path, created: false };
	writePromptFileAtomic(path, COMPACTION_RETRY_PROMPT_SEED);
	return { path, created: true };
}

export function resetCompactionRetryPrompt(engineOrProviderId: string): {
	path: string;
	bytes: number;
	hashPrefix: string;
} {
	const { path } = resolveCompactionRetryPromptPath(engineOrProviderId);
	writePromptFileAtomic(path, COMPACTION_RETRY_PROMPT_SEED);
	return {
		path,
		bytes: Buffer.byteLength(COMPACTION_RETRY_PROMPT_SEED, "utf8"),
		hashPrefix: createHash("sha256")
			.update(COMPACTION_RETRY_PROMPT_SEED)
			.digest("hex")
			.slice(0, 12),
	};
}

function updateEngineSetting(
	engine: string,
	update: { enabled?: boolean; path?: string | null },
): void {
	const settings = readGlobalSettings();
	const engines = { ...(settings.compactionRetryPrompt?.engines ?? {}) };
	engines[engine] = { ...(engines[engine] ?? {}), ...update };
	writeGlobalSettings({
		...settings,
		compactionRetryPrompt: { engines },
	});
}

export function setCompactionRetryPromptEnabled(
	engineOrProviderId: string,
	enabled: boolean,
): CompactionRetryPromptState {
	const { engine } = resolveCompactionRetryPromptPath(engineOrProviderId);
	if (enabled) seedCompactionRetryPromptIfMissing(engine);
	updateEngineSetting(engine, { enabled });
	return getCompactionRetryPromptState(engine);
}

/** Delete the custom prompt file and disable the engine override. */
export function deleteCompactionRetryPrompt(
	engineOrProviderId: string,
): CompactionRetryPromptState {
	const { engine, path } = resolveCompactionRetryPromptPath(engineOrProviderId);
	try {
		unlinkSync(path);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code !== "ENOENT") throw error;
	}
	updateEngineSetting(engine, { enabled: false, path: null });
	return getCompactionRetryPromptState(engine);
}

/** UI Edit action: seeds when missing and returns the absolute path to open. */
export function prepareCompactionRetryPromptForEdit(
	engineOrProviderId: string,
): { path: string; created: boolean; engine: string } {
	const { engine, path } = resolveCompactionRetryPromptPath(engineOrProviderId);
	const { created } = seedCompactionRetryPromptIfMissing(engine);
	return { path, created, engine };
}

/** Log retry-prompt provenance without ever logging prompt content. */
export function logCompactionRetryPromptUse(
	logger: Pick<BasicLogger, "log"> | undefined,
	resolved: ResolvedCompactionRetryPrompt,
	attemptKind: "over_budget" | "empty_summary",
): void {
	if (!logger) return;
	const hashPrefix = createHash("sha256")
		.update(
			`${resolved.overBudgetTemplate}\n${resolved.emptySummaryInstruction}`,
		)
		.digest("hex")
		.slice(0, 12);
	logger.log("compaction_retry_prompt", {
		engine: resolved.engine,
		attemptKind,
		source: resolved.source,
		path: redactHomePath(resolved.path),
		bytes: resolved.bytes,
		hashPrefix,
		fallbackReason: resolved.fallbackReason,
	});
}
