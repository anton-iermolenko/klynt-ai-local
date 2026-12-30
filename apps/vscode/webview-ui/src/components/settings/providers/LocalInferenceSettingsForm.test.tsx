import { ProviderConfigResponse } from "@shared/proto/klynt/models"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LocalInferenceSettingsForm } from "./LocalInferenceSettingsForm"

const acknowledgeLocalInferenceP2Migration = vi.fn(async () => undefined)
const probeLocalInferenceTokenCounting = vi.fn(async () => ({ status: "present" }))
const getTokenCounterPlugins = vi.fn(async () => ({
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
const getCompactionRetryPrompt = vi.fn(async () => ({
	engine: "vllm",
	enabled: false,
	path: "/tmp/data/prompts/compaction-retry.md",
	exists: false,
	source: "builtin",
	usingBuiltin: true,
	fallbackReason: "missing",
}))
const setCompactionRetryPromptEnabled = vi.fn(async () => ({
	engine: "vllm",
	enabled: true,
	path: "/tmp/data/prompts/compaction-retry.md",
	exists: true,
	bytes: 120,
	source: "custom",
	usingBuiltin: false,
}))
const editCompactionRetryPrompt = vi.fn(async () => ({ path: "/tmp/data/prompts/compaction-retry.md" }))
const deleteCompactionRetryPrompt = vi.fn(async () => ({
	engine: "vllm",
	enabled: false,
	path: "/tmp/data/prompts/compaction-retry.md",
	exists: false,
	bytes: 0,
	source: "builtin",
	usingBuiltin: true,
}))
vi.mock("@/services/grpc-client", () => ({
	StateServiceClient: {
		acknowledgeLocalInferenceP2Migration: (...args: unknown[]) =>
			(acknowledgeLocalInferenceP2Migration as (...args: unknown[]) => unknown)(...args),
		probeLocalInferenceTokenCounting: (...args: unknown[]) =>
			(probeLocalInferenceTokenCounting as (...args: unknown[]) => unknown)(...args),
		getTokenCounterPlugins: (...args: unknown[]) => (getTokenCounterPlugins as (...args: unknown[]) => unknown)(...args),
		getCompactionRetryPrompt: (...args: unknown[]) => (getCompactionRetryPrompt as (...args: unknown[]) => unknown)(...args),
		setCompactionRetryPromptEnabled: (...args: unknown[]) =>
			(setCompactionRetryPromptEnabled as (...args: unknown[]) => unknown)(...args),
		editCompactionRetryPrompt: (...args: unknown[]) =>
			(editCompactionRetryPrompt as (...args: unknown[]) => unknown)(...args),
		deleteCompactionRetryPrompt: (...args: unknown[]) =>
			(deleteCompactionRetryPrompt as (...args: unknown[]) => unknown)(...args),
	},
}))

const defaults = {
	contextWindow: 150000,
	maxOutputTokens: 8000,
	serverDefaults: { contextWindow: 150000, maxOutputTokens: 8000 },
	userOverrides: [],
}

beforeEach(() => {
	vi.clearAllMocks()
})
const config = (model = "A", value: Record<string, unknown> = defaults) =>
	ProviderConfigResponse.create({
		providerId: "vllm",
		localInferenceModelId: model,
		localInferenceScope: "fixture-scope",
		localInferenceJson: JSON.stringify(value),
	})
const parse = (patch: unknown) => JSON.parse((patch as { localInferenceJson: string }).localInferenceJson)
describe("native model controls", () => {
	it("saves explicit OpenRouter reasoning transport and disables unrelated budget-field mapping", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const saved = {
			...config("A", { ...defaults, reasoningFormat: "reasoning-max-tokens", thinkingBudgetTokens: 6200 }),
			providerId: "openai-compatible",
		}
		render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
		expect(screen.getByLabelText("Thinking request format")).toHaveValue("reasoning-max-tokens")
		expect(screen.getByLabelText("Thinking budget field")).toBeDisabled()
		expect(screen.getByText(/translate token budgets to effort levels/)).toBeInTheDocument()
		fireEvent.change(screen.getByLabelText("Thinking request format"), { target: { value: "reasoning-effort" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0]).reasoningFormat).toBe("reasoning-effort")
	})
	it("offers the Messages budget and effort transports for Anthropic Compatible", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const saved = { ...config(), providerId: "anthropic-compatible" }
		render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
		expect(screen.getByLabelText("Thinking request format")).toHaveValue("thinking")
		expect(screen.getByRole("option", { name: "thinking.budget_tokens" })).toBeInTheDocument()
		expect(screen.queryByRole("option", { name: "reasoning.max_tokens" })).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Thinking budget field")).not.toBeInTheDocument()
		fireEvent.change(screen.getByLabelText("Thinking request format"), { target: { value: "reasoning-effort" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0]).reasoningFormat).toBe("reasoning-effort")
	})
	it("shows QEngine native counting in the Token counting collapsible without probing and offers the repeat penalty", () => {
		const qengine = { ...config("A", { ...defaults, inputTokenCounting: true }), providerId: "qengine" }
		render(<LocalInferenceSettingsForm config={qengine} selectedModelId="A" write={vi.fn()} />)
		// Token counting moved out of the Compaction tab into its own collapsible
		// under the model picker: collapsed by default, but always mounted.
		expect(screen.getByTestId("token-counting-details")).not.toHaveAttribute("open")
		expect(screen.getByLabelText("Reasoning effort")).toBeEnabled()
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByTestId("token-counting-section")).toBeInTheDocument()
		expect(screen.queryByTestId("token-counting-probe-button")).not.toBeInTheDocument()
		expect(screen.getByLabelText("Token counting mode")).toHaveValue("Native")
		expect(screen.queryByRole("combobox", { name: "Token counting mode" })).not.toBeInTheDocument()
		expect(screen.getByLabelText("Counting margin")).toHaveValue(128)
		fireEvent.click(screen.getByRole("tab", { name: "Model profile" }))
		expect(screen.getByLabelText("Repeat penalty")).toBeInTheDocument()
		expect(probeLocalInferenceTokenCounting).not.toHaveBeenCalled()
	})
	it("shows editable execution defaults without the removed compaction breakdown", () => {
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={vi.fn()} />)
		expect(screen.getByRole("tab", { name: "Model profile" })).toHaveAttribute("aria-selected", "true")
		expect(screen.getByRole("tab", { name: "Compaction" })).toHaveAttribute("aria-selected", "false")
		expect(screen.queryByRole("button", { name: "Compaction settings" })).not.toBeInTheDocument()
		expect(screen.queryByText(/Use Compaction settings/)).not.toBeInTheDocument()
		expect(screen.getByLabelText("Maximum context size")).toBeEnabled()
		expect(screen.getByLabelText("Maximum output tokens")).toHaveValue(8000)
		expect(screen.queryByLabelText(/Compaction:\s+Target/i)).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Summarized history budget")).not.toBeInTheDocument()
		expect(screen.queryByRole("region", { name: "Context budget breakdown" })).not.toBeInTheDocument()
		expect(screen.queryByText("Compaction target subtotal")).not.toBeInTheDocument()
		expect(screen.queryByText("Hard compaction cap")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Raw History Compaction Chunk Size")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Notes to merge")).not.toBeInTheDocument()
		// The Token counting collapsible lives outside the tabs now; assert its
		// collapsed presence instead of absence.
		expect(screen.getByTestId("token-counting-details")).not.toHaveAttribute("open")
		expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
		expect(screen.getByLabelText("Tool calling")).toBeEnabled()
		expect(screen.getByText("Advanced settings").closest("details")).not.toHaveAttribute("open")
		const budget = screen.getByLabelText("Thinking token budget")
		expect(budget).toBeEnabled()
		expect(budget).toHaveValue(5200)
		expect(screen.getByText("Advanced settings").closest("details")?.contains(budget)).toBe(false)
		const context = screen.getByLabelText("Maximum context size")
		const output = screen.getByLabelText("Maximum output tokens")
		expect(context.compareDocumentPosition(output) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
		expect(output.compareDocumentPosition(budget) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
		const advancedHeadings = [...screen.getByText("Advanced settings").closest("details")!.querySelectorAll("h4")].map(
			(heading) => heading.textContent,
		)
		expect(advancedHeadings).toEqual(["Thinking controls", "Sampling & penalties", "Model capabilities"])
		expect(screen.queryByText("Thinking for normal conversation")).not.toBeInTheDocument()
	})
	it("does not save unchanged fields when moving focus", () => {
		const write = vi.fn()
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		fireEvent.blur(screen.getByLabelText("Maximum context size"))
		fireEvent.blur(screen.getByLabelText("Maximum output tokens"))
		fireEvent.blur(screen.getByLabelText("Reasoning effort"))
		expect(write).not.toHaveBeenCalled()
		expect(screen.getByLabelText("Maximum context size")).toBeEnabled()
	})
	it("shows the one-time Compaction migration notice and acknowledges dismissal", async () => {
		acknowledgeLocalInferenceP2Migration.mockClear()
		const saved = ProviderConfigResponse.create({
			...config(),
			localInferenceP2MigrationNotice: true,
		})
		render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={vi.fn()} />)
		expect(screen.getByRole("status")).toHaveTextContent(
			"Compaction now runs automatically. Your previous Compaction selection is no longer a chat profile; you are on Default.",
		)
		fireEvent.click(screen.getByRole("button", { name: "Dismiss Compaction migration notice" }))
		await waitFor(() => expect(acknowledgeLocalInferenceP2Migration).toHaveBeenCalledTimes(1))
		await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument())
	})
	it("clears an override to its default without deleting the saved value and permits a new edit", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(
			<LocalInferenceSettingsForm
				config={config("A", {
					...defaults,
					maxOutputTokens: 16000,
					userOverrides: ["maxOutputTokens"],
				})}
				selectedModelId="A"
				write={write}
			/>,
		)
		const output = screen.getByLabelText("Maximum output tokens")
		expect(output).toHaveStyle({ fontStyle: "normal" })
		fireEvent.change(output, { target: { value: "" } })
		expect(output).toHaveValue(null)
		fireEvent.blur(output)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		const inactive = parse(write.mock.calls[0][0])
		expect(inactive.maxOutputTokens).toBe(16000)
		expect(inactive.disabledOverrides).toContain("maxOutputTokens")
		expect(inactive.userOverrides).not.toContain("maxOutputTokens")
		expect(output).toHaveValue(8000)
		expect(output).toHaveStyle({ fontStyle: "italic" })
		await waitFor(() => expect(output).toBeEnabled())
		fireEvent.change(output, { target: { value: "12000" } })
		fireEvent.blur(output)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(parse(write.mock.calls[1][0]).disabledOverrides).not.toContain("maxOutputTokens")
		expect(output).toHaveValue(12000)
		expect(output).toHaveStyle({ fontStyle: "normal" })
	})
	it("shows the 5% normal output default when no explicit output override is stored", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(
			<LocalInferenceSettingsForm
				config={config("A", { contextWindow: 200000, serverDefaults: { contextWindow: 200000 } })}
				selectedModelId="A"
				write={write}
			/>,
		)
		const output = screen.getByLabelText("Maximum output tokens")
		expect(output).toHaveValue(10000)
		expect(output).toHaveStyle({ fontStyle: "italic" })
		fireEvent.change(output, { target: { value: "16000" } })
		fireEvent.blur(output)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0]).maxOutputTokens).toBe(16000)
	})
	it("requires a missing server capacity to be entered and never saves invalid budgets", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(<LocalInferenceSettingsForm config={config("A", {})} selectedModelId="A" write={write} />)
		expect(screen.getByRole("alert")).toHaveTextContent("Maximum context size is required")
		const context = screen.getByLabelText("Maximum context size")
		fireEvent.blur(context)
		expect(write).not.toHaveBeenCalled()
		fireEvent.change(context, { target: { value: "100000" } })
		fireEvent.blur(context)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0]).contextWindow).toBe(100000)
	})
	it("activates new compaction edits across model changes and scopes writes", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const compaction = (contextWindow: number, maxOutputTokens = 8000) => ({
			contextWindow,
			serverDefaults: { contextWindow, maxOutputTokens },
			compaction: { chunkSizeTokens: 13000 },
			userOverrides: ["compaction.chunkSizeTokens"],
			disabledOverrides: ["compaction.chunkSizeTokens"],
		})
		const configA = config("A", { ...defaults, ...compaction(150000) })
		const configB = config("B", compaction(200000))
		const view = render(<LocalInferenceSettingsForm config={configA} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByLabelText("Raw History Compaction Chunk Size")).toHaveValue(15000)
		expect(screen.getByLabelText("Summarized history budget")).toHaveValue(11250)
		view.rerender(<LocalInferenceSettingsForm config={configB} selectedModelId="B" write={write} />)
		expect(screen.getByLabelText("Raw History Compaction Chunk Size")).toHaveValue(20000)
		expect(screen.getByLabelText("Summarized history budget")).toHaveValue(15000)
		view.rerender(<LocalInferenceSettingsForm config={configA} selectedModelId="A" write={write} />)
		expect(screen.getByLabelText("Summarized history budget")).toHaveValue(11250)
		const chunk = screen.getByLabelText("Raw History Compaction Chunk Size")
		expect(chunk).toHaveValue(15000)
		fireEvent.change(chunk, { target: { value: "12000" } })
		fireEvent.blur(chunk)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0]).compaction.chunkSizeTokens).toBe(12000)
		expect(parse(write.mock.calls[0][0]).disabledOverrides).not.toContain("compaction.chunkSizeTokens")
		expect(write.mock.calls[0][0]).toMatchObject({ localInferenceModelId: "A", localInferenceScope: "fixture-scope" })
	})
	it("disables a mismatched model and reports write failures", async () => {
		const write = vi.fn(async () => {
			throw new Error("Selected model changed")
		})
		const view = render(<LocalInferenceSettingsForm config={config()} selectedModelId="B" write={write} />)
		expect(screen.getByLabelText("Maximum output tokens")).toBeDisabled()
		view.rerender(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		const output = screen.getByLabelText("Maximum output tokens")
		fireEvent.change(output, { target: { value: "16000" } })
		fireEvent.blur(output)
		expect(await screen.findByRole("alert")).toHaveTextContent("Selected model changed")
	})
	it("edits and resets counting margin without a checkbox, including an explicit zero", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const margin = screen.getByLabelText("Counting margin")
		expect(margin).toBeEnabled()
		expect(margin).toHaveValue(128)
		expect(margin).toHaveStyle({ fontStyle: "italic" })
		fireEvent.change(margin, { target: { value: "0" } })
		fireEvent.blur(margin)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(margin).toHaveStyle({ fontStyle: "normal" })
		expect(parse(write.mock.calls[0][0]).compaction.bufferTokens).toBe(0)
		await waitFor(() => expect(margin).toBeEnabled())
		fireEvent.change(margin, { target: { value: "" } })
		fireEvent.blur(margin)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(margin).toHaveValue(128)
		expect(margin).toHaveStyle({ fontStyle: "italic" })
	})
	it("hides unsupported reasoning controls without losing their values", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(
			<LocalInferenceSettingsForm
				config={config("A", {
					...defaults,
					supportsReasoning: true,
					thinking: true,
					thinkingBudgetTokens: 2000,
					reasoningEffort: "high",
					supportsTools: true,
				})}
				selectedModelId="A"
				write={write}
			/>,
		)
		expect(screen.getByLabelText("Reasoning effort")).toHaveValue("high")
		fireEvent.change(screen.getByLabelText("Reasoning support"), { target: { value: "false" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(screen.queryByLabelText("Reasoning effort")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Thinking token budget")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Thinking")).not.toBeInTheDocument()
		expect(parse(write.mock.calls[0][0])).toMatchObject({
			supportsReasoning: false,
			reasoningEffort: "high",
			thinkingBudgetTokens: 2000,
			supportsTools: true,
		})
		await waitFor(() => expect(screen.getByLabelText("Reasoning support")).toBeEnabled())
		fireEvent.change(screen.getByLabelText("Reasoning support"), { target: { value: "true" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(screen.getByLabelText("Reasoning effort")).toHaveValue("high")
		expect(screen.getByLabelText("Thinking token budget")).toHaveValue(2000)
	})
})

describe("model profile buttons", () => {
	it("keeps Compaction out of execution profiles and edits settings on the active profile", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const saved = ProviderConfigResponse.create({
			...config("A", {
				...defaults,
				temperature: 0.2,
				thinking: true,
				thinkingBudgetTokens: 2000,
				reasoningEffort: "high",
			}),
			localInferenceProfile: "default",
		})
		render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
		expect(screen.queryByRole("button", { name: /Compaction \(Non-Thinking\)/ })).not.toBeInTheDocument()
		expect(screen.getByRole("button", { name: "Default" })).toHaveAttribute("aria-pressed", "true")
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByRole("tab", { name: "Compaction" })).toHaveAttribute("aria-selected", "true")
		expect(screen.queryByRole("button", { name: "Default" })).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Maximum output tokens")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Maximum context size")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Thinking token budget")).not.toBeInTheDocument()
		const rawBudget = screen.getByLabelText("Raw history budget")
		expect(rawBudget).toBeEnabled()
		expect(rawBudget).toHaveValue(45000)
		expect(rawBudget).toHaveStyle({ fontStyle: "italic" })
		const summaryBudget = screen.getByLabelText("Summarized history budget")
		expect(summaryBudget).toBeEnabled()
		expect(summaryBudget).toHaveValue(11250)
		expect(screen.getByRole("region", { name: "Context budget breakdown" })).toBeInTheDocument()
		const advanced = screen.getByText("Advanced settings").closest("details")!
		expect(advanced).not.toHaveAttribute("open")
		expect(screen.getByLabelText("Raw History Compaction Chunk Size")).toBeEnabled()
		expect(screen.getByLabelText("Raw History Compaction Chunk Size")).toHaveValue(15000)
		expect(screen.getByLabelText("Max compacted note size")).toHaveValue(11250)
		expect(screen.getByLabelText("Max compacted note size")).toHaveStyle({ fontStyle: "italic" })
		expect(screen.getByLabelText("Notes to merge")).toBeEnabled()
		expect(screen.getByLabelText("Notes to merge")).toHaveValue(3)
		expect(
			screen.getByText('thinking_token_budget: 0, chat_template_kwargs: { "enable_thinking": false }'),
		).toBeInTheDocument()
		expect(screen.getByText("Compaction always sends this engine-defined form.")).toBeInTheDocument()
		const compactionHeadings = [...advanced.querySelectorAll("h4")].map((heading) => heading.textContent)
		// Token counting moved out of Compaction Advanced into its own collapsible;
		// the compaction sampling section moved to the end of Advanced.
		expect(compactionHeadings).toEqual([
			"Compaction retry prompt",
			"Thinking-off forcing parameters",
			"Compaction sampling & penalties",
		])
		const chunk = screen.getByLabelText("Raw History Compaction Chunk Size")
		fireEvent.change(chunk, { target: { value: "17000" } })
		fireEvent.blur(chunk)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0])).toMatchObject({
			temperature: 0.2,
			thinking: true,
			thinkingBudgetTokens: 2000,
			reasoningEffort: "high",
			compaction: { chunkSizeTokens: 17000 },
		})
		expect(parse(write.mock.calls[0][0]).profileId).toBeUndefined()
		expect(write.mock.calls[0][0]).toMatchObject({ localInferenceProfile: "default" })
	})
	it("edits compaction chunk size and notes to merge without storing defaults", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const saved = config("A")
		render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const chunk = screen.getByLabelText("Raw History Compaction Chunk Size")
		fireEvent.change(chunk, { target: { value: "18000" } })
		fireEvent.blur(chunk)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		const first = parse(write.mock.calls[0][0])
		expect(first.compaction).toMatchObject({ chunkSizeTokens: 18000 })
		expect(first.compaction.notesToMerge).toBeUndefined()
		const notes = screen.getByLabelText("Notes to merge")
		fireEvent.change(notes, { target: { value: "4" } })
		fireEvent.blur(notes)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		const second = parse(write.mock.calls[1][0])
		expect(second.compaction).toMatchObject({ chunkSizeTokens: 18000, notesToMerge: 4 })
		expect(second.profileId).toBeUndefined()
	})
	it("edits raw and summarized history budgets, converts a legacy target, and resets to defaults", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const legacy = config("A", {
			...defaults,
			compaction: { targetTokens: 100000, summaryTokens: 11250 },
		})
		const view = render(<LocalInferenceSettingsForm config={legacy} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const rawBudget = screen.getByLabelText("Raw history budget")
		const summaryBudget = screen.getByLabelText("Summarized history budget")
		expect(rawBudget).toHaveValue(78750)
		expect(summaryBudget).toHaveValue(11250)
		fireEvent.change(rawBudget, { target: { value: "60000" } })
		fireEvent.blur(rawBudget)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		const first = parse(write.mock.calls[0][0])
		expect(first.compaction).toMatchObject({ rawHistoryTokens: 60000, summaryTokens: 11250 })
		expect(first.compaction.targetTokens).toBeUndefined()
		await waitFor(() => expect(rawBudget).toBeEnabled())
		fireEvent.change(summaryBudget, { target: { value: "12000" } })
		fireEvent.blur(summaryBudget)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(parse(write.mock.calls[1][0]).compaction).toMatchObject({ rawHistoryTokens: 60000, summaryTokens: 12000 })
		await waitFor(() => expect(rawBudget).toBeEnabled())
		fireEvent.change(rawBudget, { target: { value: "" } })
		fireEvent.blur(rawBudget)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(3))
		const cleared = parse(write.mock.calls[2][0])
		expect(cleared.disabledOverrides).toContain("compaction.rawHistoryTokens")
		expect(cleared.compaction.rawHistoryTokens).toBe(60000)
		expect(rawBudget).toHaveValue(45000)
		view.unmount()
	})
	it("renders the ordered 12-row breakdown and stays coherent at 208k, 256k and 300k", () => {
		for (const contextWindow of [208000, 256000, 300000]) {
			const saved = ProviderConfigResponse.create({
				...config("A", { contextWindow, serverDefaults: { contextWindow } }),
			})
			const view = render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={vi.fn()} />)
			fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
			const breakdown = screen.getByRole("region", { name: "Context budget breakdown" })
			const labels = [...breakdown.querySelectorAll("dt")].map((node) => node.textContent)
			expect(labels).toEqual([
				"Tools & instructions (estimate)",
				"Summarized history budget",
				"Raw history budget",
				"Next normal output (including thinking)",
				"Counting margin + boundary",
				"Minimum iteration reserve",
				"Additional iteration space",
				"Compaction target subtotal",
				"Total iteration space",
				"Compaction trigger (input)",
				"Hard compaction cap",
				"Maximum context size",
			])
			const values = [...breakdown.querySelectorAll("dd")].map((node) =>
				Number((node.textContent ?? "").replaceAll(",", "")),
			)
			const expectedSummary = Math.floor(contextWindow * 0.075)
			const expectedRecent = Math.floor(contextWindow * 0.3)
			const expectedTarget = 10000 + expectedSummary + expectedRecent
			const expectedNormalOutput = Math.max(1, Math.floor(contextWindow * 0.05))
			const reserve = Math.ceil((contextWindow * 2) / 15)
			expect(values[0]).toBe(10000)
			expect(values[1]).toBe(expectedSummary)
			expect(values[2]).toBe(expectedRecent)
			expect(values[3]).toBe(expectedNormalOutput)
			expect(values[4]).toBe(129)
			expect(values[5]).toBe(reserve)
			expect(values[7]).toBe(expectedTarget)
			expect(values[7]).toBe(values[0] + values[1] + values[2])
			expect(values[8]).toBe(values[5] + values[6])
			expect(values[9]).toBe(values[7] + values[8])
			expect(values[10]).toBe(values[9] - reserve)
			expect(values[11]).toBe(contextWindow)
			expect(values[0] + values[1] + values[2] + values[3] + values[4] + values[5] + values[6]).toBe(contextWindow)
			view.unmount()
		}
	})
	it("keeps fixed Native and editable margin for native engines in the standalone Token counting collapsible", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByTestId("token-counting-section")).toBeInTheDocument()
		expect(
			screen.getByText("Counts the profile's input tokens before input is sent, for context checks and compaction."),
		).toBeInTheDocument()
		expect(screen.getByLabelText("Token counting mode")).toHaveValue("Native")
		expect(screen.getByLabelText("Token counting mode")).toBeDisabled()
		expect(screen.queryByRole("combobox", { name: "Token counting mode" })).not.toBeInTheDocument()
		expect(screen.queryByTestId("token-counting-probe-button")).not.toBeInTheDocument()
		expect(probeLocalInferenceTokenCounting).not.toHaveBeenCalled()
		const margin = screen.getByLabelText("Counting margin")
		expect(margin).toHaveValue(128)
		expect(margin).toHaveStyle({ fontStyle: "italic" })
		fireEvent.change(margin, { target: { value: "0" } })
		fireEvent.blur(margin)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0]).compaction.bufferTokens).toBe(0)
	})
	it("offers Fixed estimate and plugin controls with an Auto-detect button for non-native engines", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const saved = ProviderConfigResponse.create({
			...config("A"),
			providerId: "openai-compatible",
		})
		render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const mode = screen.getByRole("combobox", { name: "Token counting mode" })
		expect(mode).toHaveValue("estimate")
		expect(screen.queryByRole("option", { name: "Auto" })).not.toBeInTheDocument()
		expect(screen.getByRole("button", { name: "Auto-detect" })).toBeEnabled()
		expect(
			screen.getByText("Counts the profile's input tokens before input is sent, for context checks and compaction."),
		).toBeInTheDocument()
		expect(screen.queryByText(/Native counting is automatic/)).not.toBeInTheDocument()
		expect(screen.getByLabelText("Characters per token (fixed estimate)")).toHaveValue(3)
		expect(screen.queryByLabelText("Counting plugin")).not.toBeInTheDocument()
		// The estimate-mode default margin scales with the context: 10% of 150k.
		expect(screen.getByLabelText("Counting margin")).toHaveValue(15000)
		await waitFor(() => expect(getTokenCounterPlugins).toHaveBeenCalled())
		await act(async () => {})
		fireEvent.change(mode, { target: { value: "estimate" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0]).tokenCountMode).toBe("estimate")
		expect(screen.getByLabelText("Characters per token (fixed estimate)")).toHaveValue(3)
		expect(screen.queryByLabelText("Counting plugin")).not.toBeInTheDocument()
		await waitFor(() => expect(mode).toBeEnabled())
		fireEvent.change(mode, { target: { value: "plugin" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(parse(write.mock.calls[1][0])).toMatchObject({
			tokenCountMode: "plugin",
			tokenCounterPlugin: "deepseek-v41",
		})
		expect(await screen.findByRole("combobox", { name: "Counting plugin" })).toHaveValue("deepseek-v41")
		expect(screen.queryByLabelText("Characters per token (fixed estimate)")).not.toBeInTheDocument()
		expect(probeLocalInferenceTokenCounting).not.toHaveBeenCalled()
	})
	it("activates a saved slot only after acknowledgement and tags subsequent edits with its identity", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const view = render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		expect(screen.getByRole("button", { name: "Default" })).toHaveAttribute("aria-pressed", "true")
		fireEvent.click(screen.getByRole("button", { name: "Profile 1" }))
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(write.mock.calls[0][0]).toEqual({
			localInferenceModelId: "A",
			localInferenceScope: "fixture-scope",
			localInferenceProfile: "p1",
		})
		expect(screen.getByRole("button", { name: "Profile 1" })).toHaveAttribute("aria-pressed", "false")
		const saved = ProviderConfigResponse.create({ ...config(), localInferenceProfile: "p1" })
		view.rerender(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
		expect(screen.getByRole("button", { name: "Profile 1" })).toHaveAttribute("aria-pressed", "true")
		const output = screen.getByLabelText("Maximum output tokens")
		fireEvent.change(output, { target: { value: "16000" } })
		fireEvent.blur(output)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(write.mock.calls[1][0]).toMatchObject({ localInferenceProfile: "p1" })
		expect(parse(write.mock.calls[1][0]).maxOutputTokens).toBe(16000)
	})
	it("keeps Default active when saving a new profile fails", async () => {
		const write = vi.fn(async () => {
			throw new Error("Profile save failed")
		})
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("button", { name: "Profile 1" }))
		expect(await screen.findByRole("alert")).toHaveTextContent("Profile save failed")
		expect(screen.getByRole("button", { name: "Default" })).toHaveAttribute("aria-pressed", "true")
	})
	it("moves the thinking budget to the top level and wires off to disabled zero", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		const details = screen.getByText("Advanced settings").closest("details")!
		const budget = screen.getByLabelText("Thinking token budget")
		expect(details.contains(budget)).toBe(false)
		expect(budget).toHaveValue(5200)
		const sendBudget = screen.getByLabelText("Thinking")
		expect(sendBudget).toHaveValue("on")
		fireEvent.change(sendBudget, { target: { value: "off" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0])).toMatchObject({ thinking: false, thinkingBudgetTokens: 0 })
		await waitFor(() => expect(budget).toBeDisabled())
		expect(budget).toHaveValue(0)
		expect(screen.getByText(/the budget is 0/)).toBeInTheDocument()
		await waitFor(() => expect(sendBudget).toBeEnabled())
		fireEvent.change(sendBudget, { target: { value: "on" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(parse(write.mock.calls[1][0]).thinking).toBe(true)
		expect(parse(write.mock.calls[1][0]).thinkingBudgetTokens).toBeUndefined()
		await waitFor(() => expect(budget).toBeEnabled())
		expect(budget).toHaveValue(5200)
	})
	it("saves an in-focus edit to the current slot before activating another", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		fireEvent.change(screen.getByLabelText("Temperature"), { target: { value: "0.8" } })
		fireEvent.click(screen.getByRole("button", { name: "Profile 1" }))
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		expect(parse(write.mock.calls[0][0]).temperature).toBe(0.8)
		expect(write.mock.calls[0][0]).toMatchObject({ localInferenceProfile: "default" })
		expect(write.mock.calls[1][0]).toMatchObject({ localInferenceProfile: "p1" })
		expect((write.mock.calls[1][0] as Record<string, unknown>).localInferenceJson).toBeUndefined()
	})
})

