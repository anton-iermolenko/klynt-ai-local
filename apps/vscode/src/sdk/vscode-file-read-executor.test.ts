import type { AgentToolContext } from "@cline/core"
import * as fs from "fs/promises"
import * as os from "os"
import * as path from "path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createWorkspaceFileReadExecutor } from "./vscode-file-read-executor"

const context: AgentToolContext = { agentId: "agent", iteration: 1 }

describe("createWorkspaceFileReadExecutor", () => {
	let workspaceRoot: string
	const readFile = createWorkspaceFileReadExecutor(async () => workspaceRoot)

	beforeEach(async () => {
		workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "read-executor-test-"))
		await fs.mkdir(path.join(workspaceRoot, "src"))
		await fs.writeFile(path.join(workspaceRoot, "src", "app.ts"), "line one\nline two\n")
	})

	afterEach(async () => {
		await fs.rm(workspaceRoot, { recursive: true, force: true })
	})

	it("resolves relative paths against the workspace root, not process.cwd()", async () => {
		// The extension host's process.cwd() is not the workspace; a relative read
		// must still land on the workspace file.
		expect(process.cwd()).not.toBe(workspaceRoot)
		const content = await readFile({ path: "src/app.ts" }, context)
		expect(content).toContain("line one")
	})

	it("passes absolute paths through unchanged", async () => {
		const content = await readFile({ path: path.join(workspaceRoot, "src", "app.ts") }, context)
		expect(content).toContain("line two")
	})

	it("passes cache URIs to the SDK reader without resolving a workspace path", async () => {
		const getWorkspaceRoot = vi.fn(async () => workspaceRoot)
		const reader = createWorkspaceFileReadExecutor(getWorkspaceRoot)
		await expect(
			reader({ path: "klynt://cache/session/missing.result.txt", start_line: 2, end_line: 3 }, context),
		).rejects.toThrow("Cache not found")
		expect(getWorkspaceRoot).not.toHaveBeenCalled()
	})

	it("passes canonical history URIs to the SDK reader without resolving a workspace path", async () => {
		const getWorkspaceRoot = vi.fn(async () => workspaceRoot)
		const reader = createWorkspaceFileReadExecutor(getWorkspaceRoot)
		for (const uri of [
			"klynt://history/user-inputs.txt",
			"klynt://history/evidence.txt",
			"klynt://history/file-activity.txt",
		]) {
			// Without readCanonicalHistory metadata the SDK reader reports the
			// history resource as unavailable — proof the URI reached its
			// exact-match branch instead of being rewritten into a filesystem
			// path that would fail with ENOENT.
			await expect(reader({ path: uri }, context)).rejects.toThrow("Canonical history is unavailable in this session.")
		}
		expect(getWorkspaceRoot).not.toHaveBeenCalled()
	})

	it("serves canonical history URIs from session metadata when provided", async () => {
		const reader = createWorkspaceFileReadExecutor(async () => workspaceRoot)
		const historyContext: AgentToolContext = {
			...context,
			metadata: { readCanonicalHistory: () => [] },
		}
		const content = await reader({ path: "klynt://history/user-inputs.txt" }, historyContext)
		expect(content).toContain("Canonical human inputs")
	})

	it("preserves line-range options on resolved relative reads", async () => {
		const content = await readFile({ path: "src/app.ts", start_line: 2, end_line: 2 }, context)
		expect(content).toContain("line two")
		expect(content).not.toContain("line one")
	})

	it("reports the resolved workspace path for missing relative files", async () => {
		await expect(readFile({ path: "src/missing.ts" }, context)).rejects.toThrow(path.join(workspaceRoot, "src", "missing.ts"))
	})
})
