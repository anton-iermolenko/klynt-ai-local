import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setDisabledTools } from "@cline/core"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Controller } from ".."
import { getToolCatalog } from "./getToolCatalog"
import { updateToolEnabled } from "./updateToolEnabled"

function makeController(workspaceRoot = process.cwd()) {
	const handleToolSettingsChanged = vi.fn()
	const postStateToWebview = vi.fn().mockResolvedValue(undefined)
	const controller = {
		getBuiltinToolAvailability: () => ({ providerId: "openai-compatible", modelId: "local-model" }),
		workspaceManager: { getRoots: () => [workspaceRoot] },
		handleToolSettingsChanged,
		postStateToWebview,
	} as unknown as Controller
	return { controller, handleToolSettingsChanged, postStateToWebview }
}

describe("Customize tool catalog RPCs", () => {
	let tempDir: string
	let previousSettingsPath: string | undefined

	beforeEach(() => {
		tempDir = mkdtempSync(join(tmpdir(), "klynt-tools-test-"))
		previousSettingsPath = process.env.CLINE_GLOBAL_SETTINGS_PATH
		process.env.CLINE_GLOBAL_SETTINGS_PATH = join(tempDir, "global-settings.json")
		// Use a non-native web-search provider so web_search is in the catalog
		// regardless of the local model's native tool support.
		writeFileSync(process.env.CLINE_GLOBAL_SETTINGS_PATH, JSON.stringify({ webSearchProvider: "tavily" }))
	})

	afterEach(() => {
		if (previousSettingsPath === undefined) {
			delete process.env.CLINE_GLOBAL_SETTINGS_PATH
		} else {
			process.env.CLINE_GLOBAL_SETTINGS_PATH = previousSettingsPath
		}
		rmSync(tempDir, { recursive: true, force: true })
	})

	it("returns the VS Code tool catalog including subagents and teams", async () => {
		const { controller } = makeController()
		const catalog = await getToolCatalog(controller, {} as never)
		const ids = catalog.tools.map((tool) => tool.id)

		expect(ids).toEqual([
			"web_search",
			"read_files",
			"search_codebase",
			"run_commands",
			"wait_for_process",
			"editor",
			"web_pages",
			"skills",
			"ask_question",
			"spawn_agent",
			"teams",
		])
		expect(catalog.tools.find((tool) => tool.id === "spawn_agent")?.source).toBe("builtin")
		expect(catalog.tools.find((tool) => tool.id === "teams")?.enabled).toBe(true)
		expect(catalog.tools.find((tool) => tool.id === "read_files")?.source).toBe("builtin")
		expect(ids).not.toContain("tasks")
		const webPages = catalog.tools.find((tool) => tool.id === "web_pages")
		expect(webPages?.enabled).toBe(true)
		expect(webPages?.toolNames).toEqual(["web_pages", "load_web_page", "search_web_page", "read_web_page_content"])
	})

	it("lists plugin tools with plugin metadata and toggles them through disabledTools", async () => {
		const workspaceRoot = join(tempDir, "workspace")
		const pluginDir = join(workspaceRoot, ".cline", "plugins")
		mkdirSync(pluginDir, { recursive: true })
		const pluginPath = join(pluginDir, "klynt-test-search.js")
		writeFileSync(
			pluginPath,
			`export default {
	name: "klynt-test-search",
	manifest: { capabilities: ["tools"] },
	setup(api) { api.registerTool({ name: "searxng_search", description: "Search with SearXNG", inputSchema: {}, execute: async () => "ok" }); },
};`,
		)
		const { controller, handleToolSettingsChanged } = makeController(workspaceRoot)

		const before = await getToolCatalog(controller, {} as never)
		const pluginTool = before.tools.find((tool) => tool.id === "plugin:klynt-test-search:searxng_search")
		expect(pluginTool).toMatchObject({
			source: "plugin",
			pluginName: "klynt-test-search",
			enabled: true,
			available: true,
		})
		expect(pluginTool?.toolNames).toEqual(["searxng_search"])
		expect(pluginTool?.description).toBe("Search with SearXNG")

		const after = await updateToolEnabled(controller, {
			toolNames: ["searxng_search"],
			enabled: false,
		} as never)
		const disabledTool = after.tools.find((tool) => tool.id === "plugin:klynt-test-search:searxng_search")
		expect(disabledTool?.enabled).toBe(false)
		expect(handleToolSettingsChanged).toHaveBeenCalledWith("tool settings changed: plugin:klynt-test-search:searxng_search")
		const settings = JSON.parse(readFileSync(process.env.CLINE_GLOBAL_SETTINGS_PATH ?? "", "utf8"))
		expect(settings.disabledTools).toContain("searxng_search")
	})

	it("reports disabled plugins as informational rows instead of dropping them", async () => {
		const workspaceRoot = join(tempDir, "workspace-disabled")
		const pluginDir = join(workspaceRoot, ".cline", "plugins")
		mkdirSync(pluginDir, { recursive: true })
		const pluginPath = join(pluginDir, "disabled-plugin.js")
		writeFileSync(
			pluginPath,
			`export default { name: "disabled-plugin", manifest: { capabilities: ["tools"] }, setup(api) { api.registerTool({ name: "disabled_tool", inputSchema: {}, execute: async () => "ok" }); } };`,
		)
		const settings = JSON.parse(readFileSync(process.env.CLINE_GLOBAL_SETTINGS_PATH ?? "", "utf8"))
		writeFileSync(
			process.env.CLINE_GLOBAL_SETTINGS_PATH ?? "",
			JSON.stringify({ ...settings, disabledPlugins: [pluginPath] }),
		)
		const { controller } = makeController(workspaceRoot)
		const catalog = await getToolCatalog(controller, {} as never)
		const row = catalog.tools.find((tool) => tool.pluginName === "disabled-plugin")
		expect(row).toMatchObject({
			source: "plugin",
			enabled: false,
			available: false,
			unsupportedReason: "Plugin is disabled.",
		})
		expect(catalog.tools.some((tool) => tool.id === "read_files")).toBe(true)
	})

	it("persists tool disablement in shared disabledTools and rebuilds the session", async () => {
		const { controller, handleToolSettingsChanged, postStateToWebview } = makeController()
		const before = await getToolCatalog(controller, {} as never)
		const webPages = before.tools.find((tool) => tool.id === "web_pages")
		if (!webPages) throw new Error("web_pages missing")

		const after = await updateToolEnabled(controller, {
			toolNames: webPages.toolNames,
			enabled: false,
		} as never)

		const updated = after.tools.find((tool) => tool.id === "web_pages")
		expect(updated?.enabled).toBe(false)
		expect(handleToolSettingsChanged).toHaveBeenCalledWith("tool settings changed: web_pages")
		expect(postStateToWebview).toHaveBeenCalledTimes(1)
		const settings = JSON.parse(readFileSync(process.env.CLINE_GLOBAL_SETTINGS_PATH ?? "", "utf8"))
		expect(settings.disabledTools).toContain("web_pages")

		const reenabled = await updateToolEnabled(controller, {
			toolNames: webPages.toolNames,
			enabled: true,
		} as never)
		expect(reenabled.tools.find((tool) => tool.id === "web_pages")?.enabled).toBe(true)
		expect(handleToolSettingsChanged).toHaveBeenCalledTimes(2)
	})

	it("updates web_search through the model tool setting instead of disabledTools", async () => {
		const { controller, handleToolSettingsChanged } = makeController()
		const after = await updateToolEnabled(controller, {
			toolNames: ["web_search"],
			enabled: false,
		} as never)

		expect(after.tools.find((tool) => tool.id === "web_search")?.enabled).toBe(false)
		expect(handleToolSettingsChanged).toHaveBeenCalledWith("tool settings changed: web_search")
		const settings = JSON.parse(readFileSync(process.env.CLINE_GLOBAL_SETTINGS_PATH ?? "", "utf8"))
		expect(settings.tools.web_search).toEqual({ enabled: false })
		expect(settings.disabledTools ?? []).not.toContain("web_search")
	})

	it("reads disabledTools written to the shared settings by the CLI writer", async () => {
		const { controller } = makeController()
		setDisabledTools(["read_files"], true)

		const catalog = await getToolCatalog(controller, {} as never)

		expect(catalog.tools.find((tool) => tool.id === "read_files")?.enabled).toBe(false)
	})

	it("does not rebuild when the requested enablement does not change", async () => {
		const { controller, handleToolSettingsChanged, postStateToWebview } = makeController()
		const before = await getToolCatalog(controller, {} as never)
		const editor = before.tools.find((tool) => tool.id === "editor")
		if (!editor) throw new Error("editor missing")

		await updateToolEnabled(controller, { toolNames: editor.toolNames, enabled: true } as never)

		expect(handleToolSettingsChanged).not.toHaveBeenCalled()
		expect(postStateToWebview).not.toHaveBeenCalled()
	})

	it("rejects an update with no tool names", async () => {
		const { controller } = makeController()
		await expect(updateToolEnabled(controller, { toolNames: [], enabled: false } as never)).rejects.toThrow(
			"At least one tool name is required",
		)
	})
})
