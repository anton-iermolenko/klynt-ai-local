import { getEngineDescriptor, LocalInferenceSettingsSchema } from "@cline/shared"
import { Llms } from "@cline/core"
import { fetch } from "@/shared/net"
import { ProbeTokenCountingRequest, TokenCountingProbeResponse } from "@shared/proto/cline/state"
import { parseProviderId } from "@/sdk/model-catalog/provider-id"
import type { Controller } from ".."

export async function probeLocalInferenceTokenCounting(
	controller: Controller,
	request: ProbeTokenCountingRequest,
): Promise<TokenCountingProbeResponse> {
	const providerId = parseProviderId(request.providerId)
	const config = controller.getProviderConfigStore().read(providerId)
	let settings = config.localInference ?? {}
	if (request.localInferenceJson) {
		let parsed: unknown
		try {
			parsed = JSON.parse(request.localInferenceJson)
		} catch {
			throw new Error("Local inference settings are not valid JSON")
		}
		const result = LocalInferenceSettingsSchema.safeParse(parsed)
		if (!result.success) throw new Error("Local inference settings are invalid")
		settings = result.data
	}
	const engine = getEngineDescriptor(providerId)?.engine ?? providerId
	const result = await Llms.probeLocalInferenceTokenCounting({
		engine,
		baseUrl: config.baseUrl ?? "",
		modelId: request.modelId || config.localInferenceModelId || "",
		settings,
		apiKey: config.apiKey,
		headers: config.headers,
		fetcher: fetch,
	})
	return TokenCountingProbeResponse.create({
		status: result.status,
		source: result.source,
		route: result.route,
		httpStatus: result.httpStatus,
		message: result.error,
		elapsedMs: result.elapsedMs,
		engine: result.engine,
	})
}
