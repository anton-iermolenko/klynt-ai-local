import { Empty, EmptyRequest } from "@shared/proto/cline/common"
import { getProviderSettingsManager } from "@/sdk/provider-migration"
import type { Controller } from ".."

export async function acknowledgeLocalInferenceP2Migration(_controller: Controller, _request: EmptyRequest): Promise<Empty> {
	getProviderSettingsManager().acknowledgeLocalInferenceP2MigrationNotice()
	return Empty.create()
}
