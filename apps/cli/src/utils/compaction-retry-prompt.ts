import { spawnSync } from "node:child_process";
import {
	prepareCompactionRetryPromptForEdit,
	resetCompactionRetryPrompt,
} from "@cline/core";

/** Seed if missing, then open the retry prompt in $EDITOR or print its path. */
export function editCompactionRetryPromptInCli(engine: string): string {
	const { path, created } = prepareCompactionRetryPromptForEdit(engine);
	const editor = process.env.EDITOR?.trim() || process.env.VISUAL?.trim();
	if (!process.stdout.isTTY || !editor) {
		process.stdout.write(`${created ? "Created" : "Override"} file: ${path}\n`);
		return path;
	}
	const result = spawnSync(editor, [path], { stdio: "inherit", shell: false });
	if (result.error) {
		throw new Error(
			`Could not open editor for ${path}: ${result.error.message}`,
		);
	}
	if (typeof result.status === "number" && result.status !== 0) {
		throw new Error(`Editor exited with status ${result.status} for ${path}`);
	}
	return path;
}

/** Restore the built-in seed; the engine toggle is left unchanged. */
export function resetCompactionRetryPromptInCli(engine: string): void {
	resetCompactionRetryPrompt(engine);
}
