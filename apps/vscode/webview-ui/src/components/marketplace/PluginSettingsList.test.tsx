import { PluginInfo, PluginListResponse } from "@shared/proto/klynt/plugins"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { PluginSettingsList } from "./PluginSettingsList"

const mocks = vi.hoisted(() => ({
	listPlugins: vi.fn(),
	setPluginEnabled: vi.fn(),
	uninstallPlugin: vi.fn(),
}))

vi.mock("@/services/grpc-client", () => ({
	PluginsServiceClient: {
		listPlugins: mocks.listPlugins,
		setPluginEnabled: mocks.setPluginEnabled,
		uninstallPlugin: mocks.uninstallPlugin,
	},
}))

function plugin(input: Partial<PluginInfo> & { id: string; name: string }): PluginInfo {
	return PluginInfo.create({
		displayName: input.name,
		path: input.path ?? `~/.klynt/plugins/${input.name}.js`,
		source: input.source ?? "global",
		kind: input.kind ?? "cline",
		enabled: input.enabled ?? true,
		state: input.state ?? "ready",
		capabilities: input.capabilities ?? [],
		tools: input.tools ?? [],
		tokenCounters: input.tokenCounters ?? [],
		uninstallable: input.uninstallable ?? false,
		isSample: input.isSample ?? false,
		...input,
	})
}

describe("PluginSettingsList", () => {
	beforeEach(() => {
		mocks.listPlugins.mockReset()
		mocks.setPluginEnabled.mockReset()
		mocks.uninstallPlugin.mockReset()
	})

	it("lists Klynt and Agent plugins with state, capabilities, tools, and safe uninstall", async () => {
		const searxng = plugin({
			id: "searxng",
			name: "searxng-search",
			state: "needs_config",
			error: "Set baseUrl in searxng.json",
			capabilities: ["tools"],
			tools: [{ name: "web_search", enabled: true }],
			isSample: true,
		})
		const tokenizer = plugin({
			id: "deepseek",
			name: "deepseek-v41-tokenizer",
			enabled: false,
			state: "disabled",
			capabilities: ["tokenCounter"],
			tokenCounters: ["deepseek-v41"],
		})
		const installed = plugin({
			id: "installed",
			name: "installed-plugin",
			source: "installed",
			uninstallable: true,
		})
		const agent = plugin({
			id: "portable",
			name: "portable-review",
			kind: "agent",
			capabilities: ["skills"],
		})
		mocks.listPlugins.mockResolvedValue(
			PluginListResponse.create({
				plugins: [searxng, tokenizer, installed, agent],
				discoveryPaths: ["~/.klynt/plugins", ".klynt/plugins"],
			}),
		)

		render(<PluginSettingsList />)

		expect(await screen.findByTestId("plugins-group-cline")).toBeInTheDocument()
		expect(screen.getByTestId("plugins-group-agent")).toBeInTheDocument()
		expect(screen.getByTestId("plugin-state-searxng")).toHaveTextContent("Needs config")
		expect(screen.getByTestId("plugin-state-deepseek")).toHaveTextContent("Disabled")
		expect(screen.getByTestId("plugin-token-counters-deepseek")).toHaveTextContent("deepseek-v41")
		expect(screen.getByTestId("plugin-error-searxng")).toHaveTextContent("Set baseUrl in searxng.json")
		expect(screen.getByTestId("plugin-tools-searxng")).toHaveTextContent("web_search")
		expect(screen.getByTestId("plugin-state-deepseek")).toHaveTextContent("Disabled")
		expect(screen.getByTestId("plugin-token-counters-deepseek")).toHaveTextContent("deepseek-v41")
		expect(screen.queryByTestId("plugin-uninstall-searxng")).not.toBeInTheDocument()
		expect(screen.getByTestId("plugin-uninstall-installed")).toBeInTheDocument()
		expect(screen.getByTestId("plugin-toggle-deepseek")).toHaveAttribute("data-state", "unchecked")
	})

	it("toggles plugins and uninstalls only uninstallable installed packages", async () => {
		const alpha = plugin({ id: "alpha", name: "alpha", enabled: true, uninstallable: true })
		const updated = plugin({ id: "alpha", name: "alpha", enabled: false, uninstallable: true })
		mocks.listPlugins.mockResolvedValue(PluginListResponse.create({ plugins: [alpha], discoveryPaths: [] }))
		mocks.setPluginEnabled.mockResolvedValue(PluginListResponse.create({ plugins: [updated], discoveryPaths: [] }))
		mocks.uninstallPlugin.mockResolvedValue(PluginListResponse.create({ plugins: [], discoveryPaths: [] }))
		vi.spyOn(window, "confirm").mockReturnValue(true)

		render(<PluginSettingsList />)

		const toggle = await screen.findByTestId("plugin-toggle-alpha")
		fireEvent.click(toggle)
		await waitFor(() =>
			expect(mocks.setPluginEnabled).toHaveBeenCalledWith(
				expect.objectContaining({ id: "alpha", name: "alpha", enabled: false }),
			),
		)
		await waitFor(() => expect(screen.getByTestId("plugin-state-alpha")).toHaveTextContent("Disabled"))

		fireEvent.click(screen.getByTestId("plugin-uninstall-alpha"))
		await waitFor(() =>
			expect(mocks.uninstallPlugin).toHaveBeenCalledWith(expect.objectContaining({ id: "alpha", name: "alpha" })),
		)
		await waitFor(() => expect(screen.getByTestId("plugins-empty-state")).toBeInTheDocument())
	})

	it("shows discovery paths in the empty state", async () => {
		mocks.listPlugins.mockResolvedValue(
			PluginListResponse.create({ plugins: [], discoveryPaths: ["~/.klynt/plugins", "<workspace>/.klynt/plugins"] }),
		)
		render(<PluginSettingsList />)
		const empty = await screen.findByTestId("plugins-empty-state")
		expect(empty).toHaveTextContent("~/.klynt/plugins")
		expect(empty).toHaveTextContent("DeepSeek v4.1")
	})
})
