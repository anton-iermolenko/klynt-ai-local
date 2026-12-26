import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { createEditorExecutor, createFileEditorExecutor, createFileEditorTools } from "@cline/core"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as vscode from "vscode"

const dirs: string[] = []

async function workspace(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vscode-background-edit-"))
	dirs.push(dir)
	vi.stubEnv("CLINE_GLOBAL_SETTINGS_PATH", path.join(dir, "global-settings.json"))
	return dir
}

afterEach(async () => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

const context = { agentId: "agent", conversationId: "conversation", iteration: 0 }

describe("background editing without VS Code editor preview", () => {
	it("writes file-editor tool changes directly to disk without opening editor previews or virtual documents", async () => {
		const dir = await workspace()
		const filePath = path.join(dir, "note.txt")
		await fs.writeFile(filePath, "before\n")
		const executeCommand = vi.spyOn(vscode.commands, "executeCommand")
		const showTextDocument = vi.spyOn(vscode.window, "showTextDocument")
		const closeTabGroup = vi.spyOn(vscode.window.tabGroups, "close")

		const tools = createFileEditorTools(createFileEditorExecutor(), { cwd: dir, timeoutMs: 30_000 })
		const editor = tools.find((tool) => tool.name === "editor")
		if (!editor) {
			throw new Error("editor tool missing")
		}

		const result = await editor.execute({ path: "note.txt", old_text: "before", new_text: "after" }, context)

		expect(result).toMatchObject({ success: true })
		expect(await fs.readFile(filePath, "utf8")).toBe("after\n")
		expect(executeCommand).not.toHaveBeenCalled()
		expect(showTextDocument).not.toHaveBeenCalled()
		expect(closeTabGroup).not.toHaveBeenCalled()
	})

	it("writes through the SDK editor executor without any VS Code editor API", async () => {
		const dir = await workspace()
		const filePath = path.join(dir, "legacy.txt")
		await fs.writeFile(filePath, "old\n")
		const executeCommand = vi.spyOn(vscode.commands, "executeCommand")
		const showTextDocument = vi.spyOn(vscode.window, "showTextDocument")
		const createTerminal = vi.spyOn(vscode.window, "createTerminal")

		await createEditorExecutor()({ path: "legacy.txt", old_text: "old", new_text: "new" }, dir, context)

		expect(await fs.readFile(filePath, "utf8")).toBe("new\n")
		expect(executeCommand).not.toHaveBeenCalled()
		expect(showTextDocument).not.toHaveBeenCalled()
		expect(createTerminal).not.toHaveBeenCalled()
	})
})
