import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import KlyntMascotHero from "./KlyntMascotHero"

describe("KlyntMascotHero (A5 fan rig)", () => {
	it("renders the inline SVG rig with a plain shoulder base and two fan rotors", () => {
		const { container } = render(<KlyntMascotHero />)
		const hero = screen.getByRole("img", { name: "Klynt mascot" })

		expect(hero.tagName.toLowerCase()).toBe("svg")
		expect(hero).toHaveAttribute("data-klynt-fan-root")
		expect(hero.getAttribute("data-klynt-mascot-fallback")).toMatch(/klynt-mascot-hero/)
		expect(hero).toHaveAttribute("viewBox", "0 0 640 555")
		expect(hero).toHaveClass("klynt-mascot")
		expect(hero.querySelector("title")?.textContent).toBe("Klynt mascot")
		expect(hero.querySelector("desc")?.textContent).toMatch(/shoulder base/)
		expect(hero.querySelectorAll(".klynt-fan--left")).toHaveLength(1)
		expect(hero.querySelectorAll(".klynt-fan--right")).toHaveLength(1)
		expect(hero.querySelectorAll(".klynt-fan-rotor")).toHaveLength(2)
		expect(hero.querySelectorAll('rect[x="181.5"]')).toHaveLength(1)
		// No SSD motif on the base: the twin-slab and single-slab detail rects must stay out.
		expect(hero.querySelector('rect[x="148"]')).toBeNull()
		expect(hero.querySelector('rect[x="188"]')).toBeNull()
		expect(hero.querySelector('rect[x="213.5"]')).toBeNull()
		expect(hero.querySelector("path[d^='M4.4 2.8']")).toBeNull()
		expect(container.querySelector("img")).toBeNull()
	})
})
