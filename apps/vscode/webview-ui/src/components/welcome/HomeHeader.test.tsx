import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import HomeHeader from "./HomeHeader"

const openWalkthrough = vi.fn().mockResolvedValue({})

vi.mock("@/services/grpc-client", () => ({
	UiServiceClient: { openWalkthrough: (...args: unknown[]) => openWalkthrough(...args) },
}))

describe("HomeHeader new-chat hero", () => {
	it("renders the inline mascot hero instead of the KlyntLogo and wordmark lockup", () => {
		render(<HomeHeader shouldShowQuickWins={true} />)

		const hero = screen.getByRole("img", { name: "Klynt mascot" })
		expect(hero.tagName.toLowerCase()).toBe("svg")
		expect(hero).toHaveAttribute("data-klynt-fan-root")
		expect(hero).toHaveAttribute("viewBox", "0 0 640 555")
		expect(hero).toHaveClass("klynt-mascot", "w-[168px]", "max-w-full", "h-auto")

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
