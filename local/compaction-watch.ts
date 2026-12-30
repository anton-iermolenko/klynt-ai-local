#!/usr/bin/env bun
/**
 * Token-count + compaction watcher for a live Klynt session.
 *
 * Signals used (verified against existing sessions under ~/.klynt):
 * - <KLYNT_DIR>/data/sessions/<id>/<id>.compaction.json is written by
 *   SessionManifestStore.persistSessionCompactionState() on every compaction.
 * - The session manifest gains a top-level `compaction_path` at the first
 *   compaction.
 * - Each new compaction rewrites the sidecar with a fresh `updated_at`.
 * - The working prompt (rebuilt through MessageBuilder.buildPreviewForApi)
 *   then carries an injected `<contextContinuity>` block inside the compacted
 *   summary message.
 *
 * Usage:
 *   bun local/compaction-watch.ts [--session <id>] [--state-dir <dir>]
 *                                 [--target <n>] [--json] [--reset]
 *
 * Exit code 2 once the observed compaction count reaches --target (default 2).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { MessageBuilder, getMessageBuilderOptionsFromEnv } from "../sdk/packages/core/src/session/services/message-builder";
import {
	parseSessionCompactionState,
	projectSessionCompactionState,
	type SessionCompactionState,
} from "../sdk/packages/core/src/session/models/session-compaction";
import { estimateRequestInputTokens } from "../sdk/packages/shared/src/llms/tokens";

const KLYNT_DIR = process.env.KLYNT_DIR?.trim() || join(homedir(), ".klynt");
const SESSIONS_DIR = join(KLYNT_DIR, "data", "sessions");
const PROVIDERS_PATH = join(KLYNT_DIR, "data", "settings", "providers.json");

function parseArgs(argv: string[]) {
	let session: string | undefined;
	let stateDir = join("/tmp", "klynt-compaction-watch");
	let target = 2;
	let json = false;
	let reset = false;
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--session") session = argv[++i];
		else if (arg === "--state-dir") stateDir = argv[++i];
		else if (arg === "--target") target = Number(argv[++i]);
		else if (arg === "--json") json = true;
		else if (arg === "--reset") reset = true;
		else if (arg === "--help" || arg === "-h") {
			console.log(
				"Usage: bun local/compaction-watch.ts [--session <id>] [--state-dir <dir>] [--target <n>] [--json] [--reset]",
			);
			process.exit(0);
		}
	}
	if (!Number.isFinite(target) || target < 1) throw new Error("--target must be >= 1");
	return { session, stateDir, target, json, reset };
}

const args = parseArgs(process.argv.slice(2));

interface ManifestLike {
	session_id?: string;
	source?: string;
	status?: string;
	started_at?: string;
	provider?: string;
	model?: string;
	prompt?: string;
	messages_path?: string;
	compaction_path?: string;
	metadata?: Record<string, unknown>;
}

function readJsonWithRetry<T>(path: string, attempts = 3): T | undefined {
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		try {
			return JSON.parse(readFileSync(path, "utf8")) as T;
		} catch (error) {
			if (!existsSync(path) || attempt === attempts - 1) {
				if (!existsSync(path)) return undefined;
				throw error;
			}
			Bun.sleepSync(80);
		}
	}
	return undefined;
}

function listSessionIds(): string[] {
	if (!existsSync(SESSIONS_DIR)) return [];
	return readdirSync(SESSIONS_DIR, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name);
}

function manifestPathFor(sessionId: string): string {
	return join(SESSIONS_DIR, sessionId, `${sessionId}.json`);
}

function detectSession(): { sessionId: string; manifest: ManifestLike } {
	const candidates: { sessionId: string; manifest: ManifestLike }[] = [];
	for (const sessionId of listSessionIds()) {
		const manifest = readJsonWithRetry<ManifestLike>(manifestPathFor(sessionId), 1);
		if (manifest?.session_id) candidates.push({ sessionId, manifest });
	}
	if (candidates.length === 0) throw new Error(`No session manifests found under ${SESSIONS_DIR}`);
	const running = candidates
		.filter((candidate) => candidate.manifest.status === "running")
		.sort((a, b) => (b.manifest.started_at ?? "").localeCompare(a.manifest.started_at ?? ""));
	if (running.length > 0) return running[0];
	candidates.sort((a, b) => (b.manifest.started_at ?? "").localeCompare(a.manifest.started_at ?? ""));
	return candidates[0];
}

function extractUsage(manifest: ManifestLike) {
	const metadata = manifest.metadata ?? {};
	const usage = (metadata.usage ?? metadata.aggregateUsage ?? {}) as Record<string, unknown>;
	const num = (value: unknown): number | null =>
		typeof value === "number" && Number.isFinite(value) ? value : null;
	return {
		inputTokens: num(usage.inputTokens) ?? num(metadata.tokensIn),
		outputTokens: num(usage.outputTokens) ?? num(metadata.tokensOut),
		cacheReadTokens: num(usage.cacheReadTokens) ?? num(metadata.cacheReads),
		cacheWriteTokens: num(usage.cacheWriteTokens) ?? num(metadata.cacheWrites),
		totalCost: num(usage.totalCost) ?? num(metadata.totalCost),
	};
}

function readConfiguredBudget(provider?: string, model?: string) {
	if (!existsSync(PROVIDERS_PATH)) return undefined;
	try {
		const doc = JSON.parse(readFileSync(PROVIDERS_PATH, "utf8")) as {
			providers?: Record<string, { settings?: Record<string, unknown> }>;
		};
		if (!provider) return undefined;
		const settings = doc.providers?.[provider]?.settings;
		if (!settings) return undefined;
		const localInference = (settings.localInference ?? {}) as Record<string, unknown>;
		return {
			provider,
			model: model ?? (typeof settings.model === "string" ? settings.model : undefined),
			contextWindow: (localInference.contextWindow ?? settings.contextWindow) as number | undefined,
			tokenCountMode: localInference.tokenCountMode as string | undefined,
			tokenCounterPlugin: localInference.tokenCounterPlugin as string | undefined,
		};
	} catch {
		return undefined;
	}
}

function findTokenizerPlugin(): string | undefined {
	const installed = join(KLYNT_DIR, "plugins", "_installed", "local");
	if (existsSync(installed)) {
		const candidates = readdirSync(installed)
			.filter((name) => name.startsWith("deepseek-v41-tokenizer.js"))
			.map((name) => join(installed, name, "deepseek-v41-tokenizer.js"))
			.filter((path) => existsSync(path))
			.sort();
		if (candidates.length > 0) return candidates.at(-1);
	}
	const fallback = join(KLYNT_DIR, "plugins", "deepseek-v41-tokenizer.js");
	return existsSync(fallback) ? fallback : undefined;
}

type TokenCounter = {
	id: string;
	displayName: string;
	count(input: {
		model: string;
		messages: unknown;
		system?: string;
		tools?: unknown;
		engine?: string;
	}): { inputTokens: number; exact?: boolean; fingerprint?: string };
};

async function loadTokenizerCounter(): Promise<{ counter: TokenCounter; path: string } | undefined> {
	const pluginPath = findTokenizerPlugin();
	if (!pluginPath) return undefined;
	const mod = (await import(`${pathToFileURL(pluginPath).href}?t=${statSync(pluginPath).mtimeMs}`)) as {
		setup?: (api: { registerTokenCounter: (counter: TokenCounter) => void }) => void;
	};
	if (typeof mod.setup !== "function") return undefined;
	let counter: TokenCounter | undefined;
	mod.setup({
		registerTokenCounter: (registered) => {
			if (registered.id === "deepseek-v41") counter = registered;
		},
	});
	return counter ? { counter, path: pluginPath } : undefined;
}

interface WatchState {
	sessionId: string;
	seenCompactionIds: string[];
	lastUsage: ReturnType<typeof extractUsage> | null;
	checks: number;
}

function statePaths(sessionId: string) {
	const dir = join(args.stateDir, sessionId);
	return { dir, state: join(dir, "state.json"), log: join(dir, "checks.jsonl") };
}

function loadState(path: string, sessionId: string): WatchState {
	if (existsSync(path)) {
		const parsed = readJsonWithRetry<WatchState>(path, 1);
		if (parsed?.sessionId === sessionId && Array.isArray(parsed.seenCompactionIds)) return parsed;
	}
	return { sessionId, seenCompactionIds: [], lastUsage: null, checks: 0 };
}

const detected = args.session
	? { sessionId: args.session, manifest: readJsonWithRetry<ManifestLike>(manifestPathFor(args.session), 1) ?? {} }
	: detectSession();
const sessionId = detected.sessionId;
const sessionDir = join(SESSIONS_DIR, sessionId);
const manifestPath = manifestPathFor(sessionId);
const manifest = readJsonWithRetry<ManifestLike>(manifestPath, 2) ?? detected.manifest;
const messagesPath = manifest.messages_path?.trim() || join(sessionDir, `${sessionId}.messages.json`);
const sidecarPath = manifest.compaction_path?.trim() || join(sessionDir, `${sessionId}.compaction.json`);

const messagesPayload = readJsonWithRetry<{
	messages?: unknown[];
	system_prompt?: string;
	updated_at?: string;
}>(messagesPath, 3);
const canonicalMessages = (messagesPayload?.messages ?? []) as Parameters<
	typeof projectSessionCompactionState
>[1];

let compactionState: SessionCompactionState | undefined;
let sidecarError: string | undefined;
if (existsSync(sidecarPath)) {
	try {
		compactionState = parseSessionCompactionState(JSON.parse(readFileSync(sidecarPath, "utf8")));
		if (!compactionState) sidecarError = "sidecar failed schema validation";
	} catch (error) {
		sidecarError = error instanceof Error ? error.message : String(error);
	}
}

let workingMessages = canonicalMessages as unknown[];
let projectionValid = false;
if (compactionState) {
	const projected = projectSessionCompactionState(compactionState, canonicalMessages);
	if (projected) {
		workingMessages = projected;
		projectionValid = true;
	}
}

const systemPrompt = compactionState?.system_prompt ?? messagesPayload?.system_prompt ?? "";
const previewMessages = new MessageBuilder(getMessageBuilderOptionsFromEnv()).buildPreviewForApi(
	workingMessages as Parameters<MessageBuilder["buildPreviewForApi"]>[0],
);
function topLevelTextBlocks(message: unknown): string[] {
	if (!message || typeof message !== "object") return [];
	const content = (message as { content?: unknown }).content;
	if (typeof content === "string") return [content];
	if (!Array.isArray(content)) return [];
	return content
		.filter(
			(block): block is { type: string; text: string } =>
				!!block &&
				typeof block === "object" &&
				(block as { type?: unknown }).type === "text" &&
				typeof (block as { text?: unknown }).text === "string",
		)
		.map((block) => block.text);
}
function messageKind(message: unknown): string | undefined {
	if (!message || typeof message !== "object") return undefined;
	const metadata = (message as { metadata?: Record<string, unknown> }).metadata;
	return typeof metadata?.kind === "string" ? metadata.kind : undefined;
}
function countCompactionMarkers(messages: unknown[]) {
	const compactionKinds = new Set([
		"compaction",
		"compaction_summary",
		"compaction_work_summary",
	]);
	let continuityMessages = 0;
	let summaryMessages = 0;
	for (const message of messages) {
		const kind = messageKind(message);
		const texts = topLevelTextBlocks(message);
		const hasContinuityText = texts.some((text) =>
			/^\s*<(?:contextContinuity|CONTEXT_CONTINUITY|contentContinuity)>/.test(text),
		);
		const hasSummaryText = texts.some((text) => /^\s*<contextSummary\b/.test(text));
		if (hasContinuityText) continuityMessages += 1;
		if (hasSummaryText || (kind !== undefined && compactionKinds.has(kind))) {
			summaryMessages += 1;
		}
	}
	return { continuityMessages, summaryMessages };
}
const markerCounts = countCompactionMarkers(previewMessages as unknown[]);
const continuityMarkerCount = markerCounts.continuityMessages;
const summaryMarkerPresent = markerCounts.summaryMessages > 0;

const fileStat = existsSync(sidecarPath) ? statSync(sidecarPath) : undefined;
const compactionId = compactionState
	? `updated_at:${compactionState.updated_at}:count:${compactionState.source_message_count}`
	: fileStat
		? `mtime:${fileStat.mtimeMs}:size:${fileStat.size}`
		: undefined;

const paths = statePaths(sessionId);
mkdirSync(paths.dir, { recursive: true });
if (args.reset) {
	for (const file of [paths.state]) {
		if (existsSync(file)) writeFileSync(file, "", "utf8");
	}
}
const state = loadState(paths.state, sessionId);
if (compactionId && !state.seenCompactionIds.includes(compactionId)) {
	state.seenCompactionIds.push(compactionId);
}
const compactionCount = state.seenCompactionIds.length;

// Token estimates
const charEstimate = estimateRequestInputTokens({
	systemPrompt,
	messages: previewMessages as unknown[],
});
let pluginEstimate:
	| {
			inputTokens: number;
			exact: boolean;
			fingerprint?: string;
			pluginPath: string;
	  }
	| undefined;
let pluginError: string | undefined;
try {
	const loaded = await loadTokenizerCounter();
	if (loaded) {
		const result = loaded.counter.count({
			model: manifest.model ?? "",
			messages: previewMessages,
			system: systemPrompt,
			tools: [],
		});
		pluginEstimate = {
			inputTokens: result.inputTokens,
			exact: result.exact !== false,
			fingerprint: result.fingerprint,
			pluginPath: loaded.path,
		};
	} else {
		pluginError = "deepseek-v41 tokenizer plugin not found";
	}
} catch (error) {
	pluginError = error instanceof Error ? error.message : String(error);
}

const usage = extractUsage(manifest);
const usageDelta = state.lastUsage
	? {
			inputTokens:
				usage.inputTokens !== null && state.lastUsage.inputTokens !== null
					? usage.inputTokens - state.lastUsage.inputTokens
					: null,
			outputTokens:
				usage.outputTokens !== null && state.lastUsage.outputTokens !== null
					? usage.outputTokens - state.lastUsage.outputTokens
					: null,
			cacheReadTokens:
				usage.cacheReadTokens !== null && state.lastUsage.cacheReadTokens !== null
					? usage.cacheReadTokens - state.lastUsage.cacheReadTokens
					: null,
			cacheWriteTokens:
				usage.cacheWriteTokens !== null && state.lastUsage.cacheWriteTokens !== null
					? usage.cacheWriteTokens - state.lastUsage.cacheWriteTokens
					: null,
		}
	: null;

const budget = readConfiguredBudget(manifest.provider, manifest.model);
const snapshot = {
	ts: new Date().toISOString(),
	sessionId,
	source: manifest.source,
	status: manifest.status,
	startedAt: manifest.started_at,
	provider: manifest.provider,
	model: manifest.model,
	check: state.checks + 1,
	compaction: {
		count: compactionCount,
		seenIds: [...state.seenCompactionIds],
		sidecarExists: existsSync(sidecarPath),
		manifestCompactionPath: manifest.compaction_path ?? null,
		projectionValid,
		updatedAt: compactionState?.updated_at ?? null,
		sourceMessageCount: compactionState?.source_message_count ?? null,
		compactedMessageCount: compactionState?.messages?.length ?? null,
		continuityMarkerCount,
		summaryMarkerPresent,
		error: sidecarError ?? null,
	},
	messages: {
		canonical: canonicalMessages.length,
		working: workingMessages.length,
		preview: previewMessages.length,
		messagesFileUpdatedAt: messagesPayload?.updated_at ?? null,
	},
	tokens: {
		plugin: pluginEstimate ?? null,
		pluginError: pluginError ?? null,
		charEstimate,
		systemPromptChars: systemPrompt.length,
		configuredBudget: budget ?? null,
		utilizationVsContextWindowPct:
			budget?.contextWindow && pluginEstimate
				? Number(((pluginEstimate.inputTokens / budget.contextWindow) * 100).toFixed(2))
				: null,
		note: "plugin estimate covers system prompt + preview messages + empty tools; runtime requests add tool schemas and continuity/file-activity notices where applicable",
	},
	usage,
	usageDelta,
};

state.checks += 1;
state.lastUsage = usage;
writeFileSync(paths.state, `${JSON.stringify(state, null, 2)}\n`, "utf8");
writeFileSync(paths.log, `${JSON.stringify(snapshot)}\n`, { flag: "a", encoding: "utf8" });

if (args.json) {
	console.log(JSON.stringify(snapshot, null, 2));
} else {
	const tokens = pluginEstimate
		? `${pluginEstimate.inputTokens}${pluginEstimate.exact ? "" : "~"}`
		: `n/a (${pluginError ?? "no counter"})`;
	const delta = usageDelta
		? `delta input=${usageDelta.inputTokens ?? "?"} output=${usageDelta.outputTokens ?? "?"} cacheRead=${usageDelta.cacheReadTokens ?? "?"}`
		: "delta=baseline";
	console.log(
		[
			`session=${sessionId} source=${manifest.source ?? "?"} status=${manifest.status ?? "?"} check=${snapshot.check}`,
			`compaction count=${compactionCount}/${args.target} sidecar=${snapshot.compaction.sidecarExists} updatedAt=${snapshot.compaction.updatedAt ?? "-"} continuityMarkers=${continuityMarkerCount} summaryMarker=${summaryMarkerPresent}`,
			`messages canonical=${snapshot.messages.canonical} working=${snapshot.messages.working} preview=${snapshot.messages.preview}`,
			`tokens plugin=${tokens} charEstimate=${charEstimate} contextWindow=${budget?.contextWindow ?? "?"} util=${snapshot.tokens.utilizationVsContextWindowPct ?? "?"}%`,
			`usage inputTokens=${usage.inputTokens ?? "?"} outputTokens=${usage.outputTokens ?? "?"} cacheReads=${usage.cacheReadTokens ?? "?"} ${delta}`,
			`state=${paths.state} log=${paths.log}`,
		].join("\n"),
	);
}

if (compactionCount >= args.target) process.exitCode = 2;
