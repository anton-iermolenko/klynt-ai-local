import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ToolSettingsList } from "./ToolSettingsList"

const mocks = vi.hoisted(() => ({
	getToolCatalog: vi.fn(),
	updateToolEnabled: vi.fn(),
}))

vi.mock("@/services/grpc-client", () => ({
	StateServiceClient: {
		getToolCatalog: mocks.getToolCatalog,
		updateToolEnabled: mocks.updateToolEnabled,
	},
}))

const catalog = {
	tools: [
		{
			id: "read_files",
			description: "Read files",
			enabled: true,
			toolNames: ["read_files"],
		},
		{
			id: "editor",
			description: "Edit files",
			enabled: true,
			toolNames: ["editor", "read_file"],
		},
	],
}

describe("ToolSettingsList", () => {
	beforeEach(() => {
		mocks.getToolCatalog.mockReset()
		mocks.updateToolEnabled.mockReset()
		mocks.getToolCatalog.mockResolvedValue(catalog)
	})

	it("loads tools when active and persists a toggle through updateToolEnabled", async () => {
		mocks.updateToolEnabled.mockResolvedValue({
			tools: [
				{ ...catalog.tools[0], enabled: false },
				catalog.tools[1],
			],
		})
		render(<ToolSettingsList active={true} />)

		await waitFor(() => expect(mocks.getToolCatalog).toHaveBeenCalledTimes(1))
		const toggle = await screen.findByRole("switch", { name: "Enable read_files" })
		expect(toggle).toHaveAttribute("data-state", "checked")
		fireEvent.click(toggle)

		await waitFor(() =>
			expect(mocks.updateToolEnabled).toHaveBeenCalledWith(
				expect.objectContaining({ toolNames: ["read_files"], enabled: false }),
			),
		)
		await waitFor(() => expect(toggle).toHaveAttribute("data-state", "unchecked"))
		expect(screen.getByText("1 of 2 tools enabled. Changes are saved to the shared Klynt settings and apply to new sessions.")).toBeInTheDocument()
	})

	it("rolls back the optimistic toggle and shows an error when saving fails", async () => {
		mocks.updateToolEnabled.mockRejectedValue(new Error("boom"))
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
		render(<ToolSettingsList active={true} />)

		const toggle = await screen.findByRole("switch", { name: "Enable editor" })
		fireEvent.click(toggle)

		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Could not update editor."))
		expect(toggle).toHaveAttribute("data-state", "checked")
		consoleError.mockRestore()
	})

	it("does not load while inactive", () => {
		render(<ToolSettingsList active={false} />)
		expect(mocks.getToolCatalog).not.toHaveBeenCalled()
	})
})
