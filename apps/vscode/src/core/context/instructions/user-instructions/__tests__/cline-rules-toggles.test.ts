import { describe, it } from "bun:test"
import { expect } from "chai"
import fs from "fs/promises"
import os from "os"
import path from "path"
import type { Controller } from "@/core/controller"
import { refreshClineRulesToggles } from "../cline-rules"

/**
 * Minimal Controller stub: refreshClineRulesToggles only touches the
 * stateManager toggle accessors.
 */
function makeControllerStub(initial: {
	globalKlyntRulesToggles?: Record<string, boolean>
	localKlyntRulesToggles?: Record<string, boolean>
}) {
	const globalState = new Map<string, unknown>([["globalKlyntRulesToggles", initial.globalKlyntRulesToggles ?? {}]])
	const workspaceState = new Map<string, unknown>([["localKlyntRulesToggles", initial.localKlyntRulesToggles ?? {}]])
	const controller = {
		stateManager: {
			getGlobalSettingsKey: (key: string) => globalState.get(key) ?? {},
			getGlobalStateKey: (key: string) => globalState.get(key),
			getWorkspaceStateKey: (key: string) => workspaceState.get(key) ?? {},
			setGlobalState: (key: string, value: unknown) => globalState.set(key, value),
			setWorkspaceState: (key: string, value: unknown) => workspaceState.set(key, value),
		},
	}
	return controller as unknown as Controller
}

describe("refreshClineRulesToggles workspace layouts", () => {
	it("discovers rules in .klynt/rules and preserves disabled toggles while pruning deleted files", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "klynt-rules-toggles-"))
		try {
			const rulesDir = path.join(workspace, ".klynt", "rules")
			await fs.mkdir(rulesDir, { recursive: true })
			const disabledRule = path.join(rulesDir, "a.md")
			const enabledRule = path.join(rulesDir, "b.md")
			// Disabled rules carry `disabled: true`, which is what the SDK loader
			// and the panel read.
			await fs.writeFile(disabledRule, "---\ndisabled: true\n---\nA")
			await fs.writeFile(enabledRule, "Rule B")

			const controller = makeControllerStub({
				localKlyntRulesToggles: {
					[disabledRule]: false,
					[path.join(rulesDir, "deleted.md")]: true,
				},
			})
			const { localToggles } = await refreshClineRulesToggles(controller, workspace)

			expect(localToggles).to.deep.equal({
				[disabledRule]: false,
				[enabledRule]: true,
			})
		} finally {
			await fs.rm(workspace, { recursive: true, force: true })
		}
	})

	it("still excludes .klynt/rules workflows/hooks/skills sub-directories", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "cline-rules-excl-"))
		try {
			const legacyDir = path.join(workspace, ".klynt/rules")
			await fs.mkdir(path.join(legacyDir, "workflows"), { recursive: true })
			await fs.mkdir(path.join(legacyDir, "hooks"), { recursive: true })
			await fs.writeFile(path.join(legacyDir, "rule.md"), "Rule")
			await fs.writeFile(path.join(legacyDir, "workflows", "flow.md"), "Workflow")
			await fs.writeFile(path.join(legacyDir, "hooks", "hook.sh"), "#!/bin/sh")

			const controller = makeControllerStub({})
			const { localToggles } = await refreshClineRulesToggles(controller, workspace)

			expect(localToggles).to.deep.equal({
				[path.join(legacyDir, "rule.md")]: true,
			})
		} finally {
			await fs.rm(workspace, { recursive: true, force: true })
		}
	})
})
