import encodedFrames from "./klynt-frames.generated.json";

export interface KlyntFrame {
	rows: string[];
	colors: Record<string, string>;
}

export type KlyntMascotSetName =
	| "idle"
	| "typing"
	| "look_left"
	| "look_right"
	| "blink";

export interface KlyntMascotSet {
	frame_ms: number;
	loop: boolean;
	frames: KlyntFrame[];
}

export type KlyntMascotSets = Record<KlyntMascotSetName, KlyntMascotSet>;

export interface DecodedKlyntMascotFrames {
	sets: KlyntMascotSets;
	staticFrame: KlyntFrame;
	defaultColor: string;
}

interface EncodedKlyntMascotFrames {
	schema: number;
	name?: string;
	cols: number;
	rows: number;
	default_color: string;
	sets?: Partial<Record<KlyntMascotSetName, KlyntMascotSet>>;
	static?: KlyntFrame;
}

export const KLYNT_MASCOT_COLS = 28;
export const KLYNT_MASCOT_ROWS = 12;
export const KLYNT_MASCOT_SET_FRAME_COUNTS: Record<KlyntMascotSetName, number> =
	{
		idle: 4,
		typing: 4,
		look_left: 2,
		look_right: 2,
		blink: 3,
	};
export const KLYNT_MASCOT_SET_NAMES: readonly KlyntMascotSetName[] = [
	"idle",
	"typing",
	"look_left",
	"look_right",
	"blink",
];

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

function validateFrame(
	frame: KlyntFrame | undefined,
	label: string,
	expectedRows: number,
	expectedCols: number,
): void {
	if (!frame || typeof frame !== "object") {
		throw new Error(`${label} is missing`);
	}
	if (!Array.isArray(frame.rows)) {
		throw new Error(`${label} is missing rows`);
	}
	if (frame.rows.length !== expectedRows) {
		throw new Error(
			`${label} has ${frame.rows.length} rows, expected ${expectedRows}`,
		);
	}
	frame.rows.forEach((row, rowIndex) => {
		if (typeof row !== "string") {
			throw new Error(`${label} row ${rowIndex} is not a string`);
		}
		if (row.length !== expectedCols) {
			throw new Error(
				`${label} row ${rowIndex} has ${row.length} columns, expected ${expectedCols}`,
			);
		}
	});
	if (
		!frame.colors ||
		typeof frame.colors !== "object" ||
		Array.isArray(frame.colors)
	) {
		throw new Error(`${label} is missing a colour map`);
	}
	for (const [key, color] of Object.entries(frame.colors)) {
		if (typeof color !== "string" || !COLOR_PATTERN.test(color)) {
			throw new Error(
				`${label} has invalid colour ${String(color)} at ${key}; expected a 6-digit hex colour`,
			);
		}
	}
}

export function decodeKlyntMascotFrames(
	encoded: unknown,
): DecodedKlyntMascotFrames {
	const data = encoded as EncodedKlyntMascotFrames;
	if (!data || typeof data !== "object") {
		throw new Error("Klynt frame data is missing");
	}
	if (data.schema !== 2) {
		throw new Error(
			`Unsupported Klynt frame schema ${String(data.schema)}; expected 2`,
		);
	}
	if (data.cols !== KLYNT_MASCOT_COLS || data.rows !== KLYNT_MASCOT_ROWS) {
		throw new Error(
			`Klynt mascot frame dimensions ${data.cols}x${data.rows} do not match ${KLYNT_MASCOT_COLS}x${KLYNT_MASCOT_ROWS}`,
		);
	}
	if (
		typeof data.default_color !== "string" ||
		!COLOR_PATTERN.test(data.default_color)
	) {
		throw new Error(
			`Klynt mascot default colour ${String(data.default_color)} must be a 6-digit hex colour`,
		);
	}
	if (!data.sets || typeof data.sets !== "object") {
		throw new Error("Klynt mascot frame sets are missing");
	}

	const sets = {} as KlyntMascotSets;
	for (const name of KLYNT_MASCOT_SET_NAMES) {
		const set = data.sets[name];
		if (!set) {
			throw new Error(`Klynt mascot frame set "${name}" is missing`);
		}
		if (!Array.isArray(set.frames)) {
			throw new Error(`Klynt mascot frame set "${name}" is missing frames`);
		}
		const expectedCount = KLYNT_MASCOT_SET_FRAME_COUNTS[name];
		if (set.frames.length !== expectedCount) {
			throw new Error(
				`Klynt mascot set "${name}" has ${set.frames.length} frames, expected ${expectedCount}`,
			);
		}
		if (
			typeof set.frame_ms !== "number" ||
			!Number.isFinite(set.frame_ms) ||
			set.frame_ms <= 0
		) {
			throw new Error(
				`Klynt mascot set "${name}" has invalid frame_ms ${String(set.frame_ms)}`,
			);
		}
		if (typeof set.loop !== "boolean") {
			throw new Error(`Klynt mascot set "${name}" has invalid loop flag`);
		}
		set.frames.forEach((frame, index) => {
			validateFrame(
				frame,
				`Klynt mascot set "${name}" frame ${index}`,
				KLYNT_MASCOT_ROWS,
				KLYNT_MASCOT_COLS,
			);
		});
		sets[name] = set;
	}

	validateFrame(
		data.static,
		"Klynt mascot static frame",
		KLYNT_MASCOT_ROWS,
		KLYNT_MASCOT_COLS,
	);

	return {
		sets,
		staticFrame: data.static as KlyntFrame,
		defaultColor: data.default_color,
	};
}

