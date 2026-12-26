import {
	type BuiltinToolAvailabilityContext,
	getCoreBuiltinToolCatalog,
	resolveDisabledToolNames,
	resolveModelToolSettings,
} from "@cline/core"
import { EmptyRequest } from "@shared/proto/cline/common"
import { ToolCatalog, ToolCatalogEntry } from "@shared/proto/cline/state"
import { Controller } from ".."

// VS Code sessions currently hard-disable subagents and agent teams in the
// session factory, so the shared setting cannot turn those tools on here.
// Leave them out rather than showing switches that have no effect.
const VSCODE_UNSUPPORTED_TOOL_IDS = new Set(["spawn_agent", "teams"])

export function buildToolCatalog(controller: Controller): ToolCatalog {
	const modelToolSettings = resolveModelToolSettings()
	const availability = controller.getBuiltinToolAvailability()
	const context: BuiltinToolAvailabilityContext = {
		// Global tool enablement is independent of the current plan/act toggle;
		// evaluate with the full Act preset so plan mode does not present
		// editor as user-disabled.
		mode: "act",
		clientType: "vscode",
		enableSpawnAgent: false,
		enableAgentTeams: false,
		providerId: availability.providerId,
		modelId: availability.modelId,
		disabledToolIds: resolveDisabledToolNames(),
		enabledModelToolIds: new Set(
			Object.entries(modelToolSettings)
				.filter(([, setting]) => setting?.enabled === true)
				.map(([name]) => name),
		),
	}

	const tools = getCoreBuiltinToolCatalog(context)
		.filter((entry) => !VSCODE_UNSUPPORTED_TOOL_IDS.has(entry.id))
		.map((entry) =>
			ToolCatalogEntry.create({
				id: entry.id,
				description: entry.description,
				enabled: entry.defaultEnabled,
				toolNames: [...new Set([entry.id, ...entry.headlessToolNames])],
			}),
		)

	return ToolCatalog.create({ tools })
}

/**
 * Returns the built-in tool catalog for the Customize > Tools tab.
 */
export async function getToolCatalog(controller: Controller, _request: EmptyRequest): Promise<ToolCatalog> {
	return buildToolCatalog(controller)
}
