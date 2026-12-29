import type { ApiConfiguration } from "@shared/api"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { EffectiveProviderConfig, ProviderCatalog, ProviderConfigStore } from "@/sdk/model-catalog/contracts"
import { computeConfigFingerprint } from "@/sdk/model-catalog/fingerprint"
import { parseProviderId } from "@/sdk/model-catalog/provider-id"
import { ApiFormat, ModelOverrides } from "@/shared/proto/klynt/models"
import type { ProviderCatalogController } from "../providerCatalogShared"

// writeProviderConfig re-runs native model discovery when the Server URL or
// model changes; keep the real network and settings storage out of the suite.
vi.mock("@cline/core", async (importOriginal) => {
	const original = await importOriginal<typeof import("@cline/core")>()
	return {
		...original,
		discoverLocalInferenceModels: vi.fn(async () => ({})),
		getLocalModelDefaults: vi.fn(() => undefined),
		refreshLocalModelDefaults: vi.fn(async () => undefined),
	}
})
vi.mock("@/sdk/provider-settings", async (importOriginal) => {
	const original = await importOriginal<typeof import("@/sdk/provider-settings")>()
	return {
		...original,
		getProviderSettingsManager: vi.fn(() => original.getProviderSettingsManager()),
	}
})

type TestStateManager = {
	setGlobalStateBatch: ReturnType<typeof vi.fn>
	flushPendingState?: ReturnType<typeof vi.fn<() => Promise<void>>>
	getApiConfiguration?: ReturnType<typeof vi.fn<() => ApiConfiguration | undefined>>
}

function makeStore(config: EffectiveProviderConfig): ProviderConfigStore {
	return {
		read: vi.fn(() => config),
		readSelection: vi.fn(() => undefined),
		subscribe: vi.fn(() => ({ dispose: vi.fn() })),
		write: vi.fn(() => config),
		commitSelection: vi.fn(),
	}
}

function makeCatalog(): ProviderCatalog {
	return {
		listProviders: vi.fn(async () => []),
		invalidateProviderListings: vi.fn(),
		resolveModels: vi.fn(),
		peekModels: vi.fn(),
		subscribe: vi.fn(() => ({ dispose: vi.fn() })),
	}
}

function makeController(
	store: ProviderConfigStore,
	catalog: ProviderCatalog,
	stateManager?: TestStateManager,
	handleApiConfigurationChanged?: ReturnType<typeof vi.fn<(previous: ApiConfiguration, next: ApiConfiguration) => void>>,
): ProviderCatalogController {
	return {
		getProviderConfigStore: () => store,
		getProviderCatalog: () => catalog,
		...(stateManager ? { stateManager } : {}),
		...(handleApiConfigurationChanged ? { handleApiConfigurationChanged } : {}),
	}
}

