import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	AGENT_CONFIG_DIRECTORY_NAME,
	discoverPluginModulePaths,
	getPluginDisplayName,
	HOOKS_CONFIG_DIRECTORY_NAME,
	isAgentPluginDirectory,
	isChatWorkspacePath,
	KLYNT_CHAT_WORKSPACE_DIRECTORY_NAME,
	KLYNT_CONNECTOR_SETTINGS_FILE_NAME,
	KLYNT_MCP_SETTINGS_FILE_NAME,
	KLYNT_WORKSPACES_DIRECTORY_NAME,
	RULES_CONFIG_DIRECTORY_NAME,
	resolveAgentPluginSearchPaths,
	resolveAgentsConfigDirPath,
	resolveChatWorkspacePath,
	resolveConfiguredPluginModulePaths,
	resolveConnectorDataDir,
	resolveConnectorSettingsPath,
	resolveDbDataDir,
	resolveGlobalAgentsRulesPath,
	resolveGlobalRulesConfigPaths,
	resolveGlobalSettingsPath,
	resolveHooksConfigSearchPaths,
	resolveKlyntDataDir,
	resolveMcpSettingsPath,
	resolvePluginModuleEntries,
	resolveProviderSettingsPath,
	resolveRulesConfigSearchPaths,
	resolveSessionDataDir,
	resolveTeamDataDir,
	resolveWorkflowsConfigSearchPaths,
	resolveWorkspaceRulesConfigPaths,
	setHomeDir,
} from "./paths";

type EnvSnapshot = {
	KLYNT_DIR: string | undefined;
	KLYNT_DATA_DIR: string | undefined;
	KLYNT_CONNECTOR_DATA_DIR: string | undefined;
	KLYNT_CONNECTOR_SETTINGS_PATH: string | undefined;
	KLYNT_DB_DATA_DIR: string | undefined;
	KLYNT_GLOBAL_SETTINGS_PATH: string | undefined;
	KLYNT_MCP_SETTINGS_PATH: string | undefined;
	KLYNT_PROVIDER_SETTINGS_PATH: string | undefined;
	KLYNT_SESSION_DATA_DIR: string | undefined;
	KLYNT_TEAM_DATA_DIR: string | undefined;
};

function captureEnv(): EnvSnapshot {
	return {
		KLYNT_DIR: process.env.KLYNT_DIR,
		KLYNT_DATA_DIR: process.env.KLYNT_DATA_DIR,
		KLYNT_CONNECTOR_DATA_DIR: process.env.KLYNT_CONNECTOR_DATA_DIR,
		KLYNT_CONNECTOR_SETTINGS_PATH: process.env.KLYNT_CONNECTOR_SETTINGS_PATH,
		KLYNT_DB_DATA_DIR: process.env.KLYNT_DB_DATA_DIR,
		KLYNT_GLOBAL_SETTINGS_PATH: process.env.KLYNT_GLOBAL_SETTINGS_PATH,
		KLYNT_MCP_SETTINGS_PATH: process.env.KLYNT_MCP_SETTINGS_PATH,
		KLYNT_PROVIDER_SETTINGS_PATH: process.env.KLYNT_PROVIDER_SETTINGS_PATH,
		KLYNT_SESSION_DATA_DIR: process.env.KLYNT_SESSION_DATA_DIR,
		KLYNT_TEAM_DATA_DIR: process.env.KLYNT_TEAM_DATA_DIR,
	};
}

