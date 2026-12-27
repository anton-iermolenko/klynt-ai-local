import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setKlyntDir, setHomeDir } from "@cline/shared/storage"
import { PluginToggleRequest, PluginUninstallRequest } from "@shared/proto/cline/plugins"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Controller } from ".."
import { listPlugins } from "./listPlugins"
import { setPluginEnabled } from "./setPluginEnabled"
import { uninstallPlugin } from "./uninstallPlugin"

function writeMockPlugin(path: string, pluginName: string, toolName: string): void {
	writeFileSync(
		path,
		`export default {\n\tname: ${JSON.stringify(pluginName)},\n\tmanifest: { capabilities: ["tools"] },\n\tsetup(api) { api.registerTool({ name: ${JSON.stringify(toolName)}, description: "Test tool", inputSchema: {}, execute: async () => "ok" }); },\n};\n`,
	)
}

function makeController(workspaceRoot: string) {
	const handleToolSettingsChanged = vi.fn()
	const postStateToWebview = vi.fn().mockResolvedValue(undefined)
	const invalidateUserInstructionService = vi.fn().mockResolvedValue(undefined)
	const controller = {
		workspaceManager: { getRoots: () => [workspaceRoot] },
		handleToolSettingsChanged,
		postStateToWebview,
		invalidateUserInstructionService,
	} as unknown as Controller
	return { controller, handleToolSettingsChanged, postStateToWebview }
}

