import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { StateManager } from "@/core/storage/StateManager"
import { createProviderCatalog } from "@/sdk/model-catalog/catalog"
import type { ProviderCatalog, ProviderConfigStore } from "@/sdk/model-catalog/contracts"
import { createProviderConfigStore } from "@/sdk/model-catalog/store"
import { Empty, StringRequest } from "@/shared/proto/cline/common"
import { CommitModelSelectionRequest } from "@/shared/proto/cline/models"
import { createStorageContext } from "@/shared/storage/storage-context"
import { commitModelSelection } from "../commitModelSelection"
import { listProviders } from "../listProviders"
import type { ProviderCatalogController } from "../providerCatalogShared"
import { readProviderConfig } from "../readProviderConfig"
import { resolveProviderModels } from "../resolveProviderModels"

vi.mock("@/services/logging/distinctId", () => ({
	initializeDistinctId: vi.fn(async () => undefined),
}))

describe("provider model catalog backend smoke", () => {
	let klyntDir: string
	let store: ProviderConfigStore
	let catalog: ProviderCatalog
	let controller: ProviderCatalogController
	let originalClineDir: string | undefined

	beforeAll(async () => {
		klyntDir = await fs.mkdtemp(path.join(os.tmpdir(), "cline-provider-catalog-smoke-"))
		originalClineDir = process.env.KLYNT_DIR
		process.env.KLYNT_DIR = klyntDir
		await StateManager.initialize(createStorageContext({ klyntDir, workspacePath: klyntDir }))
		store = createProviderConfigStore()
		catalog = createProviderCatalog(store)
		controller = {
			getProviderConfigStore: () => store,
			getProviderCatalog: () => catalog,
		}
	})

	afterAll(async () => {
		await StateManager.get().flushPendingState()
		if (originalClineDir === undefined) {
			delete process.env.KLYNT_DIR
		} else {
			process.env.KLYNT_DIR = originalClineDir
		}
		await StateManager.get().reInitialize()
		await fs.rm(klyntDir, { recursive: true, force: true })
	})

	it("lists local providers and round-trips committed selection", async () => {
		const providers = await listProviders(controller, Empty.create())
		// R7 onboarding offers only the frozen local-first provider set.
		expect(providers.providers.map((provider) => provider.id).sort()).toEqual([
			"anthropic-compatible",
			"litellm",
			"llamacpp",
			"lmstudio",
			"ninfer-all",
			"ollama",
			"omlx",
			"openai-compatible",
			"qengine",
			"seppia",
			"vllm",
		])

		const models = await resolveProviderModels(controller, {
			providerId: "openai-compatible",
			forceRefresh: false,
			requestId: "smoke-request",
		})
		expect(models.ok).toBe(true)
		expect(models.requestId).toBe("smoke-request")

		const modelId = models.defaultModelId || Object.keys(models.models)[0] || "local-model"
		expect(modelId).toBeTruthy()

		await commitModelSelection(
			controller,
			CommitModelSelectionRequest.create({
				providerId: "openai-compatible",
				mode: "act",
				modelId,
			}),
		)

		const config = await readProviderConfig(controller, StringRequest.create({ value: "openai-compatible" }))
		expect(config.providerId).toBe("openai-compatible")
		expect(config.actSelection?.providerId).toBe("openai-compatible")
		expect(config.actSelection?.modelId).toBe(modelId)
		expect(JSON.stringify(config)).not.toContain("SECRET")
	})
})
