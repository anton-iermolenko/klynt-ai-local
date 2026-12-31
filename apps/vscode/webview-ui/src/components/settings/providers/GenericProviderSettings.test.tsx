import type { ProviderConfigResponse } from "@shared/proto/klynt/models"
import { ApiFormat, ModelOverrides } from "@shared/proto/klynt/models"
import { toProtobufModelInfo } from "@shared/proto-conversions/models/typeConversion"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ChangeEventHandler, ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"
import { useProviderConfig } from "@/hooks/useProviderConfig"
import { useProviderModels } from "@/hooks/useProviderModels"
import { GenericProviderSettings } from "./GenericProviderSettings"

const providerConfig = (config: Partial<ProviderConfigResponse>): ProviderConfigResponse => config as ProviderConfigResponse

vi.mock("@/hooks/useProviderModels", () => ({
	useProviderModels: vi.fn(),
}))

vi.mock("@/hooks/useProviderConfig", () => ({
	useProviderConfig: vi.fn(),
}))

// The reasoning effort selector reads the extension state for the current
// mode-specific reasoning effort value.
vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({ apiConfiguration: {}, planActSeparateModelsSetting: false }),
}))

// Render the dropdown web components as native elements so value/change
// behavior is observable in jsdom. Other toolkit components stay real.
vi.mock("@vscode/webview-ui-toolkit/react", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@vscode/webview-ui-toolkit/react")>()
	return {
		...actual,
		VSCodeDropdown: ({
			children,
			id,
			onChange,
			value,
			"aria-label": ariaLabel,
		}: {
			children?: ReactNode
			id?: string
			onChange?: ChangeEventHandler<HTMLSelectElement>
			value?: string
			"aria-label"?: string
		}) => (
			<select aria-label={ariaLabel} id={id} onChange={onChange} value={value}>
				{children}
			</select>
		),
		VSCodeOption: ({ children, value }: { children?: ReactNode; value?: string }) => (
			<option value={value}>{children}</option>
		),
	}
})