describe("Plugins Customize RPCs", () => {
	let root: string
	let home: string
	let workspace: string
	let klyntDir: string
	let pluginDir: string
	let previousEnv: Record<string, string | undefined>

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "klynt-plugins-rpc-"))
		home = join(root, "home")
		workspace = join(root, "workspace")
		klyntDir = join(home, ".klynt")
		pluginDir = join(klyntDir, "plugins")
		mkdirSync(pluginDir, { recursive: true })
		mkdirSync(workspace, { recursive: true })
		previousEnv = {
			HOME: process.env.HOME,
			KLYNT_DIR: process.env.KLYNT_DIR,
			KLYNT_DATA_DIR: process.env.KLYNT_DATA_DIR,
			KLYNT_GLOBAL_SETTINGS_PATH: process.env.KLYNT_GLOBAL_SETTINGS_PATH,
			KLYNT_SEARXNG_CONFIG: process.env.KLYNT_SEARXNG_CONFIG,
			KLYNT_SAMPLE_PLUGINS_DIR: process.env.KLYNT_SAMPLE_PLUGINS_DIR,
			DEEPSEEK_V41_TOKENIZER_PATH: process.env.DEEPSEEK_V41_TOKENIZER_PATH,
		}
		process.env.HOME = home
		process.env.KLYNT_DIR = klyntDir
		process.env.KLYNT_DATA_DIR = join(klyntDir, "data")
		process.env.KLYNT_GLOBAL_SETTINGS_PATH = join(klyntDir, "data", "settings", "global-settings.json")
		delete process.env.KLYNT_SEARXNG_CONFIG
		delete process.env.KLYNT_SAMPLE_PLUGINS_DIR
		delete process.env.DEEPSEEK_V41_TOKENIZER_PATH
		setHomeDir(home)
		setKlyntDir(klyntDir)
	})

	afterEach(() => {
		for (const [key, value] of Object.entries(previousEnv)) {
			if (value === undefined) {
				delete process.env[key]
			} else {
				process.env[key] = value
			}
		}
		setHomeDir(previousEnv.HOME ?? "~")
		if (previousEnv.KLYNT_DIR) {
			setKlyntDir(previousEnv.KLYNT_DIR)
		}
		rmSync(root, { recursive: true, force: true })
	})

	it("lists Klynt plugins including disabled and installed entries", async () => {
		const alphaPath = join(pluginDir, "alpha.js")
		writeMockPlugin(alphaPath, "alpha", "alpha_tool")
		const betaPath = join(pluginDir, "beta.js")
		writeMockPlugin(betaPath, "beta", "beta_tool")
		const installPath = join(pluginDir, "_installed", "local", "demo-package-123456789abc")
		mkdirSync(join(installPath, "package"), { recursive: true })
		writeFileSync(
			join(installPath, "package.json"),
			JSON.stringify({ name: "demo-package", klynt: { plugins: [{ paths: ["./package/index.js"] }] } }),
		)
		writeMockPlugin(join(installPath, "package", "index.js"), "demo-package", "demo_tool")
		mkdirSync(join(klyntDir, "data", "settings"), { recursive: true })
		writeFileSync(process.env.KLYNT_GLOBAL_SETTINGS_PATH ?? "", JSON.stringify({ disabledPlugins: [betaPath] }))

		const { controller } = makeController(workspace)
		const response = await listPlugins(controller, {} as never)
		const byName = new Map(response.plugins.map((plugin) => [plugin.name, plugin]))

		expect(byName.get("alpha")).toMatchObject({
			kind: "cline",
			enabled: true,
			state: "ready",
			source: "global",
			uninstallable: false,
		})
		expect(byName.get("alpha")?.tools.map((tool) => tool.name)).toContain("alpha_tool")
		expect(byName.get("beta")).toMatchObject({ enabled: false, state: "disabled", uninstallable: false })
		expect(byName.get("demo-package")).toMatchObject({ enabled: true, state: "ready", uninstallable: true })
		expect(response.discoveryPaths.some((path) => path.includes(join(".klynt", "plugins")))).toBe(true)
	})

	it("lists bundled sample plugins from the packaged samples directory", async () => {
		const bundled = join(root, "sample-plugins")
		mkdirSync(join(bundled, "deepseek-v41-tokenizer"), { recursive: true })
		writeMockPlugin(join(bundled, "deepseek-v41-tokenizer.ts"), "deepseek-v41-tokenizer", "token_counter_probe")
		writeFileSync(join(bundled, "deepseek-v41-tokenizer", "tokenizer.json"), "{}")
		process.env.KLYNT_SAMPLE_PLUGINS_DIR = bundled

		const { controller } = makeController(workspace)
		const response = await listPlugins(controller, {} as never)
		const byName = new Map(response.plugins.map((plugin) => [plugin.name, plugin]))

		expect(byName.has("searxng-search")).toBe(false)
		expect(byName.get("deepseek-v41-tokenizer")).toMatchObject({
			state: "ready",
			source: "bundled",
			isSample: true,
			uninstallable: false,
		})
		expect(response.discoveryPaths).toContain(bundled)
	})

	it("treats separately installed SearXNG as a global plugin, not a bundled sample", async () => {
		writeMockPlugin(join(pluginDir, "searxng-search.js"), "searxng-search", "web_search")

		const { controller } = makeController(workspace)
		const response = await listPlugins(controller, {} as never)
		const searxng = response.plugins.find((plugin) => plugin.name === "searxng-search")

		expect(searxng).toMatchObject({
			state: "needs_config",
			source: "global",
			isSample: false,
			uninstallable: false,
		})
	})

	it("toggles a plugin through shared global settings and refreshes the session", async () => {
		const alphaPath = join(pluginDir, "alpha.js")
		writeMockPlugin(alphaPath, "alpha", "alpha_tool")
		const { controller, handleToolSettingsChanged, postStateToWebview } = makeController(workspace)
		const before = await listPlugins(controller, {} as never)
		const alpha = before.plugins.find((plugin) => plugin.name === "alpha")
		if (!alpha) throw new Error("alpha missing")

		const disabled = await setPluginEnabled(
			controller,
			PluginToggleRequest.create({ id: alpha.id, name: alpha.name, enabled: false }),
		)
		expect(disabled.plugins.find((plugin) => plugin.id === alpha.id)).toMatchObject({ enabled: false, state: "disabled" })
		expect(handleToolSettingsChanged).toHaveBeenCalledWith("plugin settings changed: alpha")
		expect(postStateToWebview).toHaveBeenCalledTimes(1)
		const settings = JSON.parse(readFileSync(process.env.KLYNT_GLOBAL_SETTINGS_PATH ?? "", "utf8"))
		expect(settings.disabledPlugins).toContain(alphaPath)

		const enabled = await setPluginEnabled(
			controller,
			PluginToggleRequest.create({ id: alpha.id, name: alpha.name, enabled: true }),
		)
		expect(enabled.plugins.find((plugin) => plugin.id === alpha.id)).toMatchObject({ enabled: true, state: "ready" })
	})

	it("uninstalls installed packages but refuses to delete local source files", async () => {
		const alphaPath = join(pluginDir, "alpha.js")
		writeMockPlugin(alphaPath, "alpha", "alpha_tool")
		const installPath = join(pluginDir, "_installed", "local", "demo-package-123456789abc")
		mkdirSync(join(installPath, "package"), { recursive: true })
		writeFileSync(
			join(installPath, "package.json"),
			JSON.stringify({ name: "demo-package", klynt: { plugins: [{ paths: ["./package/index.js"] }] } }),
		)
		writeMockPlugin(join(installPath, "package", "index.js"), "demo-package", "demo_tool")
		const { controller } = makeController(workspace)
		const before = await listPlugins(controller, {} as never)
		const alpha = before.plugins.find((plugin) => plugin.name === "alpha")
		const demo = before.plugins.find((plugin) => plugin.name === "demo-package")
		if (!alpha || !demo) throw new Error("fixtures missing")

		await expect(
			uninstallPlugin(controller, PluginUninstallRequest.create({ id: alpha.id, name: alpha.name })),
		).rejects.toThrow(`This plugin is a local source file; remove it from ${alphaPath} or disable it.`)
		expect(existsSync(alphaPath)).toBe(true)

		const after = await uninstallPlugin(controller, PluginUninstallRequest.create({ id: demo.id, name: demo.name }))
		expect(existsSync(installPath)).toBe(false)
		expect(after.plugins.some((plugin) => plugin.name === "demo-package")).toBe(false)
	})
})
