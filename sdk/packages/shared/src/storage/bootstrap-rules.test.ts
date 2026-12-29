import { createHash } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	BOOTSTRAP_RULE_PACK,
	BOOTSTRAP_RULE_PACK_ID,
	type BootstrapRulePackFile,
} from "./bootstrap-rule-pack";
import {
	ensureBootstrapRules,
	RULES_BOOTSTRAP_STATE_FILE_NAME,
} from "./bootstrap-rules";

const sha256 = (content: string): string =>
	createHash("sha256").update(content, "utf8").digest("hex");

function packFile(name: string, content: string): BootstrapRulePackFile {
	return { name, sha256: sha256(content), content };
}

describe("ensureBootstrapRules", () => {
	let home: string;
	let rulesDir: string;
	let statePath: string;

	beforeEach(() => {
		home = mkdtempSync(join(tmpdir(), "klynt-bootstrap-rules-"));
		rulesDir = join(home, "rules");
		statePath = join(home, "data", RULES_BOOTSTRAP_STATE_FILE_NAME);
	});
	afterEach(() => {
		rmSync(home, { recursive: true, force: true });
	});

	it("deploys the embedded pack on first run and records state", () => {
		const result = ensureBootstrapRules({ rulesDir, statePath });
		expect(result.status).toBe("deployed");
		expect(result.written).toEqual(
			BOOTSTRAP_RULE_PACK.map((file) => file.name),
		);
		for (const file of BOOTSTRAP_RULE_PACK) {
			expect(readFileSync(join(rulesDir, file.name), "utf8")).toBe(
				file.content,
			);
		}
		const state = JSON.parse(readFileSync(statePath, "utf8"));
		expect(state.version).toBe(1);
		expect(state.packId).toBe(BOOTSTRAP_RULE_PACK_ID);
		expect(state.skipped).toEqual([]);
		for (const file of BOOTSTRAP_RULE_PACK) {
			expect(state.files[file.name]).toBe(file.sha256);
		}
	});

	it("is a no-op when nothing changed", () => {
		ensureBootstrapRules({ rulesDir, statePath });
		const result = ensureBootstrapRules({ rulesDir, statePath });
		expect(result.status).toBe("unchanged");
		expect(result.written).toEqual([]);
	});

	it("upgrades unmodified files from a newer pack and leaves user edits alone", () => {
		const packV1 = [
			packFile("01-a.md", "first\n"),
			packFile("02-b.md", "second\n"),
		];
		ensureBootstrapRules({ rulesDir, statePath, pack: packV1, packId: "v1" });
		writeFileSync(join(rulesDir, "02-b.md"), "user edit\n", "utf8");
		const packV2 = [
			packFile("01-a.md", "first updated\n"),
			packFile("02-b.md", "second updated\n"),
			packFile("03-c.md", "new\n"),
		];
		const result = ensureBootstrapRules({
			rulesDir,
			statePath,
			pack: packV2,
			packId: "v2",
		});
		expect(result.status).toBe("upgraded");
		expect([...result.written].sort()).toEqual(["01-a.md", "03-c.md"]);
		expect(result.preserved).toContain("02-b.md");
		expect(readFileSync(join(rulesDir, "01-a.md"), "utf8")).toBe(
			"first updated\n",
		);
		// The user's edit survives the upgrade untouched.
		expect(readFileSync(join(rulesDir, "02-b.md"), "utf8")).toBe("user edit\n");
		expect(readFileSync(join(rulesDir, "03-c.md"), "utf8")).toBe("new\n");
		const state = JSON.parse(readFileSync(statePath, "utf8"));
		expect(state.packId).toBe("v2");
		expect(state.skipped).toEqual(["02-b.md"]);
		// A later run is stable: the edited file stays skipped.
		const again = ensureBootstrapRules({
			rulesDir,
			statePath,
			pack: packV2,
			packId: "v2",
		});
		expect(again.status).toBe("unchanged");
		expect(again.written).toEqual([]);
	});

	it("does not recreate a rule the user deleted", () => {
		const packV1 = [
			packFile("01-a.md", "first\n"),
			packFile("02-b.md", "second\n"),
		];
		ensureBootstrapRules({ rulesDir, statePath, pack: packV1, packId: "v1" });
		rmSync(join(rulesDir, "01-a.md"));
		const result = ensureBootstrapRules({
			rulesDir,
			statePath,
			pack: packV1,
			packId: "v1",
		});
		expect(result.status).toBe("unchanged");
		expect(result.written).toEqual([]);
		expect(() => readFileSync(join(rulesDir, "01-a.md"), "utf8")).toThrow();
		const state = JSON.parse(readFileSync(statePath, "utf8"));
		expect(state.skipped).toContain("01-a.md");
	});

	it("leaves an existing externally managed rules directory untouched", () => {
		// A Homebrew tap rule pack or the user's own rules already live here
		// and there is no Klynt state: bootstrap must not take ownership.
		mkdirSync(rulesDir, { recursive: true });
		writeFileSync(join(rulesDir, "tap-rule.md"), "tap\n", "utf8");
		const result = ensureBootstrapRules({ rulesDir, statePath });
		expect(result.status).toBe("external");
		expect(result.written).toEqual([]);
		expect(readdirSync(rulesDir)).toEqual(["tap-rule.md"]);
		expect(readFileSync(join(rulesDir, "tap-rule.md"), "utf8")).toBe("tap\n");
		// No state is written, so the external manager keeps ownership.
		expect(() => readFileSync(statePath, "utf8")).toThrow();
	});

	it("never clobbers a user file that collides with a new pack name", () => {
		const packV1 = [packFile("01-a.md", "first\n")];
		ensureBootstrapRules({ rulesDir, statePath, pack: packV1, packId: "v1" });
		writeFileSync(join(rulesDir, "02-b.md"), "mine\n", "utf8");
		const packV2 = [
			packFile("01-a.md", "first\n"),
			packFile("02-b.md", "theirs\n"),
		];
		const result = ensureBootstrapRules({
			rulesDir,
			statePath,
			pack: packV2,
			packId: "v2",
		});
		expect(result.written).toEqual([]);
		expect(readFileSync(join(rulesDir, "02-b.md"), "utf8")).toBe("mine\n");
		const state = JSON.parse(readFileSync(statePath, "utf8"));
		expect(state.skipped).toContain("02-b.md");
	});

	it("redeploys into an empty directory when the state file is corrupt", () => {
		mkdirSync(rulesDir, { recursive: true });
		mkdirSync(join(home, "data"), { recursive: true });
		writeFileSync(statePath, "{ not json", "utf8");
		const result = ensureBootstrapRules({ rulesDir, statePath });
		expect(result.status).toBe("deployed");
		expect(result.written).toEqual(
			BOOTSTRAP_RULE_PACK.map((file) => file.name),
		);
	});

	it("defaults to <KLYNT_DIR>/rules and the Klynt data dir", () => {
		// Defaults must follow resolveKlyntDir()/resolveKlyntDataDir() so both
		// clients bootstrap the location the global rule loader reads.
		const previousDir = process.env.KLYNT_DIR;
		const previousData = process.env.KLYNT_DATA_DIR;
		process.env.KLYNT_DIR = join(home, "klynt");
		process.env.KLYNT_DATA_DIR = join(home, "klynt-data");
		try {
			const result = ensureBootstrapRules();
			expect(result.rulesDir).toBe(join(home, "klynt", "rules"));
			expect(result.statePath).toBe(
				join(home, "klynt-data", RULES_BOOTSTRAP_STATE_FILE_NAME),
			);
			expect(result.status).toBe("deployed");
			expect(readdirSync(result.rulesDir).sort()).toEqual(
				BOOTSTRAP_RULE_PACK.map((file) => file.name).sort(),
			);
		} finally {
			if (previousDir === undefined) {
				delete process.env.KLYNT_DIR;
			} else {
				process.env.KLYNT_DIR = previousDir;
			}
			if (previousData === undefined) {
				delete process.env.KLYNT_DATA_DIR;
			} else {
				process.env.KLYNT_DATA_DIR = previousData;
			}
		}
	});
});