describe("GenericProviderSettings", () => {
	it.each([false, true])("commits the only advertised native model when showModelOptions is %s", async (showModelOptions) => {
		const modelId = "qwen-27b-max-context"
		const info = { supportsPromptCache: false, contextWindow: 153_600 }
		const write = vi.fn(async () => undefined)
		const commitSelection = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: { [modelId]: info },
			defaultModelId: modelId,
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fixture",
		})
		vi.mocked(useProviderConfig).mockReturnValue({ config: providerConfig({ providerId: "vllm" }), write, commitSelection })
		const form = () => (
			<GenericProviderSettings
				allowsCustomIds
				currentMode="act"
				providerId="vllm"
				providerName="vLLM"
				showModelOptions={showModelOptions}
			/>
		)
		const { rerender } = render(form())
		const picker = screen.getByLabelText("Model")
		expect(picker).toHaveValue("")
		expect(screen.queryByLabelText("Custom model ID")).not.toBeInTheDocument()
		expect(screen.getByLabelText("Maximum context size")).toBeDisabled()

		fireEvent.change(picker, { target: { value: modelId } })
		await waitFor(() => expect(commitSelection).toHaveBeenCalledExactlyOnceWith("act", { providerId: "vllm", modelId }))

		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({
				providerId: "vllm",
				localInferenceModelId: modelId,
				localInferenceJson: JSON.stringify({ serverDefaults: { contextWindow: 153_600 } }),
				actSelection: { providerId: "vllm", modelId, modelInfo: toProtobufModelInfo(info) },
			}),
			write,
			commitSelection,
		})
		rerender(form())
		expect(screen.getByLabelText("Maximum context size")).toBeEnabled()
		expect(screen.getByLabelText("Maximum context size")).toHaveValue(153_600)
		expect(screen.queryByLabelText("Estimated allocation of maximum context")).not.toBeInTheDocument()
		expect(screen.queryByRole("region", { name: "Context budget breakdown" })).not.toBeInTheDocument()
		expect(screen.getByLabelText("Maximum output tokens")).toHaveValue(7680)
	})

	it("refreshes native discovery after saving the key and URL", async () => {
		let finishKeyWrite = () => {}
		const write = vi
			.fn(async () => undefined)
			.mockImplementationOnce(
				() =>
					new Promise<undefined>((resolve) => {
						finishKeyWrite = () => resolve(undefined)
					}),
			)
		const refresh = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: "",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh,
			fingerprint: "fixture",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ providerId: "vllm", baseUrl: "http://localhost:8000/v1" }),
			write,
			commitSelection: vi.fn(),
		})
		render(
			<GenericProviderSettings
				allowsCustomIds
				baseUrlField={{ label: "Server URL", placeholder: "Enter server URL" }}
				currentMode="act"
				providerId="vllm"
				providerName="vLLM"
				showModelOptions={false}
			/>,
		)
		fireEvent.input(screen.getByPlaceholderText("Enter API Key..."), { target: { value: "fixture-key" } })
		await waitFor(() => expect(write).toHaveBeenCalledWith({ apiKey: "fixture-key" }))
		expect(refresh).not.toHaveBeenCalled()
		finishKeyWrite()
		await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))

		const serverUrl = screen.getByLabelText("Text field") as HTMLInputElement
		serverUrl.value = "http://localhost:8001/v1"
		fireEvent.input(serverUrl)
		await waitFor(() => expect(write).toHaveBeenCalledWith({ baseUrl: "http://localhost:8001/v1" }))
		await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2))
	})

	it("shows editable native costs and commits them without losing other model overrides", async () => {
		const commitSelection = vi.fn(async () => undefined)
		const write = vi.fn(async () => undefined)
		const info = { supportsPromptCache: false, contextWindow: 150000, inputPrice: 0.01, outputPrice: 0.2 }
		vi.mocked(useProviderModels).mockReturnValue({
			models: { A: info },
			defaultModelId: "A",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fixture",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({
				providerId: "vllm",
				localInferenceModelId: "A",
				localInferenceProfile: "p1",
				actSelection: {
					providerId: "vllm",
					modelId: "A",
					modelInfo: toProtobufModelInfo(info),
					overrides: ModelOverrides.create({ inputPrice: 0.01, outputPrice: 0.2, contextWindow: 150000 }),
				},
			}),
			write,
			commitSelection,
		})
		render(
			<GenericProviderSettings allowsCustomIds currentMode="act" providerId="vllm" providerName="vLLM" showModelOptions />,
		)
		expect(screen.getByLabelText("Input cost")).toHaveValue(0.01)
		expect(screen.getByLabelText("Input cost")).toHaveStyle({ fontStyle: "normal" })
		fireEvent.change(screen.getByLabelText("Output cost"), { target: { value: "0.3" } })
		fireEvent.blur(screen.getByLabelText("Output cost"))
		await waitFor(() =>
			expect(commitSelection).toHaveBeenCalledWith("act", {
				providerId: "vllm",
				modelId: "A",
				overrides: { contextWindow: 150000, inputPrice: 0.01, outputPrice: 0.3 },
			}),
		)
		expect(write).not.toHaveBeenCalled()
	})

	it("renders catalog-backed provider settings and commits full model selections", async () => {
		const commitSelection = vi.fn(async () => undefined)
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {
				"deepseek-chat": { name: "DeepSeek Chat", supportsPromptCache: true, contextWindow: 128_000 },
				"deepseek-reasoner": {
					name: "DeepSeek Reasoner",
					supportsPromptCache: true,
					contextWindow: 128_000,
					supportsReasoning: true,
				},
			},
			defaultModelId: "deepseek-chat",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: undefined,
			write,
			commitSelection,
		})

		render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={true}
			/>,
		)

		expect(screen.getByLabelText("Model")).toHaveValue("deepseek-chat")
		expect(screen.queryByText("Reasoning Effort")).not.toBeInTheDocument()
		fireEvent.change(screen.getByLabelText("Model"), { target: { value: "deepseek-reasoner" } })

		await waitFor(() => expect(commitSelection).toHaveBeenCalledTimes(1))
		expect(commitSelection).toHaveBeenCalledWith("act", {
			providerId: "deepseek",
			modelId: "deepseek-reasoner",
		})
		expect(useProviderModels).toHaveBeenCalledWith("deepseek")
		expect(useProviderConfig).toHaveBeenCalledWith("deepseek")
	})

	it("renders a reasoning effort selector when the selected model supports reasoning", () => {
		vi.mocked(useProviderModels).mockReturnValue({
			models: {
				"deepseek-reasoner": {
					name: "DeepSeek Reasoner",
					supportsPromptCache: true,
					contextWindow: 128_000,
					supportsReasoning: true,
				},
			},
			defaultModelId: "deepseek-reasoner",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: undefined,
			write: vi.fn(async () => undefined),
			commitSelection: vi.fn(),
		})

		render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={true}
			/>,
		)

		expect(screen.getByText("Reasoning Effort")).toBeInTheDocument()
	})

	it("shows saved API keys as masked and does not clear them on mount", async () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: "",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ apiKeyLength: 12 }),
			write,
			commitSelection: vi.fn(),
		})

		render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		const apiKeyInput = screen.getByDisplayValue("••••••••••••")
		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(write).not.toHaveBeenCalled()

		fireEvent.input(apiKeyInput, { target: { value: "new-secret" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ apiKey: "new-secret" }))
	})

	it("does not clear API keys while provider config is loading", async () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: "",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({ config: undefined, write, commitSelection: vi.fn() })

		render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(write).not.toHaveBeenCalled()
	})

	it("does not save when provider config hydrates a saved API key", async () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: "",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({ config: undefined, write, commitSelection: vi.fn() })

		const { rerender } = render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(write).not.toHaveBeenCalled()

		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ apiKeyLength: 8 }),
			write,
			commitSelection: vi.fn(),
		})
		rerender(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		expect(screen.getByDisplayValue("••••••••")).toBeInTheDocument()
		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(write).not.toHaveBeenCalled()
	})

	it("does not write a mask if config hydrates after a blurred edit", async () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: "",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({ config: undefined, write, commitSelection: vi.fn() })

		const { rerender } = render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		const apiKeyInput = screen.getByPlaceholderText("Enter API Key...")
		fireEvent.input(apiKeyInput, { target: { value: "partial-key" } })
		fireEvent.blur(apiKeyInput)

		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ apiKeyLength: 8 }),
			write,
			commitSelection: vi.fn(),
		})
		rerender(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(write).not.toHaveBeenCalledWith({ apiKey: "••••••••" })
		expect(write).not.toHaveBeenCalled()
	})

	it("still allows users to clear a saved API key", async () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: "",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ apiKeyLength: 8 }),
			write,
			commitSelection: vi.fn(),
		})

		render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		fireEvent.input(screen.getByDisplayValue("••••••••"), { target: { value: "" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ apiKey: "" }))
	})

	it("does not persist mask characters when editing a saved API key", async () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: "",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ apiKeyLength: 7 }),
			write,
			commitSelection: vi.fn(),
		})

		render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		fireEvent.input(screen.getByDisplayValue("•••••••"), { target: { value: "•••••••f" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ apiKey: "f" }), { timeout: 1_000 })
		expect(write).not.toHaveBeenCalledWith({ apiKey: "•••••••f" })
	})

	it("does not replace in-progress API key typing when saved key length rerenders", async () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: "",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ apiKeyLength: 0 }),
			write,
			commitSelection: vi.fn(),
		})

		const { rerender } = render(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		const apiKeyInput = screen.getByPlaceholderText("Enter API Key...")
		fireEvent.focus(apiKeyInput)
		fireEvent.input(apiKeyInput, { target: { value: "max" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ apiKey: "max" }))

		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ apiKeyLength: 3 }),
			write,
			commitSelection: vi.fn(),
		})
		rerender(
			<GenericProviderSettings
				allowsCustomIds={false}
				currentMode="act"
				providerId="deepseek"
				providerName="DeepSeek"
				showModelOptions={false}
			/>,
		)

		expect(apiKeyInput).toHaveValue("max")

		fireEvent.input(apiKeyInput, { target: { value: "maxpaulus" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ apiKey: "maxpaulus" }))
		expect(write).not.toHaveBeenCalledWith({ apiKey: "lus" })
	})

	it("renders the server URL field directly and clears it through provider config", async () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {
				"gemini-3.1-pro-preview": {
					name: "Gemini 3.1 Pro Preview",
					supportsPromptCache: true,
					contextWindow: 1_000_000,
					apiFormat: ApiFormat.GEMINI_CHAT,
				},
			},
			defaultModelId: "gemini-3.1-pro-preview",
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fingerprint",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ baseUrl: "https://custom.example", apiKeyLength: 0 }),
			write,
			commitSelection: vi.fn(),
		})

		render(
			<GenericProviderSettings
				allowsCustomIds={false}
				baseUrlField={{
					label: "Use custom base URL",
					placeholder: "Default: https://generativelanguage.googleapis.com",
				}}
				currentMode="act"
				providerId="gemini"
				providerName="Gemini"
				showModelOptions={false}
			/>,
		)

		expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
		const baseUrlInput = screen.getByPlaceholderText("Default: https://generativelanguage.googleapis.com")
		fireEvent.input(baseUrlInput, { target: { value: "https://new.example" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ baseUrl: "https://new.example" }))

		fireEvent.input(baseUrlInput, { target: { value: "" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ baseUrl: "" }))
	})

	it("renders Anthropic Compatible server URL, API key, model selection and model context settings", () => {
		const modelId = "claude-local"
		const info = { supportsPromptCache: false, contextWindow: 150000 }
		const write = vi.fn(async () => undefined)
		const commitSelection = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: { [modelId]: info },
			defaultModelId: modelId,
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fixture",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({
				providerId: "anthropic-compatible",
				localInferenceModelId: modelId,
				localInferenceScope: "scope",
				localInferenceJson: JSON.stringify({
					contextWindow: 150000,
					maxOutputTokens: 8000,
					serverDefaults: { contextWindow: 150000, maxOutputTokens: 8000 },
				}),
				actSelection: { providerId: "anthropic-compatible", modelId, modelInfo: toProtobufModelInfo(info) },
			}),
			write,
			commitSelection,
		})
		render(
			<GenericProviderSettings
				allowsCustomIds
				baseUrlField={{
					defaultValue: "http://localhost:8080/v1",
					label: "Server URL",
					placeholder: "http://localhost:8080/v1",
				}}
				currentMode="act"
				providerId="anthropic-compatible"
				providerName="Anthropic Compatible"
				showModelOptions
			/>,
		)
		expect(screen.getByText("Server URL")).toBeInTheDocument()
		expect(screen.getByPlaceholderText("http://localhost:8080/v1")).toHaveValue("http://localhost:8080/v1")
		expect(screen.getByPlaceholderText("Enter API Key...")).toBeInTheDocument()
		expect(screen.getByLabelText("Model")).toHaveValue(modelId)
		expect(screen.getByRole("tab", { name: "Model profile" })).toHaveAttribute("aria-selected", "true")
		expect(screen.getByLabelText("Maximum context size")).toBeEnabled()
		expect(screen.getByLabelText("Maximum output tokens")).toHaveValue(8000)
	})
	it("toggles provider-level forced prompt caching for Anthropic Compatible", async () => {
		const modelId = "claude-local"
		const info = { supportsPromptCache: false, contextWindow: 150000 }
		const write = vi.fn(async () => undefined)
		const commitSelection = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: { [modelId]: info },
			defaultModelId: modelId,
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fixture",
		})
		const mockConfig = (promptCache?: boolean) =>
			vi.mocked(useProviderConfig).mockReturnValue({
				config: providerConfig({
					providerId: "anthropic-compatible",
					localInferenceModelId: modelId,
					localInferenceScope: "scope",
					localInferenceJson: JSON.stringify({
						contextWindow: 150000,
						maxOutputTokens: 8000,
						serverDefaults: { contextWindow: 150000, maxOutputTokens: 8000 },
					}),
					promptCache,
					actSelection: { providerId: "anthropic-compatible", modelId, modelInfo: toProtobufModelInfo(info) },
				}),
				write,
				commitSelection,
			})
		const form = () => (
			<GenericProviderSettings
				allowsCustomIds
				baseUrlField={{
					defaultValue: "http://localhost:8080/v1",
					label: "Server URL",
					placeholder: "http://localhost:8080/v1",
				}}
				currentMode="act"
				providerId="anthropic-compatible"
				providerName="Anthropic Compatible"
				showModelOptions
				supportsPromptCache
			/>
		)
		// An absent stored value renders the switch disabled: forcing cache
		// markers is an explicit opt-in and the default wire is clean.
		mockConfig()
		const { rerender } = render(form())
		const toggle = screen.getByRole("switch", { name: "Force prompt caching" })
		expect(toggle).toHaveAttribute("aria-checked", "false")

		fireEvent.click(toggle)
		await waitFor(() => expect(write).toHaveBeenCalledWith({ promptCache: true }))

		// A stored true renders enabled; turning it off writes false.
		mockConfig(true)
		rerender(form())
		const enabled = screen.getByRole("switch", { name: "Force prompt caching" })
		expect(enabled).toHaveAttribute("aria-checked", "true")
		fireEvent.click(enabled)
		await waitFor(() => expect(write).toHaveBeenCalledWith({ promptCache: false }))

		// A stored false renders disabled, like the absent default.
		mockConfig(false)
		rerender(form())
		expect(screen.getByRole("switch", { name: "Force prompt caching" })).toHaveAttribute("aria-checked", "false")
	})

	it("hides the prompt caching switch for providers without the flag", () => {
		const write = vi.fn(async () => undefined)
		vi.mocked(useProviderModels).mockReturnValue({
			models: {},
			defaultModelId: undefined,
			isLoading: false,
			isStale: false,
			error: undefined,
			refresh: vi.fn(),
			fingerprint: "fixture",
		})
		vi.mocked(useProviderConfig).mockReturnValue({
			config: providerConfig({ providerId: "gemini" }),
			write,
			commitSelection: vi.fn(async () => undefined),
		})
		render(
			<GenericProviderSettings
				allowsCustomIds
				currentMode="act"
				providerId="gemini"
				providerName="Gemini"
				showModelOptions={false}
			/>,
		)
		expect(screen.queryByRole("switch", { name: "Force prompt caching" })).not.toBeInTheDocument()
	})
})