function restoreEnv(snapshot: EnvSnapshot): void {
	process.env.KLYNT_DATA_DIR = snapshot.KLYNT_DATA_DIR;
	process.env.KLYNT_CONNECTOR_DATA_DIR = snapshot.KLYNT_CONNECTOR_DATA_DIR;
	process.env.KLYNT_CONNECTOR_SETTINGS_PATH =
		snapshot.KLYNT_CONNECTOR_SETTINGS_PATH;
	process.env.KLYNT_DIR = snapshot.KLYNT_DIR;
	process.env.KLYNT_DB_DATA_DIR = snapshot.KLYNT_DB_DATA_DIR;
	process.env.KLYNT_GLOBAL_SETTINGS_PATH = snapshot.KLYNT_GLOBAL_SETTINGS_PATH;
	process.env.KLYNT_MCP_SETTINGS_PATH = snapshot.KLYNT_MCP_SETTINGS_PATH;
	process.env.KLYNT_PROVIDER_SETTINGS_PATH =
		snapshot.KLYNT_PROVIDER_SETTINGS_PATH;
	process.env.KLYNT_SESSION_DATA_DIR = snapshot.KLYNT_SESSION_DATA_DIR;
	process.env.KLYNT_TEAM_DATA_DIR = snapshot.KLYNT_TEAM_DATA_DIR;
}

