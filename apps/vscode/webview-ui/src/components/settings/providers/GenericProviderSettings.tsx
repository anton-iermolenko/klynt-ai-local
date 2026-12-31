import { isLocalHostingProvider } from "@cline/shared"
import { fromProtobufModelOverrides } from "@shared/proto-conversions/models/modelOverrides"
import { Mode } from "@shared/storage/types"
import { Switch } from "@/components/ui/switch"
import type { ProviderId } from "@/context/ExtensionStateContext"
import { type ProviderConfigWritePatch, useProviderConfig } from "@/hooks/useProviderConfig"
import { useProviderModelSelection } from "@/hooks/useProviderModelSelection"
import { useProviderModels } from "@/hooks/useProviderModels"
import { ApiKeyField } from "../common/ApiKeyField"
import { BaseUrlField } from "../common/BaseUrlField"
import { ModelInfoView } from "../common/ModelInfoView"
import ReasoningEffortSelector from "../ReasoningEffortSelector"
import { useProviderApiKeyField } from "../utils/useProviderApiKeyField"
import { LocalInferenceSettingsForm } from "./LocalInferenceSettingsForm"
import { LocalModelCostSettings } from "./LocalModelCostSettings"
import { type ModelPickerSelection, ModelPickerWithManualEntry } from "./ModelPickerWithManualEntry"
import { ProviderConnectionSettings } from "./ProviderConnectionSettings"

interface GenericProviderBaseUrlFieldConfig {
	label?: string
	placeholder?: string
	/** Provider default shown prefilled when no custom URL is saved. */
	defaultValue?: string
}

export interface GenericProviderSettingsProps {
	providerId: ProviderId
	providerName: string
	signupUrl?: string
	baseUrlField?: GenericProviderBaseUrlFieldConfig
	/** Show the provider-level prompt-cache (Anthropic `cache_control`) toggle. */
	supportsPromptCache?: boolean
	allowsCustomIds: boolean
	showModelOptions: boolean
	isPopup?: boolean
	currentMode: Mode
}

/**
 * Shared settings shell for providers whose configuration is the common
 * catalog-backed shape: API key, optional base URL, model picker, and model
 * info. Provider-specific wrappers should pass metadata while custom providers
 * keep their own components.
 */
export const GenericProviderSettings = ({
	providerId,
	providerName,
	signupUrl,
	baseUrlField,
	supportsPromptCache,
	allowsCustomIds,
	showModelOptions,
	isPopup,
	currentMode,
}: GenericProviderSettingsProps) => {
	const { models, defaultModelId, isLoading, isStale, error, refresh } = useProviderModels(providerId)
	const { config, write, commitSelection } = useProviderConfig(providerId)
	const isLocalInference = isLocalHostingProvider(providerId.toString())
	const nativeConfig = config?.providerId === providerId ? config : undefined
	const { committedSelection, selectedModel, commitModelSelection } = useProviderModelSelection(providerId, currentMode, {
		models,
		defaultModelId,
		config: isLocalInference ? nativeConfig : config,
		commitSelection,
	})

	const nativeModelIsActive = nativeConfig?.localInferenceModelId === selectedModel.modelId && Boolean(selectedModel.modelId)
	// A catalog default has not activated a native profile. Leave the picker
	// unselected so choosing even the only advertised model fires a change.
	const pickerSelection = isLocalInference && !nativeModelIsActive ? { ...selectedModel, modelId: "" } : selectedModel

	const handleModelSelect = (selection: ModelPickerSelection) => {
		void commitModelSelection(selection).catch((err) =>
			console.error(`Failed to commit ${providerName} model selection:`, err),
		)
	}

	const writeConnection = async (patch: Pick<ProviderConfigWritePatch, "apiKey" | "baseUrl" | "promptCache">) => {
		await write(patch)
		if (isLocalInference) void refresh()
	}

	const { savedApiKeyMask, handleApiKeyChange } = useProviderApiKeyField({
		apiKeyLength: config?.apiKeyLength,
		providerName,
		write: writeConnection,
	})
	const handleBaseUrlChange = (value: string) => {
		void writeConnection({ baseUrl: value }).catch((err) => console.error(`Failed to update ${providerName} base URL:`, err))
	}

	return (
		<div>
			<ApiKeyField
				initialValue={savedApiKeyMask}
				onChange={handleApiKeyChange}
				placeholder="Enter API Key..."
				providerName={providerName}
				signupUrl={signupUrl}
			/>

			{baseUrlField && (
				<BaseUrlField
					defaultValue={baseUrlField.defaultValue}
					initialValue={config?.baseUrl}
					label={baseUrlField.label}
					onChange={handleBaseUrlChange}
					placeholder={baseUrlField.placeholder}
				/>
			)}

			{supportsPromptCache && (
				<div
					style={{
						alignItems: "center",
						display: "flex",
						gap: 12,
						justifyContent: "space-between",
						marginTop: 12,
					}}>
					<span style={{ display: "grid", gap: 2 }}>
						<span>Prompt caching</span>
						<span style={{ color: "var(--vscode-descriptionForeground)", fontSize: 11 }}>
							Send Anthropic cache_control markers so repeated prompt prefixes are billed as cache reads. Turn off
							for endpoints that reject them or gain nothing from cache writes.
						</span>
					</span>
					<Switch
						aria-label="Prompt caching"
						checked={config?.promptCache !== false}
						onCheckedChange={(checked) => {
							void writeConnection({ promptCache: checked }).catch((err) =>
								console.error(`Failed to update ${providerName} prompt caching:`, err),
							)
						}}
						title={config?.promptCache !== false ? "Disable prompt caching" : "Enable prompt caching"}
					/>
				</div>
			)}
			<ProviderConnectionSettings config={nativeConfig ?? config} providerId={providerId} write={write} />
			{(showModelOptions || isLocalInference) && (
				<>
					<ModelPickerWithManualEntry
						allowsCustomIds={allowsCustomIds}
						error={error}
						isLoading={isLoading}
						isStale={isStale}
						models={models}
						onSelect={handleModelSelect}
						selectedModel={pickerSelection}
						selectedModelSuffix={
							isLocalInference && nativeModelIsActive && nativeConfig?.localInferenceProfile === "p1" ? " (P1)" : ""
						}
					/>

					{isLocalInference && (
						<LocalInferenceSettingsForm
							config={nativeConfig}
							modelCost={
								<LocalModelCostSettings
									disabled={!committedSelection || !nativeModelIsActive}
									key={`${providerId}:${selectedModel.modelId}`}
									modelInfo={selectedModel.modelInfo}
									onSave={(overrides) => commitModelSelection({ modelId: selectedModel.modelId, overrides })}
									overrides={fromProtobufModelOverrides(committedSelection?.overrides)}
								/>
							}
							selectedModelId={pickerSelection.modelId}
							write={write}
						/>
					)}
					{!isLocalInference && selectedModel.modelInfo.supportsReasoning === true && (
						<ReasoningEffortSelector
							currentMode={currentMode}
							onEffortChange={(effort) => {
								void write({
									reasoning: {
										enabled: effort !== "none",
										effort: effort !== "none" ? effort : undefined,
									},
								}).catch((err) => console.error(`Failed to update ${providerName} reasoning effort:`, err))
							}}
						/>
					)}

					{!isLocalInference && (
						<ModelInfoView
							isPopup={isPopup}
							modelInfo={selectedModel.modelInfo}
							selectedModelId={selectedModel.modelId}
						/>
					)}
				</>
			)}
		</div>
	)
}
