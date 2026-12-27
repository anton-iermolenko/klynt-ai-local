import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Unit tests (and any subprocess they spawn, via env inheritance) must never
// touch the developer's real ~/.klynt: a test that reaches core startup can
// otherwise spawn a real hub daemon against the real discovery record, or
// trigger a real background auto-update. Point everything at a per-worker
// temp dir before any test file is imported. Tests that need specific paths
// still override these per-test.
const isolatedRoot = mkdtempSync(join(tmpdir(), "cline-cli-vitest-"));
process.env.KLYNT_DIR = join(isolatedRoot, ".klynt");
process.env.KLYNT_DATA_DIR = join(isolatedRoot, "data");
process.env.KLYNT_HUB_DISCOVERY_PATH = join(isolatedRoot, "hub-discovery.json");
process.env.KLYNT_NO_AUTO_UPDATE = "1";
