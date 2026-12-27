import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Source files that make up the sample plugins shipped in release artifacts. */
export const BUNDLED_SAMPLE_PLUGIN_FILES = [
	"searxng-search.ts",
	"deepseek-v41-tokenizer.ts",
	"deepseek-v41-tokenizer/tokenizer.json",
] as const;

export function sourceSamplePluginsDirectory(): string {
	return resolve(
		dirname(fileURLToPath(import.meta.url)),
		"../examples/plugins",
	);
}

/**
 * Copy the bundled sample plugin set to a host artifact directory. The host
 * discovers it as the `sample-plugins` sibling of its plugin runtime.
 */
export function copyBundledSamplePlugins(destination: string): void {
	const source = sourceSamplePluginsDirectory();
	for (const relativePath of BUNDLED_SAMPLE_PLUGIN_FILES) {
		const sourcePath = join(source, relativePath);
		if (!existsSync(sourcePath)) {
			throw new Error(`Missing bundled sample plugin source: ${sourcePath}`);
		}
	}
	rmSync(destination, { recursive: true, force: true });
	for (const relativePath of BUNDLED_SAMPLE_PLUGIN_FILES) {
		const targetPath = join(destination, relativePath);
		mkdirSync(dirname(targetPath), { recursive: true });
		copyFileSync(join(source, relativePath), targetPath);
	}
}
