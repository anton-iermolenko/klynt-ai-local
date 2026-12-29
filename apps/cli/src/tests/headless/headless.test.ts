// ---------------------------------------------------------------------------
// CLI headless use cases  (cline "prompt" / cline --json / piped stdin)
//
// These tests run cline as a child process (no TUI harness) and assert on
// stdout, stderr, and exit codes.
//
// Tests tagged @live require a configured provider and are skipped by default.
// Run them with:  KLYNT_BIN=... npm test -- headless @live
//
// Cassette-backed runs pass --act. The cassettes were recorded in act mode,
// where a text-only reply ends the run.
// ---------------------------------------------------------------------------

import { test } from "@microsoft/tui-test";
import {
	EXIT_CODE_FAIL,
	EXIT_CODE_SUCCESS,
	KLYNT_BIN,
	TERMINAL_WIDE,
} from "../helpers/constants.js";
import { clineEnv } from "../helpers/env.js";
import { expectExitCode, expectVisible } from "../helpers/terminal.js";

// ---------------------------------------------------------------------------
// cline "tell me a joke"
// Golden path: prints only LLM output (no chrome), then exits 0.
// Without a usable provider: prints local-provider guidance and exits 1.
// ---------------------------------------------------------------------------
test.describe("cline (headless unconfigured provider) - removed provider saved", () => {
	test.use({
		program: { file: KLYNT_BIN, args: ["tell me a joke"] },
		...TERMINAL_WIDE,
		env: clineEnv("removed-provider"),
	});

	test("prints local-provider guidance and exits 1", async ({ terminal }) => {
		await expectVisible(terminal, /No provider is configured/i);
		await expectExitCode(terminal, EXIT_CODE_FAIL);
	});
});

// ---------------------------------------------------------------------------
// echo "max paulus" | cline "print only the second word I gave you"
// Piped stdin test - uses TUI harness with stdin pre-written
// ---------------------------------------------------------------------------
test.describe("piped stdin | cline - removed provider saved", () => {
	test.use({
		program: {
			file: "sh",
			args: [
				"-c",
				`echo "max paulus" | ${KLYNT_BIN} "print only the second word I gave you"`,
			],
		},
		...TERMINAL_WIDE,
		env: clineEnv("removed-provider"),
	});

	test("prints local-provider guidance for piped stdin", async ({
		terminal,
	}) => {
		await expectVisible(terminal, /No provider is configured/i);
		await expectExitCode(terminal, EXIT_CODE_FAIL);
	});
});

// ---------------------------------------------------------------------------
// cline --auto-approve true --verbose "tell me a joke" 2>&1
// Golden path: prints model info, prompt, api request, reasoning, task_completion lines
// ---------------------------------------------------------------------------
test.describe("cline --auto-approve true --verbose - removed provider saved", () => {
	test.use({
		program: {
			file: "sh",
			args: [
				"-c",
				`${KLYNT_BIN} --auto-approve true --verbose "tell me a joke" 2>&1`,
			],
		},
		...TERMINAL_WIDE,
		env: clineEnv("removed-provider"),
	});

	test("prints local-provider guidance in verbose mode", async ({
		terminal,
	}) => {
		await expectVisible(terminal, /No provider is configured/i);
		await expectExitCode(terminal, EXIT_CODE_FAIL);
	});
});

// ---------------------------------------------------------------------------
// cline --json "tell me a joke"
// Headless mode with JSON output (one JSON object per line)
// ---------------------------------------------------------------------------
test.describe("cline --json - removed provider saved", () => {
	test.use({
		program: { file: KLYNT_BIN, args: ["--json", "tell me a joke"] },
		...TERMINAL_WIDE,
		env: clineEnv("removed-provider"),
	});

	test("outputs JSON error for a removed saved provider", async ({
		terminal,
	}) => {
		await expectVisible(terminal, /"type":"error"/i);
		await expectVisible(terminal, /No provider is configured/i);
		await expectExitCode(terminal, EXIT_CODE_FAIL);
	});
});

test.describe("cline (headless prompt mode) - authenticated @live", () => {
	test.use({
		program: { file: KLYNT_BIN, args: ["--act", "tell me a joke"] },
		...TERMINAL_WIDE,
		env: clineEnv("default", {
			KLYNT_VCR_CASSETTE: "./fixtures/headless-yolo-basic.json",
		}),
	});

	test("prints only LLM output", async ({ terminal }) => {
		// In headless non-verbose mode, only the LLM response text is printed.
		await expectVisible(terminal, /why/i);
		await expectExitCode(terminal, EXIT_CODE_SUCCESS);
	});
});

