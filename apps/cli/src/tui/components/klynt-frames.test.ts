import { describe, expect, it } from "vitest";
import {
	decodeKlyntMascotFrames,
	KLYNT_DEFAULT_COLOR,
	KLYNT_FRAME_MS,
	KLYNT_MASCOT_SET_FRAME_COUNTS,
	KLYNT_MASCOT_SET_NAMES,
	KLYNT_MASCOT_SETS,
	KLYNT_MASCOT_STATIC,
	resolveKlyntMascotAnimationSet,
	resolveKlyntMascotBaseState,
} from "./klynt-frames";
import encodedFrames from "./klynt-frames.generated.json";
import {
	KLYNT_CREDIT,
	KLYNT_MASCOT_ASCII,
	KLYNT_REPOSITORY_URL,
	KLYNT_SPLASH_STATIC,
	KLYNT_TAGLINE,
} from "./klynt-splash-static";

type MutableFrame = { rows: string[]; colors: Record<string, string> };
type MutablePayload = {
	schema: number;
	cols: number;
	rows: number;
	sets: { idle: { frames: MutableFrame[] } };
	static: MutableFrame;
};

function mutatePayload(mutator: (payload: MutablePayload) => void): unknown {
	const payload = JSON.parse(JSON.stringify(encodedFrames)) as MutablePayload;
	mutator(payload);
	return payload;
}

describe("Klynt CLI mascot frames (schema 2)", () => {
	it("decodes the five sets with the specified counts, timings and 28x12 dimensions", () => {
		expect(KLYNT_DEFAULT_COLOR.toLowerCase()).toBe("#ff7a3d");
		expect(KLYNT_FRAME_MS).toBe(180);
		expect(KLYNT_MASCOT_SET_NAMES).toEqual([
			"idle",
			"typing",
			"look_left",
			"look_right",
			"blink",
		]);
		const expectedTimings: Record<
			string,
			{ frames: number; frameMs: number; loop: boolean }
		> = {
			idle: { frames: 4, frameMs: 180, loop: true },
			typing: { frames: 4, frameMs: 80, loop: true },
			look_left: { frames: 2, frameMs: 180, loop: true },
			look_right: { frames: 2, frameMs: 180, loop: true },
			blink: { frames: 3, frameMs: 70, loop: false },
		};
		for (const name of KLYNT_MASCOT_SET_NAMES) {
			const set = KLYNT_MASCOT_SETS[name];
			const expected = expectedTimings[name];
			expect(set.frames).toHaveLength(expected.frames);
			expect(set.frames).toHaveLength(KLYNT_MASCOT_SET_FRAME_COUNTS[name]);
			expect(set.frame_ms).toBe(expected.frameMs);
			expect(set.loop).toBe(expected.loop);
			for (const frame of set.frames) {
				expect(frame.rows).toHaveLength(12);
				for (const row of frame.rows) expect(row).toHaveLength(28);
			}
		}
	});

	it("uses only the flint cream and basalt ink colour map entries on the ember default", () => {
		const colors = new Set<string>();
		for (const name of KLYNT_MASCOT_SET_NAMES) {
			for (const frame of KLYNT_MASCOT_SETS[name].frames) {
				for (const color of Object.values(frame.colors))
					colors.add(color.toLowerCase());
			}
		}
		for (const color of Object.values(KLYNT_MASCOT_STATIC.colors))
			colors.add(color.toLowerCase());
		expect([...colors].sort()).toEqual(["#101216", "#fff4e6"]);
		expect(KLYNT_MASCOT_STATIC.rows).toHaveLength(12);
		for (const row of KLYNT_MASCOT_STATIC.rows) expect(row).toHaveLength(28);
	});

	it("exports the mascot static splash and a pure-ASCII fallback", () => {
		expect(KLYNT_TAGLINE).toBe("Klynt — local-first coding agent");
		expect(KLYNT_REPOSITORY_URL).toBe(
			"https://github.com/anton-iermolenko/klynt-ai-local",
		);
		expect(KLYNT_CREDIT).toMatch(
			/originally created by Cline Bot Inc\. and contributors/,
		);
		expect(KLYNT_SPLASH_STATIC.startsWith(KLYNT_TAGLINE)).toBe(true);
		expect(KLYNT_SPLASH_STATIC).toContain("█");
		expect(KLYNT_SPLASH_STATIC).toContain(
			KLYNT_MASCOT_STATIC.rows[0].trimEnd(),
		);
		const expectedAscii = [
			"Klynt - local-first coding agent",
			"",
			"     .-----------------.",
			"    /  .-.       .-.   \\",
			"   |  ( o )     ( o )   |",
			"   |   '-'       '-'    |",
			"   |         _          |",
			"   |        (_)         |",
			"    \\    .---------.   /",
			"     '-----------------'",
			"        |         |",
			"       '-----------'",
			"",
		].join("\n");
		expect(KLYNT_MASCOT_ASCII).toBe(expectedAscii);
		expect(KLYNT_MASCOT_ASCII.endsWith("\n")).toBe(true);
		expect(
			[...KLYNT_MASCOT_ASCII].every((char) => char.charCodeAt(0) <= 127),
		).toBe(true);
		const asciiLines = KLYNT_MASCOT_ASCII.replace(/\n$/, "").split("\n");
		expect(asciiLines).toHaveLength(12);
		const artRows = asciiLines.slice(2);
		expect(artRows).toHaveLength(10);
		expect(artRows).toContain("   |  ( o )     ( o )   |");
		expect(artRows).toContain("    \\    .---------.   /");
		for (const row of artRows) expect(row.length).toBeLessThanOrEqual(25);
	});

	it("rejects malformed schema-2 payloads with descriptive errors", () => {
		expect(() =>
			decodeKlyntMascotFrames(mutatePayload((p) => (p.schema = 1))),
		).toThrow(/schema 1; expected 2/);
		expect(() =>
			decodeKlyntMascotFrames(mutatePayload((p) => (p.cols = 27))),
		).toThrow(/dimensions/);
		expect(() =>
			decodeKlyntMascotFrames(mutatePayload((p) => p.sets.idle.frames.pop())),
		).toThrow(/set "idle" has 3 frames, expected 4/);
		expect(() =>
			decodeKlyntMascotFrames(
				mutatePayload((p) => (p.sets.idle.frames[0].rows[0] = "short")),
			),
		).toThrow(/columns, expected 28/);
		expect(() =>
			decodeKlyntMascotFrames(
				mutatePayload((p) => (p.sets.idle.frames[0].colors["0,0"] = "red")),
			),
		).toThrow(/6-digit hex/);
		expect(() =>
			decodeKlyntMascotFrames(mutatePayload((p) => p.static.rows.pop())),
		).toThrow(/static frame/);
	});
});