it("explains counting discrepancies and shows the larger default without preflight support", () => {
	render(
		<LocalInferenceSettingsForm
			config={{ ...config("A", { ...defaults, inputTokenCounting: false }), providerId: "openai-compatible" }}
			selectedModelId="A"
			write={vi.fn()}
		/>,
	)
	fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
	// The estimate-mode default margin scales with the context: 10% of 150k.
	expect(screen.getByLabelText("Counting margin")).toHaveValue(15000)
	expect(screen.getByText("Tokens reserved in case the server counts more input than the local estimate")).toBeInTheDocument()
	expect(screen.queryByText("Counting margin (tokens)")).not.toBeInTheDocument()
})

describe("provider-specific local controls", () => {
	it.each([
		"ollama",
		"lmstudio",
		"openai",
	])("shows estimated counting in the Token counting collapsible for %s", (providerId) => {
		render(<LocalInferenceSettingsForm config={{ ...config(), providerId }} selectedModelId="A" write={vi.fn()} />)
		// The section is a standalone collapsible now: mounted but collapsed.
		expect(screen.getByTestId("token-counting-details")).not.toHaveAttribute("open")
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		// The estimate-mode default margin scales with the context: 10% of 150k.
		expect(screen.getByLabelText("Counting margin")).toHaveValue(15000)
		if (providerId === "ollama") {
			fireEvent.click(screen.getByRole("tab", { name: "Model profile" }))
			expect(screen.queryByLabelText("Thinking token budget")).not.toBeInTheDocument()
		} else if (providerId === "openai") {
			fireEvent.click(screen.getByRole("tab", { name: "Model profile" }))
			expect(screen.getByLabelText("Thinking request format")).toBeEnabled()
		} else {
			fireEvent.click(screen.getByRole("tab", { name: "Model profile" }))
			expect(screen.queryByLabelText("Thinking request format")).not.toBeInTheDocument()
			expect(screen.getByText("Engine wire format")).toBeInTheDocument()
		}
	})
	it("offers a selectable counting mode for Anthropic Compatible endpoints", () => {
		render(
			<LocalInferenceSettingsForm
				config={{ ...config(), providerId: "anthropic-compatible" }}
				selectedModelId="A"
				write={vi.fn()}
			/>,
		)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const mode = screen.getByRole("combobox", { name: "Token counting mode" })
		expect(mode).toHaveValue("native")
		expect([...mode.querySelectorAll("option")].map((option) => option.value)).toEqual(["native", "estimate", "plugin"])
		expect(screen.getByRole("button", { name: "Auto-detect" })).toBeEnabled()
		expect(screen.getByLabelText("Counting margin")).toHaveValue(128)
		fireEvent.change(mode, { target: { value: "estimate" } })
		expect(screen.getByLabelText("Characters per token (fixed estimate)")).toBeInTheDocument()
		// Switching to Fixed estimate widens the default margin to 10% of context.
		expect(screen.getByLabelText("Counting margin")).toHaveValue(15000)
	})
	it("offers ninfer history preservation and fixed native counting", () => {
		render(<LocalInferenceSettingsForm config={{ ...config(), providerId: "ninfer" }} selectedModelId="A" write={vi.fn()} />)
		expect(screen.getByLabelText("Preserve thinking history")).toBeEnabled()
		expect(screen.getByLabelText("Repeat penalty")).toBeInTheDocument()
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByLabelText("Token counting mode")).toHaveValue("Native")
		expect(screen.getByLabelText("Counting margin")).toHaveValue(128)
	})
	it("hides remaining engine-defined settings and offers sampling penalties for QEngine, vLLM, oMLX and Anthropic Compatible", () => {
		const stored = { ...defaults, reasoningFormat: "reasoning-max-tokens", thinkingBudgetField: "thinking_budget" }
		const { unmount } = render(
			<LocalInferenceSettingsForm
				config={{ ...config("A", stored), providerId: "qengine" }}
				selectedModelId="A"
				write={vi.fn()}
			/>,
		)
		expect(screen.queryByLabelText("Thinking request format")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Thinking budget field")).not.toBeInTheDocument()
		expect(screen.getByLabelText("Repeat penalty")).toBeInTheDocument()
		expect(screen.queryByLabelText("Preserve thinking history")).not.toBeInTheDocument()
		expect(screen.getByLabelText("Min P")).toBeInTheDocument()
		unmount()
		const { unmount: unmountVllm } = render(
			<LocalInferenceSettingsForm config={config("A", stored)} selectedModelId="A" write={vi.fn()} />,
		)
		expect(screen.queryByLabelText("Thinking request format")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Thinking budget field")).not.toBeInTheDocument()
		unmountVllm()
		const { unmount: unmountOmlx } = render(
			<LocalInferenceSettingsForm
				config={{ ...config("A", stored), providerId: "omlx" }}
				selectedModelId="A"
				write={vi.fn()}
			/>,
		)
		expect(screen.getByLabelText("Temperature")).toBeEnabled()
		expect(screen.getByLabelText("Min P")).toBeInTheDocument()
		expect(screen.getByLabelText("Presence penalty")).toBeInTheDocument()
		expect(screen.getByLabelText("Repeat penalty")).toBeInTheDocument()
		unmountOmlx()
		render(
			<LocalInferenceSettingsForm
				config={{ ...config("A", stored), providerId: "anthropic-compatible" }}
				selectedModelId="A"
				write={vi.fn()}
			/>,
		)
		expect(screen.getByLabelText("Thinking request format")).toBeEnabled()
		expect(screen.queryByLabelText("Thinking budget field")).not.toBeInTheDocument()
		expect(screen.getByLabelText("Min P")).toBeInTheDocument()
	})
	it("shows generic counting controls for non-native engines without a hidden server counter", () => {
		render(
			<LocalInferenceSettingsForm
				config={{ ...config(), providerId: "openai-compatible" }}
				selectedModelId="A"
				write={vi.fn()}
			/>,
		)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByRole("combobox", { name: "Token counting mode" })).toHaveValue("estimate")
		expect(screen.queryByLabelText("Preserve thinking history")).not.toBeInTheDocument()
	})
	it("renders the styled retry prompt row with switch, pencil edit and trash delete", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		expect(screen.queryByTestId("compaction-retry-prompt-section")).not.toBeInTheDocument()
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(await screen.findByTestId("compaction-retry-prompt-section")).toBeInTheDocument()
		expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
		const toggle = await screen.findByRole("switch", { name: "Custom prompt" })
		expect(toggle).toHaveAttribute("aria-checked", "false")
		expect(screen.getByRole("button", { name: "Delete custom prompt" })).toBeDisabled()
		fireEvent.click(toggle)
		await waitFor(() => expect(setCompactionRetryPromptEnabled).toHaveBeenCalled())
		await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"))
		const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
		fireEvent.click(screen.getByRole("button", { name: "Delete custom prompt" }))
		await waitFor(() => expect(deleteCompactionRetryPrompt).toHaveBeenCalled())
		expect(confirm).toHaveBeenCalledWith("Delete custom compaction retry prompt?")
		await waitFor(() =>
			expect(screen.getByTestId("compaction-retry-prompt-status")).toHaveTextContent("built-in prompt is in use"),
		)
		expect(screen.getByRole("button", { name: "Delete custom prompt" })).toBeDisabled()
		confirm.mockRestore()
		fireEvent.click(screen.getByRole("button", { name: "Edit custom prompt" }))
		await waitFor(() => expect(editCompactionRetryPrompt).toHaveBeenCalled())
		expect(screen.queryByText(/File:/)).not.toBeInTheDocument()
		expect(screen.queryByText(/\/tmp\/data\/prompts/)).not.toBeInTheDocument()
		expect(screen.getByText("Custom prompt")).toBeInTheDocument()
		expect(screen.getByText("Compaction retry prompt")).toBeInTheDocument()
	})
})

