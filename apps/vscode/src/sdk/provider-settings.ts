// Shared ProviderSettingsManager access for the SDK adapter layer.
//
// Provider settings live in the SDK's providers.json store under the Klynt data
// directory. There is no legacy globalState/secrets migration: fresh installs
// read providers.json directly.

import path from "node:path"
import { ProviderSettingsManager } from "@cline/core"
import { resolveKlyntDataDir } from "@cline/shared/storage"

let _cachedManager: ProviderSettingsManager | null = null
let _cachedDataDir: string | null = null

/**
 * Get the ProviderSettingsManager singleton for the given data directory.
 *
 * The instance is cached so all callers share the same in-memory state.
 * Pass a different dataDir to force a new instance (e.g. in tests).
 */
export function getProviderSettingsManager(dataDir?: string): ProviderSettingsManager {
	const resolvedDataDir = dataDir ?? resolveKlyntDataDir()
	if (_cachedManager && _cachedDataDir === resolvedDataDir) {
		return _cachedManager
	}
	const filePath = path.join(resolvedDataDir, "settings", "providers.json")
	_cachedManager = new ProviderSettingsManager({ filePath })
	_cachedDataDir = resolvedDataDir
	return _cachedManager
}
