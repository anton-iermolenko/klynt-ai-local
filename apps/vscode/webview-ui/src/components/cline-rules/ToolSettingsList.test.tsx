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
			tools: [{ ...catalog.tools[0], enabled: false }, catalog.tools[1]],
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
		expect(
			screen.getByText("1 of 2 tools enabled. Changes are saved to the shared Klynt settings and apply to new sessions."),
		).toBeInTheDocument()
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

	it("shows agents and plugin tools in their groups and keeps failed plugins visible", async () => {
		mocks.getToolCatalog.mockResolvedValue({
			tools: [
				{
					id: "read_files",
					description: "Read files",
					enabled: true,
					toolNames: ["read_files"],
					source: "builtin",
					available: true,
				},
				{
					id: "spawn_agent",
					description: "Spawn subagent",
					enabled: true,
					toolNames: ["spawn_agent"],
					source: "builtin",
					available: true,
				},
				{
					id: "teams",
					description: "Agent teams",
					enabled: true,
					toolNames: ["teams"],
					source: "builtin",
					available: true,
				},
				{
					id: "plugin:searxng-search:web_search",
					description: "Search the public web",
					enabled: true,
					toolNames: ["web_search"],
					source: "plugin",
					pluginName: "searxng-search",
					available: true,
				},
				{
					id: "plugin:broken:web_search",
					description: "",
					enabled: false,
					toolNames: [],
					source: "plugin",
					pluginName: "broken",
					available: false,
					unsupportedReason: "Plugin is disabled.",
				},
			],
		})
		render(<ToolSettingsList active={true} />)

		await screen.findByTestId("tools-group-plugins")
		expect(screen.getByTestId("tool-row-spawn_agent")).toBeInTheDocument()
		expect(screen.getByTestId("tool-row-teams")).toBeInTheDocument()
		expect(screen.getByTestId("tools-plugin-group-searxng-search")).toHaveTextContent("web_search")
		expect(screen.getByTestId("tool-toggle-plugin:searxng-search:web_search")).toHaveAttribute("data-state", "checked")
		expect(screen.getByTestId("tool-info-plugin:broken:web_search")).toHaveTextContent("Plugin is disabled.")
		expect(
			screen.getByText("4 of 4 tools enabled. Changes are saved to the shared Klynt settings and apply to new sessions."),
		).toBeInTheDocument()
	})

	it("does not load while inactive", () => {
		render(<ToolSettingsList active={false} />)
		expect(mocks.getToolCatalog).not.toHaveBeenCalled()
	})
})
