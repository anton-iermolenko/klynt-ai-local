import { afterEach, describe, expect, it, vi } from "vitest"

const createMock = vi.hoisted(() => vi.fn())

vi.mock("@cline/core", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@cline/core")>()
	return { ...actual, ClineCore: { create: createMock } }
})

vi.mock("@/core/storage/StateManager", () => ({
	StateManager: {
		get: () => ({ getGlobalSettingsKey: () => "default" }),
	},
}))

import { VscodeSessionHost } from "./vscode-session-host"

const mcpHub = {
	getServers: () => [],
} as never

afterEach(() => {
	createMock.mockReset()
})

describe("VscodeSessionHost background execution capabilities", () => {
	it("does not install editor, file-editor, or apply-patch executor overrides", async () => {
		createMock.mockResolvedValue({ runtimeAddress: undefined })

		await VscodeSessionHost.create({ mcpHub })

		const options = createMock.mock.calls[0]?.[0] as {
			capabilities?: { toolExecutors?: Record<string, unknown> }
		}
		const executors = options.capabilities?.toolExecutors ?? {}
		expect(Object.keys(executors)).toEqual(["bash"])
		expect(executors.bash).toBeUndefined()
		expect(executors).not.toHaveProperty("editor")
		expect(executors).not.toHaveProperty("fileEditor")
		expect(executors).not.toHaveProperty("applyPatch")
	})

	it("adds only the background run_commands extra tool, not editor or preview wrappers", async () => {
		const start = vi.fn().mockResolvedValue({ sessionId: "session-1" })
		createMock.mockResolvedValue({ runtimeAddress: undefined, start })
		const host = await VscodeSessionHost.create({ mcpHub })

		await host.start({
			prompt: "hello",
			config: { cwd: process.cwd(), providerId: "openai-compatible", modelId: "model", mode: "act" },
		} as never)

		const prepared = start.mock.calls[0]?.[0] as { config?: { extraTools?: Array<{ name: string }> } }
		expect(prepared.config?.extraTools?.map((tool) => tool.name)).toEqual(["run_commands"])
	})
})
