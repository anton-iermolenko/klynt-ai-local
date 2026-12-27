import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import HomeHeader from "./HomeHeader"

const openWalkthrough = vi.fn().mockResolvedValue({})

vi.mock("@/services/grpc-client", () => ({
	UiServiceClient: { openWalkthrough: (...args: unknown[]) => openWalkthrough(...args) },
}))

describe("HomeHeader new-chat hero", () => {
	it("renders the mascot hero instead of the KlyntLogo and wordmark lockup", () => {
		render(<HomeHeader shouldShowQuickWins={true} />)

		const hero = screen.getByRole("img", { name: "Klynt mascot" })
		expect(hero.tagName).toBe("IMG")
		expect(hero.getAttribute("src")).toMatch(/klynt-mascot-hero/)
		expect(hero).toHaveAttribute("width", "1024")
		expect(hero).toHaveAttribute("height", "888")
		expect(hero).toHaveClass("w-[168px]", "max-w-full", "h-auto")

		expect(screen.queryByRole("img", { name: "Klynt" })).not.toBeInTheDocument()
		expect(screen.queryByText("Klynt")).not.toBeInTheDocument()
		expect(screen.getByText("What can I do for you?")).toBeInTheDocument()
		expect(screen.getByText("Take a Tour")).toBeInTheDocument()
	})

	it("keeps the optional Take a Tour action", () => {
		render(<HomeHeader shouldShowQuickWins={true} />)
		fireEvent.click(screen.getByText("Take a Tour"))
		expect(openWalkthrough).toHaveBeenCalled()
	})
})
