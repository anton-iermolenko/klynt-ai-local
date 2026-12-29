import type { ProviderConfigResponse } from "@shared/proto/klynt/models"
import { toProtobufModelInfo } from "@shared/proto-conversions/models/typeConversion"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useProviderConfig } from "@/hooks/useProviderConfig"
import { useProviderModels } from "@/hooks/useProviderModels"
import ApiOptions from "./ApiOptions"

const extensionState = {
	apiConfiguration: { actModeApiProvider: "anthropic-compatible" },
	planActSeparateModelsSetting: false,
}

const defaultProviderListings = [
	{
		allowsCustomModelIds: false,
		id: "anthropic-compatible",
		name: "Anthropic Compatible",
		protocol: "anthropic",
	},
]
const providerListingsState = { providers: defaultProviderListings }

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => extensionState,
}))

vi.mock("@/hooks/useProviderListings", () => ({
	useProviderListings: () => ({
		providers: providerListingsState.providers,
		isLoading: false,
		error: undefined,
		refresh: vi.fn(),
	}),
}))

// Stub only the searchable text field so the grouping test can open the
// dropdown with a plain focus event; every other toolkit component (notably
// VSCodeDropdown, whose FAST value property tests rely on) stays real.
vi.mock("@vscode/webview-ui-toolkit/react", async (importOriginal) => {
	const original = await importOriginal<typeof import("@vscode/webview-ui-toolkit/react")>()
	const react = await import("react")
	return {
		...original,
		VSCodeTextField: (props: Record<string, unknown>) => {
			const { children: _children, onInput, value, ...rest } = props
			return react.createElement("input", {
				...rest,
				onChange: (event: { target: HTMLInputElement }) =>
					(onInput as ((inputEvent: { target: { value: string } }) => void) | undefined)?.({
						target: event.target,
					}),
				value: typeof value === "string" ? value : "",
			})
		},
	}
})

vi.mock("@/hooks/useProviderModels", () => ({ useProviderModels: vi.fn() }))
vi.mock("@/hooks/useProviderConfig", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/hooks/useProviderConfig")>()),
	useProviderConfig: vi.fn(),
}))
vi.mock("./utils/useApiConfigurationHandlers", () => ({
	useApiConfigurationHandlers: () => ({ handleModeFieldChange: vi.fn() }),
}))

describe("ApiOptions", () => {
	beforeEach(() => {
		providerListingsState.providers = defaultProviderListings
	})

	it("renders the full settings surface after selecting Anthropic Compatible", () => {
		extensionState.apiConfiguration = { actModeApiProvider: "anthropic-compatible" }
		const modelId = "claude-local"
		const info = { supportsPromptCache: false, contextWindow: 150000 }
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
			config: {
				providerId: "anthropic-compatible",
				localInferenceModelId: modelId,
				localInferenceScope: "scope",
				localInferenceJson: JSON.stringify({
					contextWindow: 150000,
					maxOutputTokens: 8000,
					serverDefaults: { contextWindow: 150000, maxOutputTokens: 8000 },
				}),
				actSelection: { providerId: "anthropic-compatible", modelId, modelInfo: toProtobufModelInfo(info) },
			} as ProviderConfigResponse,
			write: vi.fn(async () => undefined),
			commitSelection: vi.fn(async () => undefined),
		})

		render(<ApiOptions currentMode="act" showModelOptions />)

		expect(screen.getByText("Server URL")).toBeInTheDocument()
		expect(screen.getByPlaceholderText("http://localhost:8080/v1")).toHaveValue("http://localhost:8080/v1")
		expect(screen.getByPlaceholderText("Enter API Key...")).toBeInTheDocument()
		expect(screen.getByLabelText("Model")).toHaveValue(modelId)
		expect(screen.getByRole("tab", { name: "Model profile" })).toHaveAttribute("aria-selected", "true")
		expect(screen.getByLabelText("Maximum context size")).toBeEnabled()
		expect(screen.getByLabelText("Maximum output tokens")).toHaveValue(8000)
	})

	it("shows a graceful notice for a saved removed provider", () => {
		extensionState.apiConfiguration = { actModeApiProvider: "litellm" }
		const modelId = "custom-model"
		const info = { supportsPromptCache: false, contextWindow: 150000 }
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
			config: {
				providerId: "litellm",
				actSelection: { providerId: "litellm", modelId, modelInfo: toProtobufModelInfo(info) },
			} as ProviderConfigResponse,
			write: vi.fn(async () => undefined),
			commitSelection: vi.fn(async () => undefined),
		})

		render(<ApiOptions currentMode="act" showModelOptions />)

		expect(screen.getByTestId("removed-provider-notice")).toHaveTextContent('Provider "litellm" is no longer available')
		expect(screen.getByTestId("removed-provider-notice")).toHaveTextContent("saved configuration is ignored")
	})

	it("groups the full provider list into generic endpoints and pre-configured engines, alphabetically", () => {
		providerListingsState.providers = [
			{ allowsCustomModelIds: true, id: "vllm", name: "vLLM", protocol: "openai-chat" },
			{ allowsCustomModelIds: false, id: "anthropic-compatible", name: "Anthropic Compatible", protocol: "anthropic" },
			{ allowsCustomModelIds: true, id: "openai-compatible", name: "OpenAI Compatible", protocol: "openai-chat" },
			{ allowsCustomModelIds: true, id: "my-custom", name: "My Custom Cloud", protocol: "openai-chat" },
			{ allowsCustomModelIds: true, id: "ollama", name: "Ollama", protocol: "openai-chat" },
		]
		extensionState.apiConfiguration = { actModeApiProvider: "anthropic-compatible" }
		const modelId = "claude-local"
		const info = { supportsPromptCache: false, contextWindow: 150000 }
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
			config: {
				providerId: "anthropic-compatible",
				localInferenceModelId: modelId,
				localInferenceScope: "scope",
				localInferenceJson: JSON.stringify({
					contextWindow: 150000,
					maxOutputTokens: 8000,
					serverDefaults: { contextWindow: 150000, maxOutputTokens: 8000 },
				}),
				actSelection: { providerId: "anthropic-compatible", modelId, modelInfo: toProtobufModelInfo(info) },
			} as ProviderConfigResponse,
			write: vi.fn(async () => undefined),
			commitSelection: vi.fn(async () => undefined),
		})

		render(<ApiOptions currentMode="act" showModelOptions />)

		fireEvent.focus(screen.getByTestId("provider-selector-input"))

		const listbox = screen.getByRole("listbox")
		const entries = Array.from(listbox.children).map((child) =>
			child.getAttribute("role") === "presentation" ? `#${child.textContent}` : child.getAttribute("data-testid"),
		)
		expect(entries).toEqual([
			"#Generic endpoints",
			"provider-option-anthropic-compatible",
			"provider-option-openai-compatible",
			"#Pre-configured engines",
			"provider-option-ollama",
			"provider-option-vllm",
			"#Custom",
			"provider-option-my-custom",
		])
	})
})
