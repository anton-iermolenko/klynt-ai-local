import { useTerminalDimensions } from "@opentui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	KLYNT_BLINK_MAX_MS,
	KLYNT_BLINK_MIN_MS,
	KLYNT_DEFAULT_COLOR,
	KLYNT_LOOK_HOLD_MS,
	KLYNT_MASCOT_SETS,
	KLYNT_MASCOT_STATIC,
	type KlyntFrame,
	resolveKlyntMascotAnimationSet,
	resolveKlyntMascotBaseState,
} from "./klynt-frames";
import { KLYNT_MASCOT_ASCII } from "./klynt-splash-static";

export function isInteractiveAnimation(): boolean {
	return process.stdout.isTTY === true && !process.env.NO_COLOR;
}

interface ColorSegment {
	text: string;
	fg: string;
}

function buildRowSegments(
	row: string,
	rowIdx: number,
	colors: Record<string, string>,
	defaultColor: string,
): ColorSegment[] {
	const segments: ColorSegment[] = [];
	let currentFg = defaultColor;
	let currentText = "";

	for (let col = 0; col < row.length; col++) {
		const key = `${col},${rowIdx}`;
		const fg = colors[key] ?? defaultColor;
		if (fg !== currentFg) {
			if (currentText) segments.push({ text: currentText, fg: currentFg });
			currentFg = fg;
			currentText = row[col] ?? "";
		} else {
			currentText += row[col] ?? "";
		}
	}
	if (currentText) segments.push({ text: currentText, fg: currentFg });
	return segments;
}

function KlyntFrameView(props: { frame: KlyntFrame; defaultColor: string }) {
	const { frame, defaultColor } = props;
	return (
		<box flexDirection="column">
			{frame.rows.map((row, rowIdx) => {
				const segments = buildRowSegments(
					row,
					rowIdx,
					frame.colors,
					defaultColor,
				);
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: static animation frame with fixed row order
					<text key={`row-${rowIdx}`}>
						{segments.map((seg, j) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: static animation frame with fixed row order
							<span key={`seg-${rowIdx}-${j}`} fg={seg.fg}>
								{seg.text}
							</span>
						))}
					</text>
				);
			})}
		</box>
	);
}

export interface KlyntAnimationProps {
	defaultColor?: string;
	typing?: boolean;
	cursorX?: number;
	cursorY?: number;
	reducedMotion?: boolean;
}

export function KlyntAnimation(props: KlyntAnimationProps) {
	const { width } = useTerminalDimensions();
	const terminalWidth = typeof width === "number" ? width : 80;
	const envReducedMotion =
		Boolean(process.env.NO_COLOR) || process.env.KLYNT_REDUCED_MOTION === "1";
	const useAscii =
		process.env.KLYNT_ASCII === "1" || process.env.TERM === "dumb";
	const interactive =
		isInteractiveAnimation() && !props.reducedMotion && !envReducedMotion;
	const defaultColor = props.defaultColor ?? KLYNT_DEFAULT_COLOR;

	const [cursorTick, setCursorTick] = useState(0);
	const [frameIndex, setFrameIndex] = useState(0);
	const [blinkActive, setBlinkActive] = useState(false);
	const [blinkFrame, setBlinkFrame] = useState(0);
	const lastCursorMoveAtRef = useRef(0);
	const lastCursorRef = useRef<{ x?: number; y?: number } | null>(null);

	const asciiRows = useMemo(
		() => KLYNT_MASCOT_ASCII.trimEnd().split(/\r?\n/).slice(2),
		[],
	);

	// Track cursor movement so look directions hold for 650 ms after the last move.
	useEffect(() => {
		if (!interactive || useAscii) return;
		const next = { x: props.cursorX, y: props.cursorY };
		const previous = lastCursorRef.current;
		if (previous === null) {
			lastCursorRef.current = next;
			return;
		}
		if (previous.x === next.x && previous.y === next.y) return;
		lastCursorRef.current = next;
		lastCursorMoveAtRef.current = Date.now();
		setCursorTick(Date.now());
		const timeout = setTimeout(
			() => setCursorTick(Date.now()),
			KLYNT_LOOK_HOLD_MS,
		);
		return () => clearTimeout(timeout);
	}, [interactive, useAscii, props.cursorX, props.cursorY]);

	const baseState = resolveKlyntMascotBaseState({
		typing: props.typing,
		cursorX: props.cursorX,
		width: terminalWidth,
		now: cursorTick,
		lastCursorMoveAt: lastCursorMoveAtRef.current,
	});

	// State changes restart the new set from frame 0 and cancel any blink overlay.
	// biome-ignore lint/correctness/useExhaustiveDependencies: baseState transition intentionally resets animation state
	useEffect(() => {
		setFrameIndex(0);
		setBlinkActive(false);
		setBlinkFrame(0);
	}, [baseState]);

	// Schedule a one-shot blink in every base state: the fan eyes may blink
	// even while at rest; only the spin is activity-gated. A base-state change
	// cancels an in-flight blink (see the reset effect above), which re-arms
	// this timer through the `blinkActive` dependency.
	useEffect(() => {
		if (!interactive || useAscii || blinkActive) return;
		const delay =
			KLYNT_BLINK_MIN_MS +
			Math.random() * (KLYNT_BLINK_MAX_MS - KLYNT_BLINK_MIN_MS);
		const timeout = setTimeout(() => {
			setBlinkActive(true);
			setBlinkFrame(0);
		}, delay);
		return () => clearTimeout(timeout);
	}, [interactive, useAscii, blinkActive]);

	useEffect(() => {
		if (!interactive || useAscii) return;
		if (blinkActive) {
			const blinkSet = KLYNT_MASCOT_SETS.blink;
			const isLastFrame = blinkFrame >= blinkSet.frames.length - 1;
			const timeout = setTimeout(() => {
				if (isLastFrame) {
					setBlinkActive(false);
					setBlinkFrame(0);
					setFrameIndex(0);
				} else {
					setBlinkFrame((current) => current + 1);
				}
			}, blinkSet.frame_ms);
			return () => clearTimeout(timeout);
		}
		const activeSet = resolveKlyntMascotAnimationSet(baseState);
		if (!activeSet) return; // still: hold the static frame, fans at rest
		const interval = setInterval(() => {
			setFrameIndex((current) => (current + 1) % activeSet.frames.length);
		}, activeSet.frame_ms);
		return () => clearInterval(interval);
	}, [interactive, useAscii, blinkActive, blinkFrame, baseState]);

	if (useAscii) {
		return (
			<box flexDirection="column" alignItems="center" width="100%">
				{asciiRows.map((row, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: static ASCII fallback with fixed row order
					<text key={`ascii-${index}`}>{row}</text>
				))}
			</box>
		);
	}

	if (!interactive) {
		return (
			<box flexDirection="column" alignItems="center" width="100%">
				<KlyntFrameView
					frame={KLYNT_MASCOT_STATIC}
					defaultColor={defaultColor}
				/>
			</box>
		);
	}

	const activeSet = blinkActive
		? KLYNT_MASCOT_SETS.blink
		: resolveKlyntMascotAnimationSet(baseState);
	const frame = activeSet
		? (activeSet.frames[blinkActive ? blinkFrame : frameIndex] ??
			activeSet.frames[0])
		: KLYNT_MASCOT_STATIC;
	if (!frame) return null;

	return (
		<box flexDirection="column" alignItems="center" width="100%">
			<KlyntFrameView frame={frame} defaultColor={defaultColor} />
		</box>
	);
}
