import { existsSync } from "node:fs"
import { basename } from "node:path"
import {
	type BuiltinToolAvailabilityContext,
	getCoreBuiltinToolCatalog,
	listPluginToolsWithDiagnostics,
	type PluginInitializationFailure,
	resolveAgentPluginPathsWithDiagnostics,
	resolveDisabledPluginPaths,
	resolveDisabledToolNames,
	resolveModelToolSettings,
} from "@cline/core"
import { EmptyRequest } from "@shared/proto/cline/common"
import { ToolCatalog, ToolCatalogEntry } from "@shared/proto/cline/state"
import { Controller } from ".."
import { resolveControllerWorkspacePath } from "./workspace-path"

function pluginNameFromPath(pluginPath: string): string {
	return basename(pluginPath).replace(/\.(?:ts|js|mjs|cjs)$/i, "")
}

function failureRow(pluginName: string, failure: PluginInitializationFailure): ToolCatalogEntry {
	const reason = failure.message ? `Failed during ${failure.phase}: ${failure.message}` : "Plugin failed to initialize."
	return ToolCatalogEntry.create({
		id: `plugin:${pluginName}:error`,
		description: "Plugin failed to load. Inspect it in Plugins for details.",
		enabled: false,
		toolNames: [],
		source: "plugin",
		pluginName,
		available: false,
		unsupportedReason: reason,
	})
}

async function buildPluginToolCatalogEntries(workspacePath: string): Promise<ToolCatalogEntry[]> {
	const report = await listPluginToolsWithDiagnostics({ workspacePath, cwd: workspacePath })
	const entries: ToolCatalogEntry[] = []
	const seenPluginRows = new Set<string>()
	for (const tool of report.tools) {
		entries.push(
			ToolCatalogEntry.create({
				id: `plugin:${tool.pluginName}:${tool.name}`,
				description: tool.description ?? `Tool provided by the ${tool.pluginName} plugin.`,
				enabled: tool.enabled,
				toolNames: [tool.name],
				source: "plugin",
				pluginName: tool.pluginName,
				available: true,
			}),
		)
		seenPluginRows.add(`${tool.pluginName}:tool`)
	}
	for (const plugin of report.plugins) {
		if (plugin.state !== "failed" && !plugin.lastError) {
			continue
		}
		const key = `${plugin.pluginName}:error`
		if (seenPluginRows.has(key)) {
			continue
		}
		seenPluginRows.add(key)
		const reason = plugin.lastError
			? `Failed during ${plugin.lastError.phase}: ${plugin.lastError.message}`
			: "Plugin failed to initialize."
		entries.push(
			ToolCatalogEntry.create({
				id: `plugin:${plugin.pluginName}:error`,
				description: "Plugin failed to load. Inspect it in Plugins for details.",
				enabled: false,
				toolNames: [],
				source: "plugin",
				pluginName: plugin.pluginName,
				available: false,
				unsupportedReason: reason,
			}),
		)
	}
	for (const failure of report.failures) {
		const pluginName = pluginNameFromPath(failure.pluginPath)
		const key = `${pluginName}:error`
		if (seenPluginRows.has(key)) {
			continue
		}
		seenPluginRows.add(key)
		entries.push(failureRow(pluginName, failure))
	}
	const allPluginPaths = new Set(
		resolveAgentPluginPathsWithDiagnostics({ workspacePath, cwd: workspacePath, includeDisabled: true }).paths,
	)
	const disabledPaths = [...resolveDisabledPluginPaths()].filter(
		(pluginPath) => allPluginPaths.has(pluginPath) && existsSync(pluginPath),
	)
	for (const pluginPath of disabledPaths) {
		const pluginName = pluginNameFromPath(pluginPath)
		const key = `${pluginName}:error`
		if (seenPluginRows.has(key) || entries.some((entry) => entry.pluginName === pluginName)) {
			continue
		}
		seenPluginRows.add(key)
		entries.push(
			ToolCatalogEntry.create({
				id: `plugin:${pluginName}:disabled`,
				description: "Plugin disabled. Enable it in Plugins to use its tools.",
				enabled: false,
				toolNames: [],
				source: "plugin",
				pluginName,
				available: false,
				unsupportedReason: "Plugin is disabled.",
			}),
		)
	}
	return entries
}

export async function buildToolCatalog(controller: Controller): Promise<ToolCatalog> {
	const modelToolSettings = resolveModelToolSettings()
	const availability = controller.getBuiltinToolAvailability()
	const context: BuiltinToolAvailabilityContext = {
		// Global tool enablement is independent of the current plan/act toggle;
		// evaluate with the full Act preset so plan mode does not present
		// editor as user-disabled.
		mode: "act",
		clientType: "vscode",
		enableSpawnAgent: true,
		enableAgentTeams: true,
		providerId: availability.providerId,
		modelId: availability.modelId,
		disabledToolIds: resolveDisabledToolNames(),
		enabledModelToolIds: new Set(
			Object.entries(modelToolSettings)
				.filter(([, setting]) => setting?.enabled === true)
				.map(([name]) => name),
		),
	}

	const builtinTools = getCoreBuiltinToolCatalog(context).map((entry) =>
		ToolCatalogEntry.create({
			id: entry.id,
			description: entry.description,
			enabled: entry.defaultEnabled,
			toolNames: [...new Set([entry.id, ...entry.headlessToolNames])],
			source: "builtin",
			available: true,
		}),
	)
	const workspacePath = (await resolveControllerWorkspacePath(controller)) ?? process.cwd()
	let pluginTools: ToolCatalogEntry[] = []
	try {
		pluginTools = await buildPluginToolCatalogEntries(workspacePath)
	} catch (error) {
		// Plugin inspection must not hide built-in tools.
		pluginTools = [
			ToolCatalogEntry.create({
				id: "plugin:inspection:error",
				description: "Plugin inspection failed. Check plugin diagnostics.",
				enabled: false,
				toolNames: [],
				source: "plugin",
				available: false,
				unsupportedReason: error instanceof Error ? error.message : String(error),
			}),
		]
	}

	return ToolCatalog.create({ tools: [...builtinTools, ...pluginTools] })
}

/**
 * Returns the built-in tool catalog for the Customize > Tools tab.
 */
export async function getToolCatalog(controller: Controller, _request: EmptyRequest): Promise<ToolCatalog> {
	return buildToolCatalog(controller)
}