describe("Klynt mascot behaviour helpers", () => {
	const NOW = 1000;
	const RECENT_MOVE = 950;
	const BASE = { width: 80, now: NOW, lastCursorMoveAt: RECENT_MOVE };

	it("spins with the idle animation while typing and holds still without activity", () => {
		expect(
			resolveKlyntMascotBaseState({ ...BASE, typing: true, cursorX: 40 }),
		).toBe("spin");
		expect(
			resolveKlyntMascotBaseState({
				typing: true,
				width: 80,
				now: NOW,
				lastCursorMoveAt: 0,
			}),
		).toBe("spin");
		// Typing keeps the eyes centred on the spin; the tracked caret (home
		// view passes it while typing) never steers the look sets.
		expect(
			resolveKlyntMascotBaseState({ ...BASE, typing: true, cursorX: 5 }),
		).toBe("spin");
		expect(
			resolveKlyntMascotBaseState({ ...BASE, typing: true, cursorX: 44 }),
		).toBe("spin");
		// Look hold expired and no typing: the fans come to rest.
		expect(
			resolveKlyntMascotBaseState({ ...BASE, cursorX: 36, now: 1650 }),
		).toBe("still");
		expect(
			resolveKlyntMascotBaseState({
				width: 80,
				now: NOW,
				lastCursorMoveAt: 0,
			}),
		).toBe("still");
	});

	it("follows a recent mouse move and spins inside the dead zone", () => {
		expect(resolveKlyntMascotBaseState({ ...BASE, cursorX: 5 })).toBe(
			"look_left",
		);
		expect(resolveKlyntMascotBaseState({ ...BASE, cursorX: 44 })).toBe(
			"look_right",
		);
		expect(resolveKlyntMascotBaseState({ ...BASE, cursorX: 40 })).toBe("spin");
		expect(resolveKlyntMascotBaseState({ ...BASE, cursorX: 38 })).toBe("spin");
	});

	it("maps base states to animation sets and holds still without a set", () => {
		expect(resolveKlyntMascotAnimationSet("still")).toBeUndefined();
		expect(resolveKlyntMascotAnimationSet("spin")).toBe(KLYNT_MASCOT_SETS.idle);
		expect(resolveKlyntMascotAnimationSet("look_left")).toBe(
			KLYNT_MASCOT_SETS.look_left,
		);
		expect(resolveKlyntMascotAnimationSet("look_right")).toBe(
			KLYNT_MASCOT_SETS.look_right,
		);
	});
});
