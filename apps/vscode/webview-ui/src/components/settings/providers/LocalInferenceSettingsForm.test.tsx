import { ProviderConfigResponse } from "@shared/proto/cline/models"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { LocalInferenceSettingsForm } from "./LocalInferenceSettingsForm"

const acknowledgeLocalInferenceP2Migration = vi.fn(async () => undefined)
vi.mock("@/services/grpc-client", () => ({
	StateServiceClient: {
		acknowledgeLocalInferenceP2Migration: (...args: unknown[]) =>
			(acknowledgeLocalInferenceP2Migration as (...args: unknown[]) => unknown)(...args),
	},
}))

const defaults = {
	contextWindow: 150000,
	maxOutputTokens: 8000,
	serverDefaults: { contextWindow: 150000, maxOutputTokens: 8000 },
	userOverrides: [],
}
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
	it("shows QEngine native counting and hides unsupported repeat penalty", () => {
		const qengine = { ...config("A", { ...defaults, inputTokenCounting: true }), providerId: "qengine" }
		render(<LocalInferenceSettingsForm config={qengine} selectedModelId="A" write={vi.fn()} />)
		expect(screen.getByText(/native preflight; counting errors stop the request/)).toBeInTheDocument()
		expect(screen.queryByLabelText("Repeat penalty")).not.toBeInTheDocument()
		expect(screen.getByLabelText("Reasoning effort")).toBeEnabled()
	})
	it("shows editable execution defaults without the removed compaction breakdown", () => {
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={vi.fn()} />)
		expect(screen.getByRole("tab", { name: "Model profile" })).toHaveAttribute("aria-selected", "true")
		expect(screen.getByRole("tab", { name: "Compaction" })).toHaveAttribute("aria-selected", "false")
		expect(screen.queryByRole("button", { name: "Compaction settings" })).not.toBeInTheDocument()
		expect(screen.queryByText(/Use Compaction settings/)).not.toBeInTheDocument()
		expect(screen.getByLabelText("Maximum context size (tokens)")).toBeEnabled()
		expect(screen.getByLabelText("Normal output tokens (including thinking)")).toHaveValue(8000)
		expect(screen.queryByLabelText("Compaction: Target Tokens")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Compaction: Summarized History Budget")).not.toBeInTheDocument()
		expect(screen.queryByRole("region", { name: "Context budget breakdown" })).not.toBeInTheDocument()
		expect(screen.queryByText("Compaction target subtotal")).not.toBeInTheDocument()
		expect(screen.queryByText("Hard compaction cap")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Compaction chunk size (tokens)")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Notes to merge (2-8)")).not.toBeInTheDocument()
		expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
		expect(screen.getByLabelText("Tool calling")).toBeEnabled()
		expect(screen.getByText("Advanced settings").closest("details")).not.toHaveAttribute("open")
		const budget = screen.getByLabelText("Thinking token budget")
		expect(budget).toBeEnabled()
		expect(budget).toHaveValue(5200)
		expect(screen.getByText("Advanced settings").closest("details")?.contains(budget)).toBe(false)
		const context = screen.getByLabelText("Maximum context size (tokens)")
		const output = screen.getByLabelText("Normal output tokens (including thinking)")
		expect(context.compareDocumentPosition(output) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
		expect(output.compareDocumentPosition(budget) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
		const advancedHeadings = [...screen.getByText("Advanced settings").closest("details")!.querySelectorAll("h4")].map(
			(heading) => heading.textContent,
		)
		expect(advancedHeadings).toEqual([
			"Thinking controls",
			"Provider-specific reasoning transport",
			"Sampling & penalties",
			"Model capabilities",
		])
		expect(screen.queryByText("Thinking for normal conversation")).not.toBeInTheDocument()
	})
	it("does not save unchanged fields when moving focus", () => {
		const write = vi.fn()
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		fireEvent.blur(screen.getByLabelText("Maximum context size (tokens)"))
		fireEvent.blur(screen.getByLabelText("Normal output tokens (including thinking)"))
		fireEvent.blur(screen.getByLabelText("Reasoning effort"))
		expect(write).not.toHaveBeenCalled()
		expect(screen.getByLabelText("Maximum context size (tokens)")).toBeEnabled()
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
		const output = screen.getByLabelText("Normal output tokens (including thinking)")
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
		const output = screen.getByLabelText("Normal output tokens (including thinking)")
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
		const context = screen.getByLabelText("Maximum context size (tokens)")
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
		const configA = ProviderConfigResponse.create({
			...config("A"),
			localInferenceCompactionJson: JSON.stringify(compaction(150000)),
		})
		const configB = ProviderConfigResponse.create({
			...config("B"),
			localInferenceCompactionJson: JSON.stringify(compaction(200000)),
		})
		const view = render(<LocalInferenceSettingsForm config={configA} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByLabelText("Compaction chunk size (tokens)")).toHaveValue(15000)
		expect(screen.getByLabelText("Compaction summary output tokens (read-only)")).toHaveValue(11250)
		view.rerender(<LocalInferenceSettingsForm config={configB} selectedModelId="B" write={write} />)
		expect(screen.getByLabelText("Compaction chunk size (tokens)")).toHaveValue(20000)
		expect(screen.getByLabelText("Compaction summary output tokens (read-only)")).toHaveValue(15000)
		view.rerender(<LocalInferenceSettingsForm config={configA} selectedModelId="A" write={write} />)
		expect(screen.getByLabelText("Compaction summary output tokens (read-only)")).toHaveValue(11250)
		const chunk = screen.getByLabelText("Compaction chunk size (tokens)")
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
		expect(screen.getByLabelText("Normal output tokens (including thinking)")).toBeDisabled()
		view.rerender(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		const output = screen.getByLabelText("Normal output tokens (including thinking)")
		fireEvent.change(output, { target: { value: "16000" } })
		fireEvent.blur(output)
		expect(await screen.findByRole("alert")).toHaveTextContent("Selected model changed")
	})
	it("edits and resets counting margin without a checkbox, including an explicit zero", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		render(<LocalInferenceSettingsForm config={config()} selectedModelId="A" write={write} />)
		const margin = screen.getByLabelText("Counting margin (tokens)")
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
	it("keeps Compaction out of execution profiles, locks its reasoning and preserves editable sampling", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const compaction = {
			...defaults,
			temperature: 0.2,
			thinking: true,
			thinkingBudgetTokens: 2000,
			reasoningEffort: "high",
		}
		const saved = ProviderConfigResponse.create({
			...config("A"),
			localInferenceProfile: "p2",
			localInferenceCompactionJson: JSON.stringify(compaction),
		})
		render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
		expect(screen.queryByRole("button", { name: /Compaction \(Non-Thinking\)/ })).not.toBeInTheDocument()
		expect(screen.getByRole("button", { name: "Default" })).toHaveAttribute("aria-pressed", "true")
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		expect(screen.getByRole("tab", { name: "Compaction" })).toHaveAttribute("aria-selected", "true")
		expect(screen.queryByRole("button", { name: "Default" })).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Normal output tokens (including thinking)")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Maximum context size (tokens)")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Thinking token budget")).not.toBeInTheDocument()
		const summaryOutput = screen.getByLabelText("Compaction summary output tokens (read-only)")
		expect(summaryOutput).toBeDisabled()
		expect(summaryOutput).toHaveAttribute("readonly")
		expect(summaryOutput).toHaveValue(11250)
		expect(screen.getByLabelText("Compaction chunk size (tokens)")).toBeEnabled()
		expect(screen.getByLabelText("Compaction chunk size (tokens)")).toHaveValue(15000)
		expect(screen.getByLabelText("Notes to merge (2-8)")).toBeEnabled()
		expect(screen.getByLabelText("Notes to merge (2-8)")).toHaveValue(3)
		expect(screen.queryByRole("region", { name: "Context budget breakdown" })).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Compaction: Target Tokens")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Compaction: Summarized History Budget")).not.toBeInTheDocument()
		expect(screen.getByText("thinking_token_budget: 0, enable_thinking: false")).toBeInTheDocument()
		expect(screen.getByText(/never lets thinking consume the summary/)).toBeInTheDocument()
		expect(screen.getByLabelText("Temperature")).toBeEnabled()
		expect(screen.queryByLabelText("Thinking")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Reasoning effort")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Tool calling")).not.toBeInTheDocument()
		fireEvent.change(screen.getByLabelText("Temperature"), { target: { value: "0.37" } })
		fireEvent.blur(screen.getByLabelText("Temperature"))
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0])).toMatchObject({
			temperature: 0.37,
			profileId: "p2",
			thinking: false,
			reasoningEffort: "none",
			thinkingBudgetTokens: 0,
		})
	})
	it("edits compaction chunk size and notes to merge without storing defaults", async () => {
		const write = vi.fn(async (_patch: unknown) => undefined)
		const saved = ProviderConfigResponse.create({
			...config("A"),
			localInferenceCompactionJson: JSON.stringify(defaults),
		})
		render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
		fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
		const chunk = screen.getByLabelText("Compaction chunk size (tokens)")
		fireEvent.change(chunk, { target: { value: "18000" } })
		fireEvent.blur(chunk)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		const first = parse(write.mock.calls[0][0])
		expect(first.compaction).toMatchObject({ chunkSizeTokens: 18000 })
		expect(first.compaction.notesToMerge).toBeUndefined()
		const notes = screen.getByLabelText("Notes to merge (2-8)")
		fireEvent.change(notes, { target: { value: "4" } })
		fireEvent.blur(notes)
		await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
		const second = parse(write.mock.calls[1][0])
		expect(second.compaction).toMatchObject({ chunkSizeTokens: 18000, notesToMerge: 4 })
		expect(second.profileId).toBe("p2")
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
		const output = screen.getByLabelText("Normal output tokens (including thinking)")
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
		fireEvent.change(screen.getByLabelText("Thinking"), { target: { value: "false" } })
		await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
		expect(parse(write.mock.calls[0][0])).toMatchObject({ thinking: false, thinkingBudgetTokens: 0 })
		await waitFor(() => expect(budget).toBeDisabled())
		expect(budget).toHaveValue(0)
		expect(screen.getByText(/the budget is 0/)).toBeInTheDocument()
		fireEvent.change(screen.getByLabelText("Thinking"), { target: { value: "true" } })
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
			config={config("A", { ...defaults, inputTokenCounting: false })}
			selectedModelId="A"
			write={vi.fn()}
		/>,
	)
	expect(screen.getByLabelText("Counting margin (tokens)")).toHaveValue(2048)
	expect(
		screen.getByText("Tokens reserved in case the server counts more input than the local estimate. Default: 2,048."),
	).toBeInTheDocument()
	expect(screen.queryByText("Counting margin (tokens)")).not.toBeInTheDocument()
})

