import { ProviderConfigResponse, WriteProviderConfigRequest } from "@/shared/proto/cline/models"
import {
	type ProviderCatalogController,
	mergeMaskedHeaderPatch,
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
	const updated = store.write(providerId, patch)
	return toRedactedProviderConfigResponse(updated, store)
}
