import type { RequestInputTokenCount } from "@cline/shared";
import {
	DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
	resolveEstimateCompactionBufferTokens,
	resolveLocalInferenceInputTokens,
	resolvePluginCompactionBufferTokens,
	TOKEN_COUNT_PLUGIN_TIMEOUT_MS,
} from "@cline/shared";
import { resolveAgentPluginPathsWithDiagnostics } from "../extensions/plugin/plugin-config-loader";
import { collectPluginContributions } from "../extensions/plugin/plugin-contributions";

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

/** Invoke one installed token counting plugin with a bounded timeout. */
export async function countWithPluginTokenCounter(
	input: PluginTokenCountInput,
): Promise<PluginTokenCountResult> {
	const resolved = resolveAgentPluginPathsWithDiagnostics({
		workspacePath: input.workspacePath,
		cwd: input.cwd,
	});
	const collected = await collectPluginContributions({
		pluginPaths: resolved.paths,
		discoveryFailures: resolved.discoveryFailures,
		workspacePath: input.workspacePath,
		cwd: input.cwd,
		keepAlive: true,
	});
	try {
		const plugins = collected.plugins.filter((plugin) =>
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
						messages: input.messages,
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
	} finally {
		await collected.release?.();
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