it("retains edits across tab switches on the active profile", async () => {
	const write = vi.fn(async (_patch: unknown) => undefined)
	const saved = config("A", { ...defaults, temperature: 0.2 })
	render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
	const output = screen.getByLabelText("Maximum output tokens")
	fireEvent.change(output, { target: { value: "12000" } })
	fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
	const chunk = screen.getByLabelText("Raw History Compaction Chunk Size")
	fireEvent.change(chunk, { target: { value: "17000" } })
	fireEvent.click(screen.getByRole("tab", { name: "Model profile" }))
	expect(screen.getByLabelText("Maximum output tokens")).toHaveValue(12000)
	expect(write).not.toHaveBeenCalled()
	fireEvent.blur(screen.getByLabelText("Maximum output tokens"))
	await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
	const savedPatch = parse(write.mock.calls[0][0])
	expect(savedPatch.maxOutputTokens).toBe(12000)
	expect(savedPatch.compaction.chunkSizeTokens).toBe(17000)
	expect(savedPatch.temperature).toBe(0.2)
	expect(write.mock.calls[0][0]).toMatchObject({ localInferenceProfile: "default" })
	fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
	expect(screen.getByLabelText("Raw History Compaction Chunk Size")).toHaveValue(17000)
	fireEvent.click(screen.getByRole("tab", { name: "Model profile" }))
	expect(screen.getByRole("tab", { name: "Model profile" })).toHaveAttribute("aria-selected", "true")
})

