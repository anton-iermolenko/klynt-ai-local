import { createCoreSettingsService } from "@cline/core"
import { PluginListResponse, PluginToggleRequest } from "@shared/proto/klynt/plugins"
import type { Controller } from ".."
import { resolveControllerWorkspacePath } from "../state/workspace-path"
import { buildPluginList, refreshPluginSurfaces } from "./plugin-helpers"

export async function setPluginEnabled(controller: Controller, request: PluginToggleRequest): Promise<PluginListResponse> {
	const workspaceRoot = await resolveControllerWorkspacePath(controller)
	const id = request.id?.trim()
	const path = request.path?.trim()
	const name = request.name?.trim()
	if (!id && !path && !name) {
		throw new Error("Plugin identifier is required.")
	}
	await createCoreSettingsService().toggle({
		type: "plugins",
		id: id || undefined,
		path: path || undefined,
		name: name || undefined,
		enabled: request.enabled,
		workspaceRoot: workspaceRoot || undefined,
		cwd: workspaceRoot || process.cwd(),
		includePluginTools: false,
	})
	await refreshPluginSurfaces(controller, `plugin settings changed: ${name ?? path ?? id}`)
	return buildPluginList(workspaceRoot)
}
