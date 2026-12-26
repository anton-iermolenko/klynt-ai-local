import { describe, expect, it } from "vitest";
import {
	isAnsiSupported,
	stripAnsi,
	supportsTerminalControl,
} from "./ansi";

const ttyStream = { isTTY: true } as NodeJS.WriteStream;
const pipedStream = { isTTY: false } as NodeJS.WriteStream;

describe("stripAnsi", () => {
	it("removes SGR highlights, resets, cursor codes and OSC titles", () => {
		const input =
			".gitignore:74:/\x1b[7mdeploy\x1b[0m/open-webui/data/\r\n\x1b[?25h\x1b]0;title\x07plain";
		expect(stripAnsi(input)).toBe(
			".gitignore:74:/deploy/open-webui/data/\r\nplain",
		);
	});

	it("leaves plain text untouched", () => {
		expect(stripAnsi("plain output [7m not an escape")).toBe(
			"plain output [7m not an escape",
		);
	});
});

describe("isAnsiSupported", () => {
	it("requires a TTY and honors NO_COLOR / TERM=dumb", () => {
		expect(isAnsiSupported(ttyStream, { TERM: "xterm-256color" })).toBe(true);
		expect(isAnsiSupported(pipedStream, { TERM: "xterm-256color" })).toBe(
			false,
		);
		expect(
			isAnsiSupported(ttyStream, { TERM: "dumb", TERM_PROGRAM: "test" }),
		).toBe(false);
		expect(
			isAnsiSupported(ttyStream, {
				TERM: "xterm-256color",
				TERM_PROGRAM: "test",
				NO_COLOR: "1",
			}),
		).toBe(false);
	});

	it("honors FORCE_COLOR=0 and FORCE_COLOR=1", () => {
		expect(
			isAnsiSupported(ttyStream, {
				TERM: "xterm-256color",
				TERM_PROGRAM: "test",
				FORCE_COLOR: "0",
			}),
		).toBe(false);
		expect(isAnsiSupported(pipedStream, { FORCE_COLOR: "1" })).toBe(true);
	});
});

describe("supportsTerminalControl", () => {
	it("rejects dumb terminals even when stdin/stdout are TTYs", () => {
		expect(supportsTerminalControl(ttyStream, { TERM: "dumb" })).toBe(false);
		expect(
			supportsTerminalControl(ttyStream, { TERM: "xterm-256color" }),
		).toBe(true);
	});
});
