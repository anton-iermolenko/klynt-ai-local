import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import KlyntMascotHero from "./KlyntMascotHero"
import { KLYNT_FAN_TIMING, useKlyntFanActivity } from "./useKlyntFanActivity"

const originalMatchMedia = window.matchMedia
let rafSpy: ReturnType<typeof vi.fn>

function mockReducedMotion(matches: boolean) {
	window.matchMedia = vi.fn().mockImplementation((query: string) => ({
		matches,
		media: query,
		onchange: null,
		addListener: vi.fn(),
		removeListener: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		dispatchEvent: vi.fn(),
	}))
}

function ActivityHarness() {
	const { heroRef, bindZone } = useKlyntFanActivity()
	return (
		<>
			<KlyntMascotHero ref={heroRef} />
			<div data-testid="input-zone" {...bindZone("input")}>
				<textarea data-testid="fan-input" />
			</div>
			<div data-testid="chat-select-zone" {...bindZone("chat-select")} />
		</>
	)
}

function hero() {
	return screen.getByRole("img", { name: "Klynt mascot" })
}

function state() {
	return hero().getAttribute("data-klynt-fan-state")
}

describe("useKlyntFanActivity fan state", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		rafSpy = vi.fn(() => 1)
		vi.stubGlobal("requestAnimationFrame", rafSpy)
		vi.stubGlobal("cancelAnimationFrame", vi.fn())
		mockReducedMotion(false)
	})

	afterEach(() => {
		vi.useRealTimers()
		window.matchMedia = originalMatchMedia
		vi.unstubAllGlobals()
	})

	it("keeps the timing constants from the A5 motion spec", () => {
		expect(KLYNT_FAN_TIMING).toEqual({
			hoverSpeedDegPerSec: 180,
			typingSpeedDegPerSec: 480,
			accelTauSec: 0.08,
			decelTauSec: 0.16,
			typingLingerMs: 700,
			stopEpsilonDegPerSec: 0.5,
		})
	})

	it("starts idle and toggles hover on pointer enter/leave for both zones", () => {
		render(<ActivityHarness />)
		expect(state()).toBe("idle")
		expect(hero()).toHaveAttribute("data-klynt-fan-reduced-motion", "false")

		const inputZone = screen.getByTestId("input-zone")
		fireEvent.pointerEnter(inputZone)
		expect(state()).toBe("hover")
		fireEvent.pointerLeave(inputZone)
		expect(state()).toBe("idle")

		const chatZone = screen.getByTestId("chat-select-zone")
		fireEvent.pointerEnter(chatZone)
		expect(state()).toBe("hover")
		fireEvent.pointerLeave(chatZone)
		expect(state()).toBe("idle")
	})

	it("enters typing on change, stays typing for the linger, then returns to hover while still hovered", () => {
		render(<ActivityHarness />)
		const inputZone = screen.getByTestId("input-zone")
		const textarea = screen.getByTestId("fan-input")

		fireEvent.pointerEnter(inputZone)
		expect(state()).toBe("hover")
		fireEvent.change(textarea, { target: { value: "a" } })
		expect(state()).toBe("typing")

		act(() => {
			vi.advanceTimersByTime(KLYNT_FAN_TIMING.typingLingerMs - 1)
		})
		expect(state()).toBe("typing")

		act(() => {
			vi.advanceTimersByTime(1)
		})
		expect(state()).toBe("hover")

		fireEvent.pointerLeave(inputZone)
		expect(state()).toBe("idle")
	})

	it("settles from typing to idle after pointer leaves before the linger expires", () => {
		render(<ActivityHarness />)
		const inputZone = screen.getByTestId("input-zone")
		const textarea = screen.getByTestId("fan-input")

		fireEvent.pointerEnter(inputZone)
		fireEvent.change(textarea, { target: { value: "hello" } })
		fireEvent.pointerLeave(inputZone)
		expect(state()).toBe("typing")

		act(() => {
			vi.advanceTimersByTime(KLYNT_FAN_TIMING.typingLingerMs)
		})
		expect(state()).toBe("idle")
	})

	it("keeps hover when moving from the input zone to the chat-selection zone", () => {
		render(<ActivityHarness />)
		const inputZone = screen.getByTestId("input-zone")
		const chatZone = screen.getByTestId("chat-select-zone")

		fireEvent.pointerEnter(inputZone)
		fireEvent.pointerEnter(chatZone)
		fireEvent.pointerLeave(inputZone)
		expect(state()).toBe("hover")
		fireEvent.pointerLeave(chatZone)
		expect(state()).toBe("idle")
	})

	it("lets typing override hover and resets the linger timer on new keystrokes", () => {
		render(<ActivityHarness />)
		const inputZone = screen.getByTestId("input-zone")
		const textarea = screen.getByTestId("fan-input")

		fireEvent.pointerEnter(inputZone)
		fireEvent.change(textarea, { target: { value: "a" } })
		expect(state()).toBe("typing")

		act(() => {
			vi.advanceTimersByTime(500)
		})
		fireEvent.change(textarea, { target: { value: "ab" } })
		expect(state()).toBe("typing")

		act(() => {
			vi.advanceTimersByTime(500)
		})
		expect(state()).toBe("typing")

		act(() => {
			vi.advanceTimersByTime(200)
		})
		expect(state()).toBe("hover")
	})

	it("forces the static pose under prefers-reduced-motion without starting rAF", () => {
		mockReducedMotion(true)
		render(<ActivityHarness />)

		expect(hero()).toHaveAttribute("data-klynt-fan-reduced-motion", "true")
		expect(hero()).toHaveAttribute("data-klynt-fan-state", "idle")
		expect(rafSpy).not.toHaveBeenCalled()
		expect(hero().style.getPropertyValue("--klynt-fan-angle")).toBe("")

		const inputZone = screen.getByTestId("input-zone")
		const textarea = screen.getByTestId("fan-input")
		fireEvent.pointerEnter(inputZone)
		fireEvent.change(textarea, { target: { value: "a" } })
		expect(state()).toBe("typing")
		expect(rafSpy).not.toHaveBeenCalled()
		expect(hero().style.getPropertyValue("--klynt-fan-angle")).toBe("")
	})

	it("ships the rotor CSS contract and reduced-motion fallback", () => {
		const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8")
		expect(css).toContain(".klynt-fan-rotor")
		expect(css).toContain("--klynt-fan-angle")
		expect(css).toContain("data-klynt-fan-state")
		expect(css).toContain("prefers-reduced-motion: reduce")
		expect(css).toContain(".klynt-mascot[data-klynt-fan-reduced-motion=\"true\"] .klynt-fan-rotor")
	})
})
