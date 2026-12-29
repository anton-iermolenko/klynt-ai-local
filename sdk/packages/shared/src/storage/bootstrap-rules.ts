import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BasicLogger } from "../logging/logger";
import {
	BOOTSTRAP_RULE_PACK,
	BOOTSTRAP_RULE_PACK_ID,
	type BootstrapRulePackFile,
} from "./bootstrap-rule-pack";
import {
	RULES_CONFIG_DIRECTORY_NAME,
	resolveKlyntDataDir,
	resolveKlyntDir,
} from "./paths";

/**
 * State file tracking which bootstrap rule files Klynt deployed and may
 * upgrade. Lives in the Klynt data dir so the rules directory itself only
 * ever contains loadable rule files.
 */
export const RULES_BOOTSTRAP_STATE_FILE_NAME = "rules-bootstrap.json";

interface BootstrapRulesState {
	version: 1;
	/** Identity of the embedded pack the state was last written for. */
	packId: string;
	/** Rule file name → pack checksum at the last managed write. */
	files: Record<string, string>;
	/**
	 * Rule files the user modified, deleted, or shadowed with their own file
	 * of the same name. Bootstrap never touches these again.
	 */
	skipped: string[];
}

export type BootstrapRulesStatus =
	/** First run: the pack was deployed into an absent/empty rules directory. */
	| "deployed"
	/** At least one unmodified rule file was refreshed from a newer pack. */
	| "upgraded"
	/** State exists and every managed file is already current. */
	| "unchanged"
	/**
	 * A rules directory Klynt did not create already holds files (the user's
	 * own rules or a Homebrew tap rule pack). Bootstrap leaves it untouched.
	 */
	| "external"
	/** Best-effort deployment failed; startup continues unaffected. */
	| "error";

export interface BootstrapRulesResult {
	status: BootstrapRulesStatus;
	/** Pack files written to the rules directory by this call. */
	written: string[];
	/** Pack files intentionally left alone (user-managed or already current). */
	preserved: string[];
	rulesDir: string;
	statePath: string;
}

export interface EnsureBootstrapRulesOptions {
	logger?: BasicLogger;
	/** Defaults to `<KLYNT_DIR>/rules`, the SDK-native global rules location. */
	rulesDir?: string;
	/** Defaults to `<KLYNT_DATA_DIR>/rules-bootstrap.json`. */
	statePath?: string;
	/** Embedded pack override for tests. */
	pack?: BootstrapRulePackFile[];
	packId?: string;
}

const sha256 = (content: string): string =>
	createHash("sha256").update(content, "utf8").digest("hex");

function readState(statePath: string): BootstrapRulesState | undefined {
	try {
		const parsed = JSON.parse(
			readFileSync(statePath, "utf8"),
		) as Partial<BootstrapRulesState>;
		if (
			parsed?.version !== 1 ||
			typeof parsed.packId !== "string" ||
			typeof parsed.files !== "object" ||
			parsed.files === null
		) {
			return undefined;
		}
		return {
			version: 1,
			packId: parsed.packId,
			files: parsed.files as Record<string, string>,
			skipped: Array.isArray(parsed.skipped)
				? parsed.skipped.filter(
						(name): name is string => typeof name === "string",
					)
				: [],
		};
	} catch {
		return undefined;
	}
}

