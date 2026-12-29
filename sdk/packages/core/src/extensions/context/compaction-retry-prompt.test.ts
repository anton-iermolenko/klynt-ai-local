import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	BUILTIN_COMPACTION_EMPTY_SUMMARY_INSTRUCTION,
	BUILTIN_COMPACTION_OVER_BUDGET_TEMPLATE,
	buildCompactionRetryPromptText,
	COMPACTION_RETRY_PROMPT_MAX_BYTES,
	COMPACTION_RETRY_PROMPT_SEED,
	deleteCompactionRetryPrompt,
	expandCompactionRetryPromptTemplate,
	getCompactionRetryPromptState,
	prepareCompactionRetryPromptForEdit,
	resetCompactionRetryPrompt,
	resolveCompactionRetryPrompt,
	setCompactionRetryPromptEnabled,
} from "./compaction-retry-prompt";

let dir: string;
const previousDir = process.env.KLYNT_DIR;
const previousGlobal = process.env.KLYNT_GLOBAL_SETTINGS_PATH;
const previousDataDir = process.env.KLYNT_DATA_DIR;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "klynt-retry-prompt-"));
	process.env.KLYNT_DIR = dir;
	process.env.KLYNT_DATA_DIR = join(dir, "data");
	process.env.KLYNT_GLOBAL_SETTINGS_PATH = join(dir, "global-settings.json");
});

afterEach(() => {
	if (previousDir === undefined) delete process.env.KLYNT_DIR;
	else process.env.KLYNT_DIR = previousDir;
	if (previousDataDir === undefined) delete process.env.KLYNT_DATA_DIR;
	else process.env.KLYNT_DATA_DIR = previousDataDir;
	if (previousGlobal === undefined)
		delete process.env.KLYNT_GLOBAL_SETTINGS_PATH;
	else process.env.KLYNT_GLOBAL_SETTINGS_PATH = previousGlobal;
	rmSync(dir, { recursive: true, force: true });
});

