import { isPluginUninstallable, uninstallPlugin as uninstallCorePlugin } from "@cline/core"
import { PluginListResponse, PluginUninstallRequest } from "@shared/proto/klynt/plugins"
import type { Controller } from ".."
import { resolveControllerWorkspacePath } from "../state/workspace-path"
import { buildPluginList, refreshPluginSurfaces, resolvePluginTarget } from "./plugin-helpers"

export async function uninstallPlugin(controller: Controller, request: PluginUninstallRequest): Promise<PluginListResponse> {
	const workspaceRoot = await resolveControllerWorkspacePath(controller)
	const { item } = await resolvePluginTarget(workspaceRoot, {
		id: request.id,
		path: request.path,
		name: request.name,
	})
	if (item.agentPlugin === true) {
		throw new Error(`This plugin is a portable Agent Plugin; remove it from ${item.path} or disable it.`)
	}
	if (!isPluginUninstallable({ path: item.path, name: item.name, workspaceRoot })) {
		throw new Error(`This plugin is a local source file; remove it from ${item.path} or disable it.`)
	}
	const result = await uninstallCorePlugin({
		path: item.path,
		workspaceRoot,
	})
	await refreshPluginSurfaces(controller, `plugin uninstalled: ${result.name}`)
	return buildPluginList(workspaceRoot)
}