describe("provider-specific local controls", () => {
	it.each([
		"ollama",
		"lmstudio",
		"litellm",
		"openai",
		"anthropic-compatible",
	])("shows estimated counting for %s", (providerId) => {
		render(<LocalInferenceSettingsForm config={{ ...config(), providerId }} selectedModelId="A" write={vi.fn()} />)
		expect(screen.getByText(/estimated; 2,048 tokens per image/)).toBeInTheDocument()
		if (providerId === "anthropic-compatible") {
			expect(screen.getByLabelText("Counting margin (tokens)")).toHaveValue(2048)
			expect(screen.queryByLabelText("Repeat penalty")).not.toBeInTheDocument()
		} else if (providerId === "ollama") expect(screen.queryByLabelText("Thinking token budget")).not.toBeInTheDocument()
		else expect(screen.getByLabelText("Thinking request format")).toBeEnabled()
	})
	it("offers ninfer history preservation and native counting", () => {
		render(<LocalInferenceSettingsForm config={{ ...config(), providerId: "ninfer" }} selectedModelId="A" write={vi.fn()} />)
		expect(screen.getByLabelText("Preserve thinking history")).toBeEnabled()
		expect(screen.queryByLabelText("Repeat penalty")).not.toBeInTheDocument()
		expect(screen.getByText(/native preflight/)).toBeInTheDocument()
	})
	it("hides every engine-defined setting for QEngine, vLLM, oMLX and Anthropic Compatible", () => {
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
		expect(screen.queryByLabelText("Repeat penalty")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Preserve thinking history")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Min P")).not.toBeInTheDocument()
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
		expect(screen.queryByLabelText("Min P")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Presence penalty")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Repeat penalty")).not.toBeInTheDocument()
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
		expect(screen.queryByLabelText("Min P")).not.toBeInTheDocument()
	})
	it("shows LiteLLM-only counter control and hides it for other engines", () => {
		const { unmount } = render(
			<LocalInferenceSettingsForm config={{ ...config(), providerId: "litellm" }} selectedModelId="A" write={vi.fn()} />,
		)
		expect(screen.getByLabelText("LiteLLM server token counter")).toBeEnabled()
		expect(screen.queryByLabelText("Preserve thinking history")).not.toBeInTheDocument()
		unmount()
		render(
			<LocalInferenceSettingsForm
				config={{ ...config(), providerId: "openai-compatible" }}
				selectedModelId="A"
				write={vi.fn()}
			/>,
		)
		expect(screen.queryByLabelText("LiteLLM server token counter")).not.toBeInTheDocument()
		expect(screen.queryByLabelText("Preserve thinking history")).not.toBeInTheDocument()
	})
})

