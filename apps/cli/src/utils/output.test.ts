import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	formatCreditBalance,
	installStreamErrorGuards,
	normalizeCreditBalance,
	prepareTerminalForPostTuiOutput,
	setCurrentOutputMode,
	writeErr,
	writeln,
} from "./output";

describe("installStreamErrorGuards", () => {
	const originalExitCode = process.exitCode;
	const exitSpy = vi.spyOn(process, "exit").mockImplementation(((
		code?: number,
	) => {
		throw new Error(`exit:${code ?? "undefined"}`);
	}) as typeof process.exit);

	beforeEach(() => {
		process.exitCode = undefined;
		exitSpy.mockClear();
	});

	afterEach(() => {
		process.exitCode = originalExitCode;
	});

	it("preserves a failing process exit code on stdout broken pipe", () => {
		installStreamErrorGuards();
		process.exitCode = 1;

		expect(() => {
			process.stdout.emit("error", { code: "EPIPE" });
		}).toThrow("exit:1");

		expect(exitSpy).toHaveBeenCalledWith(1);
	});

	it("defaults to a successful exit code when none is set", () => {
		installStreamErrorGuards();

		expect(() => {
			process.stderr.emit("error", { code: "EPIPE" });
		}).toThrow("exit:0");

		expect(exitSpy).toHaveBeenCalledWith(0);
	});
});

describe("credit balance formatting", () => {
	it("normalizes Cline micro-credit balances before display", () => {
		expect(formatCreditBalance(normalizeCreditBalance(500_000))).toBe("$0.50");
		expect(formatCreditBalance(normalizeCreditBalance(5_000_000))).toBe(
			"$5.00",
		);
	});
});

describe("prepareTerminalForPostTuiOutput", () => {
	const originalStdoutIsTTY = process.stdout.isTTY;

	afterEach(() => {
		setCurrentOutputMode("text");
		Object.defineProperty(process.stdout, "isTTY", {
			configurable: true,
			value: originalStdoutIsTTY,
		});
		vi.restoreAllMocks();
	});

	it("clears from the restored cursor before printing post-TUI text", () => {
		const writeSpy = vi
			.spyOn(process.stdout, "write")
			.mockImplementation(() => true);
		Object.defineProperty(process.stdout, "isTTY", {
			configurable: true,
			value: true,
		});

		prepareTerminalForPostTuiOutput();

		expect(writeSpy).toHaveBeenCalledWith("\r\x1b[J");
	});

	it("does not write terminal control codes for non-TTY output", () => {
		const writeSpy = vi
			.spyOn(process.stdout, "write")
			.mockImplementation(() => true);
		Object.defineProperty(process.stdout, "isTTY", {
			configurable: true,
			value: false,
		});

		prepareTerminalForPostTuiOutput();

		expect(writeSpy).not.toHaveBeenCalled();
	});

	it("does not write terminal control codes in JSON output mode", () => {
		const writeSpy = vi
			.spyOn(process.stdout, "write")
			.mockImplementation(() => true);
		Object.defineProperty(process.stdout, "isTTY", {
			configurable: true,
			value: true,
		});
		setCurrentOutputMode("json");

		prepareTerminalForPostTuiOutput();

		expect(writeSpy).not.toHaveBeenCalled();
	});
});

describe("ANSI degradation on dumb or unsupported terminals", () => {
	const originalEnv = { ...process.env };
	const originalStderrIsTTY = process.stderr.isTTY;

	afterEach(() => {
		for (const key of [
			"TERM",
			"NO_COLOR",
			"FORCE_COLOR",
			"TERM_PROGRAM",
			"WT_SESSION",
		]) {
			if (originalEnv[key] === undefined) delete process.env[key];
			else process.env[key] = originalEnv[key];
		}
		Object.defineProperty(process.stderr, "isTTY", {
			configurable: true,
			value: originalStderrIsTTY,
		});
		vi.restoreAllMocks();
	});

	it("strips escapes from stderr errors when TERM=dumb", () => {
		process.env.TERM = "dumb";
		delete process.env.FORCE_COLOR;
		delete process.env.NO_COLOR;
		const errorSpy = vi
			.spyOn(process.stderr, "write")
			.mockImplementation(() => true);
		writeErr("bad \x1b[7mhighlight\x1b[0m value");
		expect(errorSpy).toHaveBeenCalledWith("error: bad highlight value\n");
	});

	it("strips escapes from stdout when FORCE_COLOR=0", () => {
		process.env.FORCE_COLOR = "0";
		const writeSpy = vi
			.spyOn(process.stdout, "write")
			.mockImplementation(() => true);
		writeln("\x1b[7mdeploy\x1b[0m");
		expect(writeSpy).toHaveBeenCalledWith("deploy\n");
	});

	it("keeps colored errors on ANSI-capable terminals", () => {
		process.env.TERM = "xterm-256color";
		delete process.env.NO_COLOR;
		process.env.FORCE_COLOR = "1";
		Object.defineProperty(process.stderr, "isTTY", {
			configurable: true,
			value: true,
		});
		const errorSpy = vi
			.spyOn(process.stderr, "write")
			.mockImplementation(() => true);
		writeErr("boom");
		expect(errorSpy).toHaveBeenCalledWith("\x1b[31merror:\x1b[0m boom\n");
	});

	it("honors NO_COLOR by stripping escapes", () => {
		process.env.TERM = "xterm-256color";
		process.env.NO_COLOR = "1";
		delete process.env.FORCE_COLOR;
		const errorSpy = vi
			.spyOn(process.stderr, "write")
			.mockImplementation(() => true);
		writeErr("bad \x1b[7mhighlight\x1b[0m value");
		expect(errorSpy).toHaveBeenCalledWith("error: bad highlight value\n");
	});
});
