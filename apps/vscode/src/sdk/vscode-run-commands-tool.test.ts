import * as fs from "fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as vscode from "vscode"
import { createVscodeRunCommandsTool } from "./vscode-run-commands-tool"

const mocks = vi.hoisted(() => ({
	existsSync: vi.fn<(path: fs.PathLike) => boolean>(),
	getGlobalSettingsKey: vi.fn(() => "default"),
}))

vi.mock("fs", async (importOriginal) => ({
	...(await importOriginal<typeof import("fs")>()),
	existsSync: mocks.existsSync,
}))

vi.mock("@/core/storage/StateManager", () => ({
	StateManager: {
		get: () => ({ getGlobalSettingsKey: mocks.getGlobalSettingsKey }),
	},
}))

vi.mock("@services/telemetry", () => ({
	TerminalUserInterventionAction: { PROCESS_WHILE_RUNNING: "process_while_running" },
}))

const originalPlatform = process.platform
const originalEnv = { ...process.env }
const originalGetConfiguration = vscode.workspace.getConfiguration

afterEach(() => {
	Object.defineProperty(process, "platform", { value: originalPlatform })
	process.env = { ...originalEnv }
	vscode.workspace.getConfiguration = originalGetConfiguration
	mocks.existsSync.mockReset()
	mocks.getGlobalSettingsKey.mockReset()
	mocks.getGlobalSettingsKey.mockReturnValue("default")
})

describe("createVscodeRunCommandsTool", () => {
	it("runs commands in the background through the SDK shell executor", async () => {
		const tool = createVscodeRunCommandsTool({ cwd: process.cwd() })

		const results = (await tool.execute(
			{ commands: ["printf 'background-ok\\n'"] },
			{ agentId: "agent-1", conversationId: "conversation-1", iteration: 1 },
		)) as Array<{ result: string; success: boolean }>

		expect(results).toHaveLength(1)
		expect(results[0].success).toBe(true)
		expect(results[0].result).toContain("background-ok")
	})

	it("does not create or show a VS Code terminal for agent commands", async () => {
		const showTerminal = vi.fn()
		const sendText = vi.fn()
		const createTerminal = vi.spyOn(vscode.window, "createTerminal").mockImplementation(
			() =>
				({
					name: "mock-terminal",
					processId: Promise.resolve(1),
					sendText,
					show: showTerminal,
					hide: vi.fn(),
					dispose: vi.fn(),
					exitStatus: undefined,
				}) as never,
		)
		const showTextDocument = vi.spyOn(vscode.window, "showTextDocument")
		const executeCommand = vi.spyOn(vscode.commands, "executeCommand")
		try {
			const tool = createVscodeRunCommandsTool({ cwd: process.cwd() })

			const results = (await tool.execute(
				{ commands: ["printf 'spy-background-ok\\n'"] },
				{ agentId: "agent-1", conversationId: "conversation-1", iteration: 1 },
			)) as Array<{ result: string; success: boolean }>

			expect(results).toHaveLength(1)
			expect(results[0].success).toBe(true)
			expect(results[0].result).toContain("spy-background-ok")
			expect(createTerminal).not.toHaveBeenCalled()
			expect(showTerminal).not.toHaveBeenCalled()
			expect(sendText).not.toHaveBeenCalled()
			expect(showTextDocument).not.toHaveBeenCalled()
			expect(executeCommand).not.toHaveBeenCalled()
		} finally {
			createTerminal.mockRestore()
			showTextDocument.mockRestore()
			executeCommand.mockRestore()
		}
	})

	it("constructs a cmd tool from the stock array-valued Command Prompt profile", () => {
		Object.defineProperty(process, "platform", { value: "win32" })
		process.env.windir = "C:\\Windows"
		mocks.existsSync.mockImplementation((candidate) => candidate === "C:\\Windows\\System32\\cmd.exe")
		vscode.workspace.getConfiguration = () =>
			({
				get: (key: string) => {
					if (key === "defaultProfile.windows") {
						return "Command Prompt"
					}
					if (key === "profiles.windows") {
						return {
							"Command Prompt": {
								path: [`\${env:windir}\\Sysnative\\cmd.exe`, `\${env:windir}\\System32\\cmd.exe`],
							},
						}
					}
					return undefined
				},
			}) as never

		const tool = createVscodeRunCommandsTool({ cwd: "C:\\workspace" })

		expect(tool.name).toBe("run_commands")
		expect(tool.description).toContain("Commands run through cmd.exe")
	})

	it("re-derives the description from the current profile on each read", () => {
		Object.defineProperty(process, "platform", { value: "win32" })
		mocks.existsSync.mockReturnValue(true)
		mocks.getGlobalSettingsKey.mockReturnValue("cmd")

		const tool = createVscodeRunCommandsTool({ cwd: "C:\\workspace" })
		expect(tool.description).toContain("Commands run through cmd.exe")

		mocks.getGlobalSettingsKey.mockReturnValue("powershell-7")
		expect(tool.description).toContain("PowerShell (pwsh.exe)")
		expect(tool.description).not.toMatch(/PowerShell (?:Core|\d)/)
		expect(tool.description).toContain("quote paths and arguments for pwsh.exe")
		expect(tool.description).toContain("another pwsh.exe -Command invocation")

		mocks.getGlobalSettingsKey.mockReturnValue("powershell-legacy")
		expect(tool.description).toContain("Windows PowerShell (powershell.exe)")
		expect(tool.description).toContain("quote paths and arguments for powershell.exe")
		expect(tool.description).toContain("another powershell.exe -Command invocation")
	})
})
