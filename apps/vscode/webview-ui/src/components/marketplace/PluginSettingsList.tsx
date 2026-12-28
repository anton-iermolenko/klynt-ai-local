import { EmptyRequest } from "@shared/proto/klynt/common"
import { PluginInfo, PluginListResponse, PluginToggleRequest, PluginUninstallRequest } from "@shared/proto/klynt/plugins"
import { VSCodeButton } from "@vscode/webview-ui-toolkit/react"
import { RefreshCwIcon, Trash2Icon } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Switch } from "@/components/ui/switch"
import { PluginsServiceClient } from "@/services/grpc-client"

const STATE_LABELS: Record<string, string> = {
	ready: "Enabled",
	disabled: "Disabled",
	failed: "Failed",
	needs_config: "Needs config",
}

function stateLabel(plugin: PluginInfo): string {
	if (!plugin.enabled) {
		return "Disabled"
	}
	return STATE_LABELS[plugin.state] ?? plugin.state
}

function PluginRow({
	plugin,
	busy,
	onToggle,
	onUninstall,
}: {
	plugin: PluginInfo
	busy: boolean
	onToggle: (plugin: PluginInfo) => void
	onUninstall: (plugin: PluginInfo) => void
}) {
	const state = plugin.enabled ? plugin.state : "disabled"
	const capabilities = [...new Set([...(plugin.capabilities ?? []), ...(plugin.tokenCounters ?? []).map(() => "tokenCounter")])]
	return (
		<div
			className="flex flex-col gap-2 border-b border-input-placeholder/10 py-3 last:border-b-0"
			data-testid={`plugin-row-${plugin.id}`}>
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-2">
						<span className="text-sm font-medium">{plugin.displayName || plugin.name}</span>
						<span
							className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
								state === "failed" || state === "needs_config"
									? "bg-vscode-inputValidation-warningBackground text-vscode-foreground"
									: "bg-vscode-badge-background text-vscode-badge-foreground"
							}`}
							data-testid={`plugin-state-${plugin.id}`}>
							{stateLabel(plugin)}
						</span>
						<span className="text-[10px] text-description">
							{plugin.source}
							{plugin.isSample ? " · sample" : ""}
						</span>
					</div>
					<div className="mt-0.5 break-all font-mono text-[11px] text-description">{plugin.path}</div>
				</div>
				<div className="flex shrink-0 items-center gap-2">
					<Switch
						aria-label={`${plugin.enabled ? "Disable" : "Enable"} ${plugin.name}`}
						checked={plugin.enabled}
						data-testid={`plugin-toggle-${plugin.id}`}
						disabled={busy}
						onCheckedChange={() => onToggle(plugin)}
					/>
					{plugin.uninstallable && (
						<VSCodeButton
							appearance="icon"
							aria-label={`Uninstall ${plugin.name}`}
							data-testid={`plugin-uninstall-${plugin.id}`}
							disabled={busy}
							onClick={() => onUninstall(plugin)}
							title={`Uninstall ${plugin.name}`}>
							<Trash2Icon className="h-3.5 w-3.5" />
						</VSCodeButton>
					)}
				</div>
			</div>
			{capabilities.length > 0 && (
				<div className="flex flex-wrap gap-1">
					{capabilities.map((capability) => (
						<span
							className="rounded border border-input-placeholder/20 px-1.5 py-0.5 text-[10px] text-description"
							key={capability}>
							{capability}
						</span>
					))}
				</div>
			)}
			{(plugin.tools ?? []).length > 0 && (
				<ul className="flex flex-col gap-0.5 text-xs" data-testid={`plugin-tools-${plugin.id}`}>
					{(plugin.tools ?? []).map((tool) => (
						<li className="flex items-center justify-between gap-2" key={tool.name}>
							<span className="font-mono">{tool.name}</span>
							<span className="text-description">{tool.enabled ? "enabled" : "disabled"}</span>
						</li>
					))}
				</ul>
			)}
			{(plugin.tokenCounters ?? []).length > 0 && (
				<ul className="flex flex-col gap-0.5 text-xs" data-testid={`plugin-token-counters-${plugin.id}`}>
					{(plugin.tokenCounters ?? []).map((counter) => (
						<li className="flex items-center justify-between gap-2" key={counter}>
							<span>Token counter</span>
							<span className="font-mono">{counter}</span>
						</li>
					))}
				</ul>
			)}
			{plugin.error && (
				<details className="text-xs" data-testid={`plugin-error-${plugin.id}`}>
					<summary className="cursor-pointer text-description">
						{plugin.state === "needs_config" ? "Configuration required" : "Show error"}
					</summary>
					<pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] text-vscode-errorForeground">
						{plugin.error}
					</pre>
				</details>
			)}
		</div>
	)
}

/**
 * Customize > Plugins tab. Lists locally discovered Klynt plugins and portable
 * Agent Plugins, with enable/disable toggles and safe uninstall of installed
 * packages. Installation stays in the CLI / plugin folders.
 */
export const PluginSettingsList = () => {
	const [response, setResponse] = useState<PluginListResponse | undefined>()
	const [loading, setLoading] = useState(true)
	const [error, setError] = useState<string | undefined>()
	const [busyId, setBusyId] = useState<string | undefined>()

	const load = useCallback(async () => {
		setLoading(true)
		setError(undefined)
		try {
			const next = await PluginsServiceClient.listPlugins(EmptyRequest.create({}))
			setResponse(next)
		} catch (err) {
			console.error("Failed to load plugins:", err)
			setError(err instanceof Error ? err.message : "Could not load plugins.")
		} finally {
			setLoading(false)
		}
	}, [])

	useEffect(() => {
		void load()
	}, [load])

	const toggle = useCallback(
		async (plugin: PluginInfo) => {
			if (busyId) {
				return
			}
			setBusyId(plugin.id)
			setError(undefined)
			try {
				const next = await PluginsServiceClient.setPluginEnabled(
					PluginToggleRequest.create({
						id: plugin.id,
						name: plugin.name,
						enabled: !plugin.enabled,
					}),
				)
				setResponse(next)
			} catch (err) {
				console.error(`Failed to update plugin ${plugin.name}:`, err)
				setError(err instanceof Error ? err.message : `Could not update ${plugin.name}.`)
			} finally {
				setBusyId(undefined)
			}
		},
		[busyId],
	)

	const uninstall = useCallback(
		async (plugin: PluginInfo) => {
			if (busyId) {
				return
			}
			if (
				typeof window !== "undefined" &&
				typeof window.confirm === "function" &&
				!window.confirm(`Uninstall ${plugin.name}?`)
			) {
				return
			}
			setBusyId(plugin.id)
			setError(undefined)
			try {
				const next = await PluginsServiceClient.uninstallPlugin(
					PluginUninstallRequest.create({
						id: plugin.id,
						name: plugin.name,
					}),
				)
				setResponse(next)
			} catch (err) {
				console.error(`Failed to uninstall plugin ${plugin.name}:`, err)
				setError(err instanceof Error ? err.message : `Could not uninstall ${plugin.name}.`)
			} finally {
				setBusyId(undefined)
			}
		},
		[busyId],
	)

	const plugins = response?.plugins ?? []
	const clinePlugins = useMemo(() => plugins.filter((plugin) => plugin.kind !== "agent"), [plugins])
	const agentPlugins = useMemo(() => plugins.filter((plugin) => plugin.kind === "agent"), [plugins])

	if (loading && !response) {
		return (
			<div className="text-xs text-description" role="status">
				Loading plugins…
			</div>
		)
	}

	return (
		<div data-testid="plugins-settings-list">
			<div className="mb-3 flex items-start justify-between gap-3">
				<div>
					<div className="text-lg font-medium">Plugins</div>
					<div className="mt-1 text-xs text-description">
						Local plugins extend Klynt with tools, rules, hooks, commands or token counters. Install or update plugins
						from the Klynt CLI or the plugin folders; uninstall is available for installed packages only.
					</div>
				</div>
				<VSCodeButton
					appearance="icon"
					aria-label="Refresh plugins"
					data-testid="plugins-refresh"
					disabled={loading}
					onClick={() => void load()}
					title="Refresh plugins">
					<RefreshCwIcon className="h-3.5 w-3.5" />
				</VSCodeButton>
			</div>
			{error && (
				<div className="mb-3 text-xs text-vscode-errorForeground" role="alert">
					{error}
				</div>
			)}
			{clinePlugins.length > 0 && (
				<div className="mb-4" data-testid="plugins-group-cline">
					<div className="mb-2 text-sm font-normal">Klynt Plugins</div>
					<div className="flex flex-col">
						{clinePlugins.map((plugin) => (
							<PluginRow
								busy={busyId === plugin.id}
								key={plugin.id}
								onToggle={toggle}
								onUninstall={uninstall}
								plugin={plugin}
							/>
						))}
					</div>
				</div>
			)}
			{agentPlugins.length > 0 && (
				<div className="mb-4" data-testid="plugins-group-agent">
					<div className="mb-2 text-sm font-normal">Agent Plugins</div>
					<div className="flex flex-col">
						{agentPlugins.map((plugin) => (
							<PluginRow
								busy={busyId === plugin.id}
								key={plugin.id}
								onToggle={toggle}
								onUninstall={uninstall}
								plugin={plugin}
							/>
						))}
					</div>
				</div>
			)}
			{!loading && plugins.length === 0 && (
				<div className="text-xs text-description" data-testid="plugins-empty-state">
					No plugins found. Add a plugin file to one of these folders:
					<ul className="mt-1 list-disc pl-5 font-mono text-[11px]">
						{(response?.discoveryPaths ?? []).map((discoveryPath) => (
							<li key={discoveryPath}>{discoveryPath}</li>
						))}
					</ul>
					<div className="mt-2">
						Sample plugins include the DeepSeek v4.1 token counting plugin in the Klynt plugins folder.
					</div>
				</div>
			)}
		</div>
	)
}

export default PluginSettingsList