describe("provider model catalog handlers", () => {
	afterEach(() => {
		vi.clearAllMocks()
	})

	it("listProviders returns provider listings from the catalog singleton", async () => {
		const { listProviders } = await import("../listProviders")
		const providerId = parseProviderId("deepseek")
		const store = makeStore({ providerId })
		const catalog = makeCatalog()
		vi.mocked(catalog.listProviders).mockResolvedValue([
			{
				id: providerId,
				name: "DeepSeek",
				defaultModelId: "deepseek-v4-flash",
				protocol: "openai-chat",
				authDescription: "DeepSeek models",
				allowsCustomModelIds: false,
				usageCostDisplay: "show",
			},
		])
		const controller = makeController(store, catalog)

		const response = await listProviders(controller, {})

		expect(response.providers).toEqual([
			{
				id: "deepseek",
				name: "DeepSeek",
				defaultModelId: "deepseek-v4-flash",
				family: undefined,
				protocol: "openai-chat",
				authDescription: "DeepSeek models",
				baseUrlDescription: undefined,
				allowsCustomModelIds: false,
				usageCostDisplay: "show",
			},
		])
		expect(catalog.listProviders).toHaveBeenCalledTimes(1)
	})

	it("resolveProviderModels returns full protobuf model metadata and request id", async () => {
		const { resolveProviderModels } = await import("../resolveProviderModels")
		const providerId = parseProviderId("deepseek")
		const fingerprint = computeConfigFingerprint(providerId, { providerId, apiKey: "secret" })
		const store = makeStore({ providerId, apiKey: "secret" })
		const catalog = makeCatalog()
		vi.mocked(catalog.resolveModels).mockResolvedValue({
			ok: true,
			providerId,
			configFingerprint: fingerprint,
			models: new Map([
				[
					"deepseek-v4-flash",
					{
						name: "DeepSeek V4 Flash",
						maxTokens: 123,
						contextWindow: 456,
						supportsImages: true,
						supportsPromptCache: true,
						supportsReasoning: true,
						inputPrice: 1,
						outputPrice: 2,
						cacheWritesPrice: 3,
						cacheReadsPrice: 4,
						description: "rich metadata",
						temperature: 0.2,
						apiFormat: ApiFormat.OPENAI_CHAT,
					},
				],
				[
					"whisper-large-v3",
					{
						name: "Whisper Large V3",
						supportsPromptCache: false,
						modalities: { input: ["audio"], output: ["text"] },
					},
				],
			]),
			defaultModelId: "whisper-large-v3",
			source: "sdk-dynamic",
			fetchedAt: 99,
		})
		const controller = makeController(store, catalog)

		const response = await resolveProviderModels(controller, {
			providerId: "deepseek",
			forceRefresh: true,
			requestId: "req-1",
		})

		expect(response.requestId).toBe("req-1")
		expect(response.configFingerprint).toBe(fingerprint)
		expect(response.models["deepseek-v4-flash"]).toMatchObject({
			name: "DeepSeek V4 Flash",
			maxTokens: 123,
			contextWindow: 456,
			supportsImages: true,
			supportsPromptCache: true,
			supportsReasoning: true,
			temperature: 0.2,
			apiFormat: ApiFormat.OPENAI_CHAT,
		})
		expect(response.models["whisper-large-v3"]).toBeUndefined()
		// Do not invent an order-dependent default when the declared default is
		// filtered out. The picker can leave the selection unset instead.
		expect(response.defaultModelId).toBeUndefined()
		expect(catalog.resolveModels).toHaveBeenCalledWith(providerId, { forceRefresh: true })
	})

	it("readProviderConfig redacts secrets", async () => {
		const { readProviderConfig } = await import("../readProviderConfig")
		const providerId = parseProviderId("cline")
		const store = makeStore({
			providerId,
			apiKey: "SECRET_SENTINEL_API_KEY",
			baseUrl: "https://api.example.com/v1",
			auth: { accessToken: "SECRET_SENTINEL_ACCESS", refreshToken: "SECRET_SENTINEL_REFRESH", accountId: "acct-1" },
		})
		vi.mocked(store.readSelection).mockImplementation((_providerId, mode) =>
			mode === "act"
				? {
						providerId,
						modelId: "custom-model",
						overrides: {
							capabilities: ["tools", "custom-capability"],
							inputPrice: 1.25,
							supportsVision: false,
							temperature: 0.3,
							apiFormat: ApiFormat.OPENAI_RESPONSES,
						},
						modelInfo: { name: "Custom model", contextWindow: 64_000, supportsPromptCache: false },
					}
				: undefined,
		)
		const controller = makeController(store, makeCatalog())

		const response = await readProviderConfig(controller, { value: "cline" })

		expect(response).toMatchObject({
			providerId: "cline",
			baseUrl: "https://api.example.com/v1",
			apiKeyLength: "SECRET_SENTINEL_API_KEY".length,
			hasAccessToken: true,
			hasRefreshToken: true,
			accountId: "acct-1",
		})
		expect(response.actSelection).toMatchObject({
			providerId: "cline",
			modelId: "custom-model",
			modelInfo: { name: "Custom model", contextWindow: 64_000 },
			overrides: {
				capabilities: ["tools", "custom-capability"],
				inputPrice: 1.25,
				supportsVision: false,
				temperature: 0.3,
				apiFormat: ApiFormat.OPENAI_RESPONSES,
			},
		})
		expect(JSON.stringify(response)).not.toContain("SECRET_SENTINEL_API_KEY")
		expect(JSON.stringify(response)).not.toContain("SECRET_SENTINEL_ACCESS")
		expect(JSON.stringify(response)).not.toContain("SECRET_SENTINEL_REFRESH")
	})

	it("writeProviderConfig writes a patch and returns a redacted response", async () => {
		const { writeProviderConfig } = await import("../writeProviderConfig")
		const providerId = parseProviderId("ollama")
		const updatedConfig: EffectiveProviderConfig = {
			providerId,
			apiKey: "SECRET_SENTINEL_OLLAMA",
			baseUrl: "http://localhost:11434/v1",
		}
		const store = makeStore(updatedConfig)
		const controller = makeController(store, makeCatalog())

		const response = await writeProviderConfig(controller, {
			providerId: "ollama",
			patch: { apiKey: "SECRET_SENTINEL_OLLAMA", baseUrl: "http://localhost:11434/v1", headers: {} },
		})

		expect(store.write).toHaveBeenCalledWith(providerId, {
			apiKey: "SECRET_SENTINEL_OLLAMA",
			baseUrl: "http://localhost:11434/v1",
		})
		expect(response).toMatchObject({
			apiKeyLength: "SECRET_SENTINEL_OLLAMA".length,
		})
		expect(JSON.stringify(response)).not.toContain("SECRET_SENTINEL_OLLAMA")
	})

	it("writeProviderConfig re-discovers server defaults when the Server URL changes", async () => {
		const { discoverLocalInferenceModels, getLocalModelDefaults, refreshLocalModelDefaults } = await import("@cline/core")
		const { getProviderSettingsManager } = await import("@/sdk/provider-settings")
		vi.mocked(getProviderSettingsManager).mockReturnValue({
			getProviderConfig: () => ({ baseUrl: "http://localhost:8080/v1", modelId: "model-a" }),
		} as never)
		vi.mocked(getLocalModelDefaults).mockReturnValue({ contextWindow: 128_000, maxOutputTokens: 8_000 })
		const providerId = parseProviderId("openai-compatible")
		const stale: EffectiveProviderConfig = { providerId, baseUrl: "http://old-server/v1" }
		const fresh: EffectiveProviderConfig = {
			providerId,
			baseUrl: "http://localhost:8080/v1",
			localInferenceModelId: "model-a",
		}
		const store: ProviderConfigStore = {
			read: vi.fn(() => stale),
			readSelection: vi.fn(() => undefined),
			subscribe: vi.fn(() => ({ dispose: vi.fn() })),
			write: vi.fn(() => fresh),
			commitSelection: vi.fn(),
		}
		const controller = makeController(store, makeCatalog())
		const { writeProviderConfig } = await import("../writeProviderConfig")

		const response = await writeProviderConfig(controller, {
			providerId: "openai-compatible",
			patch: { baseUrl: "http://localhost:8080/v1", headers: {} },
		})

		expect(discoverLocalInferenceModels).toHaveBeenCalledTimes(1)
		expect(refreshLocalModelDefaults).toHaveBeenCalledWith(expect.objectContaining({ modelId: "model-a" }), "model-a")
		expect(JSON.parse(response.localInferenceJson ?? "{}")).toMatchObject({
			serverDefaults: { contextWindow: 128_000, maxOutputTokens: 8_000 },
		})
		// Keep the file-wide delegating mocks intact for the remaining tests.
		vi.mocked(getLocalModelDefaults).mockRestore()
		vi.mocked(getProviderSettingsManager).mockRestore()
	})

	it("writeProviderConfig can explicitly clear headers", async () => {
		const { writeProviderConfig } = await import("../writeProviderConfig")
		const providerId = parseProviderId("openai")
		const updatedConfig: EffectiveProviderConfig = {
			providerId,
			headers: {},
		}
		const store = makeStore(updatedConfig)
		const controller = makeController(store, makeCatalog())

		await writeProviderConfig(controller, {
			providerId: "openai",
			patch: { headers: {}, clearHeaders: true },
		})

		expect(store.write).toHaveBeenCalledWith(providerId, { headers: {} })
	})

	it("readProviderConfig masks stored custom header values", async () => {
		const { readProviderConfig } = await import("../readProviderConfig")
		const providerId = parseProviderId("openai-compatible")
		const store = makeStore({ providerId, headers: { "X-Secret": "SECRET_HEADER_VALUE" }, timeoutMs: 45_000 })
		const controller = makeController(store, makeCatalog())

		const response = await readProviderConfig(controller, { value: "openai-compatible" })

		expect(response.headers).toEqual({ "X-Secret": "••••••••" })
		expect(response.timeoutMs).toBe(45_000)
		expect(response.defaultTimeoutMs).toBe(300_000)
		expect(JSON.stringify(response)).not.toContain("SECRET_HEADER_VALUE")
	})

	it("readProviderConfig exposes each provider's effective default timeout", async () => {
		const { readProviderConfig } = await import("../readProviderConfig")
		for (const [providerId, expectedDefaultTimeoutMs] of [
			["vllm", 900_000],
			["ollama", 300_000],
		] as const) {
			const response = await readProviderConfig(
				makeController(makeStore({ providerId: parseProviderId(providerId) }), makeCatalog()),
				{ value: providerId },
			)
			expect(response.timeoutMs).toBeUndefined()
			expect(response.defaultTimeoutMs).toBe(expectedDefaultTimeoutMs)
		}
	})

	it("writeProviderConfig preserves masked headers and replaces edited values", async () => {
		const { writeProviderConfig } = await import("../writeProviderConfig")
		const providerId = parseProviderId("openai-compatible")
		const existingConfig: EffectiveProviderConfig = {
			providerId,
			headers: { "X-Secret": "SECRET_HEADER_VALUE", "X-Remove": "old" },
		}
		const updatedConfig: EffectiveProviderConfig = {
			providerId,
			headers: { "x-secret": "SECRET_HEADER_VALUE", "X-New": "new-value" },
			timeoutMs: 12_000,
		}
		const store = makeStore(existingConfig)
		vi.mocked(store.write).mockReturnValue(updatedConfig)

		const response = await writeProviderConfig(makeController(store, makeCatalog()), {
			providerId: "openai-compatible",
			patch: { headers: { "x-secret": "••••••••", "X-New": "new-value" }, timeoutMs: 12_000 },
		})

		expect(store.write).toHaveBeenCalledWith(providerId, {
			headers: { "x-secret": "SECRET_HEADER_VALUE", "X-New": "new-value" },
			timeoutMs: 12_000,
		})
		expect(response.headers).toEqual({ "x-secret": "••••••••", "X-New": "••••••••" })
		expect(response.timeoutMs).toBe(12_000)
		expect(JSON.stringify(response)).not.toContain("SECRET_HEADER_VALUE")
		expect(JSON.stringify(response)).not.toContain("new-value")
	})

	it("writeProviderConfig clears and validates request timeouts", async () => {
		const { writeProviderConfig } = await import("../writeProviderConfig")
		const providerId = parseProviderId("ollama")
		const store = makeStore({ providerId, timeoutMs: 45_000 })
		const controller = makeController(store, makeCatalog())

		await writeProviderConfig(controller, { providerId: "ollama", patch: { headers: {}, timeoutMs: 0 } })
		expect(store.write).toHaveBeenCalledWith(providerId, { timeoutMs: null })

		await expect(
			writeProviderConfig(controller, { providerId: "ollama", patch: { headers: {}, timeoutMs: -1 } }),
		).rejects.toThrow("positive safe integer")
	})

	it("commitModelSelection validates mode and commits model settings", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("deepseek")
		const store = makeStore({ providerId })
		const stateManager: TestStateManager = {
			setGlobalStateBatch: vi.fn(),
			flushPendingState: vi.fn(async () => undefined),
		}
		const controller = makeController(store, makeCatalog(), stateManager)

		await commitModelSelection(controller, {
			providerId: "deepseek",
			mode: "act",
			modelId: "deepseek-v4-flash",
			overrides: ModelOverrides.create({
				name: "DeepSeek V4 Flash",
				contextWindow: 456,
				capabilities: ["prompt-cache"],
			}),
		})

		expect(store.commitSelection).toHaveBeenCalledWith(providerId, "act", {
			providerId,
			modelId: "deepseek-v4-flash",
			overrides: expect.objectContaining({
				name: "DeepSeek V4 Flash",
				contextWindow: 456,
				capabilities: ["prompt-cache"],
			}),
		})
		expect(stateManager.setGlobalStateBatch).toHaveBeenCalledWith({
			actModeApiProvider: "deepseek" as never,
			actModeApiModelId: "deepseek-v4-flash",
		})
		expect(stateManager.flushPendingState).toHaveBeenCalledTimes(1)
	})

	it("commitModelSelection carries cached dynamic model metadata into the host store", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("openai-compatible")
		const store = makeStore({ providerId, apiKey: "openai-key" })
		const catalog = makeCatalog()
		const modelInfo = {
			name: "xai/grok-4.6",
			contextWindow: 500_000,
			maxInputTokens: 500_000,
			maxTokens: 64_000,
			supportsPromptCache: false,
		}
		vi.mocked(catalog.peekModels).mockReturnValue({
			ok: true,
			providerId,
			configFingerprint: computeConfigFingerprint(providerId, { providerId, apiKey: "openai-key" }),
			models: new Map([["openai/grok-4.6", modelInfo]]),
			defaultModelId: "openai/grok-4.6",
			source: "sdk-dynamic",
			fetchedAt: 99,
		})
		const controller = makeController(store, catalog)

		await commitModelSelection(controller, {
			providerId: "openai-compatible",
			mode: "act",
			modelId: "openai/grok-4.6",
		})

		expect(catalog.peekModels).toHaveBeenCalledWith(providerId)
		expect(store.commitSelection).toHaveBeenCalledWith(
			providerId,
			"act",
			{
				providerId,
				modelId: "openai/grok-4.6",
				overrides: undefined,
			},
			modelInfo,
		)
	})

	it("commitModelSelection does not substitute a different cached model when the selected ID has no metadata", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("openai-compatible")
		const store = makeStore({ providerId, apiKey: "openai-key" })
		const catalog = makeCatalog()
		vi.mocked(catalog.peekModels).mockReturnValue({
			ok: true,
			providerId,
			configFingerprint: computeConfigFingerprint(providerId, { providerId, apiKey: "openai-key" }),
			models: new Map([
				["openai/other-model", { name: "Other model", maxInputTokens: 200_000, supportsPromptCache: false }],
			]),
			defaultModelId: "openai/other-model",
			source: "sdk-dynamic",
			fetchedAt: 99,
		})
		const controller = makeController(store, catalog)

		await commitModelSelection(controller, {
			providerId: "openai-compatible",
			mode: "act",
			modelId: "custom/no-metadata",
		})

		expect(catalog.peekModels).toHaveBeenCalledWith(providerId)
		expect(store.commitSelection).toHaveBeenCalledWith(providerId, "act", {
			providerId,
			modelId: "custom/no-metadata",
			overrides: undefined,
		})
	})

	// The settings UI sources provider ids from the SDK catalog, whose OpenAI
	// Compatible built-in is spelled `openai-compatible`. Committing under that
	// spelling must land on the legacy `openai` state keys
	// (`actModeApiProvider` / `actModeOpenAiModelId`), otherwise the chat view
	// and session factory (both keyed by `openai`) read stale or default
	// models (gpt-4o) instead of the user's selection.
	it("commitModelSelection folds the SDK openai-compatible spelling to legacy openai state keys", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("openai-compatible")
		expect(providerId).toBe("openai-compatible")
		const store = makeStore({ providerId })
		const stateManager: TestStateManager = {
			setGlobalStateBatch: vi.fn(),
			flushPendingState: vi.fn(async () => undefined),
		}
		const controller = makeController(store, makeCatalog(), stateManager)

		await commitModelSelection(controller, {
			providerId: "openai-compatible",
			mode: "act",
			modelId: "my-custom-model",
		})

		expect(store.commitSelection).toHaveBeenCalledWith(providerId, "act", {
			providerId,
			modelId: "my-custom-model",
			overrides: undefined,
		})
		expect(stateManager.setGlobalStateBatch).toHaveBeenCalledWith({
			actModeApiProvider: "openai-compatible" as never,
			actModeOpenAiModelId: "my-custom-model",
		})
	})

	// The model label under the chat input renders from pushed extension
	// state; a model-only commit must push state itself instead of waiting
	// for an unrelated action (e.g. sending a message) to refresh it.
	it("commitModelSelection posts updated state to the webview when available", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("deepseek")
		const store = makeStore({ providerId })
		const stateManager: TestStateManager = {
			setGlobalStateBatch: vi.fn(),
			flushPendingState: vi.fn(async () => undefined),
		}
		const postStateToWebview = vi.fn(async () => undefined)
		const controller = { ...makeController(store, makeCatalog(), stateManager), postStateToWebview }

		await commitModelSelection(controller, {
			providerId: "deepseek",
			mode: "act",
			modelId: "deepseek-v4-flash",
		})

		expect(postStateToWebview).toHaveBeenCalledTimes(1)
	})

	// The overrides field is tri-state: absent preserves the model's stored
	// overrides, an explicitly empty message clears them, and a populated
	// message replaces them. The two boundary cases are pinned here because
	// the webview relies on both (see useProviderConfig.test.ts).
	it("commitModelSelection maps an ABSENT overrides field to undefined (preserve stored overrides)", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("deepseek")
		const store = makeStore({ providerId })
		const controller = makeController(store, makeCatalog())

		await commitModelSelection(controller, {
			providerId: "deepseek",
			mode: "act",
			modelId: "deepseek-v4-flash",
		})

		expect(store.commitSelection).toHaveBeenCalledWith(providerId, "act", {
			providerId,
			modelId: "deepseek-v4-flash",
			overrides: undefined,
		})
	})

	it("commitModelSelection maps an EMPTY overrides message to an empty object (clear stored overrides)", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("deepseek")
		const store = makeStore({ providerId })
		const controller = makeController(store, makeCatalog())

		await commitModelSelection(controller, {
			providerId: "deepseek",
			mode: "act",
			modelId: "deepseek-v4-flash",
			overrides: ModelOverrides.create({}),
		})

		expect(store.commitSelection).toHaveBeenCalledWith(providerId, "act", {
			providerId,
			modelId: "deepseek-v4-flash",
			overrides: {},
		})
	})

	it("commitModelSelection reports provider changes when config is initialized", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("deepseek")
		const store = makeStore({ providerId })
		const stateManager: TestStateManager = {
			setGlobalStateBatch: vi.fn(),
			flushPendingState: vi.fn(async () => undefined),
			getApiConfiguration: vi
				.fn<() => ApiConfiguration | undefined>()
				.mockReturnValueOnce(undefined)
				.mockReturnValueOnce({ actModeApiProvider: "deepseek" as never }),
		}
		const handleApiConfigurationChanged = vi.fn<(previous: ApiConfiguration, next: ApiConfiguration) => void>()
		const controller = makeController(store, makeCatalog(), stateManager, handleApiConfigurationChanged)

		await commitModelSelection(controller, {
			providerId: "deepseek",
			mode: "act",
			modelId: "deepseek-v4-flash",
			overrides: ModelOverrides.create({ name: "DeepSeek V4 Flash" }),
		})

		expect(handleApiConfigurationChanged).toHaveBeenCalledWith({}, { actModeApiProvider: "deepseek" as never })
		expect(stateManager.flushPendingState).toHaveBeenCalledTimes(1)
	})

	it("commitModelSelection rejects invalid mode", async () => {
		const { commitModelSelection } = await import("../commitModelSelection")
		const providerId = parseProviderId("deepseek")
		const store = makeStore({ providerId })
		const controller = makeController(store, makeCatalog())

		await expect(
			commitModelSelection(controller, {
				providerId: "deepseek",
				mode: "invalid",
				modelId: "deepseek-v4-flash",
				overrides: ModelOverrides.create({ capabilities: ["prompt-cache"] }),
			}),
		).rejects.toThrow('mode must be "plan" or "act"')
		expect(store.commitSelection).not.toHaveBeenCalled()
	})
})