it("supports arrow-key tab navigation without changing the active profile", () => {
	const write = vi.fn()
	render(
		<LocalInferenceSettingsForm
			config={ProviderConfigResponse.create({ ...config(), localInferenceProfile: "p1" })}
			selectedModelId="A"
			write={write}
		/>,
	)
	const profileTab = screen.getByRole("tab", { name: "Model profile" })
	const compactionTab = screen.getByRole("tab", { name: "Compaction" })
	profileTab.focus()
	fireEvent.keyDown(profileTab, { key: "ArrowRight" })
	expect(compactionTab).toHaveAttribute("aria-selected", "true")
	expect(compactionTab).toHaveFocus()
	fireEvent.keyDown(compactionTab, { key: "ArrowLeft" })
	expect(profileTab).toHaveAttribute("aria-selected", "true")
	expect(screen.getByRole("button", { name: "Profile 1" })).toHaveAttribute("aria-pressed", "true")
	expect(write).not.toHaveBeenCalled()
})

it("shows the engine wire format block and thinking switch without the removed transport heading", () => {
	render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={vi.fn()} />)
	expect(screen.queryByRole("heading", { name: /reasoning transport/i })).not.toBeInTheDocument()
	expect(screen.getByText("Engine wire format")).toBeInTheDocument()
	expect(screen.getByText("thinking_token_budget")).toBeInTheDocument()
	expect(screen.getByText('thinking_token_budget: 0, chat_template_kwargs: { "enable_thinking": false }')).toBeInTheDocument()
	expect(screen.getByLabelText("Thinking")).toHaveValue("on")
})

