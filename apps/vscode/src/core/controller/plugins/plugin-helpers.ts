import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve, sep } from "node:path"
import {
	type CoreSettingsItem,
	createCoreSettingsService,
	isPluginUninstallable,
	resolveBundledSamplePluginsDirectory,
	resolvePluginConfigSearchPaths,
} from "@cline/core"
import { PluginInfo, PluginListResponse, PluginToolInfo } from "@shared/proto/cline/plugins"
import type { Controller } from ".."

const SAMPLE_PLUGIN_NAMES = new Set(["searxng-search", "deepseek-v41-tokenizer"])
const ANSI_ESCAPE_PATTERN = new RegExp(`${String.fromCharCode(27)}[[][0-9;]*m`, "g")

export function pluginIdentity(item: CoreSettingsItem): string {
	if (item.agentPlugin === true) {
		return item.name
	}
	return createHash("sha1").update(item.path).digest("hex").slice(0, 16)
}

function displayPath(filePath: string): string {
	const home = homedir()
	if (home && filePath.startsWith(home)) {
		return `~${filePath.slice(home.length)}`
	}
	return filePath
}

function sanitizePluginError(error: string | undefined): string | undefined {
	if (!error) {
		return undefined
	}
	// Keep diagnostics actionable without echoing credential-like values.
	const sanitized = error
		.replace(ANSI_ESCAPE_PATTERN, "")
		.replace(/(bearer\s+)[^\s,;]+/gi, "$1[redacted]")
		.replace(/((?:api[_-]?key|token|secret|password)\s*[:=]\s*)[^\s,;]+/gi, "$1[redacted]")
		.trim()
	return sanitized.length > 500 ? `${sanitized.slice(0, 497)}...` : sanitized
}

function searxngConfigPresent(): boolean {
	const configPath =
		process.env.CLINE_SEARXNG_CONFIG?.trim() ||
		join(process.env.CLINE_DIR?.trim() || join(homedir(), ".cline"), "searxng.json")
	if (!existsSync(configPath)) {
		return false
	}
	try {
		const parsed = JSON.parse(readFileSync(configPath, "utf8")) as { baseUrl?: unknown }
		if (typeof parsed.baseUrl !== "string" || !parsed.baseUrl.trim()) {
			return false
		}
		const url = new URL(parsed.baseUrl)
		return url.protocol === "http:" || url.protocol === "https:"
	} catch {
		return false
	}
}

function tokenizerFixturePresent(pluginPath: string | undefined): boolean {
	const configured = process.env.DEEPSEEK_V41_TOKENIZER_PATH?.trim()
	if (configured) {
		return existsSync(configured)
	}
	const clineDir = process.env.CLINE_DIR?.trim() || join(homedir(), ".cline")
	if (existsSync(join(clineDir, "data", "tokenizers", "deepseek-v41", "tokenizer.json"))) {
		return true
	}
	// Bundled and source-adjacent copies carry the fixture beside the plugin file.
	return Boolean(pluginPath && existsSync(join(dirname(pluginPath), "deepseek-v41-tokenizer", "tokenizer.json")))
}

function pluginNeedsConfig(item: CoreSettingsItem): string | undefined {
	const lower = item.name.toLowerCase()
	if (lower.includes("searxng-search") && !searxngConfigPresent()) {
		return "Set baseUrl in searxng.json (or CLINE_SEARXNG_CONFIG) to use SearXNG search."
	}
	if (lower.includes("deepseek-v41-tokenizer") && !tokenizerFixturePresent(item.path)) {
		return "Tokenizer fixture is missing. Add data/tokenizers/deepseek-v41/tokenizer.json or set DEEPSEEK_V41_TOKENIZER_PATH."
	}
	return undefined
}

function isBundledSamplePluginPath(pluginPath: string): boolean {
	try {
		const bundledDirectory = resolveBundledSamplePluginsDirectory()
		if (!bundledDirectory) {
			return false
		}
		const root = resolve(bundledDirectory)
		const normalized = resolve(pluginPath)
		return normalized === root || normalized.startsWith(`${root}${sep}`)
	} catch {
		return false
	}
}

function pluginSource(item: CoreSettingsItem): string {
	if (item.source === "workspace" || item.source === "workspace-plugin") {
		return "workspace"
	}
	if (isBundledSamplePluginPath(item.path)) {
		return "bundled"
	}
	if (item.path.includes(`${join("plugins", "_installed")}`) || item.path.includes("/_installed/")) {
		return "installed"
	}
	return "global"
}

function isSamplePlugin(item: CoreSettingsItem): boolean {
	const candidates = [item.name, basename(item.path), basename(item.path).replace(/\.(?:ts|js|mjs|cjs)$/i, "")]
	return candidates.some((candidate) => SAMPLE_PLUGIN_NAMES.has(candidate))
}