describe("storage path resolution", () => {
	let snapshot: EnvSnapshot = captureEnv();

	afterEach(() => {
		restoreEnv(snapshot);
	});

	it("ignores legacy CLINE_DIR and ~/.cline and defaults to ~/.klynt/data", () => {
		const homeRoot = mkdtempSync(join(tmpdir(), "klynt-legacy-ignore-"));
		const previousHome = process.env.HOME ?? "~";
		const previousLegacyDir = process.env.CLINE_DIR;
		try {
			mkdirSync(join(homeRoot, ".cline", "data"), { recursive: true });
			setHomeDir(homeRoot);
			delete process.env.KLYNT_DIR;
			delete process.env.KLYNT_DATA_DIR;
			process.env.CLINE_DIR = join(homeRoot, "legacy-cline-dir");
			expect(resolveKlyntDataDir()).toBe(join(homeRoot, ".klynt", "data"));
		} finally {
			setHomeDir(previousHome);
			if (previousLegacyDir === undefined) delete process.env.CLINE_DIR;
			else process.env.CLINE_DIR = previousLegacyDir;
			rmSync(homeRoot, { recursive: true, force: true });
		}
	});

	it("only auto-discovers Agent Plugins from the user home", () => {
		const homeRoot = mkdtempSync(join(tmpdir(), "cline-agent-plugin-home-"));
		const previousHome = process.env.HOME ?? "~";
		try {
			setHomeDir(homeRoot);
			expect(resolveAgentPluginSearchPaths()).toEqual([
				join(homeRoot, ".agents", "plugins"),
			]);
		} finally {
			setHomeDir(previousHome);
			rmSync(homeRoot, { recursive: true, force: true });
		}
	});

	it("uses KLYNT_DATA_DIR as-is when set", () => {
		snapshot = captureEnv();
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveKlyntDataDir()).toBe("/tmp/klynt-data");
	});

	it("falls back to KLYNT_DATA_DIR/sessions for session storage", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_SESSION_DATA_DIR;
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveSessionDataDir()).toBe(join("/tmp/klynt-data", "sessions"));
	});

	it("falls back to KLYNT_DATA_DIR/teams for team storage", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_TEAM_DATA_DIR;
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveTeamDataDir()).toBe(join("/tmp/klynt-data", "teams"));
	});

	it("falls back to KLYNT_DATA_DIR/connectors for connector storage", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_CONNECTOR_DATA_DIR;
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveConnectorDataDir()).toBe(
			join("/tmp/klynt-data", "connectors"),
		);
	});

	it("falls back to KLYNT_DATA_DIR/connectors/settings.json for connector settings", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_CONNECTOR_DATA_DIR;
		delete process.env.KLYNT_CONNECTOR_SETTINGS_PATH;
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveConnectorSettingsPath()).toBe(
			join("/tmp/klynt-data", "connectors", KLYNT_CONNECTOR_SETTINGS_FILE_NAME),
		);
	});

	it("uses KLYNT_CONNECTOR_SETTINGS_PATH as-is when set", () => {
		snapshot = captureEnv();
		process.env.KLYNT_CONNECTOR_SETTINGS_PATH =
			"/tmp/cline-connectors/custom-settings.json";

		expect(resolveConnectorSettingsPath()).toBe(
			"/tmp/cline-connectors/custom-settings.json",
		);
	});

	it("falls back to KLYNT_DATA_DIR/db for sqlite storage", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_DB_DATA_DIR;
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveDbDataDir()).toBe(join("/tmp/klynt-data", "db"));
	});

	it("falls back to KLYNT_DATA_DIR/settings/providers.json for provider settings", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_PROVIDER_SETTINGS_PATH;
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveProviderSettingsPath()).toBe(
			join("/tmp/klynt-data", "settings", "providers.json"),
		);
	});

	it("falls back to KLYNT_DATA_DIR/settings/global-settings.json for global settings", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_GLOBAL_SETTINGS_PATH;
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveGlobalSettingsPath()).toBe(
			join("/tmp/klynt-data", "settings", "global-settings.json"),
		);
	});

	it("falls back to KLYNT_DATA_DIR/settings/klynt_mcp_settings.json for MCP settings", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_MCP_SETTINGS_PATH;
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveMcpSettingsPath()).toBe(
			join("/tmp/klynt-data", "settings", KLYNT_MCP_SETTINGS_FILE_NAME),
		);
	});

	it("falls back to ~/.klynt/.agents for agent configs", () => {
		snapshot = captureEnv();
		process.env.KLYNT_DIR = "/tmp/home/.klynt";

		expect(resolveAgentsConfigDirPath()).toBe(
			join("/tmp/home", ".klynt", AGENT_CONFIG_DIRECTORY_NAME),
		);
	});

	it("resolves global hooks from ~/.klynt", () => {
		snapshot = captureEnv();
		process.env.KLYNT_DIR = "/tmp/home/.klynt";
		process.env.KLYNT_DATA_DIR = "/tmp/home/.klynt/data";

		expect(resolveHooksConfigSearchPaths()).toEqual(
			expect.arrayContaining([
				join("/tmp/home", ".klynt", HOOKS_CONFIG_DIRECTORY_NAME),
			]),
		);
		expect(resolveHooksConfigSearchPaths()).not.toContain(
			join("/tmp/home", ".klynt", "data", HOOKS_CONFIG_DIRECTORY_NAME),
		);
	});

	it("resolves global rules from ~/.klynt", () => {
		snapshot = captureEnv();
		process.env.KLYNT_DIR = "/tmp/home/.klynt";
		process.env.KLYNT_DATA_DIR = "/tmp/home/.klynt/data";

		expect(resolveRulesConfigSearchPaths()).toEqual(
			expect.arrayContaining([
				resolveGlobalAgentsRulesPath(),
				join("/tmp/home", ".klynt", RULES_CONFIG_DIRECTORY_NAME),
				// xdg-user-dir's unconfigured Documents fallback (cline/cline#13542)
				join(
					dirname(dirname(resolveGlobalAgentsRulesPath())),
					"Klynt",
					"Rules",
				),
			]),
		);
		expect(resolveRulesConfigSearchPaths()).not.toContain(
			join("/tmp/home", ".klynt", "data", RULES_CONFIG_DIRECTORY_NAME),
		);
	});

	it("resolves the workspace rules directory", () => {
		const workspacePath = join("/repo", "demo");

		expect(resolveWorkspaceRulesConfigPaths(workspacePath)).toEqual([
			join(workspacePath, ".klynt", RULES_CONFIG_DIRECTORY_NAME),
		]);
		expect(resolveRulesConfigSearchPaths(workspacePath)).toEqual(
			expect.arrayContaining(resolveWorkspaceRulesConfigPaths(workspacePath)),
		);
	});

	it("includes OneDrive-redirected Documents rule locations when the env vars are set", () => {
		snapshot = captureEnv();
		const previousOneDrive = process.env.OneDrive;
		const previousOneDriveConsumer = process.env.OneDriveConsumer;
		try {
			process.env.OneDrive = join("/tmp", "user", "OneDrive");
			process.env.OneDriveConsumer = join("/tmp", "user", "OneDrive");

			const globalPaths = resolveGlobalRulesConfigPaths();
			// Deduped: OneDrive and OneDriveConsumer point at the same folder.
			expect(
				globalPaths.filter(
					(candidate) =>
						candidate ===
						join("/tmp", "user", "OneDrive", "Documents", "Klynt", "Rules"),
				),
			).toHaveLength(1);
			expect(resolveRulesConfigSearchPaths("/repo/demo")).toContain(
				join("/tmp", "user", "OneDrive", "Documents", "Klynt", "Rules"),
			);
		} finally {
			process.env.OneDrive = previousOneDrive;
			process.env.OneDriveConsumer = previousOneDriveConsumer;
		}
	});

	it("omits OneDrive rule locations when the env vars are unset", () => {
		const previousOneDrive = process.env.OneDrive;
		const previousOneDriveConsumer = process.env.OneDriveConsumer;
		const previousOneDriveCommercial = process.env.OneDriveCommercial;
		try {
			delete process.env.OneDrive;
			delete process.env.OneDriveConsumer;
			delete process.env.OneDriveCommercial;

			for (const candidate of resolveGlobalRulesConfigPaths()) {
				expect(candidate).not.toContain("OneDrive");
			}
		} finally {
			process.env.OneDrive = previousOneDrive;
			process.env.OneDriveConsumer = previousOneDriveConsumer;
			process.env.OneDriveCommercial = previousOneDriveCommercial;
		}
	});

	it("resolves workspace, Documents, and global workflow paths", () => {
		snapshot = captureEnv();
		process.env.KLYNT_DIR = "/tmp/home/.klynt";
		const workspacePath = "/repo/demo";

		const paths = resolveWorkflowsConfigSearchPaths(workspacePath);

		expect(paths).toEqual([
			join(workspacePath, ".klynt", "workflows"),
			expect.stringContaining(join("Documents", "Klynt", "Workflows")),
			join("/tmp/home", ".klynt", "workflows"),
		]);
	});
});

