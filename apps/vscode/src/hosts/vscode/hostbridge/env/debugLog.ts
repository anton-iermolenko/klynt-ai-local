import { Empty, StringRequest } from "@shared/proto/klynt/common"
import * as vscode from "vscode"

const KLYNT_OUTPUT_CHANNEL = vscode.window.createOutputChannel("Klynt")

// Appends a log message to all Klynt output channels.
export async function debugLog(request: StringRequest): Promise<Empty> {
	try {
		KLYNT_OUTPUT_CHANNEL.appendLine(request.value)
	} catch (error) {
		// VS Code may dispose output channels before extension teardown finishes.
		if (!(error instanceof Error) || error.message !== "Channel has been closed") {
			throw error
		}
	}
	return Empty.create({})
}

// Register the Klynt output channel within the VSCode extension context.
export function registerClineOutputChannel(context: vscode.ExtensionContext): vscode.OutputChannel {
	context.subscriptions.push(KLYNT_OUTPUT_CHANNEL)
	return KLYNT_OUTPUT_CHANNEL
}
