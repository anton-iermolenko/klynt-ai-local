import { resolveCliLogPath } from "../../logging/log-path";
import { supportsTerminalControl } from "../../utils/ansi";
import { formatCliFailure, writeErr } from "../../utils/output";
import type { Config } from "../../utils/types";

function failPreflight(message: string): never {
	let logPath: string | undefined;
	try {
		logPath = resolveCliLogPath();
	} catch {
		logPath = undefined;
	}
	writeErr(formatCliFailure(new Error(message), logPath));
	process.exit(1);
}

export function assertInteractivePreflight(config: Config): void {
	if (config.outputMode === "json") {
		failPreflight("interactive mode is not supported with --json");
	}
	if (!process.stdin.isTTY || !process.stdout.isTTY) {
		failPreflight(
			"interactive mode requires a TTY (stdin/stdout must both be terminals)",
		);
	}
	if (!supportsTerminalControl(process.stdout)) {
		failPreflight(
			"interactive mode requires an ANSI-capable terminal (TERM=dumb or an unsupported Windows console was detected). Run a one-shot prompt or use Windows Terminal / set TERM=xterm-256color.",
		);
	}
}
