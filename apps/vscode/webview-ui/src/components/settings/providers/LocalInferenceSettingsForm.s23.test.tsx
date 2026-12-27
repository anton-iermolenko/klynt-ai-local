import { ProviderConfigResponse } from "@shared/proto/cline/models"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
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
const resetRetry = vi.fn(async () => ({
	engine: "qengine",
	enabled: true,
	path: "/tmp/data/prompts/compaction-retry.md",
	exists: true,
	bytes: 120,
	source: "custom",
	usingBuiltin: false,
}))
const acknowledge = vi.fn(async () => undefined)

vi.mock("@/services/grpc-client", () => ({
	StateServiceClient: {
		probeLocalInferenceTokenCounting: (...args: unknown[]) => (probe as (...a: unknown[]) => unknown)(...args),
		getTokenCounterPlugins: (...args: unknown[]) => (plugins as (...a: unknown[]) => unknown)(...args),
		getCompactionRetryPrompt: (...args: unknown[]) => (getRetry as (...a: unknown[]) => unknown)(...args),
		setCompactionRetryPromptEnabled: (...args: unknown[]) => (setRetry as (...a: unknown[]) => unknown)(...args),
		editCompactionRetryPrompt: (...args: unknown[]) => (editRetry as (...a: unknown[]) => unknown)(...args),
		resetCompactionRetryPrompt: (...args: unknown[]) => (resetRetry as (...a: unknown[]) => unknown)(...args),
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
	it("shows present status and hints from the count probe", async () => {
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={vi.fn(async () => undefined)} />)
		expect(await screen.findByText(/Counting present \(exact input tokens; default margin 128 tokens\)/)).toBeInTheDocument()
		expect(probe).toHaveBeenCalledTimes(1)
		expect(screen.getByLabelText("Token counting mode")).toHaveValue("auto")
	})

	it("shows not supported fallbacks and lets the user choose the counting plugin", async () => {
		probe.mockResolvedValueOnce({
			status: "not_supported",
			httpStatus: 404,
			elapsedMs: 7,
			engine: "qengine",
		} as never)
		const write = vi.fn(async () => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		expect(await screen.findByText(/Counting not supported by this endpoint/)).toBeInTheDocument()
		expect(await screen.findByRole("option", { name: /DeepSeek v4.1 Tokenizer/ })).toBeInTheDocument()
		fireEvent.change(screen.getByLabelText("Counting plugin"), { target: { value: "deepseek-v41" } })
		await waitFor(() => expect(write).toHaveBeenCalled())
		expect(parse(write.mock.calls[0]?.[0])).toMatchObject({
			tokenCountMode: "plugin",
			tokenCounterPlugin: "deepseek-v41",
		})
	})

	it("persists editable characters per token within 1-16", async () => {
		const write = vi.fn(async () => undefined)
		render(
			<LocalInferenceSettingsForm
				config={config({ ...base, inputTokenCounting: false })}
				selectedModelId="A"
				write={write}
			/>,
		)
		const input = screen.getByLabelText("Characters per token (fixed estimate)")
		fireEvent.change(input, { target: { value: "7" } })
		fireEvent.blur(input)
		await waitFor(() => expect(write).toHaveBeenCalled())
		expect(parse(write.mock.calls[0]?.[0]).tokenEstimateCharsPerToken).toBe(7)
	})
})

describe("compaction retry prompt section", () => {
	it("shows toggle, edit and reset controls in compaction settings", async () => {
		const write = vi.fn(async () => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		expect(screen.queryByTestId("compaction-retry-prompt-section")).not.toBeInTheDocument()
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(await screen.findByTestId("compaction-retry-prompt-section")).toBeInTheDocument()
		const toggle = await screen.findByLabelText("Override compaction retry prompt")
		fireEvent.click(toggle)
		await waitFor(() => expect(setRetry).toHaveBeenCalled())
		fireEvent.click(screen.getByRole("button", { name: "Edit" }))
		await waitFor(() => expect(editRetry).toHaveBeenCalled())
		const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
		fireEvent.click(screen.getByRole("button", { name: "Reset to built-in" }))
		await waitFor(() => expect(resetRetry).toHaveBeenCalled())
		confirm.mockRestore()
		expect(screen.getByText(/File:/)).toHaveTextContent("/tmp/data/prompts/compaction-retry.md")
	})
})