it("round-trips profile activation and keeps model IDs unchanged", async () => {
	const { writeProviderConfig } = await import("../writeProviderConfig")
	const providerId = parseProviderId("vllm")
	const scope = JSON.stringify(["http://fixture/v1", "model-A"])
	const config: EffectiveProviderConfig = {
		providerId,
		localInferenceModelId: "model-A",
		localInferenceScope: scope,
		localInferenceProfile: "p1",
		localInference: { contextWindow: 150000, maxOutputTokens: 8000 },
	}
	const store = makeStore(config)
	const response = await writeProviderConfig(makeController(store, makeCatalog()), {
		providerId: "vllm",
		patch: { headers: {}, localInferenceModelId: "model-A", localInferenceScope: scope, localInferenceProfile: "p1" },
	})
	expect(store.write).toHaveBeenCalledWith(providerId, {
		localInferenceModelId: "model-A",
		localInferenceScope: scope,
		localInferenceProfile: "p1",
	})
	expect(response.localInferenceProfile).toBe("p1")
	expect(response.localInferenceModelId).toBe("model-A")
	await expect(
		writeProviderConfig(makeController(store, makeCatalog()), {
			providerId: "vllm",
			patch: { headers: {}, localInferenceModelId: "model-A", localInferenceScope: scope, localInferenceProfile: "p3" },
		}),
	).rejects.toThrow()
})