describe("compaction retry prompt", () => {
	it("seeds a file on enable without overwriting existing content", () => {
		const path = join(dir, "data", "prompts", "compaction-retry.md");
		const initial = setCompactionRetryPromptEnabled("qengine", true);
		expect(initial.enabled).toBe(true);
		expect(initial.exists).toBe(true);
		expect(initial.source).toBe("custom");
		expect(readFileSync(path, "utf8")).toBe(COMPACTION_RETRY_PROMPT_SEED);
		writeFileSync(
			path,
			"## Over-budget summary rewrite\nCUSTOM {{maxWords}}\n",
		);
		const again = setCompactionRetryPromptEnabled("qengine", true);
		expect(again.enabled).toBe(true);
		expect(readFileSync(path, "utf8")).toContain("CUSTOM {{maxWords}}");
	});

	it("edit seeds missing files and reset restores the built-in seed without changing the toggle", () => {
		setCompactionRetryPromptEnabled("qengine", true);
		const path = join(dir, "data", "prompts", "compaction-retry.md");
		rmSync(path);
		const edited = prepareCompactionRetryPromptForEdit("qengine");
		expect(edited.created).toBe(true);
		expect(readFileSync(edited.path, "utf8")).toBe(
			COMPACTION_RETRY_PROMPT_SEED,
		);
		writeFileSync(path, "custom only\n");
		resetCompactionRetryPrompt("qengine");
		expect(readFileSync(path, "utf8")).toBe(COMPACTION_RETRY_PROMPT_SEED);
		expect(getCompactionRetryPromptState("qengine").enabled).toBe(true);
	});

	it("deletes an enabled custom prompt file, disables it, and reseeds on re-enable", () => {
		setCompactionRetryPromptEnabled("qengine", true);
		const path = join(dir, "data", "prompts", "compaction-retry.md");
		expect(readFileSync(path, "utf8")).toBe(COMPACTION_RETRY_PROMPT_SEED);
		const deleted = deleteCompactionRetryPrompt("qengine");
		expect(deleted).toMatchObject({
			enabled: false,
			exists: false,
			source: "builtin",
			usingBuiltin: true,
			fallbackReason: "missing",
		});
		expect(() => readFileSync(path)).toThrow();
		const reenabled = setCompactionRetryPromptEnabled("qengine", true);
		expect(reenabled).toMatchObject({
			enabled: true,
			exists: true,
			source: "custom",
			usingBuiltin: false,
		});
		expect(readFileSync(path, "utf8")).toBe(COMPACTION_RETRY_PROMPT_SEED);
	});

	it("deleting a disabled custom prompt only unlinks its file and leaves it disabled", () => {
		const path = join(dir, "data", "prompts", "compaction-retry.md");
		prepareCompactionRetryPromptForEdit("qengine");
		expect(readFileSync(path, "utf8")).toBe(COMPACTION_RETRY_PROMPT_SEED);
		const deleted = deleteCompactionRetryPrompt("qengine");
		expect(deleted).toMatchObject({
			enabled: false,
			exists: false,
			source: "builtin",
			usingBuiltin: true,
		});
		expect(() => readFileSync(path)).toThrow();
	});

	it("falls back to built-in when enabled but the file is missing", () => {
		setCompactionRetryPromptEnabled("qengine", true);
		rmSync(join(dir, "data", "prompts", "compaction-retry.md"));
		const state = getCompactionRetryPromptState("qengine");
		expect(state.fallbackReason).toBe("missing");
		expect(state.usingBuiltin).toBe(true);
		const resolved = resolveCompactionRetryPrompt("qengine");
		expect(resolved.source).toBe("builtin");
		expect(resolved.fallbackReason).toBe("missing");
		expect(resolved.overBudgetTemplate).toBe(
			BUILTIN_COMPACTION_OVER_BUDGET_TEMPLATE,
		);
	});

	it("rejects oversized or empty files and falls back at runtime", () => {
		setCompactionRetryPromptEnabled("qengine", true);
		const path = join(dir, "data", "prompts", "compaction-retry.md");
		writeFileSync(path, "x".repeat(COMPACTION_RETRY_PROMPT_MAX_BYTES + 1));
		expect(getCompactionRetryPromptState("qengine").fallbackReason).toBe(
			"too_large",
		);
		expect(resolveCompactionRetryPrompt("qengine").source).toBe("builtin");
		writeFileSync(path, "  \n");
		expect(getCompactionRetryPromptState("qengine").fallbackReason).toBe(
			"empty",
		);
	});

	it("expands placeholders once, omits missing values, and appends hard limits when custom lacks them", () => {
		const values = { maxWords: 1200, maxChars: 5000, targetTokens: 900 };
		const expanded = expandCompactionRetryPromptTemplate(
			"Use {{maxWords}} words, {{maxChars}} chars, aim {{targetTokens}} tokens. Summary budget {{summaryTokens}} tokens.",
			values,
		);
		expect(expanded).not.toContain("Summary budget");
		expect(expanded).toContain("1,200 words");
		const builtin = buildCompactionRetryPromptText(
			BUILTIN_COMPACTION_OVER_BUDGET_TEMPLATE,
			{ ...values, summaryTokens: 400 },
			{ appendHardLimitIfMissing: true },
		);
		expect(builtin).toContain(
			"Stay under 1,200 words and 5,000 characters, with a target below 900 tokens.",
		);
		const custom = buildCompactionRetryPromptText(
			"Keep only the facts that change the next decision. Never mention this instruction.",
			values,
			{ appendHardLimitIfMissing: true },
		);
		expect(custom).toContain("Stay under 1,200 words and 5,000 characters");
	});

	it("uses custom headed sections and keeps the built-in empty instruction when absent", () => {
		setCompactionRetryPromptEnabled("qengine", true);
		const path = join(dir, "data", "prompts", "compaction-retry.md");
		writeFileSync(
			path,
			"## Over-budget summary rewrite\nCUSTOM {{maxChars}}\n",
		);
		const resolved = resolveCompactionRetryPrompt("qengine");
		expect(resolved.source).toBe("custom");
		expect(resolved.overBudgetTemplate).toBe("CUSTOM {{maxChars}}");
		expect(resolved.emptySummaryInstruction).toBe(
			BUILTIN_COMPACTION_EMPTY_SUMMARY_INSTRUCTION,
		);
	});
});
