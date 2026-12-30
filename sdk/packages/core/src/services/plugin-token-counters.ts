import type { AgentMessage, RequestInputTokenCount } from "@cline/shared";
import {
	DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
	resolveEstimateCompactionBufferTokens,
	resolveLocalInferenceInputTokens,
	resolvePluginCompactionBufferTokens,
	TOKEN_COUNT_PLUGIN_TIMEOUT_MS,
} from "@cline/shared";
import {
	resolveAgentPluginPathsWithDiagnostics,
	resolvePluginExecutionMode,
} from "../extensions/plugin/plugin-config-loader";
import {
	type CollectPluginContributionsResult,
	collectPluginContributions,
} from "../extensions/plugin/plugin-contributions";
import { fingerprintPluginSources } from "../extensions/plugin/plugin-module-import";
import { agentMessagesToMessages } from "../runtime/config/agent-message-codec";

export interface PluginTokenCounterSummary {
	id: string;
	displayName: string;
	pluginName: string;
	path: string;
	engines?: string[];
}

export interface PluginTokenCountInput {
	model: string;
	messages: unknown;
	system?: string;
	tools?: unknown;
	engine: string;
	baseUrl?: string;
	workspacePath?: string;
	cwd?: string;
	pluginId: string;
}

export interface PluginTokenCountResult {
	inputTokens: number;
	exact: boolean;
	fingerprint?: string;
	pluginId: string;
	pluginName: string;
}

function boundedTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error(`Token counter plugin timed out after ${ms}ms`)),
			ms,
		);
		timer.unref?.();
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

/** List token counting plugins from the regular plugin search roots. */
export async function listPluginTokenCounters(input: {
	workspacePath?: string;
	cwd?: string;
}): Promise<PluginTokenCounterSummary[]> {
	const resolved = resolveAgentPluginPathsWithDiagnostics({
		workspacePath: input.workspacePath,
		cwd: input.cwd,
	});
	if (resolved.paths.length === 0) return [];
	const collected = await collectPluginContributions({
		pluginPaths: resolved.paths,
		discoveryFailures: resolved.discoveryFailures,
		workspacePath: input.workspacePath,
		cwd: input.cwd,
	});
	return collected.plugins.flatMap((plugin) =>
		plugin.tokenCounters.map((counter) => ({
			id: counter.id,
			displayName: counter.displayName,
			pluginName: plugin.pluginName,
			path: plugin.pluginPath,
			...(counter.engines ? { engines: [...counter.engines] } : {}),
		})),
	);
}

const MAX_WARM_PLUGIN_TOKEN_COUNTER_HOSTS = 4;
/**
 * How long a loaded token counter plugin host stays warm with no calls in
 * flight. Spawning a sandbox worker, importing the plugin and parsing a
 * multi-megabyte tokenizer costs seconds; reusing the warm host makes
 * repeated counts (compaction chunk planning, per-request preflights)
 * milliseconds.
 */
const DEFAULT_PLUGIN_TOKEN_COUNTER_HOST_IDLE_MS = 60_000;

type WarmPluginTokenCounterHost = {
	key: string;
	collected: CollectPluginContributionsResult;
	inFlight: number;
	idleTimer?: NodeJS.Timeout;
	released: boolean;
};

const warmPluginTokenCounterHosts = new Map<
	string,
	WarmPluginTokenCounterHost
>();
const pendingPluginTokenCounterHosts = new Map<
	string,
	Promise<WarmPluginTokenCounterHost>
>();

function buildWarmHostKey(input: {
	pluginPaths: ReadonlyArray<string>;
	workspacePath?: string;
	cwd?: string;
}): string {
	return JSON.stringify({
		mode: resolvePluginExecutionMode(),
		workspacePath: input.workspacePath ?? null,
		cwd: input.cwd ?? null,
		// Source fingerprints so an edit to a plugin invalidates its host.
		plugins: input.pluginPaths.map(
			(pluginPath) => `${pluginPath}:${fingerprintPluginSources(pluginPath)}`,
		),
	});
}

async function releaseWarmHost(
	host: WarmPluginTokenCounterHost,
): Promise<void> {
	if (host.released) return;
	host.released = true;
	if (host.idleTimer) {
		clearTimeout(host.idleTimer);
		host.idleTimer = undefined;
	}
	if (warmPluginTokenCounterHosts.get(host.key) === host) {
		warmPluginTokenCounterHosts.delete(host.key);
	}
	try {
		await host.collected.release?.();
	} catch {
		// Releasing is best-effort; the worker is torn down either way.
	}
}

