import { afterEach, describe, expect, it, mock } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ClineFileStorage } from "@shared/storage/ClineFileStorage"

mock.module("../StateManager", () => ({ StateManager: {} }))

describe("readGlobalStateFromStorage legacy terminal keys", () => {
	const temporaryDirectories: string[] = []

	afterEach(() => {
		for (const temporaryDirectory of temporaryDirectories.splice(0)) {
			fs.rmSync(temporaryDirectory, { force: true, recursive: true })
		}
	})

	it("tolerates persisted legacy terminal execution keys without exposing them", async () => {
		const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "cline-terminal-legacy-"))
		temporaryDirectories.push(temporaryDirectory)
		const storage = new ClineFileStorage(path.join(temporaryDirectory, "globalState.json"))
		await storage.update("vscodeTerminalExecutionMode", "vscodeTerminal")
		await storage.update("shellIntegrationTimeout", 4000)
		await storage.update("terminalReuseEnabled", true)
		await storage.update("backgroundEditEnabled", false)

		const { readGlobalStateFromStorage } = await import("./state-helpers")
		const state = (await readGlobalStateFromStorage(storage)) as Record<string, unknown>
		expect(state.vscodeTerminalExecutionMode).toBeUndefined()
		expect(state.shellIntegrationTimeout).toBeUndefined()
		expect(state.terminalReuseEnabled).toBeUndefined()
		expect(state.backgroundEditEnabled).toBeUndefined()
	})
})

describe("readGlobalStateFromStorage provider aliases", () => {
	const temporaryDirectories: string[] = []

	afterEach(() => {
		for (const temporaryDirectory of temporaryDirectories.splice(0)) {
			fs.rmSync(temporaryDirectory, { force: true, recursive: true })
		}
	})

	it("normalizes legacy plan/act provider spellings persisted in globalState.json", async () => {
		const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "cline-provider-alias-"))
		temporaryDirectories.push(temporaryDirectory)
		const storage = new ClineFileStorage(path.join(temporaryDirectory, "globalState.json"))
		await storage.update("planModeApiProvider", "ninfer")
		await storage.update("actModeApiProvider", "openai")

		const { readGlobalStateFromStorage } = await import("./state-helpers")
		const state = await readGlobalStateFromStorage(storage)
		expect(state.planModeApiProvider).toBe("ninfer-all")
		expect(state.actModeApiProvider).toBe("openai-compatible")
	})
})
