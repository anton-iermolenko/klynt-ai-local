import { PluginListResponse } from "@shared/proto/klynt/plugins"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import MarketplaceView from "./MarketplaceView"

const mocks = vi.hoisted(() => ({
	getMarketplaceCatalog: vi.fn(),
	listMarketplaceLocalInstalledEntries: vi.fn(),
	listMarketplaceInstalledEntries: vi.fn(),
	listPlugins: vi.fn(),
}))

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({ environment: undefined }),
}))

vi.mock("@/services/grpc-client", () => ({
	MarketplaceServiceClient: {
		getMarketplaceCatalog: mocks.getMarketplaceCatalog,
		listMarketplaceLocalInstalledEntries: mocks.listMarketplaceLocalInstalledEntries,
		listMarketplaceInstalledEntries: mocks.listMarketplaceInstalledEntries,
	},
	McpServiceClient: {},
	PluginsServiceClient: {
		listPlugins: mocks.listPlugins,
		setPluginEnabled: vi.fn(),
		uninstallPlugin: vi.fn(),
	},
}))

vi.mock("../mcp/configuration/tabs/add-server/AddRemoteServerForm", () => ({
	default: () => <div data-testid="add-remote-server-form" />,
}))
vi.mock("../mcp/configuration/tabs/installed/ServersToggleList", () => ({
	default: () => <div data-testid="servers-toggle-list" />,
}))

describe("MarketplaceView Customize primitives", () => {
	beforeEach(() => {
		mocks.getMarketplaceCatalog.mockReset()
		mocks.listMarketplaceLocalInstalledEntries.mockReset()
		mocks.listMarketplaceInstalledEntries.mockReset()
		mocks.listPlugins.mockReset()
		mocks.listPlugins.mockResolvedValue(PluginListResponse.create({ plugins: [], discoveryPaths: ["~/.klynt/plugins"] }))
	})

	it("shows Plugins and MCP without the Skills marketplace and opens Plugins without marketplace calls", async () => {
		render(<MarketplaceView onDone={vi.fn()} />)

		expect(await screen.findByTestId("plugins-settings-list")).toBeInTheDocument()
		expect(screen.getByRole("tab", { name: "Plugins" })).toBeInTheDocument()
		expect(screen.getByRole("tab", { name: "MCP" })).toBeInTheDocument()
		expect(screen.queryByRole("tab", { name: "Skills" })).not.toBeInTheDocument()
		expect(document.querySelector('a[href*="agentskills.io"]')).toBeNull()
		expect(mocks.getMarketplaceCatalog).not.toHaveBeenCalled()
		expect(mocks.listMarketplaceLocalInstalledEntries).not.toHaveBeenCalled()
		await waitFor(() => expect(mocks.listPlugins).toHaveBeenCalledTimes(1))
	})

	it("keeps MCP management available when switching tabs", async () => {
		mocks.getMarketplaceCatalog.mockResolvedValue({ entries: [] })
		mocks.listMarketplaceLocalInstalledEntries.mockResolvedValue({ entries: [] })
		mocks.listMarketplaceInstalledEntries.mockResolvedValue({ installedKeys: [] })
		render(<MarketplaceView initialType="mcp" onDone={vi.fn()} />)

		expect(await screen.findByTestId("servers-toggle-list")).toBeInTheDocument()
		expect(screen.getByText("Installed")).toBeInTheDocument()
		expect(screen.getByText("Marketplace")).toBeInTheDocument()
		expect(screen.queryByRole("tab", { name: "Skills" })).not.toBeInTheDocument()
	})

	it("switches to the Plugins tab locally", async () => {
		mocks.getMarketplaceCatalog.mockResolvedValue({ entries: [] })
		mocks.listMarketplaceLocalInstalledEntries.mockResolvedValue({ entries: [] })
		mocks.listMarketplaceInstalledEntries.mockResolvedValue({ installedKeys: [] })
		render(<MarketplaceView initialType="mcp" onDone={vi.fn()} />)
		await screen.findByTestId("servers-toggle-list")
		fireEvent.click(screen.getByRole("tab", { name: "Plugins" }))
		expect(await screen.findByTestId("plugins-settings-list")).toBeInTheDocument()
	})
})