it("selects a wire-supported thinking-off format for OpenAI-compatible compaction", async () => {
	const write = vi.fn(async (_patch: unknown) => undefined)
	const saved = ProviderConfigResponse.create({
		...config("A"),
		providerId: "openai-compatible",
	})
	render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
	fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
	expect(screen.queryByText(/Thinking-off forcing parameters \(read-only\)/)).not.toBeInTheDocument()
	const format = screen.getByLabelText("Thinking off format")
	expect([...format.querySelectorAll("option")].map((option) => option.value)).toEqual([
		"",
		"chat-template",
		"thinking",
		"reasoning-effort",
		"reasoning-max-tokens",
		"none",
	])
	// Dropdown labels must read exactly like the wire arguments compaction sends.
	expect([...format.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
		'Default (chat_template_kwargs: { "enable_thinking": false })',
		'chat_template_kwargs: { "enable_thinking": false }',
		'thinking: { "type": "disabled" }',
		'reasoning_effort: "none"',
		'reasoning: { "enabled": false }',
		"None",
	])
	expect(format).toHaveValue("")
	fireEvent.change(format, { target: { value: "reasoning-effort" } })
	await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
	expect(parse(write.mock.calls[0][0]).compaction.thinkingOffFormat).toBe("reasoning-effort")
	expect(screen.getByText(/reasoning_effort: "none"/)).toBeInTheDocument()
	await waitFor(() => expect(format).toBeEnabled())
	fireEvent.change(format, { target: { value: "none" } })
	await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
	expect(parse(write.mock.calls[1][0]).compaction.thinkingOffFormat).toBe("none")
	expect(screen.getByText(/endpoint default may allow reasoning/)).toBeInTheDocument()
})

