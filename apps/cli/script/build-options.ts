export interface BuildOptions {
	single: boolean;
	skipInstall: boolean;
	skipSdkBuild: boolean;
	installNativeVariants: boolean;
	/** Explicit targets as `<windows|linux|darwin>-<x64|arm64>`, e.g. windows-x64. */
	targets: string[];
}

export function parseBuildOptions(args: readonly string[]): BuildOptions {
	const targets: string[] = [];
	for (let index = 0; index < args.length; index++) {
		const arg = args[index];
		if (arg === "--target") {
			const value = args[index + 1];
			if (!value || value.startsWith("--")) {
				throw new Error("--target needs a value such as windows-x64");
			}
			targets.push(value);
			index++;
		} else if (arg.startsWith("--target=")) {
			targets.push(arg.slice("--target=".length));
		}
	}
	return {
		single: args.includes("--single"),
		skipInstall: args.includes("--skip-install"),
		skipSdkBuild: args.includes("--skip-sdk-build"),
		installNativeVariants: args.includes("--install-native-variants"),
		targets,
	};
}

export function shouldInstallNativeVariants(input: {
	options: BuildOptions;
	opentuiVersion: string | undefined;
}): boolean {
	return Boolean(
		input.opentuiVersion &&
			input.options.installNativeVariants &&
			!input.options.skipInstall,
	);
}

export function validateBuildOptions(input: {
	options: BuildOptions;
	opentuiVersion: string | undefined;
	targetCount: number;
	knownTargets?: readonly string[];
}): string | undefined {
	if (input.options.single && input.options.targets.length > 0) {
		return "--target already selects build targets; drop --single.";
	}
	const known = input.knownTargets ?? [];
	const unknown = input.options.targets.filter(
		(target) => !known.includes(target),
	);
	if (unknown.length > 0) {
		return `Unknown --target ${unknown.join(", ")}. Valid targets: ${known.join(", ")}.`;
	}
	if (input.targetCount === 0) {
		return "No matching targets for this platform.";
	}
	if (
		input.opentuiVersion &&
		!input.options.single &&
		!input.options.skipInstall &&
		!input.options.installNativeVariants
	) {
		return [
			"Cross-platform OpenTUI builds require native package variants.",
			"Pass --install-native-variants to allow the build script to run bun install for all OpenTUI native packages.",
			"Pass --skip-install only when those packages are already installed.",
		].join("\n");
	}
	return undefined;
}
