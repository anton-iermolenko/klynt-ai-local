import { HostProvider } from "@/hosts/host-provider"
import type { Controller } from ".."

/**
 * Best-effort primary workspace path for controller handlers. Unit tests may
 * provide a lightweight controller with a `workspaceManager` stub; the hosted
 * VS Code extension resolves it through the host bridge.
 */
export async function resolveControllerWorkspacePath(controller: Controller): Promise<string | undefined> {
	try {
		if (HostProvider.isInitialized()) {
			const roots = await HostProvider.workspace.getWorkspacePaths({})
			const first = roots.paths.find((path) => path.trim().length > 0)
			if (first) {
				return first
			}
		}
	} catch {
		// Fall through to the controller stub or process working directory.
	}
	const manager = (controller as unknown as { workspaceManager?: { getRoots?: () => string[] } }).workspaceManager
	const root = manager?.getRoots?.().find((path) => path.trim().length > 0)
	return root
}
