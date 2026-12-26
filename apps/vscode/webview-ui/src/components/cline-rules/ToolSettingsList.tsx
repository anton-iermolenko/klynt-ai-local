import { EmptyRequest } from "@shared/proto/cline/common"
import { ToolCatalogEntry, UpdateToolEnabledRequest } from "@shared/proto/cline/state"
import React, { useCallback, useEffect, useState } from "react"
import { Switch } from "@/components/ui/switch"
import { StateServiceClient } from "@/services/grpc-client"

const TOOL_GROUPS: Array<{ title: string; ids: string[] }> = [
	{
		title: "Core",
		ids: ["read_files", "search_codebase", "run_commands", "wait_for_process", "skills", "ask_question"],
	},
	{ title: "Editing", ids: ["editor"] },
	{ title: "Web", ids: ["web_search", "web_pages"] },
]

const GROUPED_TOOL_IDS = new Set(TOOL_GROUPS.flatMap((group) => group.ids))

interface ToolSettingsListProps {
	active: boolean
}

/**
 * Customize > Tools tab. Mirrors the CLI's tool enable/disable list using the
 * shared global `disabledTools` / `tools.<name>.enabled` settings.
 */
export const ToolSettingsList: React.FC<ToolSettingsListProps> = ({ active }) => {
	const [tools, setTools] = useState<ToolCatalogEntry[]>([])
	const [loaded, setLoaded] = useState(false)
	const [loading, setLoading] = useState(false)
	const [savingToolId, setSavingToolId] = useState<string | undefined>()
	const [error, setError] = useState<string | undefined>()

	const load = useCallback(async () => {
		setLoading(true)
		try {
			const response = await StateServiceClient.getToolCatalog(EmptyRequest.create({}))
			setTools(response.tools)
			setError(undefined)
		} catch (err) {
			console.error("Failed to load tool catalog:", err)
			setError("Could not load tools.")
		} finally {
			setLoading(false)
			setLoaded(true)
		}
	}, [])

	useEffect(() => {
		if (active) {
			void load()
		}
	}, [active, load])

	const toggleTool = useCallback(
		async (tool: ToolCatalogEntry) => {
			if (savingToolId) {
				return
			}
			const nextEnabled = !tool.enabled
			setSavingToolId(tool.id)
			setError(undefined)
			setTools((current) => current.map((entry) => (entry.id === tool.id ? { ...entry, enabled: nextEnabled } : entry)))
			try {
				const response = await StateServiceClient.updateToolEnabled(
					UpdateToolEnabledRequest.create({ toolNames: tool.toolNames, enabled: nextEnabled }),
				)
				setTools(response.tools)
			} catch (err) {
				console.error(`Failed to update tool ${tool.id}:`, err)
				setTools((current) =>
					current.map((entry) => (entry.id === tool.id ? { ...entry, enabled: tool.enabled } : entry)),
				)
				setError(`Could not update ${tool.id}.`)
			} finally {
				setSavingToolId(undefined)
			}
		},
		[savingToolId],
	)

	if (loading && !loaded) {
		return (
			<div className="text-xs text-description" role="status">
				Loading tools…
			</div>
		)
	}

	const enabledCount = tools.filter((tool) => tool.enabled).length
	const ungroupedTools = tools.filter((tool) => !GROUPED_TOOL_IDS.has(tool.id))

	return (
		<div data-testid="tools-settings-list">
			{error && (
				<div className="mb-3 text-xs text-vscode-errorForeground" role="alert">
					{error}
				</div>
			)}
			<div className="mb-3 text-xs text-description">
				{enabledCount} of {tools.length} tools enabled. Changes are saved to the shared Klynt settings and apply to
				new sessions.
			</div>
			{[...TOOL_GROUPS, { title: "Other", ids: ungroupedTools.map((tool) => tool.id) }]
				.map((group) => ({
					...group,
					tools: tools.filter((tool) => group.ids.includes(tool.id)),
				}))
				.filter((group) => group.tools.length > 0)
				.map((group) => (
					<div className="mb-3" key={group.title}>
						<div className="mb-2 text-sm font-normal">{group.title}</div>
						<div className="flex flex-col gap-0">
							{group.tools.map((tool) => (
								<div
									className="flex items-start justify-between gap-3 border-b border-input-placeholder/10 py-2 last:border-b-0"
									data-testid={`tool-row-${tool.id}`}
									key={tool.id}>
									<div className="min-w-0">
										<div className="font-mono text-xs">{tool.id}</div>
										<div className="mt-0.5 text-xs text-description">{tool.description}</div>
									</div>
									<Switch
										aria-label={`Enable ${tool.id}`}
										checked={tool.enabled}
										data-testid={`tool-toggle-${tool.id}`}
										disabled={savingToolId !== undefined}
										onCheckedChange={() => void toggleTool(tool)}
									/>
								</div>
							))}
						</div>
					</div>
				))}
			{loaded && tools.length === 0 && !error && (
				<div className="text-xs text-description">No configurable tools are available.</div>
			)}
		</div>
	)
}

export default ToolSettingsList
