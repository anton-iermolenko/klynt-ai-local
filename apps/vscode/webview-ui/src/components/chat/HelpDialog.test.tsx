import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { HelpDialog } from "./HelpDialog"

describe("HelpDialog", () => {
	it("lists the mapped slash commands in a read-only dialog", () => {
		render(<HelpDialog onOpenChange={vi.fn()} open={true} />)

		expect(screen.getByTestId("slash-help-dialog")).toBeInTheDocument()
		for (const command of ["mcp", "settings", "model", "history", "compact", "clear", "goal", "undo", "plugins", "help"]) {
			expect(screen.getByText(`/${command}`)).toBeInTheDocument()
		}
		expect(screen.getByText("Restore the latest checkpoint")).toBeInTheDocument()
		expect(screen.getByText(/Shift\+Enter adds a newline/)).toBeInTheDocument()
		expect(screen.getByText(/available in the Klynt CLI/)).toBeInTheDocument()
		expect(screen.queryByText("/deep-planning")).not.toBeInTheDocument()
		expect(screen.queryByText("/newtask")).not.toBeInTheDocument()
	})
})
