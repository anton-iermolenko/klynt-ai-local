import { describe, expect, it } from "vitest";
import {
	parseBuildOptions,
	shouldInstallNativeVariants,
	validateBuildOptions,
} from "../../script/build-options";

describe("CLI build options", () => {
	it("does not install native variants during single-platform builds by default", () => {
		const options = parseBuildOptions(["--single"]);

		expect(options.single).toBe(true);
		expect(
			shouldInstallNativeVariants({
				options,
				opentuiVersion: "0.1.102",
			}),
		).toBe(false);
		expect(
			validateBuildOptions({
				options,
				opentuiVersion: "0.1.102",
				targetCount: 1,
			}),
		).toBeUndefined();
	});

	it("requires explicit native variant install for cross-platform OpenTUI builds", () => {
		const options = parseBuildOptions([]);

		expect(
			validateBuildOptions({
				options,
				opentuiVersion: "0.1.102",
				targetCount: 6,
			}),
		).toContain("--install-native-variants");
	});

	it("allows cross-platform builds to opt into native variant installation", () => {
		const options = parseBuildOptions(["--install-native-variants"]);

		expect(
			shouldInstallNativeVariants({
				options,
				opentuiVersion: "0.1.102",
			}),
		).toBe(true);
		expect(
			validateBuildOptions({
				options,
				opentuiVersion: "0.1.102",
				targetCount: 6,
			}),
		).toBeUndefined();
	});

	it("parses explicit --target selections in both argument forms", () => {
		expect(parseBuildOptions(["--target", "windows-x64"]).targets).toEqual([
			"windows-x64",
		]);
		expect(parseBuildOptions(["--target=windows-x64"]).targets).toEqual([
			"windows-x64",
		]);
		expect(() => parseBuildOptions(["--target"])).toThrow(
			"--target needs a value",
		);
	});

	it("rejects unknown targets and --target combined with --single", () => {
		const knownTargets = ["linux-x64", "windows-x64"];
		expect(
			validateBuildOptions({
				options: parseBuildOptions(["--target", "windows-arm64"]),
				opentuiVersion: "0.1.102",
				targetCount: 0,
				knownTargets,
			}),
		).toContain("Unknown --target windows-arm64");
		expect(
			validateBuildOptions({
				options: parseBuildOptions(["--single", "--target", "windows-x64"]),
				opentuiVersion: "0.1.102",
				targetCount: 1,
				knownTargets,
			}),
		).toContain("drop --single");
	});

	it("accepts one cross target when native variants are installed", () => {
		const options = parseBuildOptions([
			"--target",
			"windows-x64",
			"--install-native-variants",
			"--skip-sdk-build",
		]);

		expect(
			shouldInstallNativeVariants({ options, opentuiVersion: "0.1.102" }),
		).toBe(true);
		expect(
			validateBuildOptions({
				options,
				opentuiVersion: "0.1.102",
				targetCount: 1,
				knownTargets: ["windows-x64"],
			}),
		).toBeUndefined();
	});
});
