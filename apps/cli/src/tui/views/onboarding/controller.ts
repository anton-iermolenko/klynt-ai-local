import {
	getLocalProviderModels,
	getProviderConfigFields,
	type ProviderConfigFields,
	ProviderSettingsManager,
	refreshProviderModelsFromSource,
	resolveProviderConfig,
	saveLocalProviderSettings,
} from "@cline/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isChatProviderModel } from "../../../utils/chat-models";
import { isNativeLocalProvider } from "../../../utils/local-model-profiles";
import { getPersistedProviderApiKey } from "../../../utils/provider-auth";
import { listSelectableProviders } from "../../../utils/provider-catalog";
import {
	type SearchableItem,
	useSearchableList,
} from "../../components/searchable-list";
import { useTheme } from "../../hooks/use-theme";
import {
	type ProviderConfigValues,
	updateProviderConfigValue,
} from "../../utils/provider-config-values";
import { getProviderSection } from "../../utils/provider-sections";
import {
	buildHeadersPatch,
	firstFieldNeedingInput,
	formatCustomHeaders,
	formatTimeoutSeconds,
	parseCustomHeaders,
	parseTimeoutSeconds,
} from "./endpoint-fields";
import { type EndpointFieldId, FIELD_ORDER } from "./fields";
import { useOnboardingKeyboard } from "./keyboard";
import {
	DEFAULT_THINKING_LEVEL_INDEX,
	getMainMenuOptions,
	type ModelEntry,
	type OnboardingResult,
	type OnboardingStep,
	type ProviderEntry,
	type ReasoningEffort,
	type ThinkingLevel,
	toModelEntriesFromKnownModels,
	toModelEntry,
	toProviderEntry,
} from "./model";

const CUSTOM_MODEL_ID_ACTION = "__custom_model_id__";

export interface OnboardingControllerProps {
	onComplete: (result: OnboardingResult) => void;
	onExit: () => void;
	providerSettingsManager?: ProviderSettingsManager;
	/**
	 * Opens the model-settings confirmation dialog for a native local
	 * provider before onboarding finishes. Resolves when the dialog closes;
	 * onboarding proceeds to "done" either way.
	 */
	onConfirmModelSettings?: (info: {
		providerId: string;
		modelId: string;
	}) => Promise<void>;
}

