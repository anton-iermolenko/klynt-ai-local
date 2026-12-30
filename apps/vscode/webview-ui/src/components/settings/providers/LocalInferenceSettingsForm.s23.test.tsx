import { ProviderConfigResponse } from "@shared/proto/klynt/models"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LocalInferenceSettingsForm } from "./LocalInferenceSettingsForm"

const probe = vi.fn(async () => ({
	status: "present",
	source: "tokenized",
	httpStatus: 200,
	elapsedMs: 12,
	engine: "qengine",
}))
const plugins = vi.fn(async () => ({
	plugins: [
		{
			id: "deepseek-v41",
			displayName: "DeepSeek v4.1 Tokenizer",
			pluginName: "DeepSeek v4.1 Tokenizer",
			path: "/plugins/deepseek-v41-tokenizer.ts",
			engines: ["qengine"],
		},
	],
}))
const getRetry = vi.fn(async () => ({
	engine: "qengine",
	enabled: false,
	path: "/tmp/data/prompts/compaction-retry.md",
	exists: false,
	source: "builtin",
	usingBuiltin: true,
	fallbackReason: "missing",
}))
const setRetry = vi.fn(async (_request: unknown) => ({
	engine: "qengine",
	enabled: true,
	path: "/tmp/data/prompts/compaction-retry.md",
	exists: true,
	bytes: 120,
	source: "custom",
	usingBuiltin: false,
}))
const editRetry = vi.fn(async () => ({ path: "/tmp/data/prompts/compaction-retry.md" }))
const deleteRetry = vi.fn(async () => ({
	engine: "qengine",
	enabled: false,
	path: "/tmp/data/prompts/compaction-retry.md",
	exists: false,
	source: "builtin",
	usingBuiltin: true,
}))
const acknowledge = vi.fn(async () => undefined)

vi.mock("@/services/grpc-client", () => ({
	StateServiceClient: {
		probeLocalInferenceTokenCounting: (...args: unknown[]) => (probe as (...a: unknown[]) => unknown)(...args),
		getTokenCounterPlugins: (...args: unknown[]) => (plugins as (...a: unknown[]) => unknown)(...args),
		getCompactionRetryPrompt: (...args: unknown[]) => (getRetry as (...a: unknown[]) => unknown)(...args),
		setCompactionRetryPromptEnabled: (...args: unknown[]) => (setRetry as (...a: unknown[]) => unknown)(...args),
		editCompactionRetryPrompt: (...args: unknown[]) => (editRetry as (...a: unknown[]) => unknown)(...args),
		deleteCompactionRetryPrompt: (...args: unknown[]) => (deleteRetry as (...a: unknown[]) => unknown)(...args),
		acknowledgeLocalInferenceP2Migration: (...args: unknown[]) => (acknowledge as (...a: unknown[]) => unknown)(...args),
	},
}))

const base = {
	contextWindow: 150000,
	maxOutputTokens: 8000,
	serverDefaults: { contextWindow: 150000, maxOutputTokens: 8000 },
}
const config = (value: Record<string, unknown> = base) =>
	ProviderConfigResponse.create({
		providerId: "qengine",
		localInferenceModelId: "A",
		localInferenceScope: "fixture-scope",
		localInferenceJson: JSON.stringify(value),
	})
const parse = (patch: unknown) => JSON.parse((patch as { localInferenceJson: string }).localInferenceJson)

beforeEach(() => {
	vi.clearAllMocks()
})

