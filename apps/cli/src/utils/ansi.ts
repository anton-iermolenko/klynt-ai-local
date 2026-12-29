import { platform } from "node:os";

const ANSI_SEQUENCE_PATTERN =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape parsing intentionally matches ESC and BEL control characters
	/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\)|[@-Z^_`])/g;

/** Remove ANSI/VT escape sequences so output is safe on dumb terminals. */
export function stripAnsi(text: string): string {
	return text.replace(ANSI_SEQUENCE_PATTERN, "");
}

function isTruthyFlag(value: string | undefined): boolean {
	return (
		value !== undefined && value !== "" && value !== "0" && value !== "false"
	);
}

function isFalseFlag(value: string | undefined): boolean {
	return value === "0" || value === "false";
}

/**
 * Whether the target stream can render VT escape sequences. Colors degrade to
 * plain text on non-TTY streams, `NO_COLOR`, `TERM=dumb`, `FORCE_COLOR=0`,
 * and legacy Windows consoles without VT opt-in.
 */
export function isAnsiSupported(
	stream: NodeJS.WriteStream = process.stdout,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	if (env.FORCE_COLOR !== undefined) {
		if (isFalseFlag(env.FORCE_COLOR)) return false;
		if (isTruthyFlag(env.FORCE_COLOR)) return true;
	}
	if (isTruthyFlag(env.NO_COLOR)) return false;
	if (env.TERM?.trim().toLowerCase() === "dumb") return false;
	if (platform() === "win32") {
		const hasModernTerminal =
			Boolean(env.WT_SESSION) ||
			Boolean(env.TERM) ||
			Boolean(env.TERM_PROGRAM) ||
			Boolean(env.ConEmuTask) ||
			Boolean(env.ConEmuANSI);
		if (!hasModernTerminal) return false;
	}
	return Boolean(stream.isTTY);
}

/** Whether cursor/screen control codes are safe to emit on the stream. */
export function supportsTerminalControl(
	stream: NodeJS.WriteStream = process.stdout,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	if (env.TERM?.trim().toLowerCase() === "dumb") return false;
	if (platform() === "win32") {
		const hasModernTerminal =
			Boolean(env.WT_SESSION) ||
			Boolean(env.TERM) ||
			Boolean(env.TERM_PROGRAM) ||
			Boolean(env.ConEmuTask) ||
			Boolean(env.ConEmuANSI);
		if (!hasModernTerminal) return false;
	}
	return Boolean(stream.isTTY);
}
