import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	BOOTSTRAP_RULE_PACK,
	BOOTSTRAP_RULE_PACK_ID,
} from "./bootstrap-rule-pack";

const sha256 = (content: string): string =>
	createHash("sha256").update(content, "utf8").digest("hex");

// Canonical rule sources: <repo>/bootstrap/rules, relative to this file in
// sdk/packages/shared/src/storage/.
const rulesSourceDir = fileURLToPath(
	new URL("../../../../../bootstrap/rules", import.meta.url),
);
const PACK_FILE_PATTERN = /^0[1-6]-.*\.md$/;

describe("bootstrap rule pack sync", () => {
	const sourceNames = readdirSync(rulesSourceDir)
		.filter((name) => PACK_FILE_PATTERN.test(name))
		.sort();

	it("embeds every canonical rule file verbatim with matching checksums", () => {
		expect(BOOTSTRAP_RULE_PACK.map((file) => file.name)).toEqual(sourceNames);
		for (const name of sourceNames) {
			const source = readFileSync(join(rulesSourceDir, name), "utf8");
			const entry = BOOTSTRAP_RULE_PACK.find((file) => file.name === name);
			expect(entry?.content).toBe(source);
			expect(entry?.sha256).toBe(sha256(source));
		}
	});

	it("keeps the manifest and pack identity in sync with the sources", () => {
		const manifest = JSON.parse(
			readFileSync(join(rulesSourceDir, "manifest.json"), "utf8"),
		) as {
			version: number;
			packId: string;
			files: { name: string; sha256: string }[];
		};
		expect(manifest.version).toBe(1);
		expect(manifest.packId).toBe(BOOTSTRAP_RULE_PACK_ID);
		expect(manifest.files).toEqual(
			BOOTSTRAP_RULE_PACK.map(({ name, sha256: digest }) => ({
				name,
				sha256: digest,
			})),
		);
		// Recompute the pack identity exactly like local/generate-bootstrap-rules.ts.
		const expectedPackId = sha256(
			JSON.stringify(
				BOOTSTRAP_RULE_PACK.map(({ name, sha256: digest }) => ({
					name,
					sha256: digest,
				})),
			),
		);
		expect(BOOTSTRAP_RULE_PACK_ID).toBe(expectedPackId);
	});
});