function scheduleWarmHostIdleRelease(host: WarmPluginTokenCounterHost): void {
	if (host.released || host.inFlight > 0) return;
	if (host.idleTimer) clearTimeout(host.idleTimer);
	const timer = setTimeout(() => {
		host.idleTimer = undefined;
		if (host.inFlight === 0) void releaseWarmHost(host);
	}, DEFAULT_PLUGIN_TOKEN_COUNTER_HOST_IDLE_MS);
	timer.unref?.();
	host.idleTimer = timer;
}

async function makeWarmHostRoom(): Promise<void> {
	if (warmPluginTokenCounterHosts.size < MAX_WARM_PLUGIN_TOKEN_COUNTER_HOSTS) {
		return;
	}
	for (const host of [...warmPluginTokenCounterHosts.values()]) {
		if (host.inFlight === 0) {
			await releaseWarmHost(host);
			return;
		}
	}
}

async function acquireWarmPluginTokenCounterHost(input: {
	pluginPaths: ReadonlyArray<string>;
	discoveryFailures: ReadonlyArray<{ pluginPath: string; error: unknown }>;
	workspacePath?: string;
	cwd?: string;
}): Promise<WarmPluginTokenCounterHost> {
	const key = buildWarmHostKey(input);
	const existing = warmPluginTokenCounterHosts.get(key);
	if (existing && !existing.released) {
		// Refresh LRU position and keep the idle release from racing this use.
		if (existing.idleTimer) {
			clearTimeout(existing.idleTimer);
			existing.idleTimer = undefined;
		}
		warmPluginTokenCounterHosts.delete(key);
		warmPluginTokenCounterHosts.set(key, existing);
		return existing;
	}
	const pending = pendingPluginTokenCounterHosts.get(key);
	if (pending) return pending;
	const load = (async () => {
		const collected = await collectPluginContributions({
			pluginPaths: [...input.pluginPaths],
			discoveryFailures: [...input.discoveryFailures],
			workspacePath: input.workspacePath,
			cwd: input.cwd,
			keepAlive: true,
			unrefWhenIdle: true,
		});
		await makeWarmHostRoom();
		const host: WarmPluginTokenCounterHost = {
			key,
			collected,
			inFlight: 0,
			released: false,
		};
		warmPluginTokenCounterHosts.set(key, host);
		return host;
	})();
	pendingPluginTokenCounterHosts.set(key, load);
	try {
		return await load;
	} finally {
		pendingPluginTokenCounterHosts.delete(key);
	}
}

/** Release every warm token counter host (tests and host teardown). */
export async function releasePluginTokenCounterHosts(): Promise<void> {
	const hosts = [...warmPluginTokenCounterHosts.values()];
	warmPluginTokenCounterHosts.clear();
	await Promise.all(hosts.map((host) => releaseWarmHost(host)));
}

function isAgentMessagePart(part: unknown): boolean {
	if (!part || typeof part !== "object") return false;
	const type = (part as { type?: unknown }).type;
	return type === "reasoning" || type === "tool-call" || type === "tool-result";
}

/**
 * Token counter plugins are defined over canonical transcript messages: content
 * blocks of type `text`, `thinking`, `tool_use` and `tool_result`. Model
 * requests carry `AgentMessage` parts instead (`reasoning`, `tool-call`,
 * `tool-result`, role `tool`), which a canonical-block parser silently skips —
 * dropping all reasoning and tool-call tokens from the count. Normalize those
 * requests back to canonical blocks before invoking the plugin.
 */
export function normalizePluginTokenCountMessages(messages: unknown): unknown {
	if (!Array.isArray(messages)) return messages;
	let changed = false;
	const normalized: unknown[] = [];
	for (const message of messages) {
		if (!message || typeof message !== "object") {
			normalized.push(message);
			continue;
		}
		const role = (message as { role?: unknown }).role;
		const content = (message as { content?: unknown }).content;
		const isAgentMessage =
			Array.isArray(content) &&
			(role === "tool" || content.some(isAgentMessagePart));
		if (isAgentMessage) {
			changed = true;
			normalized.push(...agentMessagesToMessages([message as AgentMessage]));
			continue;
		}
		normalized.push(message);
	}
	return changed ? normalized : messages;
}

