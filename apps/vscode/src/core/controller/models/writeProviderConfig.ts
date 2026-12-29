import { discoverLocalInferenceModels, getLocalModelDefaults, refreshLocalModelDefaults } from "@cline/core"
import { isLocalHostingProvider } from "@cline/shared"
import { toSdkProviderId } from "@/sdk/model-catalog/sdk-provider-id"
import { getProviderSettingsManager } from "@/sdk/provider-settings"
import { ProviderConfigResponse, WriteProviderConfigRequest } from "@/shared/proto/klynt/models"
import {
	mergeMaskedHeaderPatch,
	type ProviderCatalogController,
	parseProviderIdRequest,
	toProviderConfigPatch,
	toRedactedProviderConfigResponse,
} from "./providerCatalogShared"

export async function writeProviderConfig(
	controller: ProviderCatalogController,
	request: WriteProviderConfigRequest,
): Promise<ProviderConfigResponse> {
	const providerId = parseProviderIdRequest(request.providerId)
	const store = controller.getProviderConfigStore()
	const patch = mergeMaskedHeaderPatch(toProviderConfigPatch(request.patch), store.read(providerId).headers)
	const before = store.read(providerId)
	const updated = store.write(providerId, patch)
	if (
		isLocalHostingProvider(providerId.toString()) &&
		(before.baseUrl !== updated.baseUrl || before.localInferenceModelId !== updated.localInferenceModelId)
	) {
		// The URL or model changed: re-discover the server so the settings form
		// immediately shows the discovered context window instead of a stale
		// "Maximum context size is required" error. Failures are non-fatal —
		// the form keeps whatever defaults it already had.
		const config = getProviderSettingsManager().getProviderConfig(toSdkProviderId(providerId))
		if (config) {
			await Promise.allSettled([
				discoverLocalInferenceModels(config),
				config.modelId ? refreshLocalModelDefaults(config, config.modelId) : Promise.resolve(),
			])
		}
		const defaults = getLocalModelDefaults(
			updated.baseUrl,
			updated.localInferenceModelId ?? "",
			toSdkProviderId(providerId).toString(),
		)
		if (defaults && (defaults.contextWindow !== undefined || defaults.maxOutputTokens !== undefined)) {
			const withServerDefaults = {
				...updated,
				localInference: {
					...(updated.localInference ?? {}),
					serverDefaults: {
						contextWindow: updated.localInference?.contextWindow ?? defaults.contextWindow,
						maxOutputTokens: updated.localInference?.maxOutputTokens ?? defaults.maxOutputTokens,
					},
				},
			}
			return toRedactedProviderConfigResponse(withServerDefaults, store)
		}
	}
	return toRedactedProviderConfigResponse(updated, store)
}