// ---------------------------------------------------------------------------
// echo "max paulus" | cline "..." - authenticated
// Piped stdin test with valid credentials
// ---------------------------------------------------------------------------
test.describe("piped stdin | cline - authenticated", () => {
	test.use({
		program: {
			file: "sh",
			args: [
				"-c",
				`echo "butterfly horse country" | ${KLYNT_BIN} --act "print only the second word I gave you"`,
			],
		},
		...TERMINAL_WIDE,
		env: clineEnv("default", {
			KLYNT_VCR_CASSETTE: "./fixtures/headless-piped-stdin.json",
		}),
	});

	test("prints only LLM output for piped stdin", async ({ terminal }) => {
		// In headless non-verbose mode, only the LLM response text is printed.
		await expectVisible(terminal, /horse/i);
		await expectExitCode(terminal, EXIT_CODE_SUCCESS);
	});
});

// ---------------------------------------------------------------------------
// cline --verbose "tell me a joke" 2>&1 - authenticated
// Golden path: prints model info, prompt, api request, reasoning, task_completion
// ---------------------------------------------------------------------------
test.describe("cline --verbose - authenticated @live", () => {
	test.use({
		program: {
			file: "sh",
			args: ["-c", `${KLYNT_BIN} --act --verbose "tell me a joke" 2>&1`],
		},
		...TERMINAL_WIDE,
		env: clineEnv("default", {
			KLYNT_VCR_CASSETTE: "./fixtures/headless-verbose.json",
		}),
	});

	test("shows verbose output with model info and LLM response", async ({
		terminal,
	}) => {
		// In verbose mode, extra chrome like model info is printed.
		await expectVisible(terminal, /\[model\]/i);
		await expectExitCode(terminal, EXIT_CODE_SUCCESS);
	});
});

// ---------------------------------------------------------------------------
// cline --json "tell me a joke" - authenticated
// All output must conform to JSON (one JSON object per line)
// ---------------------------------------------------------------------------
test.describe("cline --json - authenticated @live", () => {
	test.use({
		program: { file: KLYNT_BIN, args: ["--act", "--json", "tell me a joke"] },
		...TERMINAL_WIDE,
		env: clineEnv("default", {
			KLYNT_VCR_CASSETTE: "./fixtures/headless-json.json",
		}),
	});

	test("outputs JSON-formatted messages", async ({ terminal }) => {
		await expectVisible(terminal, /\{.*"type"/i);
		await expectExitCode(terminal, EXIT_CODE_SUCCESS);
	});
});

// ---------------------------------------------------------------------------
// cline -t 2 -y "tell me a joke"
// Timeout: should print "Error: Timeout" and exit 1
// ---------------------------------------------------------------------------
test.describe("cline -t (timeout) - headless run", () => {
	test.use({
		program: {
			file: KLYNT_BIN,
			args: [
				"-t",
				"2",
				"--auto-approve",
				"true",
				"tell me a long detailed joke",
			],
		},
		...TERMINAL_WIDE,
		env: clineEnv("default", {
			KLYNT_VCR_CASSETTE: "./fixtures/headless-timeout.json",
		}),
	});

	test.skip("prints timeout error when timeout exceeded", async ({
		terminal,
	}) => {
		await expectVisible(terminal, /timed out|timeout/i, { timeout: 15_000 });
		await expectExitCode(terminal, EXIT_CODE_FAIL);
	});
});

test.describe("cline --json -t (timeout) - JSON mode", () => {
	test.use({
		program: {
			file: KLYNT_BIN,
			args: ["--json", "-t", "2", "tell me a long detailed joke"],
		},
		...TERMINAL_WIDE,
		env: clineEnv("default", {
			KLYNT_VCR_CASSETTE: "./fixtures/headless-json-timeout.json",
		}),
	});

	test.skip("outputs JSON timeout error", async ({ terminal }) => {
		await expectVisible(terminal, /timeout/i, { timeout: 15_000 });
		await expectExitCode(terminal, EXIT_CODE_FAIL);
	});
});

// ---------------------------------------------------------------------------
// cline -m <model-id> "what model are you"
// Model flag in headless mode - should use specified model but not persist
// ---------------------------------------------------------------------------
test.describe("cline -m (model flag in headless) @live", () => {
	test.use({
		program: {
			file: KLYNT_BIN,
			args: [
				"--act",
				"--verbose",
				"-m",
				"anthropic/claude-sonnet-4",
				"what model are you",
			],
		},
		...TERMINAL_WIDE,
		env: clineEnv("default", {
			KLYNT_VCR_CASSETTE: "./fixtures/headless-model-flag.json",
		}),
	});

	test("prints a message and exits 0 with --model flag", async ({
		terminal,
	}) => {
		await expectVisible(terminal, /model=anthropic\/claude-sonnet-4/);
		await expectVisible(terminal, /Klynt/i);
		await expectExitCode(terminal, EXIT_CODE_SUCCESS);
	});
});
