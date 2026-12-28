import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentTool } from "@cline/shared";
import { setHomeDir } from "@cline/shared/storage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	PluginRegistry,
	resetProcessPluginRegistryForTests,
} from "../extensions/plugin/plugin-registry";
import { listPluginToolsWithDiagnostics } from "./plugin-tools";

describe("listPluginToolsWithDiagnostics", () => {
	const envSnapshot = {
		HOME: process.env.HOME,
		KLYNT_GLOBAL_SETTINGS_PATH: process.env.KLYNT_GLOBAL_SETTINGS_PATH,
		KLYNT_PLUGIN_MODE: process.env.KLYNT_PLUGIN_MODE,
		KLYNT_PLUGIN_IMPORT_TIMEOUT_MS: process.env.KLYNT_PLUGIN_IMPORT_TIMEOUT_MS,
	};
	let root: string;
	let registry: PluginRegistry;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "core-plugin-tools-"));
		process.env.HOME = root;
		setHomeDir(root);
		process.env.KLYNT_GLOBAL_SETTINGS_PATH = join(root, "settings.json");
		// Sandbox-mode inspection bypasses the registry below and spawns its
		// own bootstrap; the 4 000 ms default is too tight on a loaded machine.
		process.env.KLYNT_PLUGIN_IMPORT_TIMEOUT_MS = "30000";
		registry = new PluginRegistry({
			failureThreshold: 1,
			importTimeoutMs: 15_000,
		});
		resetProcessPluginRegistryForTests(registry);
		await mkdir(join(root, ".klynt", "plugins"), { recursive: true });
	});

	afterEach(async () => {
		resetProcessPluginRegistryForTests(undefined);
		for (const [key, value] of Object.entries(envSnapshot)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		setHomeDir(envSnapshot.HOME ?? "~");
		await rm(root, { recursive: true, force: true });
	});

	const writePlugin = async (name: string, execute = '() => "ok"') => {
		const path = join(root, ".klynt", "plugins", `${name}.js`);
		await writeFile(
			path,
			`export default {
	name: "${name}",
	manifest: { capabilities: ["tools"] },
	setup(api) { api.registerTool({ name: "${name}_tool", description: "", inputSchema: {}, execute: ${execute} }); },
};`,
			"utf8",
		);
		return path;
	};

	it("does not answer from a cached inspection after the plugin is turned off", async () => {
		const path = await writePlugin(
			"cached",
			'() => { throw new Error("tool broke"); }',
		);
		const first = await listPluginToolsWithDiagnostics({ workspacePath: root });
		expect(first.tools.map((tool) => tool.name)).toEqual(["cached_tool"]);

		// A running session's copy failed badly enough to turn it off.
		const session = await registry.loadForSession({
			sessionId: "s1",
			pluginPaths: [path],
		});
		const tools: AgentTool[] = [];
		await session.extensions[0]?.setup?.(
			{
				registerTool: (tool) => tools.push(tool),
				registerCommand: () => {},
				registerRule: () => {},
				registerMessageBuilder: () => {},
				registerProvider: () => {},
				registerAutomationEventType: () => {},
				registerMcpServer: () => {},
				registerTokenCounter: () => 0,
			},
			{},
		);
		await expect(
			tools[0]?.execute({}, { agentId: "agent", iteration: 1 }),
		).rejects.toThrow("tool broke");
		await session.release();
		expect(registry.get(path)[0]?.state).toBe("failed");

		const second = await listPluginToolsWithDiagnostics({
			workspacePath: root,
		});
		expect(second.tools).toEqual([]);
		expect(second.plugins).toEqual([
			expect.objectContaining({ pluginName: "cached", state: "failed" }),
		]);
	});

	it("inspects plugins through the sandbox in sandbox mode", async () => {
		await writePlugin("sandboxed");
		process.env.KLYNT_PLUGIN_MODE = "sandbox";

		const result = await listPluginToolsWithDiagnostics({
			workspacePath: root,
		});

		expect(result.tools.map((tool) => tool.name)).toEqual(["sandboxed_tool"]);
		// Nothing was imported into this process.
		expect(registry.list()).toEqual([]);
	});
});