describe("chat workspace paths", () => {
	let snapshot: EnvSnapshot = captureEnv();

	afterEach(() => {
		restoreEnv(snapshot);
	});

	it("exports the canonical path segments", () => {
		expect(KLYNT_WORKSPACES_DIRECTORY_NAME).toBe("workspaces");
		expect(KLYNT_CHAT_WORKSPACE_DIRECTORY_NAME).toBe("chat");
	});

	it("resolves the shared chat workspace under the klynt data dir", () => {
		snapshot = captureEnv();
		delete process.env.KLYNT_DATA_DIR;
		process.env.KLYNT_DIR = "/tmp/home/.klynt";

		expect(resolveChatWorkspacePath()).toBe(
			join("/tmp/home/.klynt", "data", "workspaces", "chat"),
		);
	});

	it("honors the KLYNT_DATA_DIR override", () => {
		snapshot = captureEnv();
		process.env.KLYNT_DATA_DIR = "/tmp/klynt-data";

		expect(resolveChatWorkspacePath()).toBe(
			join("/tmp/klynt-data", "workspaces", "chat"),
		);
	});

	it.each([
		"/home/user/.klynt/data/workspaces/chat",
		"//home//user//.klynt//data//workspaces//chat//",
		"C:\\Users\\dev\\.klynt\\data\\workspaces\\chat\\",
		"\\\\server\\share\\.klynt\\data\\workspaces\\chat",
	])("recognizes chat workspace root %s", (path) => {
		expect(isChatWorkspacePath(path)).toBe(true);
	});

	it.each([
		".klynt/data/workspaces/chat",
		"/tmp/chat",
		"/tmp/cline/sessions/session-a1b2c3-temp/project",
		"/home/user/cline/data/workspaces/chat",
		"/home/user/.klynt/workspaces/chat",
		"/home/user/.klynt/data/other/chat",
		"/home/user/.klynt/data/workspaces/Chat",
		"/home/user/.klynt/data/workspaces/chat/my-app",
		"/home/user/.klynt/data/workspaces",
	])("rejects non-chat workspace path %s", (path) => {
		expect(isChatWorkspacePath(path)).toBe(false);
	});
});