export function useOnboardingController(props: OnboardingControllerProps) {
	const { onComplete } = props;
	const theme = useTheme();
	const providerSettingsManager = useMemo(
		() => props.providerSettingsManager ?? new ProviderSettingsManager(),
		[props.providerSettingsManager],
	);
	const menuOptions = useMemo(() => getMainMenuOptions(), []);
	const [step, setStep] = useState<OnboardingStep>("menu");
	const [menuSelected, setMenuSelected] = useState(0);
	const [providerSaveError, setProviderSaveError] = useState("");
	const [activeProviderId, setActiveProviderId] = useState("");
	const [activeProviderName, setActiveProviderName] = useState("");
	const [byoFields, setByoFields] = useState<ProviderConfigFields["fields"]>(
		{},
	);
	const [byoDescription, setByoDescription] = useState<string | undefined>();
	const [byoValues, setByoValues] = useState<ProviderConfigValues>({});
	const [byoHeaders, setByoHeaders] = useState("");
	const [byoTimeout, setByoTimeout] = useState("");
	const [byoFocusedField, setByoFocusedField] =
		useState<EndpointFieldId>("apiKey");

	// Provider catalog
	const [providers, setProviders] = useState<ProviderEntry[]>([]);
	const [providersLoading, setProvidersLoading] = useState(true);

	useEffect(() => {
		listSelectableProviders(providerSettingsManager)
			.then(({ providers: list }) => {
				setProviders(list.map(toProviderEntry));
			})
			.catch(() => {})
			.finally(() => setProvidersLoading(false));
	}, [providerSettingsManager]);

	const providerItems: SearchableItem[] = useMemo(
		() =>
			providers.map((p) => ({
				key: p.id,
				label: p.name,
				section: getProviderSection(p),
				searchText: `${p.name} ${p.id}`,
				rightLabel: p.hasAuth ? "\u25cf" : undefined,
				rightLabelColor: theme.accents.success,
			})),
		[providers, theme.accents.success],
	);

	const providerList = useSearchableList(providerItems);

	// Model catalog for selected provider
	const [modelEntries, setModelEntries] = useState<ModelEntry[]>([]);
	const [modelsLoading, setModelsLoading] = useState(false);
	const [modelsDefaultId, setModelsDefaultId] = useState("");
	const [customModelId, setCustomModelId] = useState("");
	const [customModelError, setCustomModelError] = useState("");

	const modelItems: SearchableItem[] = useMemo(
		() =>
			modelEntries.map((m) => ({
				key: m.id,
				label: m.name,
				searchText: `${m.name} ${m.id}`,
				rightLabel: m.id === modelsDefaultId ? "(default)" : undefined,
				rightLabelColor: "gray",
			})),
		[modelEntries, modelsDefaultId],
	);

	const createCustomModelItem = useCallback(
		(_search: string, filteredItems: SearchableItem[]) => {
			if (filteredItems.some((item) => item.key === CUSTOM_MODEL_ID_ACTION)) {
				return undefined;
			}
			return {
				key: CUSTOM_MODEL_ID_ACTION,
				label: "Create custom model ID",
				detail: "manual entry",
				searchText: "create custom model id manual entry",
			} satisfies SearchableItem;
		},
		[],
	);

	const modelList = useSearchableList(modelItems, createCustomModelItem);

	// Thinking level
	const [thinkingSelected, setThinkingSelected] = useState(
		DEFAULT_THINKING_LEVEL_INDEX,
	);
	const [selectedModelName, setSelectedModelName] = useState("");
	const [selectedModelId, setSelectedModelId] = useState("");
	const [selectedThinking, setSelectedThinking] = useState(false);
	const [selectedReasoningEffort, setSelectedReasoningEffort] = useState<
		ReasoningEffort | undefined
	>(undefined);

	const loadModelsForProvider = useCallback(
		(providerId: string) => {
			setModelsLoading(true);
			setModelEntries([]);
			refreshProviderModelsFromSource(providerSettingsManager, providerId)
				.catch(() => {})
				.then(async () => {
					const providerConfig = providerSettingsManager.getProviderConfig(
						providerId,
						{ includeKnownModels: false },
					);
					const resolved = await resolveProviderConfig(
						providerId,
						{
							loadLatestOnInit: true,
							loadPrivateOnAuth: true,
							failOnError: false,
						},
						providerConfig,
					);
					const resolvedModels = toModelEntriesFromKnownModels(
						resolved?.knownModels,
					);
					if (resolvedModels.length > 0) {
						setModelsDefaultId(resolved?.modelId ?? "");
						return resolvedModels;
					}
					const { models } = await getLocalProviderModels(
						providerId,
						providerConfig,
					);
					return models.filter(isChatProviderModel).map(toModelEntry);
				})
				.then((models) => {
					setModelEntries(models);
				})
				.catch(() => {})
				.finally(() => setModelsLoading(false));
		},
		[providerSettingsManager],
	);

	const transitionToModelPicker = useCallback(
		(providerId: string) => {
			setActiveProviderId(providerId);
			const provider = providers.find((p) => p.id === providerId);
			setActiveProviderName(provider?.name ?? providerId);
			setModelsDefaultId(provider?.defaultModelId ?? "");
			if (providerId === "openai-compatible") {
				const existing =
					providerSettingsManager.getProviderSettings(providerId);
				setCustomModelId(existing?.model ?? provider?.defaultModelId ?? "");
				setCustomModelError("");
				setStep("custom_model_id");
			} else {
				setStep("model_picker");
				loadModelsForProvider(providerId);
			}
		},
		[providers, loadModelsForProvider, providerSettingsManager],
	);

	const selectProvider = useCallback(
		(providerId: string) => {
			const provider = providers.find((p) => p.id === providerId);
			if (!provider) return;
			const config = getProviderConfigFields(provider.id);
			setActiveProviderId(provider.id);
			setActiveProviderName(provider.name);
			setByoFields(config.fields);
			setByoDescription(config.description);

			// Build initial values from existing settings. Catalog defaults
			// are deliberately NOT seeded into the inputs — they render as
			// placeholders instead, so a pre-filled field never silently
			// absorbs keystrokes meant for another field (an API key typed
			// into a prefilled Base URL used to corrupt the saved endpoint).
			const existing = providerSettingsManager.getProviderSettings(provider.id);
			const initialValues: ProviderConfigValues = {};
			if (config.fields.baseUrl) {
				initialValues.baseUrl = existing?.baseUrl?.trim() ?? "";
			}
			if (config.fields.apiKey) {
				initialValues.apiKey = existing?.apiKey?.trim() ?? "";
			}
			setByoValues(initialValues);
			// Endpoint-level fields seed from stored ProviderConfig values.
			setByoHeaders(formatCustomHeaders(existing?.headers));
			setByoTimeout(formatTimeoutSeconds(existing?.timeout));
			setProviderSaveError("");

			// Focus the first field that still needs input; fall back to the
			// first visible field when everything is pre-filled.
			const visibleCatalogFields = FIELD_ORDER.filter(
				(k) => config.fields[k] !== undefined,
			);
			setByoFocusedField(
				firstFieldNeedingInput(visibleCatalogFields, initialValues) ??
					visibleCatalogFields[0] ??
					"apiKey",
			);
			setStep("byo_apikey");
		},
		[providers, providerSettingsManager],
	);

	const saveByoConfig = useCallback(async () => {
		// No required-field validation. If credentials are missing or wrong,
		// the provider's own auth response is the authoritative error and is
		// surfaced by model discovery or the first turn. Optional endpoint
		// fields (headers, timeout) still validate their own syntax.
		const apiKey = byoValues.apiKey?.trim();
		const parsedHeaders = parseCustomHeaders(byoHeaders);
		if (parsedHeaders.error) {
			setProviderSaveError(parsedHeaders.error);
			return;
		}
		const parsedTimeout = parseTimeoutSeconds(byoTimeout);
		if (parsedTimeout.error) {
			setProviderSaveError(parsedTimeout.error);
			return;
		}

		setProviderSaveError("");
		try {
			const existingHeaders =
				providerSettingsManager.getProviderSettings(activeProviderId)?.headers;
			await saveLocalProviderSettings(providerSettingsManager, {
				providerId: activeProviderId,
				apiKey: byoFields.apiKey ? apiKey : undefined,
				baseUrl: byoFields.baseUrl ? byoValues.baseUrl?.trim() : undefined,
				// The input is the source of truth: parsed entries overwrite and
				// stored entries missing from it are cleared via empty patch values.
				headers: buildHeadersPatch(
					parsedHeaders.headers ?? {},
					existingHeaders,
				),
				timeout: parsedTimeout.timeoutMs,
			});
			transitionToModelPicker(activeProviderId);
		} catch (error) {
			setProviderSaveError(
				error instanceof Error ? error.message : String(error),
			);
		}
	}, [
		byoValues,
		byoFields,
		byoHeaders,
		byoTimeout,
		activeProviderId,
		providerSettingsManager,
		transitionToModelPicker,
	]);

	// The confirm-step callback is read through a ref so the model_settings
	// effect can depend on the step alone; parent re-renders must not
	// re-trigger (and re-open) the dialog.
	const confirmModelSettingsRef = useRef(props.onConfirmModelSettings);
	confirmModelSettingsRef.current = props.onConfirmModelSettings;

	const goToEnd = useCallback(
		(modelId: string) => {
			if (
				modelId &&
				isNativeLocalProvider(activeProviderId) &&
				confirmModelSettingsRef.current
			) {
				setStep("model_settings");
				return;
			}
			setStep("done");
		},
		[activeProviderId],
	);

	const completeModelSelection = useCallback(
		(modelId: string) => {
			const existing =
				providerSettingsManager.getProviderSettings(activeProviderId);
			providerSettingsManager.saveProviderSettings(
				{ ...(existing ?? { provider: activeProviderId }), model: modelId },
				{ setLastUsed: true },
			);
			setSelectedModelId(modelId);
			const entry = modelEntries.find((m) => m.id === modelId);
			if (entry?.supportsReasoning) {
				setSelectedModelName(entry.name);
				setThinkingSelected(DEFAULT_THINKING_LEVEL_INDEX);
				setStep("thinking_level");
			} else {
				goToEnd(modelId);
			}
		},
		[activeProviderId, goToEnd, modelEntries, providerSettingsManager],
	);

	const selectModelItem = useCallback(
		(item: SearchableItem | undefined) => {
			if (!item) return;
			if (item.key === CUSTOM_MODEL_ID_ACTION) {
				setCustomModelId("");
				setCustomModelError("");
				setStep("custom_model_id");
				return;
			}
			completeModelSelection(item.key);
		},
		[completeModelSelection],
	);

	const saveModelSelection = useCallback(() => {
		selectModelItem(modelList.selectedItem);
	}, [modelList.selectedItem, selectModelItem]);

	const saveCustomModelId = useCallback(() => {
		const modelId = customModelId.trim();
		if (!modelId) {
			setCustomModelError("Enter a model ID");
			return;
		}
		completeModelSelection(modelId);
	}, [customModelId, completeModelSelection]);

	const saveThinkingLevel = useCallback(
		(level: ThinkingLevel) => {
			const existing =
				providerSettingsManager.getProviderSettings(activeProviderId);
			if (level === "none") {
				providerSettingsManager.saveProviderSettings({
					...(existing ?? { provider: activeProviderId }),
					reasoning: { enabled: false },
				});
				setSelectedThinking(false);
				setSelectedReasoningEffort(undefined);
			} else {
				providerSettingsManager.saveProviderSettings({
					...(existing ?? { provider: activeProviderId }),
					reasoning: { enabled: true, effort: level },
				});
				setSelectedThinking(true);
				setSelectedReasoningEffort(level);
			}
			goToEnd(selectedModelId);
		},
		[activeProviderId, goToEnd, providerSettingsManager, selectedModelId],
	);

	// Model-settings confirmation for native local providers: opens the
	// dialog exactly once per entry into the step, then finishes onboarding.
	useEffect(() => {
		if (step !== "model_settings") return;
		let cancelled = false;
		void (async () => {
			try {
				await confirmModelSettingsRef.current?.({
					providerId: activeProviderId,
					modelId: selectedModelId,
				});
			} catch {
				// A failing confirmation dialog must not block onboarding.
			}
			if (!cancelled) setStep("done");
		})();
		return () => {
			cancelled = true;
		};
	}, [step, activeProviderId, selectedModelId]);
	useEffect(() => {
		if (step !== "done") return undefined;
		const timer = setTimeout(() => {
			const providerSettings =
				providerSettingsManager.getProviderSettings(activeProviderId);
			onComplete({
				providerId: activeProviderId,
				modelId: selectedModelId,
				apiKey: getPersistedProviderApiKey(activeProviderId, providerSettings),
				thinking: selectedThinking,
				reasoningEffort: selectedReasoningEffort,
			});
		}, 500);
		return () => clearTimeout(timer);
	}, [
		step,
		onComplete,
		activeProviderId,
		selectedModelId,
		selectedThinking,
		selectedReasoningEffort,
		providerSettingsManager,
	]);

	useOnboardingKeyboard({
		step,
		onExit: props.onExit,
		activeProviderId,
		menuOptions,
		menuSelected,
		providerList,
		modelList,
		thinkingSelected,
		setStep,
		setMenuSelected,
		resetByoFields: () => {
			setByoFields({});
			setByoValues({});
			setByoHeaders("");
			setByoTimeout("");
			setByoDescription(undefined);
		},
		byoFields,
		byoFocusedField,
		setByoFocusedField,
		setThinkingSelected,
		selectProvider,
		loadModelsForProvider,
		saveByoConfig,
		saveModelSelection,
		saveThinkingLevel,
	});

	return {
		activeProviderName,
		activeProviderId,
		providerSaveError,
		byoDescription,
		byoFields,
		byoFocusedField,
		byoHeaders,
		byoTimeout,
		byoValues,
		customModelError,
		customModelId,
		customModelTitle:
			activeProviderId === "openai-compatible"
				? "Set model ID"
				: "Create custom model ID",
		handleByoFieldInput: (field: EndpointFieldId, value: string) => {
			if (field === "headers") {
				setByoHeaders(value);
				return;
			}
			if (field === "timeout") {
				setByoTimeout(value);
				return;
			}
			setByoValues((prev) => updateProviderConfigValue(prev, field, value));
		},
		handleCustomModelIdInput: (value: string) => {
			setCustomModelId(value);
			setCustomModelError("");
		},
		handleModelItemSelect: selectModelItem,
		menuSelected,
		menuOptions,
		modelItems,
		modelList,
		modelsLoading,
		providerList,
		providersLoading,
		saveByoConfig,
		saveCustomModelId,
		selectedModelName,
		step,
		thinkingSelected,
	};
}