it("retains per-tab drafts across tab switches and keeps profile edits out of the compaction slot", async () => {
	const write = vi.fn(async (_patch: unknown) => undefined)
	const saved = ProviderConfigResponse.create({
		...config("A"),
		localInferenceCompactionJson: JSON.stringify({ ...defaults, temperature: 0.2 }),
	})
	render(<LocalInferenceSettingsForm config={saved} selectedModelId="A" write={write} />)
	const output = screen.getByLabelText("Normal output tokens (including thinking)")
	fireEvent.change(output, { target: { value: "12000" } })
	fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
	const temperature = screen.getByLabelText("Temperature")
	fireEvent.change(temperature, { target: { value: "0.4" } })
	fireEvent.click(screen.getByRole("tab", { name: "Model profile" }))
	expect(screen.getByLabelText("Normal output tokens (including thinking)")).toHaveValue(12000)
	expect(write).not.toHaveBeenCalled()
	fireEvent.blur(screen.getByLabelText("Normal output tokens (including thinking)"))
	await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
	expect(parse(write.mock.calls[0][0]).maxOutputTokens).toBe(12000)
	expect(write.mock.calls[0][0]).toMatchObject({ localInferenceProfile: "default" })
	fireEvent.click(screen.getByRole("tab", { name: "Compaction" }))
	expect(screen.getByLabelText("Temperature")).toHaveValue(0.4)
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
