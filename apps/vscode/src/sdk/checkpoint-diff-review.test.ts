import { afterEach, describe, expect, it, vi } from "vitest"
import * as vscode from "vscode"
import { HostProvider } from "@/hosts/host-provider"
import { openMultiFileDiff } from "@/hosts/vscode/hostbridge/diff/openMultiFileDiff"
import { setVscodeHostProviderMock } from "@/test/host-provider-test-utils"
import { Controller as SdkController } from "./SdkController"

afterEach(() => {
	vi.restoreAllMocks()
	HostProvider.reset()
})

describe("read-only checkpoint diff review", () => {
	it("opens a multi-file diff for changes since the latest checkpoint", async () => {
		const openMultiFileDiff = vi.fn().mockResolvedValue({})
		const showMessage = vi.fn()
		setVscodeHostProviderMock({
			hostBridgeClient: {
				windowClient: { showMessage },
				diffClient: { openMultiFileDiff },
			} as never,
		})
		const sdkHost = {
			get: vi.fn().mockResolvedValue({
				cwd: "/workspace",
				metadata: {
					checkpoint: {
						history: [
							{ ref: "cp-1", createdAt: 1, runCount: 1 },
							{ ref: "cp-2", createdAt: 2, runCount: 2 },
						],
					},
				},
			}),
			compareCheckpoint: vi.fn().mockResolvedValue({
				diffs: [{ filePath: "/workspace/a.ts", leftContent: "old", rightContent: "new" }],
			}),
			dispose: vi.fn().mockResolvedValue(undefined),
		}
		// The prototype supplies private helpers (computeLatestCheckpointChanges).
		const controller = Object.assign(Object.create(SdkController.prototype), {
			task: { taskId: "task-a" },
			sessions: {
				getActiveSession: () => ({ sessionId: "task-a", sdkHost }),
			},
			createTempSessionHost: vi.fn(),
		})

		await SdkController.prototype.viewLatestCheckpointChanges.call(controller as never)

		expect(sdkHost.compareCheckpoint).toHaveBeenCalledWith({
			sessionId: "task-a",
			checkpointRunCount: 2,
			cwd: "/workspace",
		})
		expect(openMultiFileDiff).toHaveBeenCalledWith({
			title: "Changes since your last message",
			diffs: [{ filePath: "/workspace/a.ts", leftContent: "old", rightContent: "new" }],
		})
		expect(showMessage).not.toHaveBeenCalled()
	})

	it("renders the read-only diff through virtual cline-diff documents without editing files", async () => {
		const executeCommand = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined)
		setVscodeHostProviderMock({
			hostBridgeClient: {
				workspaceClient: { getWorkspacePaths: async () => ({ paths: ["/workspace"] }) },
			} as never,
		})

		await openMultiFileDiff({
			title: "Changes since your last message",
			diffs: [{ filePath: "/workspace/a.ts", leftContent: "old", rightContent: "new" }],
		} as never)

		const changesCall = executeCommand.mock.calls.find(([command]) => command === "vscode.changes")
		expect(changesCall).toBeDefined()
		expect(changesCall?.[1]).toBe("Changes since your last message")
		const entries = changesCall?.[2] as unknown as Array<[vscode.Uri, vscode.Uri, vscode.Uri]>
		expect(entries).toHaveLength(1)
		expect(entries[0][0].fsPath).toBe("/workspace/a.ts")
		expect(entries[0][1].scheme).toBe("cline-diff")
		expect(entries[0][2].scheme).toBe("cline-diff")
		expect(Buffer.from(entries[0][1].query, "base64").toString("utf8")).toBe("old")
		expect(Buffer.from(entries[0][2].query, "base64").toString("utf8")).toBe("new")
		expect(executeCommand.mock.calls.map(([command]) => command)).toEqual(["vscode.changes", "workbench.action.closePanel"])
	})
})
