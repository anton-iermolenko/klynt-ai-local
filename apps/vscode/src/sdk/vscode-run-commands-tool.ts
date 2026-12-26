/**
 * Custom `run_commands` tool that replaces the SDK's built-in version.
 *
 * Commands always execute in the background via the SDK's `createShellExecutor()`
 * (headless `child_process.spawn`, no VS Code terminal). The tool exists to
 * resolve the shell from the user's VS Code terminal profile setting and to
 * snapshot that shell per model request.
 */

import { createShellExecutor, createShellTool, type ShellExecutor } from "@cline/core"
import type { AgentTool } from "@cline/shared"
import { StateManager } from "@/core/storage/StateManager"
import { Logger } from "@/shared/services/Logger"
import { getShellForProfile } from "@/utils/shell"

/** Options for creating the VSCode run_commands tool. */
export interface VscodeRunCommandsToolOptions {
	/** Workspace root directory. */
	cwd: string
}

interface ShellSnapshot {
	shell: string
}

/** Resolves the shell the user's terminal profile setting selects right now. */
function takeShellSnapshot(): ShellSnapshot {
	// The setting is typed string, but guard empty values the same way the
	// settings handlers do (they skip persisting "" but older stores may hold one).
	const profileId = StateManager.get().getGlobalSettingsKey("defaultTerminalProfile") || "default"
	return { shell: getShellForProfile(profileId) }
}

/**
 * Creates the custom `run_commands` tool for the VSCode extension.
 *
 * The shell is snapshotted each time the runtime reads the tool description,
 * which happens when a model request is built. Tool calls produced by that
 * request execute with the same snapshot, so changing the terminal profile
 * while the model is generating does not change the shell under commands the
 * model has already planned: the new shell is named in the next request (the
 * one carrying these tool results) and used by the commands it produces.
 */
export function createVscodeRunCommandsTool(options: VscodeRunCommandsToolOptions): AgentTool {
	const state = { snapshot: takeShellSnapshot() }
	return createShellTool(createVscodeShellExecutor(options.cwd, state), {
		cwd: options.cwd,
		shell: () => {
			state.snapshot = takeShellSnapshot()
			return state.snapshot.shell
		},
	})
}

function createVscodeShellExecutor(cwd: string, state: { snapshot: ShellSnapshot }): ShellExecutor {
	// Lazy-init background executor — recreated when the snapshotted shell changes.
	let bgExecutor: ShellExecutor | undefined
	let bgExecutorShell: string | undefined

	const executor: ShellExecutor = async (command, commandCwd, context, foregroundWaitMs): Promise<string> => {
		// Execute with the shell named in the model request that produced this
		// tool call, not the setting's current value (see createVscodeRunCommandsTool).
		const { shell } = state.snapshot
		if (!bgExecutor || bgExecutorShell !== shell) {
			bgExecutorShell = shell
			bgExecutor = createShellExecutor({
				shell,
				// Set SHELL env to match the shell we're spawning so child
				// processes see the correct value instead of the inherited parent's.
				env: { SHELL: shell },
			})
			Logger.log(`[VscodeRunCommands] Background executor using shell: ${shell}`)
		}
		return bgExecutor(command, commandCwd || cwd, context, foregroundWaitMs)
	}
	executor.managesForegroundDeadline = true
	return executor
}
