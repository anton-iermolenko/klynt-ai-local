import { useCallback, useEffect, useRef, useState } from "react";
import { KlyntAnimation } from "./klynt-animation";
import { KLYNT_TYPING_HOLD_MS } from "./klynt-frames";

export function useMouseTracker() {
	const [cursor, setCursor] = useState({ x: 0, y: 0 });
	const lastUpdateRef = useRef(0);

	const onMouseMove = useCallback((event: { x: number; y: number }) => {
		const now = Date.now();
		if (now - lastUpdateRef.current < 30) return;
		lastUpdateRef.current = now;
		setCursor({ x: event.x, y: event.y });
	}, []);

	return { cursor, onMouseMove };
}

export function useTypingActivity(
	value: string,
	activityKey: string | number,
	holdMs = KLYNT_TYPING_HOLD_MS,
): boolean {
	const [typing, setTyping] = useState(false);
	const previousRef = useRef<{ value: string; key: string | number } | null>(
		null,
	);

	useEffect(() => {
		const current = { value, key: activityKey };
		const previous = previousRef.current;
		if (previous === null) {
			previousRef.current = current;
			return;
		}
		if (previous.value === value && previous.key === activityKey) return;
		previousRef.current = current;
		setTyping(true);
		const timeout = setTimeout(() => setTyping(false), holdMs);
		return () => clearTimeout(timeout);
	}, [value, activityKey, holdMs]);

	return typing;
}

export function TrackedRobot(props: {
	cursorX?: number;
	cursorY?: number;
	typing?: boolean;
	reducedMotion?: boolean;
}) {
	return (
		<box width="100%" flexShrink={1} overflow="hidden">
			<KlyntAnimation
				cursorX={props.cursorX}
				cursorY={props.cursorY}
				typing={props.typing}
				reducedMotion={props.reducedMotion}
			/>
		</box>
	);
}
