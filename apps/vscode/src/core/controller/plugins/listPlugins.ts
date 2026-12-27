import { PluginListResponse } from "@shared/proto/cline/plugins"
import type { Controller } from ".."
import { resolveControllerWorkspacePath } from "../state/workspace-path"
import { buildPluginList } from "./plugin-helpers"

export async function listPlugins(controller: Controller, _request: unknown): Promise<PluginListResponse> {
	const workspacePath = await resolveControllerWorkspacePath(controller)
	return buildPluginList(workspacePath)
}
