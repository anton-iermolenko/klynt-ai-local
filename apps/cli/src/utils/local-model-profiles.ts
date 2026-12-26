import type { ProviderSettingsManager } from "@cline/core";
import {
	COMPACTION_MODEL_PROFILE_ID,
	type ExecutionModelProfileId,
	ExecutionModelProfileIdSchema,
	isLocalHostingProvider,
	LOCAL_MODEL_PROFILE_SHORT_LABELS,
	type LocalModelProfileId,
	resolveExecutionModelProfile,
} from "@cline/shared";
import type { Config } from "./types";

/** Execution profiles only; Compaction runs automatically and is not selectable. */
export const LOCAL_MODEL_PROFILES = ExecutionModelProfileIdSchema.options.map(
	(id) => ({
		id,
		label: LOCAL_MODEL_PROFILE_SHORT_LABELS[id],
	}),
);

export const LOCAL_INFERENCE_P2_MIGRATION_NOTICE =
	"Compaction now runs automatically. Your previous Compaction selection is no longer a chat profile; you are on Default.";

/** Consume the one-time legacy p2 selection notice (returns undefined if none). */
export function takeLocalInferenceP2MigrationNotice(
	manager: Pick<
		ProviderSettingsManager,
		| "hasPendingLocalInferenceP2MigrationNotice"
		| "acknowledgeLocalInferenceP2MigrationNotice"
	>,
): string | undefined {
	if (!manager.hasPendingLocalInferenceP2MigrationNotice()) return undefined;
	manager.acknowledgeLocalInferenceP2MigrationNotice();
	return LOCAL_INFERENCE_P2_MIGRATION_NOTICE;
}

export function isNativeLocalProvider(providerId: string): boolean {
	return isLocalHostingProvider(providerId);
}

export function nextLocalModelProfile(
	profile: LocalModelProfileId,
): ExecutionModelProfileId {
	const executionProfile = resolveExecutionModelProfile(profile);
	const index = LOCAL_MODEL_PROFILES.findIndex(
		(slot) => slot.id === executionProfile,
	);
	return (
		LOCAL_MODEL_PROFILES[(index + 1) % LOCAL_MODEL_PROFILES.length]?.id ??
		"default"
	);
}

export function readLocalModelProfiles(
	manager: Pick<ProviderSettingsManager, "getLocalModelProfileId">,
	providerId: string,
	modelIds: string[],
): Record<string, ExecutionModelProfileId> | undefined {
	if (!isNativeLocalProvider(providerId)) return undefined;
	return Object.fromEntries(
		modelIds.map((id) => [
			id,
			resolveExecutionModelProfile(
				manager.getLocalModelProfileId(providerId, id),
			),
		]),
	);
}

/** Commit model and slot together; a missing P1/P2 starts from that model's Default. */
export function activateLocalModelProfile(
	config: Config,
	manager: Pick<
		ProviderSettingsManager,
		"getProviderSettings" | "saveProviderSettings" | "getProviderConfig"
	>,
	modelId: string,
	profile: ExecutionModelProfileId,
): void {
	if ((profile as string) === COMPACTION_MODEL_PROFILE_ID)
		throw new Error(
			"Compaction is not an execution profile; choose Default or Profile 1.",
		);
	if (!isNativeLocalProvider(config.providerId))
		throw new Error("Model profiles require a native local provider");
	const existing = manager.getProviderSettings(config.providerId);
	if (!existing)
		throw new Error("Configure this provider before selecting a model profile");
	manager.saveProviderSettings(
		{ ...existing, model: modelId },
		{ localModelProfile: profile },
	);
	const resolved = manager.getProviderConfig(config.providerId);
	if (!resolved) throw new Error("Could not load the selected model profile");
	config.modelId = modelId;
	config.localModelProfile = ExecutionModelProfileIdSchema.parse(profile);
	config.providerConfig = resolved;
	config.knownModels = { ...config.knownModels, ...resolved.knownModels };
	config.baseUrl = resolved.baseUrl;
	config.headers = resolved.headers;
	config.apiKey = resolved.apiKey ?? "";
	config.thinking = resolved.thinking;
	config.thinkingBudgetTokens = resolved.thinkingBudgetTokens;
	config.reasoningEffort = resolved.reasoningEffort;
}