it("selects a Messages thinking-off format for Anthropic-compatible compaction", async () => {
	const write = vi.fn(async (_patch: unknown) => undefined)
	const saved = ProviderConfigResponse.create({
		...config("A"),
		providerId: "anthropic-compatible",
	})
	render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
	fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
	const format = screen.getByLabelText("Thinking off format")
	expect([...format.querySelectorAll("option")].map((option) => option.value)).toEqual([
		"",
		"thinking",
		"reasoning-effort",
		"none",
	])
	// Dropdown labels must read exactly like the wire arguments compaction sends.
	expect([...format.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
		'Default (thinking: { "type": "disabled" })',
		'thinking: { "type": "disabled" }',
		'output_config: { "effort": "none" }',
		"None",
	])
	fireEvent.change(format, { target: { value: "reasoning-effort" } })
	await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
	expect(parse(write.mock.calls[0][0]).compaction.thinkingOffFormat).toBe("reasoning-effort")
	expect(screen.getByText(/output_config: \{ "effort": "none" \}/)).toBeInTheDocument()
})

it("shows penalties and sampler controls according to each engine capability", () => {
	const { unmount } = render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={vi.fn()} />)
	expect(screen.getByLabelText("Presence penalty")).toBeEnabled()
	expect(screen.getByLabelText("Frequency penalty")).toBeEnabled()
	expect(screen.getByLabelText("Repetition penalty")).toBeEnabled()
	expect(screen.queryByLabelText("Repeat penalty")).not.toBeInTheDocument()
	unmount()
	const { unmount: unmountOllama } = render(
		<LocalInferenceSettingsForm config={{ ...config(), providerId: "ollama" }} selectedModelId="A" write={vi.fn()} />,
	)
	expect(screen.getByLabelText("Presence penalty")).toBeEnabled()
	expect(screen.getByLabelText("Frequency penalty")).toBeEnabled()
	expect(screen.getByLabelText("Repeat penalty")).toBeEnabled()
	expect(screen.queryByLabelText("Repetition penalty")).not.toBeInTheDocument()
	unmountOllama()
	render(<LocalInferenceSettingsForm config={{ ...config(), providerId: "ninfer" }} selectedModelId="A" write={vi.fn()} />)
	expect(screen.getByLabelText("Temperature")).toBeEnabled()
	expect(screen.getByLabelText("Presence penalty")).toBeEnabled()
	expect(screen.getByLabelText("Frequency penalty")).toBeEnabled()
	expect(screen.getByLabelText("Repeat penalty")).toBeEnabled()
})
describe("compaction sampling overrides", () => {
	it("saves compaction sampling independently of the profile values", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(
			<LocalInferenceSettingsForm
				config={config("A", { ...defaults, temperature: 0.2, topP: 0.9 })}
				selectedModelId="A"
				write={write}
			/>,
		)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const section = screen.getByTestId("compaction-sampling-section")
		// Unset overrides display the profile's effective values.
		expect(within(section).getByLabelText("Temperature")).toHaveValue(0.2)
		const temperature = within(section).getByLabelText("Temperature")
		fireEvent.change(temperature, { target: { value: "0.7" } })
		fireEvent.blur(temperature)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		const written = parse(write.mock.calls[0][0])
		expect(written.compaction.samplingTemperature).toBe(0.7)
		expect(written.temperature).toBe(0.2)
		expect(written.userOverrides).toContain("compaction.samplingTemperature")
	})

	it("restores the profile value when the override is cleared", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(
			<LocalInferenceSettingsForm
				config={config("A", {
					...defaults,
					temperature: 0.2,
					compaction: { samplingTemperature: 0.7 },
				})}
				selectedModelId="A"
				write={write}
			/>,
		)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const section = screen.getByTestId("compaction-sampling-section")
		expect(within(section).getByLabelText("Temperature")).toHaveValue(0.7)
		const temperature = within(section).getByLabelText("Temperature")
		fireEvent.change(temperature, { target: { value: "" } })
		fireEvent.blur(temperature)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		const written = parse(write.mock.calls[0][0])
		expect(written.disabledOverrides).toContain("compaction.samplingTemperature")
		// The resolved view falls back to the profile's value.
		expect(within(section).getByLabelText("Temperature")).toHaveValue(0.2)
	})
})