describe("token counting section", () => {
	it("shows fixed Native and editable margin for descriptor-native engines without probing", async () => {
		const write = vi.fn(async () => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		// Token counting moved out of the Compaction tab into its own collapsible
		// under the model picker: collapsed by default, but always mounted.
		expect(screen.getByTestId("token-counting-details")).not.toHaveAttribute("open")
		expect(screen.getByLabelText("Reasoning effort")).toBeEnabled()
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByTestId("token-counting-section")).toBeInTheDocument()
		expect(screen.getByLabelText("Token counting mode")).toHaveValue("Native")
		expect(screen.queryByTestId("token-counting-probe-button")).not.toBeInTheDocument()
		expect(probe).not.toHaveBeenCalled()
		const margin = screen.getByLabelText("Counting margin")
		expect(margin).toHaveValue(128)
		fireEvent.change(margin, { target: { value: "64" } })
		fireEvent.blur(margin)
		await waitFor(() => expect(write).toHaveBeenCalled())
		expect(parse(write.mock.calls[0]?.[0]).compaction.bufferTokens).toBe(64)
	})

	it("lets the user choose the counting plugin for non-native engines without probing", async () => {
		const write = vi.fn(async () => undefined)
		const generic = ProviderConfigResponse.create({
			...config(),
			providerId: "openai-compatible",
		})
		render(<LocalInferenceSettingsForm config={generic} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const mode = screen.getByRole("combobox", { name: "Token counting mode" })
		expect(mode).toHaveValue("estimate")
		expect(screen.queryByRole("option", { name: "Auto" })).not.toBeInTheDocument()
		expect(screen.getByRole("button", { name: "Auto-detect" })).toBeEnabled()
		expect(screen.queryByLabelText("Counting plugin")).not.toBeInTheDocument()
		await waitFor(() => expect(plugins).toHaveBeenCalled())
		await act(async () => {})
		fireEvent.change(mode, { target: { value: "plugin" } })
		await waitFor(() => expect(write).toHaveBeenCalled())
		expect(await screen.findByRole("option", { name: /DeepSeek v4.1 Tokenizer/ })).toBeInTheDocument()
		expect(parse(write.mock.calls[0]?.[0])).toMatchObject({
			tokenCountMode: "plugin",
			tokenCounterPlugin: "deepseek-v41",
		})
		await waitFor(() => expect(screen.getByLabelText("Counting plugin")).toBeEnabled())
		fireEvent.change(screen.getByLabelText("Counting plugin"), { target: { value: "deepseek-v41" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(parse(write.mock.calls[1]?.[0])).toMatchObject({
			tokenCountMode: "plugin",
			tokenCounterPlugin: "deepseek-v41",
		})
		expect(probe).not.toHaveBeenCalled()
	})

	it("auto-detect selects the DeepSeek plugin when native counting is absent", async () => {
		probe.mockResolvedValueOnce({
			status: "not_supported",
			httpStatus: 404,
			elapsedMs: 8,
			engine: "openai-compatible",
		})
		const write = vi.fn(async () => undefined)
		const generic = ProviderConfigResponse.create({
			providerId: "openai-compatible",
			localInferenceModelId: "deepseek-v4",
			localInferenceScope: "fixture-scope",
			localInferenceJson: JSON.stringify(base),
		})
		render(<LocalInferenceSettingsForm config={generic} selectedModelId="deepseek-v4" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		await waitFor(() => expect(plugins).toHaveBeenCalled())
		fireEvent.click(screen.getByRole("button", { name: "Auto-detect" }))
		await waitFor(() => expect(probe).toHaveBeenCalledTimes(1))
		await waitFor(() =>
			expect(parse(write.mock.calls[0]?.[0])).toMatchObject({
				tokenCountMode: "plugin",
				tokenCounterPlugin: "deepseek-v41",
			}),
		)
		expect(await screen.findByTestId("token-counting-auto-detect-status")).toHaveTextContent("DeepSeek v4.1 Tokenizer")
		expect(screen.getByRole("combobox", { name: "Token counting mode" })).toHaveValue("plugin")
	})

	it("auto-detect falls back to Fixed estimate without native counting", async () => {
		probe.mockResolvedValueOnce({
			status: "unreachable",
			elapsedMs: 2000,
			engine: "openai-compatible",
		})
		const write = vi.fn(async () => undefined)
		const generic = ProviderConfigResponse.create({
			...config(),
			providerId: "openai-compatible",
		})
		render(<LocalInferenceSettingsForm config={generic} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		await waitFor(() => expect(plugins).toHaveBeenCalled())
		fireEvent.click(screen.getByRole("button", { name: "Auto-detect" }))
		await waitFor(() => expect(probe).toHaveBeenCalledTimes(1))
		await waitFor(() => expect(parse(write.mock.calls[0]?.[0]).tokenCountMode).toBe("estimate"))
		expect(await screen.findByTestId("token-counting-auto-detect-status")).toHaveTextContent("Fixed estimate")
		expect(screen.getByRole("combobox", { name: "Token counting mode" })).toHaveValue("estimate")
	})

	it("persists editable characters per token within 1-16 for Fixed estimate", async () => {
		const write = vi.fn(async () => undefined)
		const generic = ProviderConfigResponse.create({
			...config({ ...base, tokenCountMode: "estimate" }),
			providerId: "openai-compatible",
		})
		render(<LocalInferenceSettingsForm config={generic} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const input = screen.getByLabelText("Characters per token (fixed estimate)")
		fireEvent.change(input, { target: { value: "2.78" } })
		fireEvent.blur(input)
		await waitFor(() => expect(write).toHaveBeenCalled())
		expect(parse(write.mock.calls[0]?.[0]).tokenEstimateCharsPerToken).toBe(2.78)
		fireEvent.change(input, { target: { value: "7" } })
		fireEvent.blur(input)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(parse(write.mock.calls[1]?.[0]).tokenEstimateCharsPerToken).toBe(7)
		expect(parse(write.mock.calls[0]?.[0]).tokenCountMode).toBe("estimate")
		expect(probe).not.toHaveBeenCalled()
	})
})

describe("compaction retry prompt section", () => {
	it("shows the styled retry row with switch, pencil edit and trash delete in compaction settings", async () => {
		const write = vi.fn(async () => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		expect(screen.queryByTestId("compaction-retry-prompt-section")).not.toBeInTheDocument()
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(await screen.findByTestId("compaction-retry-prompt-section")).toBeInTheDocument()
		expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
		expect(screen.getByText("Compaction retry prompt")).toBeInTheDocument()
		expect(screen.getByText("Custom prompt")).toBeInTheDocument()
		expect(screen.queryByText(/File:/)).not.toBeInTheDocument()
		const toggle = await screen.findByRole("switch", { name: "Custom prompt" })
		const deleteButton = screen.getByRole("button", { name: "Delete custom prompt" })
		expect(deleteButton).toBeDisabled()
		fireEvent.click(toggle)
		await waitFor(() => expect(setRetry).toHaveBeenCalled())
		await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"))
		const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
		await waitFor(() => expect(deleteButton).toBeEnabled())
		fireEvent.click(deleteButton)
		await waitFor(() => expect(deleteRetry).toHaveBeenCalled())
		await waitFor(() => expect(deleteButton).toBeDisabled())
		await waitFor(() =>
			expect(screen.getByTestId("compaction-retry-prompt-status")).toHaveTextContent("built-in prompt is in use"),
		)
		expect(confirm).toHaveBeenCalledWith("Delete custom compaction retry prompt?")
		confirm.mockRestore()
		fireEvent.click(screen.getByRole("button", { name: "Edit custom prompt" }))
		await waitFor(() => expect(editRetry).toHaveBeenCalled())
		expect(screen.queryByText(/File:/)).not.toBeInTheDocument()
		expect(screen.queryByText(/\/tmp\/data\/prompts/)).not.toBeInTheDocument()
	})
})