/** Invoke one installed token counting plugin with a bounded timeout. */
export async function countWithPluginTokenCounter(
	input: PluginTokenCountInput,
): Promise<PluginTokenCountResult> {
	const resolved = resolveAgentPluginPathsWithDiagnostics({
		workspacePath: input.workspacePath,
		cwd: input.cwd,
	});
	let host = await acquireWarmPluginTokenCounterHost({
		pluginPaths: resolved.paths,
		discoveryFailures: resolved.discoveryFailures,
		workspacePath: input.workspacePath,
		cwd: input.cwd,
	});
	while (host.released) {
		host = await acquireWarmPluginTokenCounterHost({
			pluginPaths: resolved.paths,
			discoveryFailures: resolved.discoveryFailures,
			workspacePath: input.workspacePath,
			cwd: input.cwd,
		});
	}
	host.inFlight += 1;
	if (host.idleTimer) {
		clearTimeout(host.idleTimer);
		host.idleTimer = undefined;
	}
	let hostFailed = false;
	try {
		const plugins = host.collected.plugins.filter((plugin) =>
			plugin.tokenCounters.some((counter) => counter.id === input.pluginId),
		);
		if (plugins.length === 0) {
			throw new Error(
				`Token counting plugin "${input.pluginId}" is not installed or not enabled. Install the plugin or choose Fixed estimate.`,
			);
		}
		const plugin = plugins[0]!;
		const counter = plugin.tokenCounters.find(
			(candidate) => candidate.id === input.pluginId,
		)!;
		if (counter.engines && !counter.engines.includes(input.engine))
			throw new Error(
				`Token counting plugin "${counter.displayName}" does not support the ${input.engine} engine.`,
			);
		const result = await boundedTimeout(
			Promise.resolve(
				counter.count(
					{
						model: input.model,
						messages: normalizePluginTokenCountMessages(input.messages),
						...(input.system !== undefined ? { system: input.system } : {}),
						...(input.tools !== undefined ? { tools: input.tools } : {}),
						engine: input.engine,
						...(input.baseUrl ? { baseUrl: input.baseUrl } : {}),
					},
					{
						cwd: input.cwd ?? input.workspacePath,
						...(input.workspacePath
							? { workspaceInfo: { rootPath: input.workspacePath } }
							: {}),
					},
				),
			),
			TOKEN_COUNT_PLUGIN_TIMEOUT_MS,
		);
		if (
			!result ||
			!Number.isSafeInteger(result.inputTokens) ||
			result.inputTokens < 0
		)
			throw new Error(
				`Token counting plugin "${counter.displayName}" returned an invalid token count.`,
			);
		return {
			inputTokens: result.inputTokens,
			exact: result.exact !== false,
			...(result.fingerprint ? { fingerprint: result.fingerprint } : {}),
			pluginId: counter.id,
			pluginName: plugin.pluginName,
		};
	} catch (error) {
		// A failed call may have killed or poisoned the worker; drop the warm
		// host so the next call loads a fresh one.
		hostFailed = true;
		throw error;
	} finally {
		host.inFlight -= 1;
		if (hostFailed) {
			if (warmPluginTokenCounterHosts.get(host.key) === host) {
				warmPluginTokenCounterHosts.delete(host.key);
			}
			if (host.inFlight === 0) await releaseWarmHost(host);
			else scheduleWarmHostIdleRelease(host);
		} else {
			scheduleWarmHostIdleRelease(host);
		}
	}
}

/** Normalize a plugin result into the runtime measurement contract. */
export function pluginTokenCountToMeasurement(
	result: PluginTokenCountResult,
	input: {
		modelId: string;
		contextWindow: number;
		maxOutputTokens: number;
		compactionBufferTokens?: number;
	},
): RequestInputTokenCount {
	const maxOutputTokens = input.maxOutputTokens;
	const maxInputTokens = resolveLocalInferenceInputTokens({
		contextWindow: input.contextWindow,
		maxOutputTokens,
		nativeCounting: result.exact,
	})!;
	return {
		inputTokens: result.inputTokens,
		source: "plugin",
		fingerprint:
			result.fingerprint ?? `${result.pluginId}:${result.inputTokens}`,
		budgetRevision: `${result.pluginId}:${input.contextWindow}:${maxOutputTokens}`,
		contextWindow: input.contextWindow,
		maxInputTokens,
		maxOutputTokens,
		// Exact plugin counts default to a context-scaled margin that absorbs
		// residual plugin/server drift; inexact plugin results fall back to the
		// caller-provided margin or the larger context-scaled estimate margin.
		compactionBufferTokens: result.exact
			? resolvePluginCompactionBufferTokens(input.contextWindow)
			: (input.compactionBufferTokens ??
				resolveEstimateCompactionBufferTokens(input.contextWindow)),
		serverBoundaryTokens: 1,
	};
}

export const DEFAULT_PLUGIN_ESTIMATE_CHARS_PER_TOKEN =
	DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN;
