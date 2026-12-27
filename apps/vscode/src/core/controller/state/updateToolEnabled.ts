import { setDisabledTools } from "@cline/core"
import { ToolCatalog, UpdateToolEnabledRequest } from "@shared/proto/cline/state"
import { Controller } from ".."
import { buildToolCatalog } from "./getToolCatalog"

/**
 * Enables or disables a built-in tool in the shared global settings, then
 * returns the refreshed catalog. `disabledTools` is read when a session
 * runtime is built, so changed tools trigger an idle session rebuild.
 */
export async function updateToolEnabled(controller: Controller, request: UpdateToolEnabledRequest): Promise<ToolCatalog> {
	const toolNames = request.toolNames.map((name) => name.trim()).filter(Boolean)
	if (toolNames.length === 0) {
		throw new Error("At least one tool name is required")
	}

	const before = await buildToolCatalog(controller)
	setDisabledTools(toolNames, !request.enabled)
	const after = await buildToolCatalog(controller)

	const beforeEnabled = new Map(before.tools.map((tool) => [tool.id, tool.enabled]))
	const changedToolIds = after.tools.filter((tool) => beforeEnabled.get(tool.id) !== tool.enabled).map((tool) => tool.id)

	if (changedToolIds.length > 0 || before.tools.length !== after.tools.length) {
		controller.handleToolSettingsChanged(`tool settings changed: ${changedToolIds.join(", ") || toolNames.join(", ")}`)
		await controller.postStateToWebview()
	}

	return after
}
