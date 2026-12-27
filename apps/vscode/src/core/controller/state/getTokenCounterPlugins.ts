import { listPluginTokenCounters } from "@cline/core"
import { EmptyRequest } from "@shared/proto/cline/common"
import { TokenCounterPluginEntry, TokenCounterPluginList } from "@shared/proto/cline/state"
import type { Controller } from ".."

export async function getTokenCounterPlugins(_controller: Controller, _request: EmptyRequest): Promise<TokenCounterPluginList> {
	const plugins = await listPluginTokenCounters({})
	return TokenCounterPluginList.create({
		plugins: plugins.map((plugin) =>
			TokenCounterPluginEntry.create({
				id: plugin.id,
				displayName: plugin.displayName,
				pluginName: plugin.pluginName,
				path: plugin.path,
				engines: plugin.engines ?? [],
			}),
		),
	})
}
