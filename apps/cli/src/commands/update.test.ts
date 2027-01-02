import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const { mockSpawn } = vi.hoisted(() => ({
	mockSpawn: vi.fn(),
}));

vi.mock("node:child_process", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:child_process")>();
	return {
		...actual,
		spawn: mockSpawn,
	};
});

import {
	checkForUpdates,
	getInstallationInfo,
	PackageManager,
	withMinimumReleaseAgeBypass,
} from "./update";

const originalArgv = [...process.argv];
const originalWrapperPath = process.env.KLYNT_WRAPPER_PATH;
const tempDirs: string[] = [];

function createTempFile(pathSuffix: string): string {
	const root = mkdtempSync(join(tmpdir(), "cline-update-test-"));
	tempDirs.push(root);
	const path = join(root, pathSuffix);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, "");
	return path;
}

function captureStdout(): () => string {
	const chunks: string[] = [];
	const write = ((chunk: string | Uint8Array) => {
		chunks.push(String(chunk));
		return true;
	}) as typeof process.stdout.write;
	vi.spyOn(process.stdout, "write").mockImplementation(write);
	return () => chunks.join("");
}

afterEach(() => {
	process.argv = [...originalArgv];
	if (originalWrapperPath === undefined) {
		delete process.env.KLYNT_WRAPPER_PATH;
	} else {
		process.env.KLYNT_WRAPPER_PATH = originalWrapperPath;
	}
	vi.restoreAllMocks();
	mockSpawn.mockReset();
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("getInstallationInfo", () => {
	it("detects npm installs from the wrapper path passed to the compiled binary", () => {
		const wrapperPath = createTempFile("lib/node_modules/klynt/bin/klynt");
		process.env.KLYNT_WRAPPER_PATH = wrapperPath;
		process.argv = ["bun", "/$bunfs/root/cline", "update", "--verbose"];

		expect(getInstallationInfo("1.2.3")).toEqual({
			packageManager: PackageManager.NPM,
			packageName: "klynt",
			updateCommand: "npm update -g klynt --tag latest",
		});
	});

	it("uses the nightly tag when the current CLI version is nightly", () => {
		const wrapperPath = createTempFile("lib/node_modules/klynt/bin/klynt");
		process.env.KLYNT_WRAPPER_PATH = wrapperPath;
		process.argv = ["bun", "/$bunfs/root/cline", "update", "--verbose"];

		expect(getInstallationInfo("1.2.3-nightly.456")).toEqual({
			packageManager: PackageManager.NPM,
			packageName: "klynt",
			updateCommand: "npm update -g klynt --tag nightly",
		});
	});

	it("detects bun global installs from the resolved install path", () => {
		// bun symlinks ~/.bun/bin/cline -> ~/.bun/install/global/node_modules/...,
		// and realpathSync resolves through the symlink before detection runs.
		const wrapperPath = createTempFile(
			".bun/install/global/node_modules/klynt/bin/klynt",
		);
		process.env.KLYNT_WRAPPER_PATH = wrapperPath;
		process.argv = ["bun", "/$bunfs/root/cline", "update", "--verbose"];

		expect(getInstallationInfo("1.2.3")).toEqual({
			packageManager: PackageManager.BUN,
			packageName: "klynt",
			updateCommand: "bun add -g klynt@latest",
		});
	});

	it("falls back to unknown when only Bun's virtual compiled path is available", () => {
		delete process.env.KLYNT_WRAPPER_PATH;
		process.argv = ["bun", "/$bunfs/root/cline", "update", "--verbose"];

		expect(getInstallationInfo("1.2.3")).toEqual({
			packageManager: PackageManager.UNKNOWN,
			packageName: "klynt",
		});
	});

	it("treats a Windows compiled binary's virtual path as an unknown install", () => {
		// Scoop, Homebrew and tarball installs run the compiled executable
		// directly, so the only path Bun reports is its embedded entry.
		delete process.env.KLYNT_WRAPPER_PATH;
		process.argv = ["bun", "B:/~BUN/root/klynt.exe", "update", "--verbose"];

		expect(getInstallationInfo("1.2.3")).toEqual({
			packageManager: PackageManager.UNKNOWN,
			packageName: "klynt",
		});
	});
});

describe("checkForUpdates", () => {
	it("queries the registry when the user asks for an update", async () => {
		delete process.env.KLYNT_WRAPPER_PATH;
		process.argv = ["bun", "/$bunfs/root/klynt", "update"];
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
			ok: true,
			json: async () => ({ version: "0.0.0" }),
		} as Response);
		captureStdout();

		expect(await checkForUpdates({ includeKanban: false })).toBe(0);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
			"https://registry.npmjs.org/klynt/latest",
		);
	});

	it("points a packaged install at its package manager instead of installing", async () => {
		// A compiled binary is not owned by npm: a manual check may report a
		// newer version, but the CLI must never run an install on its own.
		delete process.env.KLYNT_WRAPPER_PATH;
		process.argv = ["bun", "B:/~BUN/root/klynt.exe", "update"];
		vi.spyOn(globalThis, "fetch").mockResolvedValue({
			ok: true,
			json: async () => ({ version: "99.0.0" }),
		} as Response);
		const output = captureStdout();

		expect(await checkForUpdates({ includeKanban: false })).toBe(1);

		expect(output()).toContain("Unable to determine Klynt update command");
		expect(mockSpawn).not.toHaveBeenCalled();
	});
});

describe("withMinimumReleaseAgeBypass", () => {
	it("adds the package-manager-specific cooldown bypass", () => {
		expect(
			withMinimumReleaseAgeBypass(
				"npm update -g klynt --tag latest",
				PackageManager.NPM,
			).command,
		).toBe("npm update -g klynt --tag latest --min-release-age=0");
		expect(
			withMinimumReleaseAgeBypass("bun add -g klynt@latest", PackageManager.BUN)
				.command,
		).toBe("bun add -g klynt@latest --minimum-release-age=0");
		expect(
			withMinimumReleaseAgeBypass(
				"yarn global add cline@latest",
				PackageManager.YARN,
			).command,
		).toBe("yarn global add cline@latest");
		expect(
			withMinimumReleaseAgeBypass(
				"yarn global add cline@latest",
				PackageManager.YARN,
			).env?.YARN_NPM_MINIMAL_AGE_GATE,
		).toBe("0");

		expect(
			withMinimumReleaseAgeBypass(
				"pnpm add -g cline@latest",
				PackageManager.PNPM,
			).env?.pnpm_config_minimum_release_age,
		).toBe("0");
	});
});