function writeState(statePath: string, state: BootstrapRulesState): void {
	mkdirSync(dirname(statePath), { recursive: true });
	writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function listRuleFiles(rulesDir: string): string[] {
	try {
		return readdirSync(rulesDir, { withFileTypes: true })
			.filter((entry) => entry.isFile())
			.map((entry) => entry.name);
	} catch {
		// Missing (or unreadable) rules directory counts as empty.
		return [];
	}
}

/**
 * Deploys the embedded bootstrap rule pack into the global rules directory
 * (`<KLYNT_DIR>/rules`) on first run and upgrades unmodified files on later
 * runs, so released rule updates reach users automatically.
 *
 * Safety rules:
 * - A rules directory that already holds files without Klynt state (the
 *   user's own rules or a Homebrew tap rule pack) is never overwritten.
 * - A file the user modified or deleted after deployment is left as-is and
 *   recorded in the state file as skipped.
 * - Files Klynt never wrote keep their names reserved; bootstrap never
 *   clobbers a user file that collides with a pack name.
 * - Failures are logged and swallowed; startup must never depend on this.
 */
export function ensureBootstrapRules(
	options: EnsureBootstrapRulesOptions = {},
): BootstrapRulesResult {
	const rulesDir =
		options.rulesDir ?? join(resolveKlyntDir(), RULES_CONFIG_DIRECTORY_NAME);
	const statePath =
		options.statePath ??
		join(resolveKlyntDataDir(), RULES_BOOTSTRAP_STATE_FILE_NAME);
	const pack = options.pack ?? BOOTSTRAP_RULE_PACK;
	const packId = options.packId ?? BOOTSTRAP_RULE_PACK_ID;
	const logger = options.logger;
	try {
		const state = readState(statePath);
		if (!state) {
			const existing = listRuleFiles(rulesDir);
			if (existing.length > 0) {
				return {
					status: "external",
					written: [],
					preserved: existing,
					rulesDir,
					statePath,
				};
			}
			mkdirSync(rulesDir, { recursive: true });
			const written: string[] = [];
			for (const file of pack) {
				writeFileSync(join(rulesDir, file.name), file.content, "utf8");
				written.push(file.name);
			}
			writeState(statePath, {
				version: 1,
				packId,
				files: Object.fromEntries(pack.map((file) => [file.name, file.sha256])),
				skipped: [],
			});
			logger?.log("Bootstrap rules deployed", {
				count: written.length,
				rulesDir,
			});
			return {
				status: "deployed",
				written,
				preserved: [],
				rulesDir,
				statePath,
			};
		}

		const managed: Record<string, string> = { ...state.files };
		const skipped = new Set(state.skipped);
		const written: string[] = [];
		const preserved: string[] = [];
		for (const file of pack) {
			if (skipped.has(file.name)) {
				preserved.push(file.name);
				continue;
			}
			let disk: string | undefined;
			try {
				disk = readFileSync(join(rulesDir, file.name), "utf8");
			} catch {
				disk = undefined;
			}
			if (disk === undefined) {
				if (managed[file.name] !== undefined) {
					// The user deleted a deployed rule; respect that intent.
					skipped.add(file.name);
					preserved.push(file.name);
					continue;
				}
				// New in this pack and absent locally: safe to add.
				mkdirSync(rulesDir, { recursive: true });
				writeFileSync(join(rulesDir, file.name), file.content, "utf8");
				managed[file.name] = file.sha256;
				written.push(file.name);
				continue;
			}
			if (managed[file.name] === undefined) {
				// A user file already holds this name; leave it alone forever.
				skipped.add(file.name);
				preserved.push(file.name);
			} else if (sha256(disk) === managed[file.name]) {
				if (file.sha256 !== managed[file.name]) {
					// Unmodified since deployment: upgrade to the newer pack.
					writeFileSync(join(rulesDir, file.name), file.content, "utf8");
					managed[file.name] = file.sha256;
					written.push(file.name);
				}
			} else {
				// The user edited the rule; stop managing this file.
				skipped.add(file.name);
				preserved.push(file.name);
			}
		}

		if (
			written.length > 0 ||
			skipped.size !== state.skipped.length ||
			state.packId !== packId
		) {
			writeState(statePath, {
				version: 1,
				packId,
				files: managed,
				skipped: [...skipped].sort(),
			});
		}
		if (written.length > 0) {
			logger?.log("Bootstrap rules upgraded", {
				count: written.length,
				rulesDir,
			});
			return { status: "upgraded", written, preserved, rulesDir, statePath };
		}
		return { status: "unchanged", written, preserved, rulesDir, statePath };
	} catch (error) {
		(logger?.error ?? logger?.log)?.(
			"Bootstrap rules deployment failed; continuing without changes",
			{
				severity: "error",
				error,
				rulesDir,
			},
		);
		return { status: "error", written: [], preserved: [], rulesDir, statePath };
	}
}