function toPluginInfo(item: CoreSettingsItem, pluginTools: CoreSettingsItem[], workspaceRoot: string): PluginInfo {
	const contributions = item.contributions
	const enabled = item.enabled !== false
	const toolsByName = new Map(
		pluginTools
			.filter((tool) => tool.pluginName === item.name || tool.pluginPath === item.path)
			.map((tool) => [tool.name, tool]),
	)
	const contributionTools = contributions?.tools ?? []
	const toolNames = [...new Set([...contributionTools, ...toolsByName.keys()])]
	const tools = toolNames.map((name) => {
		const summary = toolsByName.get(name)
		return PluginToolInfo.create({
			name,
			description: summary?.description,
			enabled: enabled && summary?.enabled !== false,
		})
	})
	const tokenCounters = [...(contributions?.tokenCounters ?? [])]
	const capabilities = new Set(contributions?.capabilities ?? [])
	if (tokenCounters.length > 0) {
		capabilities.add("tokenCounter")
	}
	const failed = contributions?.inspectionStatus === "failed"
	const needsConfig = enabled && !failed ? pluginNeedsConfig(item) : undefined
	const state = !enabled ? "disabled" : failed ? "failed" : needsConfig ? "needs_config" : "ready"
	const error = failed
		? sanitizePluginError(item.loadError ?? "Plugin failed to initialize.")
		: needsConfig
			? sanitizePluginError(needsConfig)
			: undefined
	let uninstallable = false
	if (item.agentPlugin !== true) {
		try {
			uninstallable = isPluginUninstallable({ path: item.path, workspaceRoot })
		} catch {
			uninstallable = false
		}
	}
	return PluginInfo.create({
		id: pluginIdentity(item),
		name: item.name,
		displayName: item.name,
		path: displayPath(item.path),
		source: pluginSource(item),
		kind: item.agentPlugin === true ? "agent" : "cline",
		enabled,
		state,
		error,
		capabilities: [...capabilities].sort(),
		tools,
		tokenCounters,
		uninstallable,
		isSample: isSamplePlugin(item),
	})
}

function sortPlugins(plugins: PluginInfo[]): PluginInfo[] {
	return plugins.sort((left, right) => left.displayName.localeCompare(right.displayName) || left.id.localeCompare(right.id))
}

export async function buildPluginList(workspaceRoot?: string): Promise<PluginListResponse> {
	const root = workspaceRoot?.trim() || ""
	const snapshot = await createCoreSettingsService().list({
		workspaceRoot: root || undefined,
		cwd: root || process.cwd(),
		includePluginTools: true,
	})
	const clinePlugins = snapshot.plugins.filter((plugin) => plugin.agentPlugin !== true)
	const agentPlugins = snapshot.plugins.filter((plugin) => plugin.agentPlugin === true)
	const plugins = [
		...clinePlugins.map((plugin) => toPluginInfo(plugin, snapshot.tools, root)),
		...agentPlugins.map((plugin) => toPluginInfo(plugin, snapshot.tools, root)),
	]
	const discoveryPaths = resolvePluginConfigSearchPaths(root || undefined).map(displayPath)
	return PluginListResponse.create({
		plugins: sortPlugins(plugins),
		discoveryPaths,
	})
}

export async function resolvePluginTarget(
	workspaceRoot: string | undefined,
	request: { id?: string; path?: string; name?: string },
): Promise<{ item: CoreSettingsItem; root: string }> {
	const root = workspaceRoot?.trim() || ""
	const snapshot = await createCoreSettingsService().list({
		workspaceRoot: root || undefined,
		cwd: root || process.cwd(),
		includePluginTools: false,
	})
	const id = request.id?.trim()
	const pluginPath = request.path?.trim()
	const name = request.name?.trim()
	const item = snapshot.plugins.find(
		(candidate) =>
			(id && (pluginIdentity(candidate) === id || candidate.id === id)) ||
			(pluginPath && candidate.path === pluginPath) ||
			(name && candidate.name === name),
	)
	if (!item) {
		throw new Error(`Unknown plugin: ${pluginPath ?? name ?? id ?? "(missing target)"}`)
	}
	return { item, root }
}

export async function refreshPluginSurfaces(controller: Controller, description: string): Promise<void> {
	try {
		controller.handleToolSettingsChanged?.(description)
	} catch {
		// Session refresh is best-effort if the controller is still disposing.
	}
	try {
		await controller.invalidateUserInstructionService?.()
	} catch {
		// Cache invalidation must not hide a successful plugin mutation.
	}
	try {
		await controller.postStateToWebview?.()
	} catch {
		// State posting is scheduled elsewhere; ignore transient failures.
	}
}