const decoded = decodeKlyntMascotFrames(encodedFrames);

export const KLYNT_MASCOT_SETS: KlyntMascotSets = decoded.sets;
export const KLYNT_MASCOT_STATIC: KlyntFrame = decoded.staticFrame;
export const KLYNT_FRAME_MS = KLYNT_MASCOT_SETS.idle.frame_ms;
export const KLYNT_DEFAULT_COLOR = decoded.defaultColor;

export type KlyntMascotBaseState =
	/** No user activity: the fan eyes hold still on the static frame. */
	| "still"
	/** User activity (typing or a recent pointer move): the idle spin plays. */
	| "spin"
	| "look_left"
	| "look_right";

export const KLYNT_TYPING_HOLD_MS = 900;
export const KLYNT_LOOK_HOLD_MS = 650;
export const KLYNT_LOOK_DEAD_ZONE = 3;
export const KLYNT_BLINK_MIN_MS = 4000;
export const KLYNT_BLINK_MAX_MS = 7000;

export interface KlyntMascotLookInput {
	typing?: boolean;
	cursorX?: number;
	width: number;
	now: number;
	lastCursorMoveAt: number;
	lookHoldMs?: number;
	deadZone?: number;
}

export function resolveKlyntMascotBaseState(
	input: KlyntMascotLookInput,
): KlyntMascotBaseState {
	const lookHoldMs = input.lookHoldMs ?? KLYNT_LOOK_HOLD_MS;
	const deadZone = input.deadZone ?? KLYNT_LOOK_DEAD_ZONE;
	const cursorX = input.cursorX;
	const movedRecently =
		cursorX !== undefined &&
		input.width > 0 &&
		input.lastCursorMoveAt > 0 &&
		input.now - input.lastCursorMoveAt < lookHoldMs;
	// Typing keeps the fan eyes centred on the idle spin (home-view tracks the
	// input caret, not the mouse, while typing). A recent pointer move
	// otherwise steers the look sets, and with no activity at all the mascot
	// holds still so the fans rest.
	if (input.typing === true) return "spin";
	if (movedRecently && cursorX !== undefined) {
		const dx = cursorX - input.width / 2;
		if (dx <= -deadZone) return "look_left";
		if (dx >= deadZone) return "look_right";
		return "spin";
	}
	return "still";
}

/**
 * The animation set that spins for a base state, or `undefined` when the
 * mascot holds still: the fan eyes only spin while the user is active, and
 * typing activity plays the ordinary idle spin instead of the accelerated
 * `typing` set (retained in the frame data for compatibility, but no part
 * of the base-state machine).
 */
export function resolveKlyntMascotAnimationSet(
	state: KlyntMascotBaseState,
): KlyntMascotSet | undefined {
	if (state === "still") return undefined;
	if (state === "spin") return KLYNT_MASCOT_SETS.idle;
	return KLYNT_MASCOT_SETS[state];
}
