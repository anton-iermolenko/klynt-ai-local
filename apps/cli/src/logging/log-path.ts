import { join } from "node:path";
import { resolveKlyntDataDir } from "@cline/core";
import { getCliBuildInfo } from "../utils/common";

/**
 * The CLI log file: `KLYNT_LOG_PATH` when set, otherwise
 * `<data dir>/logs/<cli name>.log`. The CLI logger writes here by default and
 * `cline doctor` reads here, so both resolve the path through this function.
 */
export function resolveCliLogPath(): string {
	return (
		process.env.KLYNT_LOG_PATH?.trim() ||
		join(resolveKlyntDataDir(), "logs", `${getCliBuildInfo().name}.log`)
	);
}