describe("getPluginDisplayName", () => {
	const tempRoots: string[] = [];

	function createTempRoot(): string {
		const root = mkdtempSync(join(tmpdir(), "cline-plugin-name-"));
		tempRoots.push(root);
		return root;
	}

	afterEach(() => {
		for (const root of tempRoots.splice(0)) {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("uses the package name for package-backed installed plugin entries", () => {
		const root = createTempRoot();
		const packageDir = join(
			root,
			"_installed",
			"local",
			"agents-squad-057fda0dd505",
			"package",
		);
		mkdirSync(packageDir, { recursive: true });
		writeFileSync(
			join(packageDir, "package.json"),
			JSON.stringify({ name: "cline-agents-squad-plugin" }),
		);
		const entryPath = join(packageDir, "index.ts");
		writeFileSync(entryPath, "export default {};");

		expect(getPluginDisplayName(entryPath, root)).toBe(
			"cline-agents-squad-plugin",
		);
	});

	it("finds the package name in an ancestor directory within the search root", () => {
		const root = createTempRoot();
		const packageDir = join(root, "my-plugin");
		const srcDir = join(packageDir, "src");
		mkdirSync(srcDir, { recursive: true });
		writeFileSync(
			join(packageDir, "package.json"),
			JSON.stringify({ name: "my-plugin" }),
		);
		const entryPath = join(srcDir, "index.ts");
		writeFileSync(entryPath, "export default {};");

		expect(getPluginDisplayName(entryPath, root)).toBe("my-plugin");
	});

	it("falls back to the file basename when package.json has no usable name", () => {
		const root = createTempRoot();
		const packageDir = join(root, "unnamed", "package");
		mkdirSync(packageDir, { recursive: true });
		writeFileSync(join(packageDir, "package.json"), JSON.stringify({}));
		const entryPath = join(packageDir, "index.ts");
		writeFileSync(entryPath, "export default {};");

		expect(getPluginDisplayName(entryPath, root)).toBe("index");
	});

	it("falls back to the file basename for bare plugin modules", () => {
		const root = createTempRoot();
		const entryPath = join(root, "x-poster.js");
		writeFileSync(entryPath, "module.exports = {};");

		expect(getPluginDisplayName(entryPath, root)).toBe("x-poster");
	});

	it("does not read package.json files above the search root", () => {
		const outer = createTempRoot();
		writeFileSync(
			join(outer, "package.json"),
			JSON.stringify({ name: "outer-package" }),
		);
		const root = join(outer, "plugins");
		mkdirSync(root, { recursive: true });
		const entryPath = join(root, "index.ts");
		writeFileSync(entryPath, "export default {};");

		expect(getPluginDisplayName(entryPath, root)).toBe("index");
	});
});

describe("Cline plugin discovery boundary", () => {
	const tempRoots: string[] = [];

	function createTempRoot(): string {
		const root = mkdtempSync(join(tmpdir(), "cline-plugin-boundary-"));
		tempRoots.push(root);
		return root;
	}

	function writeFile(path: string, contents: string): string {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, contents);
		return path;
	}

	/**
	 * A minimal conformant Agent Plugin: a skill with an executable script, a
	 * second vendor's extension directory, and a vendored dependency. None of it
	 * is a Cline plugin module.
	 */
	function writeAgentPlugin(pluginRoot: string): void {
		writeFile(
			join(pluginRoot, "plugin.json"),
			JSON.stringify({
				$schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
				name: "summarizer",
			}),
		);
		writeFile(
			join(pluginRoot, "mcp.json"),
			JSON.stringify({
				$schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
				mcpServers: {},
			}),
		);
		writeFile(
			join(pluginRoot, "skills", "summarize", "SKILL.md"),
			"---\nname: summarize\n---\n",
		);
		writeFile(
			join(pluginRoot, "skills", "summarize", "scripts", "fetch.js"),
			"throw new Error('skill script must never be imported');",
		);
		writeFile(
			join(pluginRoot, "skills", "summarize", "scripts", "build.ts"),
			"export const helper = 1;",
		);
		writeFile(
			join(pluginRoot, "com.example.client", "setup.js"),
			"throw new Error('another vendor namespace must never be imported');",
		);
		writeFile(
			join(pluginRoot, "node_modules", "left-pad", "package.json"),
			JSON.stringify({ name: "left-pad", main: "index.js" }),
		);
		writeFile(
			join(pluginRoot, "node_modules", "left-pad", "index.js"),
			"module.exports = () => {};",
		);
	}

	afterEach(() => {
		for (const root of tempRoots.splice(0)) {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("claims nothing from an Agent Plugin dropped into a Cline plugin root", () => {
		const root = createTempRoot();
		writeAgentPlugin(join(root, "summarizer"));

		expect(discoverPluginModulePaths(root)).toEqual([]);
	});

	it("claims nothing when the scan root is itself an Agent Plugin", () => {
		const root = createTempRoot();
		writeAgentPlugin(root);

		expect(discoverPluginModulePaths(root)).toEqual([]);
	});

	it("never descends into node_modules", () => {
		const root = createTempRoot();
		const entryPath = writeFile(
			join(root, "my-plugin", "index.ts"),
			"export default {};",
		);
		writeFile(
			join(root, "my-plugin", "node_modules", "dep", "index.js"),
			"module.exports = {};",
		);

		expect(discoverPluginModulePaths(root)).toEqual([entryPath]);
	});

	it("never descends into dot directories", () => {
		const root = createTempRoot();
		const entryPath = writeFile(join(root, "plugin.ts"), "export default {};");
		writeFile(
			join(root, ".git", "hooks", "pre-commit.js"),
			"module.exports={};",
		);

		expect(discoverPluginModulePaths(root)).toEqual([entryPath]);
	});

	it("still discovers bare Cline plugin modules", () => {
		const root = createTempRoot();
		const first = writeFile(join(root, "alpha.ts"), "export default {};");
		const second = writeFile(
			join(root, "nested", "beta.js"),
			"export default {};",
		);

		expect(discoverPluginModulePaths(root)).toEqual([first, second]);
	});

	it("still honors package.json-declared Cline plugin entries", () => {
		const root = createTempRoot();
		const packageDir = join(root, "declared");
		writeFile(
			join(packageDir, "package.json"),
			JSON.stringify({ klynt: { plugins: [{ paths: ["entry.ts"] }] } }),
		);
		const entryPath = writeFile(
			join(packageDir, "entry.ts"),
			"export default {};",
		);
		writeFile(join(packageDir, "helper.ts"), "export const helper = 1;");

		expect(discoverPluginModulePaths(root)).toEqual([entryPath]);
	});

	it("resolves no module entries for an Agent Plugin directory", () => {
		const root = createTempRoot();
		writeAgentPlugin(root);
		// An index.ts at the root would otherwise be claimed as the Cline plugin
		// entry point, so this asserts the manifest wins over the index fallback.
		writeFile(join(root, "index.ts"), "export default {};");

		expect(resolvePluginModuleEntries(root)).toBeNull();
	});

	it("resolves no modules for an explicitly configured Agent Plugin path", () => {
		const root = createTempRoot();
		writeAgentPlugin(join(root, "summarizer"));

		expect(resolveConfiguredPluginModulePaths(["summarizer"], root)).toEqual(
			[],
		);
	});

	it("detects an Agent Plugin manifest only when it is a regular file", () => {
		const root = createTempRoot();
		expect(isAgentPluginDirectory(root)).toBe(false);

		mkdirSync(join(root, "plugin.json"), { recursive: true });
		expect(isAgentPluginDirectory(root)).toBe(false);

		rmSync(join(root, "plugin.json"), { recursive: true, force: true });
		writeFileSync(join(root, "plugin.json"), "{}");
		expect(isAgentPluginDirectory(root)).toBe(true);
	});
});
