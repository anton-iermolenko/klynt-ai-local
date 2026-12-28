import { useCallback, useEffect, useRef, useState } from "react"

export type KlyntFanState = "idle" | "hover" | "typing"
export type KlyntFanZone = "input" | "chat-select"

export const KLYNT_FAN_TIMING = {
	hoverSpeedDegPerSec: 180, // 2.0 s per revolution
	typingSpeedDegPerSec: 480, // 0.75 s per revolution
	accelTauSec: 0.08,
	decelTauSec: 0.16,
	typingLingerMs: 700,
	stopEpsilonDegPerSec: 0.5,
} as const

const T = KLYNT_FAN_TIMING
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"

export interface KlyntFanZoneProps {
	"data-klynt-fan-zone": KlyntFanZone
	onPointerEnter: () => void
	onPointerLeave: () => void
	onInput?: () => void
	onChange?: () => void
}

/**
 * Drives the A5 mascot fan rotors from hover over the input/chat-selection
 * zones and from typing. State lives in a ref and is mirrored to the hero SVG
 * as `data-klynt-fan-state`; the per-frame loop only mutates the
 * `--klynt-fan-angle` CSS variable, so it never re-renders React.
 */
export function useKlyntFanActivity() {
	const rootRef = useRef<SVGSVGElement | null>(null)
	const [heroEl, setHeroEl] = useState<SVGSVGElement | null>(null)
	const [fanState, setFanState] = useState<KlyntFanState>("idle")
	const stateRef = useRef<KlyntFanState>("idle")
	const hoverCountRef = useRef(0)
	const typingRef = useRef(false)
	const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const rafRef = useRef<number | null>(null)
	const angleRef = useRef(0)
	const velocityRef = useRef(0)
	const lastTsRef = useRef<number | null>(null)
	const ensureLoopRef = useRef<() => void>(() => {})
	const zoneCacheRef = useRef(new Map<KlyntFanZone, KlyntFanZoneProps>())

	const heroRef = useCallback((node: SVGSVGElement | null) => {
		rootRef.current = node
		setHeroEl(node)
	}, [])

	const setState = useCallback((next: KlyntFanState) => {
		if (stateRef.current === next) return
		stateRef.current = next
		setFanState(next)
		rootRef.current?.setAttribute("data-klynt-fan-state", next)
		ensureLoopRef.current()
	}, [])

	const syncState = useCallback(() => {
		if (typingRef.current) setState("typing")
		else if (hoverCountRef.current > 0) setState("hover")
		else setState("idle")
	}, [setState])

	const markTyping = useCallback(() => {
		typingRef.current = true
		if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
		typingTimerRef.current = setTimeout(() => {
			typingTimerRef.current = null
			typingRef.current = false
			syncState()
		}, T.typingLingerMs)
		syncState()
	}, [syncState])

	const bindZone = useCallback(
		(zone: KlyntFanZone): KlyntFanZoneProps => {
			const cached = zoneCacheRef.current.get(zone)
			if (cached) return cached
			const props: KlyntFanZoneProps = {
				"data-klynt-fan-zone": zone,
				onPointerEnter: () => {
					hoverCountRef.current += 1
					syncState()
				},
				onPointerLeave: () => {
					hoverCountRef.current = Math.max(0, hoverCountRef.current - 1)
					syncState()
				},
				...(zone === "input" ? { onInput: markTyping, onChange: markTyping } : {}),
			}
			zoneCacheRef.current.set(zone, props)
			return props
		},
		[markTyping, syncState],
	)

	// Clear the typing linger timer only when the activity hook itself unmounts.
	useEffect(() => {
		return () => {
			if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
			typingTimerRef.current = null
		}
	}, [])

	// Drive the CSS custom property while the hero SVG is mounted. Re-runs
	// when the hero mounts/unmounts (e.g. switching between a task and a new chat).
	useEffect(() => {
		if (!heroEl) return
		rootRef.current = heroEl
		heroEl.setAttribute("data-klynt-fan-state", stateRef.current)

		const media = typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_MOTION_QUERY) : null
		const isReducedMotion = () => media?.matches === true

		const tick = (ts: number) => {
			if (isReducedMotion()) {
				rafRef.current = null
				return
			}
			const last = lastTsRef.current ?? ts
			const dt = Math.min(0.05, Math.max(0, (ts - last) / 1000))
			lastTsRef.current = ts
			const state = stateRef.current
			const target = state === "typing" ? T.typingSpeedDegPerSec : state === "hover" ? T.hoverSpeedDegPerSec : 0
			const accelerating = Math.abs(target) > Math.abs(velocityRef.current) && target * velocityRef.current >= 0
			const tau = accelerating ? T.accelTauSec : T.decelTauSec
			const alpha = tau <= 0 ? 1 : 1 - Math.exp(-dt / tau)
			velocityRef.current += (target - velocityRef.current) * alpha
			if (target === 0 && Math.abs(velocityRef.current) < T.stopEpsilonDegPerSec) {
				velocityRef.current = 0
			}
			if (velocityRef.current !== 0) {
				angleRef.current = (angleRef.current + velocityRef.current * dt) % 360
				heroEl.style.setProperty("--klynt-fan-angle", `${angleRef.current.toFixed(2)}deg`)
			}
			if (stateRef.current !== "idle" || velocityRef.current !== 0) {
				rafRef.current = requestAnimationFrame(tick)
			} else {
				rafRef.current = null
				lastTsRef.current = null
			}
		}

		const ensureLoop = () => {
			if (isReducedMotion() || rafRef.current != null || typeof requestAnimationFrame !== "function") return
			lastTsRef.current = null
			rafRef.current = requestAnimationFrame(tick)
		}

		const applyReducedMotion = () => {
			const reduced = isReducedMotion()
			heroEl.setAttribute("data-klynt-fan-reduced-motion", reduced ? "true" : "false")
			if (rafRef.current != null && typeof cancelAnimationFrame === "function") {
				cancelAnimationFrame(rafRef.current)
			}
			rafRef.current = null
			lastTsRef.current = null
			angleRef.current = 0
			velocityRef.current = 0
			if (heroEl.style.getPropertyValue("--klynt-fan-angle") !== "") {
				heroEl.style.setProperty("--klynt-fan-angle", "0deg")
			}
			if (!reduced) {
				ensureLoop()
			}
		}

		const onMediaChange = () => applyReducedMotion()
		if (media) {
			if (typeof media.addEventListener === "function") {
				media.addEventListener("change", onMediaChange)
			} else if (typeof media.addListener === "function") {
				media.addListener(onMediaChange)
			}
		}
		ensureLoopRef.current = ensureLoop
		applyReducedMotion()

		return () => {
			ensureLoopRef.current = () => {}
			if (media) {
				if (typeof media.removeEventListener === "function") {
					media.removeEventListener("change", onMediaChange)
				} else if (typeof media.removeListener === "function") {
					media.removeListener(onMediaChange)
				}
			}
			if (rafRef.current != null && typeof cancelAnimationFrame === "function") {
				cancelAnimationFrame(rafRef.current)
			}
			rafRef.current = null
			lastTsRef.current = null
			angleRef.current = 0
			velocityRef.current = 0
		}
	}, [heroEl])

	return { heroRef, fanState, bindZone }
}
