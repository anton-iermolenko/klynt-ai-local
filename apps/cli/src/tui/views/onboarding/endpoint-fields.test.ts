import { describe, expect, it } from "vitest";
import {
	buildHeadersPatch,
	firstFieldNeedingInput,
	formatCustomHeaders,
	formatTimeoutSeconds,
	parseCustomHeaders,
	parseTimeoutSeconds,
} from "./endpoint-fields";

describe("custom headers input", () => {
	it("parses semicolon-separated Name: Value pairs", () => {
		expect(
			parseCustomHeaders("X-Api-Key: secret; X-Team:  core ; X-Empty:"),
		).toEqual({
			headers: { "X-Api-Key": "secret", "X-Team": "core", "X-Empty": "" },
		});
	});

	it("tolerates trailing separators and blank segments", () => {
		expect(parseCustomHeaders(" A: 1 ;; B: 2 ; ")).toEqual({
			headers: { A: "1", B: "2" },
		});
	});

	it("keeps colons inside values", () => {
		expect(parseCustomHeaders("X-Url: https://example.com:8443/v1")).toEqual({
			headers: { "X-Url": "https://example.com:8443/v1" },
		});
	});

	it("returns empty for blank input", () => {
		expect(parseCustomHeaders("   ")).toEqual({});
	});

	it("rejects segments without a colon", () => {
		const result = parseCustomHeaders("A: 1; broken");
		expect(result.headers).toBeUndefined();
		expect(result.error).toContain("broken");
	});

	it("rejects segments with an empty name", () => {
		const result = parseCustomHeaders(": value");
		expect(result.headers).toBeUndefined();
		expect(result.error).toBeDefined();
	});

	it("round-trips stored headers through format and parse", () => {
		const stored = { "X-Api-Key": "secret", "X-Team": "core" };
		const formatted = formatCustomHeaders(stored);
		expect(formatted).toBe("X-Api-Key: secret; X-Team: core");
		expect(parseCustomHeaders(formatted)).toEqual({ headers: stored });
	});

	it("formats missing headers as an empty string", () => {
		expect(formatCustomHeaders(undefined)).toBe("");
	});
});

describe("headers save patch", () => {
	it("clears stored headers missing from the parsed input", () => {
		expect(
			buildHeadersPatch({ "X-Keep": "1" }, { "X-Keep": "1", "X-Drop": "2" }),
		).toEqual({ "X-Keep": "1", "X-Drop": "" });
	});

	it("clears everything when the input is empty but headers exist", () => {
		expect(buildHeadersPatch({}, { "X-Drop": "2" })).toEqual({
			"X-Drop": "",
		});
	});

	it("is a plain overwrite when nothing was stored", () => {
		expect(buildHeadersPatch({ A: "1" }, undefined)).toEqual({ A: "1" });
	});
});

describe("timeout input", () => {
	it("parses whole seconds into milliseconds", () => {
		expect(parseTimeoutSeconds("60")).toEqual({ timeoutMs: 60_000 });
	});

	it("parses fractional seconds into integer milliseconds", () => {
		expect(parseTimeoutSeconds("1.5")).toEqual({ timeoutMs: 1_500 });
	});

	it("treats blank input as unset", () => {
		expect(parseTimeoutSeconds("  ")).toEqual({});
	});

	it("rejects non-numeric and non-positive values", () => {
		expect(parseTimeoutSeconds("abc").error).toBeDefined();
		expect(parseTimeoutSeconds("0").error).toBeDefined();
		expect(parseTimeoutSeconds("-5").error).toBeDefined();
	});

	it("rejects values that round below one millisecond", () => {
		expect(parseTimeoutSeconds("0.0001").error).toBeDefined();
	});

	it("round-trips stored milliseconds through format and parse", () => {
		expect(formatTimeoutSeconds(60_000)).toBe("60");
		expect(formatTimeoutSeconds(1_500)).toBe("1.5");
		expect(formatTimeoutSeconds(undefined)).toBe("");
		expect(parseTimeoutSeconds(formatTimeoutSeconds(90_000))).toEqual({
			timeoutMs: 90_000,
		});
	});
});
describe("firstFieldNeedingInput", () => {
	it("skips pre-filled fields so keystrokes never append to them", () => {
		expect(
			firstFieldNeedingInput(["baseUrl", "apiKey"], {
				baseUrl: "http://localhost:8000/v1",
			}),
		).toBe("apiKey");
	});

	it("prefers the first field when none are filled", () => {
		expect(firstFieldNeedingInput(["baseUrl", "apiKey"], {})).toBe("baseUrl");
	});

	it("treats whitespace-only values as needing input", () => {
		expect(
			firstFieldNeedingInput(["baseUrl", "apiKey"], { baseUrl: "  " }),
		).toBe("baseUrl");
	});

	it("returns undefined when every field is pre-filled", () => {
		expect(
			firstFieldNeedingInput(["baseUrl", "apiKey"], {
				baseUrl: "http://x/v1",
				apiKey: "sk-1",
			}),
		).toBeUndefined();
	});
});
