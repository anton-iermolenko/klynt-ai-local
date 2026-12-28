import type { ProviderConfigResponse } from "@shared/proto/cline/models"
import { toProtobufModelInfo } from "@shared/proto-conversions/models/typeConversion"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { useProviderConfig } from "@/hooks/useProviderConfig"
import { useProviderModels } from "@/hooks/useProviderModels"
import ApiOptions from "./ApiOptions"

const extensionState = {
	apiConfiguration: { actModeApiProvider: "anthropic-compatible" },
	planActSeparateModelsSetting: false,
}

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => extensionState,
}))

vi.mock("@/hooks/useProviderListings", () => ({
	useProviderListings: () => ({
		providers: [
			{
				allowsCustomModelIds: false,
				id: "anthropic-compatible",
				name: "Anthropic Compatible",
				protocol: "anthropic",
			},
		],
	}),
}))

vi.mock("@/hooks/useProviderModels", () => ({ useProviderModels: vi.fn() }))
vi.mock("@/hooks/useProviderConfig", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/hooks/useProviderConfig")>()),
	useProviderConfig: vi.fn(),
}))
vi.mock("./utils/useApiConfigurationHandlers", () => ({
	useApiConfigurationHandlers: () => ({ handleModeFieldChange: vi.fn() }),
}))

describe("ApiOptions", () => {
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
		expect(screen.getByLabelText("Maximum context size (tokens)")).toBeEnabled()
		expect(screen.getByLabelText("Normal output tokens (including thinking)")).toHaveValue(8000)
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
})
