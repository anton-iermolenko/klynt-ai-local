import {
	applyLocalModelProfile,
	COMPACTION_MODEL_PROFILE_ID,
	DEFAULT_COMPACTION_BUFFER_TOKENS,
	DEFAULT_COMPACTION_NOTES_TO_MERGE,
	DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS,
	DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
	describeEngineThinkingArguments,
	describeThinkingOffArguments,
	type EngineReasoningFormat,
	type ExecutionModelProfileId,
	ExecutionModelProfileIdSchema,
	formatEngineThinkingOffParameters,
	getEngineDescriptor,
	isEngineDefinedSetting,
	type LocalInferenceOverrideField,
	type LocalInferenceSettings,
	type LocalModelBudget,
	type LocalModelProfileId,
	LocalModelProfileIdSchema,
	localInferenceUserOverrides,
	resolveDefaultCompactionChunkSizeTokens,
	resolveDefaultThinkingBudgetTokens,
	resolveExecutionModelProfile,
	resolveExplicitCompactionMaxOutputTokens,
	resolveLocalInferenceSettings,
	resolveLocalModelBudget,
	resolveReasoningTransportFormat,
	resolveThinkingOffFormat,
	resolveTokenCountMode,
} from "@cline/shared"
import { EmptyRequest } from "@shared/proto/klynt/common"
import type { ProviderConfigResponse } from "@shared/proto/klynt/models"
import {
	CompactionRetryPromptRequest,
	type CompactionRetryPromptState,
	CompactionRetryPromptToggleRequest,
	ProbeTokenCountingRequest,
	type TokenCounterPluginEntry,
	type TokenCountingProbeResponse,
} from "@shared/proto/klynt/state"
import { FileTextIcon, InfoIcon, PenIcon, Trash2Icon } from "lucide-react"
import { type CSSProperties, type ReactNode, useContext, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { StateServiceClient } from "@/services/grpc-client"
import { ContextBudgetBreakdown } from "./ContextBudgetBreakdown"
import {
	DEFAULT_LOCAL_INFERENCE_SETTINGS_TAB,
	type LocalInferenceSettingsTab,
	LocalInferenceSettingsTabContext,
	LocalInferenceSettingsTabs,
} from "./LocalInferenceSettingsTabs"

const samplingFields = [
	["temperature", "Temperature"],
	["topP", "Top P"],
	["topK", "Top K"],
	["minP", "Min P"],
	["repeatPenalty", "Repeat penalty"],
	["presencePenalty", "Presence penalty"],
	["frequencyPenalty", "Frequency penalty"],
] as const
const grid: CSSProperties = {
	display: "grid",
	gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, max(145px, calc(50% - 8px))), 1fr))",
	gap: "12px 16px",
}
const inputStyle: CSSProperties = {
	width: "100%",
	minWidth: 0,
	boxSizing: "border-box",
	color: "var(--vscode-input-foreground)",
	background: "var(--vscode-input-background)",
	border: "1px solid var(--vscode-input-border)",
	padding: 6,
}
const hint: CSSProperties = { color: "var(--vscode-descriptionForeground)", fontSize: 12, margin: "6px 0 12px" }

export function LocalInferenceSettingsForm({
	config,
	selectedModelId,
	write,
	modelCost,
}: {
	config: ProviderConfigResponse | undefined
	selectedModelId: string
	modelCost?: ReactNode
	write: (patch: {
		localInferenceJson?: string
		localInferenceModelId: string
		localInferenceScope: string
		localInferenceProfile?: string
	}) => Promise<unknown>
}) {
	type TabSettingsState = {
		settings: LocalInferenceSettings
		drafts: Partial<Record<LocalInferenceOverrideField, string>>
	}
	const tabContext = useContext(LocalInferenceSettingsTabContext)
	const [localActiveTab, setLocalActiveTab] = useState<LocalInferenceSettingsTab>(DEFAULT_LOCAL_INFERENCE_SETTINGS_TAB)
	const activeTab = tabContext?.activeTab ?? localActiveTab
	const setActiveTab = tabContext?.setActiveTab ?? setLocalActiveTab
	const editingCompaction = activeTab === "compaction"
	const [tabStates, setTabStates] = useState<Record<LocalInferenceSettingsTab, TabSettingsState>>({
		profile: { settings: {}, drafts: {} },
		compaction: { settings: {}, drafts: {} },
	})
	const activeTabState = tabStates[activeTab]
	const settings = activeTabState.settings
	const fieldDrafts = activeTabState.drafts
	const setSettings = (next: LocalInferenceSettings) =>
		setTabStates((states) => ({
			...states,
			[activeTab]: { ...states[activeTab], settings: next },
		}))
	const setFieldDrafts = (
		updater:
			| Partial<Record<LocalInferenceOverrideField, string>>
			| ((drafts: TabSettingsState["drafts"]) => TabSettingsState["drafts"]),
	) =>
		setTabStates((states) => {
			const current = states[activeTab]
			const drafts = typeof updater === "function" ? updater(current.drafts) : updater
			return { ...states, [activeTab]: { ...current, drafts } }
		})
	const [error, setError] = useState<string>()
	const [saving, setSaving] = useState(false)
	const [migrationNoticeDismissed, setMigrationNoticeDismissed] = useState(false)
	const [tokenPlugins, setTokenPlugins] = useState<TokenCounterPluginEntry[]>([])
	const [retryPromptState, setRetryPromptState] = useState<CompactionRetryPromptState>()
	const [retryPromptBusy, setRetryPromptBusy] = useState(false)
	const [retryPromptStatus, setRetryPromptStatus] = useState<string>()
	const [retryPromptRefresh, setRetryPromptRefresh] = useState(0)
	const [autoDetectBusy, setAutoDetectBusy] = useState(false)
	const [autoDetectStatus, setAutoDetectStatus] = useState<string>()
	// biome-ignore lint/correctness/useExhaustiveDependencies: Reset profile drafts/errors on server/model changes even if JSON is identical.
	useEffect(() => {
		setTabStates((states) => ({
			...states,
			profile: { settings: config?.localInferenceJson ? JSON.parse(config.localInferenceJson) : {}, drafts: {} },
		}))
		setError(undefined)
	}, [config?.localInferenceJson, config?.localInferenceModelId, config?.localInferenceScope, config?.localInferenceProfile])
	// biome-ignore lint/correctness/useExhaustiveDependencies: Reset compaction drafts/errors on server/model changes even if JSON is identical.
	useEffect(() => {
		setTabStates((states) => ({
			...states,
			compaction: {
				settings: config?.localInferenceCompactionJson ? JSON.parse(config.localInferenceCompactionJson) : {},
				drafts: {},
			},
		}))
		setError(undefined)
	}, [
		config?.localInferenceCompactionJson,
		config?.localInferenceModelId,
		config?.localInferenceScope,
		config?.localInferenceProfile,
	])
	const descriptor = getEngineDescriptor(config?.providerId)
	const engine = descriptor?.engine ?? config?.providerId ?? ""
	const nativeCapable = descriptor?.tokenCount.kind === "tokenized"
	const tokenCountMode = resolveTokenCountMode(settings)
	// Product engines pin native counting; generic Messages endpoints may run
	// against servers without the count route, so they keep the selector.
	const forcedNativeCounting = nativeCapable && descriptor?.providerId !== "anthropic-compatible"
	// "Auto" is no longer a selectable mode: legacy auto resolves to the fixed
	// estimate for display, and the Auto-detect button picks an explicit mode.
	const effectiveTokenCountMode = forcedNativeCounting
		? "native"
		: nativeCapable
			? tokenCountMode === "auto" || tokenCountMode === undefined
				? "native"
				: tokenCountMode
			: tokenCountMode === "auto"
				? "estimate"
				: tokenCountMode
	const estimated = effectiveTokenCountMode === "estimate"
	const messagesCompatible = descriptor?.thinking.normalizeOutputConfig === true
	const selectableReasoningTransport = descriptor?.thinking.selectableReasoningTransport === true
	const reasoningFormatOptions = descriptor?.thinking.reasoningFormatOptions ?? []
	const budgetFieldOptions = descriptor?.thinking.budgetFieldOptions ?? []
	const editableSamplingFields = samplingFields
		.filter(([key]) => descriptor?.sampling.fields.includes(key) && !isEngineDefinedSetting(descriptor, key))
		.map(
			([key, fallback]) =>
				[
					key,
					key === "repeatPenalty" && descriptor?.sampling.repeatPenaltyWire === "repetition_penalty"
						? "Repetition penalty"
						: fallback,
				] as const,
		)
	const disabled = saving || !config?.localInferenceModelId || config.localInferenceModelId !== selectedModelId
	const selectedProfile = LocalModelProfileIdSchema.parse(config?.localInferenceProfile ?? "default")
	const executionProfile = resolveExecutionModelProfile(selectedProfile)
	const profile: LocalModelProfileId = editingCompaction ? COMPACTION_MODEL_PROFILE_ID : executionProfile
	const thinkingLocked = editingCompaction
	const resolvedEffective = resolveLocalInferenceSettings(
		applyLocalModelProfile({ ...(estimated ? { inputTokenCounting: false } : {}), ...settings }, profile),
	)
	const thinkingOff = thinkingLocked || resolvedEffective.thinking === false
	const effective = thinkingOff ? { ...resolvedEffective, thinking: false, thinkingBudgetTokens: 0 } : resolvedEffective
	const thinkingArguments = descriptor ? describeEngineThinkingArguments(config?.providerId, effective) : undefined
	const thinkingOffFormat = descriptor ? resolveThinkingOffFormat(descriptor, resolvedEffective.compaction) : undefined
	const thinkingOffArguments =
		descriptor && thinkingOffFormat ? describeThinkingOffArguments(descriptor, thinkingOffFormat.format) : undefined
	const effectiveReasoningFormat = descriptor
		? resolveReasoningTransportFormat(descriptor, effective.reasoningFormat)
		: undefined
	const explicitThinkingBudget =
		!thinkingOff && resolvedEffective.thinkingBudgetTokens !== undefined ? resolvedEffective.thinkingBudgetTokens : undefined
	const derivedThinkingBudget = resolveDefaultThinkingBudgetTokens(resolvedEffective.maxOutputTokens)
	const thinkingBudgetValue = thinkingOff ? 0 : (explicitThinkingBudget ?? derivedThinkingBudget)
	const editedFields = localInferenceUserOverrides(settings)
	const active = (key: LocalInferenceOverrideField) =>
		!(settings.disabledOverrides ?? []).includes(key) &&
		(editedFields.includes(key) ||
			(key.startsWith("compaction.") &&
				settings.compaction?.[key.slice(11) as keyof NonNullable<LocalInferenceSettings["compaction"]>] !== undefined))
	const activeProfileSettings: LocalInferenceSettings =
		Object.keys(tabStates.profile.settings).length > 0
			? tabStates.profile.settings
			: config?.localInferenceJson
				? JSON.parse(config.localInferenceJson)
				: {}
	const activeEffective = resolveLocalInferenceSettings(applyLocalModelProfile(activeProfileSettings, executionProfile))
	const activeProfileUserOverrides = localInferenceUserOverrides(activeProfileSettings)
	const compactionUserOverrides = localInferenceUserOverrides(settings)
	const combinedDisabledOverrides = [
		...new Set([...(activeProfileSettings.disabledOverrides ?? []), ...(settings.disabledOverrides ?? [])]),
	]
	const resolveMergedCompaction = (
		override: LocalInferenceSettings["compaction"] | undefined,
		disabled: readonly string[] = combinedDisabledOverrides,
	): LocalInferenceSettings["compaction"] | undefined => {
		const merged = { ...activeEffective.compaction, ...(override ?? {}) }
		for (const field of disabled) {
			if (field.startsWith("compaction."))
				delete merged[field.slice(11) as keyof NonNullable<LocalInferenceSettings["compaction"]>]
		}
		return Object.keys(merged).length > 0 ? merged : undefined
	}
	const budgetSettings: LocalInferenceSettings = editingCompaction
		? {
				...activeEffective,
				...settings,
				...(estimated ? { inputTokenCounting: false } : {}),
				contextWindow: activeEffective.contextWindow,
				maxOutputTokens: activeEffective.maxOutputTokens,
				userOverrides: [...new Set([...activeProfileUserOverrides, ...compactionUserOverrides])],
				disabledOverrides: combinedDisabledOverrides,
				compaction: resolveMergedCompaction(settings.compaction),
			}
		: { ...(estimated ? { inputTokenCounting: false } : {}), ...settings }
	let budget: LocalModelBudget | undefined
	let budgetError: string | undefined
	try {
		budget = resolveLocalModelBudget(budgetSettings)
		if (effective.supportsReasoning !== false && effective.thinking !== false) {
			const budgetTokens = thinkingBudgetValue
			if (budgetTokens !== undefined && (!Number.isInteger(budgetTokens) || budgetTokens <= 0))
				throw new Error("Thinking token budget must be a positive whole number.")
			if (budgetTokens !== undefined && budgetTokens >= budget.maxOutputTokens)
				throw new Error("Thinking must leave room for the answer within normal output tokens.")
			const minThinkingBudget = descriptor?.thinking.minBudgetTokens
			if (minThinkingBudget !== undefined && budgetTokens !== undefined && budgetTokens < minThinkingBudget)
				throw new Error(
					`${descriptor?.displayName ?? "ninfer-all"} Messages thinking budget must be at least ${minThinkingBudget.toLocaleString("en-US")} tokens.`,
				)
		}
	} catch (e) {
		budgetError = e instanceof Error ? e.message : String(e)
	}
	const save = async (next: LocalInferenceSettings) => {
		if (disabled || !config?.localInferenceModelId) return
		setError(undefined)
		try {
			if (next.tokenCountMode === "plugin" && !next.tokenCounterPlugin)
				throw new Error("Select a counting plugin or choose Fixed estimate.")
			if (
				next.tokenEstimateCharsPerToken !== undefined &&
				(next.tokenEstimateCharsPerToken < 1 ||
					next.tokenEstimateCharsPerToken > 16 ||
					Math.abs(next.tokenEstimateCharsPerToken * 100 - Math.round(next.tokenEstimateCharsPerToken * 100)) > 1e-6)
			)
				throw new Error("Characters per token must be from 1 to 16 with at most two decimals.")
			next = applyLocalModelProfile({ ...(estimated ? { inputTokenCounting: false } : {}), ...next }, profile)
			const validationDisabledOverrides = [
				...new Set([...(activeProfileSettings.disabledOverrides ?? []), ...(next.disabledOverrides ?? [])]),
			]
			const validationSettings: LocalInferenceSettings = editingCompaction
				? {
						...activeEffective,
						...next,
						...(estimated ? { inputTokenCounting: false } : {}),
						contextWindow: activeEffective.contextWindow,
						maxOutputTokens: activeEffective.maxOutputTokens,
						userOverrides: [...new Set([...activeProfileUserOverrides, ...localInferenceUserOverrides(next)])],
						disabledOverrides: validationDisabledOverrides,
						compaction: resolveMergedCompaction(next.compaction, validationDisabledOverrides),
					}
				: { ...(estimated ? { inputTokenCounting: false } : {}), ...next }
			resolveLocalModelBudget(validationSettings)
			setSaving(true)
			await write({
				localInferenceJson: JSON.stringify(next),
				localInferenceProfile: profile,
				localInferenceModelId: config.localInferenceModelId,
				localInferenceScope: config.localInferenceScope ?? "",
			})
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setSaving(false)
		}
	}
	const activateProfile = async (selected: ExecutionModelProfileId) => {
		if (disabled || (!editingCompaction && selected === executionProfile) || !config?.localInferenceModelId) return
		setError(undefined)
		setSaving(true)
		try {
			const scope = {
				localInferenceModelId: config.localInferenceModelId,
				localInferenceScope: config.localInferenceScope ?? "",
			}
			if (Object.keys(fieldDrafts).length) {
				resolveLocalModelBudget(settings)
				await write({ ...scope, localInferenceJson: JSON.stringify(settings), localInferenceProfile: profile })
			}
			await write({ ...scope, localInferenceProfile: selected })
			setFieldDrafts({})
			setActiveTab("profile")
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setSaving(false)
		}
	}
	const mark = (next: LocalInferenceSettings, key: LocalInferenceOverrideField, enabled = true): LocalInferenceSettings => {
		const fields = new Set(editedFields)
		const inactive = new Set(next.disabledOverrides ?? [])
		if (enabled) {
			fields.add(key)
			inactive.delete(key)
		} else fields.delete(key)
		return { ...next, userOverrides: [...fields], disabledOverrides: [...inactive] }
	}
	const commitField = (key: LocalInferenceOverrideField) => {
		if (fieldDrafts[key] === undefined) return
		setFieldDrafts((drafts) => {
			const next = { ...drafts }
			delete next[key]
			return next
		})
		void save(settings)
	}
	const numeric = (
		key: LocalInferenceOverrideField,
		label: string,
		value: number | undefined,
		caption?: string,
		options?: {
			active?: boolean
			disabled?: boolean
			transform?: (value: number) => number
		},
	) => {
		const custom = options?.active ?? active(key)
		return (
			<label key={key} style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
				<span>{label}</span>
				<input
					aria-label={label}
					disabled={disabled || options?.disabled || (thinkingLocked && key === "thinkingBudgetTokens")}
					onBlur={() => commitField(key)}
					onChange={(event) => {
						const text = event.target.value
						setFieldDrafts((drafts) => ({ ...drafts, [key]: text }))
						const value = text === "" ? undefined : Number(text)
						const storedValue = value === undefined ? undefined : (options?.transform?.(value) ?? value)
						const restoreDefault =
							value === undefined &&
							(key === "contextWindow" || key === "maxOutputTokens" || key.startsWith("compaction."))
						// Clearing a budget restores its default while retaining the old
						// number in storage; the next explicit edit activates its new value.
						let next: LocalInferenceSettings
						if (key === "compaction.rawHistoryTokens" || key === "compaction.summaryTokens") {
							// First edit converts legacy targetTokens into the two independent
							// budgets using the currently resolved values.
							const currentRaw = budget?.rawHistoryTokens ?? 0
							const currentSummary = budget?.summaryTokens ?? 0
							const compaction: NonNullable<LocalInferenceSettings["compaction"]> = { ...settings.compaction }
							delete compaction.targetTokens
							if (key === "compaction.rawHistoryTokens") {
								compaction.rawHistoryTokens = storedValue ?? settings.compaction?.rawHistoryTokens ?? currentRaw
								compaction.summaryTokens = currentSummary
							} else {
								compaction.rawHistoryTokens = currentRaw
								compaction.summaryTokens = storedValue ?? settings.compaction?.summaryTokens ?? currentSummary
							}
							next = { ...settings, compaction }
							if (restoreDefault)
								next = {
									...next,
									disabledOverrides: [...new Set([...(settings.disabledOverrides ?? []), key])],
								}
						} else
							next = restoreDefault
								? { ...settings, disabledOverrides: [...new Set([...(settings.disabledOverrides ?? []), key])] }
								: key.startsWith("compaction.")
									? { ...settings, compaction: { ...settings.compaction, [key.slice(11)]: storedValue } }
									: { ...settings, [key]: storedValue }
						setSettings(mark(next, key, value !== undefined))
					}}
					placeholder={key === "contextWindow" ? "Required" : "Server default"}
					step={samplingFields.some(([field]) => field === key) ? "any" : "1"}
					style={{
						...inputStyle,
						color: custom ? "var(--vscode-input-foreground)" : "var(--vscode-descriptionForeground)",
						fontStyle: custom ? "normal" : "italic",
					}}
					type="number"
					value={fieldDrafts[key] ?? value ?? ""}
				/>
				{caption && <span style={{ ...hint, margin: 0 }}>{caption}</span>}
			</label>
		)
	}
	const select = (
		key: "supportsVision" | "supportsTools" | "supportsReasoning" | "thinking" | "preserveThinking" | "useServerTokenCounter",
		label: string,
	) => (
		<label key={key} style={{ display: "grid", gap: 4 }}>
			<span>{label}</span>
			<select
				aria-label={label}
				disabled={disabled || (thinkingLocked && key === "thinking")}
				onChange={(event) => {
					const rawValue = event.target.value
					let updated: LocalInferenceSettings = {
						...settings,
						[key]: rawValue === "" ? undefined : rawValue === "true",
					}
					if (key === "thinking") {
						if (rawValue === "false") updated = { ...updated, thinking: false, thinkingBudgetTokens: 0 }
						else if (
							rawValue === "true" &&
							(settings.thinkingBudgetTokens === 0 || settings.thinkingBudgetTokens === undefined)
						)
							updated = { ...updated, thinking: true, thinkingBudgetTokens: undefined }
						setFieldDrafts((drafts) => {
							const copy = { ...drafts }
							delete copy.thinkingBudgetTokens
							return copy
						})
					}
					const next = mark(updated, key, rawValue !== "")
					setSettings(next)
					void save(next)
				}}
				style={{
					...inputStyle,
					fontStyle: active(key) ? "normal" : "italic",
					color: active(key) ? "var(--vscode-input-foreground)" : "var(--vscode-descriptionForeground)",
				}}
				value={effective[key] === undefined ? "" : String(effective[key])}>
				<option value="">Server default / unknown</option>
				<option value="true">{key === "thinking" || key === "preserveThinking" ? "On" : "Supported"}</option>
				<option value="false">{key === "thinking" || key === "preserveThinking" ? "Off" : "Unsupported"}</option>
			</select>
		</label>
	)
	useEffect(() => {
		let cancelled = false
		const client = StateServiceClient as unknown as {
			getTokenCounterPlugins?: (request: EmptyRequest) => Promise<{ plugins: TokenCounterPluginEntry[] }>
		}
		if (typeof client.getTokenCounterPlugins !== "function") return
		void client
			.getTokenCounterPlugins(EmptyRequest.create())
			.then((response) => {
				if (!cancelled) setTokenPlugins(response.plugins ?? [])
			})
			.catch(() => {
				if (!cancelled) setTokenPlugins([])
			})
		return () => {
			cancelled = true
		}
	}, [])
	// biome-ignore lint/correctness/useExhaustiveDependencies: refresh state when engine or explicit refresh changes.
	useEffect(() => {
		if (!engine || !editingCompaction) {
			setRetryPromptState(undefined)
			setRetryPromptStatus(undefined)
			return
		}
		setRetryPromptStatus(undefined)
		let cancelled = false
		const client = StateServiceClient as unknown as {
			getCompactionRetryPrompt?: (request: CompactionRetryPromptRequest) => Promise<CompactionRetryPromptState>
		}
		if (typeof client.getCompactionRetryPrompt !== "function") return
		void client
			.getCompactionRetryPrompt(CompactionRetryPromptRequest.create({ engine }))
			.then((state) => {
				if (!cancelled) setRetryPromptState(state)
			})
			.catch(() => {
				if (!cancelled) setRetryPromptState(undefined)
			})
		return () => {
			cancelled = true
		}
	}, [engine, editingCompaction, retryPromptRefresh])
	const updateTokenCountMode = (mode: LocalInferenceSettings["tokenCountMode"]) => {
		if (!mode) return
		let next = mark({ ...settings, tokenCountMode: mode }, "tokenCountMode", true)
		if (mode === "plugin" && !next.tokenCounterPlugin && tokenPlugins[0]) {
			next = { ...next, tokenCounterPlugin: tokenPlugins[0].id }
		}
		setSettings(next)
		void save(next)
	}
	const selectTokenCounterPlugin = (pluginId: string) => {
		let next: LocalInferenceSettings
		if (!pluginId) {
			next = mark(
				{
					...settings,
					tokenCounterPlugin: undefined,
					tokenCountMode: tokenCountMode === "plugin" ? "estimate" : tokenCountMode,
				},
				"tokenCountMode",
				true,
			)
		} else {
			next = mark({ ...settings, tokenCountMode: "plugin", tokenCounterPlugin: pluginId }, "tokenCountMode", true)
		}
		setSettings(next)
		void save(next)
	}
	const runTokenCountAutoDetect = async () => {
		const client = StateServiceClient as unknown as {
			probeLocalInferenceTokenCounting?: (request: ProbeTokenCountingRequest) => Promise<TokenCountingProbeResponse>
		}
		if (typeof client.probeLocalInferenceTokenCounting !== "function") return
		setAutoDetectBusy(true)
		setError(undefined)
		setAutoDetectStatus(undefined)
		try {
			const response = await client.probeLocalInferenceTokenCounting(
				ProbeTokenCountingRequest.create({
					providerId: config?.providerId ?? engine,
					modelId: selectedModelId,
					localInferenceJson: JSON.stringify(settings),
				}),
			)
			if (response.status === "present") {
				updateTokenCountMode("native")
				setAutoDetectStatus("Native counting is supported — selected Native.")
				return
			}
			const isDeepSeekModel = /deepseek/i.test(selectedModelId)
			const deepSeekPlugin = tokenPlugins.find(
				(plugin) => /deepseek/i.test(plugin.id) || /deepseek/i.test(plugin.displayName),
			)
			if (isDeepSeekModel && deepSeekPlugin) {
				selectTokenCounterPlugin(deepSeekPlugin.id)
				setAutoDetectStatus(
					`No native counting found — selected the ${deepSeekPlugin.displayName} plugin for this DeepSeek model.`,
				)
			} else {
				updateTokenCountMode("estimate")
				setAutoDetectStatus(
					isDeepSeekModel && !deepSeekPlugin
						? "No native counting found and no DeepSeek tokenizer plugin is installed — using Fixed estimate."
						: "No native counting found — using Fixed estimate.",
				)
			}
		} catch (e) {
			updateTokenCountMode("estimate")
			setAutoDetectStatus(`Counting probe failed (${e instanceof Error ? e.message : String(e)}); using Fixed estimate.`)
		} finally {
			setAutoDetectBusy(false)
		}
	}
	const toggleRetryPrompt = async (enabled: boolean) => {
		const client = StateServiceClient as unknown as {
			setCompactionRetryPromptEnabled?: (request: CompactionRetryPromptToggleRequest) => Promise<CompactionRetryPromptState>
		}
		if (!engine || typeof client.setCompactionRetryPromptEnabled !== "function") return
		setRetryPromptBusy(true)
		setError(undefined)
		setRetryPromptStatus(undefined)
		try {
			const next = await client.setCompactionRetryPromptEnabled(
				CompactionRetryPromptToggleRequest.create({ engine, enabled }),
			)
			setRetryPromptState(next)
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setRetryPromptBusy(false)
		}
	}
	const editRetryPrompt = async () => {
		const client = StateServiceClient as unknown as {
			editCompactionRetryPrompt?: (request: CompactionRetryPromptRequest) => Promise<unknown>
		}
		if (!engine || typeof client.editCompactionRetryPrompt !== "function") return
		setRetryPromptBusy(true)
		setError(undefined)
		setRetryPromptStatus(undefined)
		try {
			await client.editCompactionRetryPrompt(CompactionRetryPromptRequest.create({ engine }))
			setRetryPromptRefresh((value) => value + 1)
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setRetryPromptBusy(false)
		}
	}
	const deleteRetryPrompt = async () => {
		const client = StateServiceClient as unknown as {
			deleteCompactionRetryPrompt?: (request: CompactionRetryPromptRequest) => Promise<CompactionRetryPromptState>
		}
		if (!engine || typeof client.deleteCompactionRetryPrompt !== "function") return
		if (!window.confirm("Delete custom compaction retry prompt?")) return
		setRetryPromptBusy(true)
		setError(undefined)
		setRetryPromptStatus(undefined)
		try {
			const next = await client.deleteCompactionRetryPrompt(CompactionRetryPromptRequest.create({ engine }))
			setRetryPromptState(next)
			setRetryPromptStatus("Custom prompt file removed — built-in prompt is in use.")
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setRetryPromptBusy(false)
		}
	}
	const updateThinkingOffFormat = (value: string) => {
		const key = "compaction.thinkingOffFormat" as const
		const compaction = { ...settings.compaction }
		const selected = thinkingOffFormat?.options?.find((candidate) => candidate === value)
		let next: LocalInferenceSettings
		if (!selected) {
			delete compaction.thinkingOffFormat
			next = {
				...settings,
				compaction: Object.keys(compaction).length > 0 ? compaction : undefined,
				disabledOverrides: [...new Set([...(settings.disabledOverrides ?? []), key])],
			}
			next = mark(next, key, false)
		} else {
			compaction.thinkingOffFormat = selected
			next = mark({ ...settings, compaction }, key, true)
		}
		setSettings(next)
		void save(next)
	}
	const compactionExplicitMaxOutput = editingCompaction
		? resolveExplicitCompactionMaxOutputTokens(settings, activeEffective.contextWindow)
		: undefined
	const compactionMaxOutputValue = editingCompaction
		? (compactionExplicitMaxOutput ?? budget?.summaryTokens)
		: effective.maxOutputTokens
	const compactionRawFieldValue = budget?.rawHistoryTokens
	const thinkingFormatOptionLabel = (value: string) =>
		value === "reasoning-max-tokens"
			? "reasoning.max_tokens"
			: messagesCompatible && value === "thinking"
				? "thinking.budget_tokens"
				: messagesCompatible && value === "reasoning-effort"
					? "output_config.effort"
					: value
	// Thinking-off options must read exactly like the wire arguments compaction
	// sends, so reuse the same descriptor strings as the selected-argument text.
	const thinkingOffOptionLabel = (value: EngineReasoningFormat) =>
		descriptor ? describeThinkingOffArguments(descriptor, value).arguments : value
	const compactionMarginValue =
		budget?.marginTokens ?? (estimated ? DEFAULT_COMPACTION_BUFFER_TOKENS : DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS)
	const tokenCountingDescription = "Counts tokens before input is sent so Klynt knows when to compact."
	const showMigrationNotice = config?.localInferenceP2MigrationNotice === true && !migrationNoticeDismissed
	const dismissMigrationNotice = async () => {
		setMigrationNoticeDismissed(true)
		try {
			await StateServiceClient.acknowledgeLocalInferenceP2Migration(EmptyRequest.create())
		} catch {
			setMigrationNoticeDismissed(false)
		}
	}
	return (
		<fieldset disabled={disabled} style={{ border: "none", padding: 0, marginTop: 16, minWidth: 0 }}>
			<legend style={{ fontWeight: 600 }}>Model context & compaction</legend>
			{showMigrationNotice && (
				<div role="status" style={{ ...hint, display: "flex", gap: 8, alignItems: "center", marginTop: 0 }}>
					<span>
						Compaction now runs automatically. Your previous Compaction selection is no longer a chat profile; you are
						on Default.
					</span>
					<button
						aria-label="Dismiss Compaction migration notice"
						disabled={disabled}
						onClick={() => void dismissMigrationNotice()}
						type="button">
						Dismiss
					</button>
				</div>
			)}
			<LocalInferenceSettingsTabs activeTab={activeTab} disabled={disabled} onTabChange={setActiveTab} />
			{activeTab === "profile" ? (
				<div
					aria-labelledby="local-inference-tab-profile"
					id="local-inference-panel-profile"
					role="tabpanel"
					style={{ minWidth: 0 }}>
					<div
						aria-label="Model profiles"
						role="group"
						style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "8px 0 12px" }}>
						{ExecutionModelProfileIdSchema.options.map((id) => (
							<button
								aria-pressed={executionProfile === id}
								disabled={disabled || executionProfile === id}
								key={id}
								onClick={() => void activateProfile(id)}
								onMouseDown={(event) => event.preventDefault()}
								style={{
									flex: "1 1 100px",
									padding: "6px 8px",
									cursor: "pointer",
									border: "1px solid var(--vscode-button-border, transparent)",
									background:
										executionProfile === id
											? "var(--vscode-button-background)"
											: "var(--vscode-button-secondaryBackground)",
									color:
										executionProfile === id
											? "var(--vscode-button-foreground)"
											: "var(--vscode-button-secondaryForeground)",
								}}
								title={
									id === "default"
										? "Use this model's Default settings"
										: "Activate saved settings; first use copies Default"
								}
								type="button">
								{id === "default" ? "Default" : "Profile 1"}
							</button>
						))}
					</div>
					<p style={hint}>
						Grey italic: server/calculated defaults. Normal: your overrides. Clear a value to use its default.
					</p>
					<div style={grid}>
						{numeric("contextWindow", "Maximum context size", effective.contextWindow, "Measured in tokens")}
						{numeric(
							"maxOutputTokens",
							"Maximum output tokens",
							effective.maxOutputTokens,
							"Shared with thinking budget",
						)}
						{descriptor?.thinking.supportsThinkingBudget !== false && effective.supportsReasoning !== false && (
							<label style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
								<span>Thinking token budget</span>
								<input
									aria-label="Thinking token budget"
									disabled={disabled || thinkingOff}
									onBlur={() => commitField("thinkingBudgetTokens")}
									onChange={(event) => {
										const text = event.target.value
										setFieldDrafts((drafts) => ({ ...drafts, thinkingBudgetTokens: text }))
										const value = text === "" ? undefined : Number(text)
										setSettings(
											mark(
												{ ...settings, thinkingBudgetTokens: value },
												"thinkingBudgetTokens",
												value !== undefined,
											),
										)
									}}
									placeholder="0"
									step="1"
									style={{
										...inputStyle,
										color:
											thinkingOff || explicitThinkingBudget !== undefined
												? "var(--vscode-input-foreground)"
												: "var(--vscode-descriptionForeground)",
										fontStyle: thinkingOff || explicitThinkingBudget !== undefined ? "normal" : "italic",
									}}
									type="number"
									value={thinkingOff ? 0 : (fieldDrafts.thinkingBudgetTokens ?? thinkingBudgetValue ?? "")}
								/>
								{thinkingOff && <span style={{ ...hint, margin: 0 }}>Thinking is off, so the budget is 0.</span>}
							</label>
						)}
					</div>
					{modelCost}
					{budget && budget.targetTokens < budget.overheadTokens + budget.summaryTokens && (
						<p style={{ ...hint, color: "var(--vscode-editorWarning-foreground)" }}>
							Compaction target subtotal is smaller than the instruction allowance plus summarized history budget
							(no raw history budget remains).
						</p>
					)}
					<details style={{ marginTop: 16 }}>
						<summary style={{ cursor: "pointer", fontWeight: 600 }}>Advanced settings</summary>
						{effective.supportsReasoning !== false && (
							<>
								<h4 style={{ marginTop: 12 }}>Thinking controls</h4>
								<div style={grid}>
									{selectableReasoningTransport && select("thinking", "Thinking")}
									{descriptor?.thinking.supportsPreserveThinking === true &&
										select("preserveThinking", "Preserve thinking history")}
								</div>
							</>
						)}
						{descriptor?.apiStyle === "ollama-chat" && (
							<p style={hint}>
								Ollama supports thinking on/off and model-specific effort levels, but has no thinking token
								budget. Some models cannot disable thinking; Ollama uses their lowest supported level.
							</p>
						)}
						{effective.supportsReasoning !== false && (selectableReasoningTransport || descriptor) && (
							<section aria-label="Reasoning transport" style={{ marginTop: 16 }}>
								{selectableReasoningTransport ? (
									<>
										<p style={hint}>
											Choose the reasoning fields your server accepts for this endpoint.
											{messagesCompatible
												? " The thinking format uses Messages thinking.budget_tokens and supports adaptive thinking. The reasoning-effort format uses output_config.effort."
												: " The thinking format requires a token budget when enabled. The reasoning-effort format requires an effort."}
										</p>
										{effectiveReasoningFormat === "reasoning-max-tokens" && (
											<p style={hint}>
												Sends reasoning.max_tokens or reasoning.effort. Choose a token budget or an
												effort, not both. OpenRouter may translate token budgets to effort levels for
												models without a hard token cap.
											</p>
										)}
										<div style={grid}>
											{descriptor?.thinking.supportsReasoningEffort !== false && (
												<label style={{ display: "grid", gap: 4 }}>
													<span>Reasoning effort</span>
													<input
														aria-label="Reasoning effort"
														onBlur={() => commitField("reasoningEffort")}
														onChange={(event) => {
															const value = event.target.value
															setFieldDrafts((drafts) => ({ ...drafts, reasoningEffort: value }))
															setSettings(
																mark(
																	{ ...settings, reasoningEffort: value || undefined },
																	"reasoningEffort",
																	!!value,
																),
															)
														}}
														placeholder="Server default"
														style={{
															...inputStyle,
															fontStyle: active("reasoningEffort") ? "normal" : "italic",
															color: active("reasoningEffort")
																? "var(--vscode-input-foreground)"
																: "var(--vscode-descriptionForeground)",
														}}
														value={effective.reasoningEffort ?? ""}
													/>
												</label>
											)}
											{descriptor &&
												!isEngineDefinedSetting(descriptor, "reasoningFormat") &&
												reasoningFormatOptions.length > 0 && (
													<label style={{ display: "grid", gap: 4 }}>
														<span>Thinking request format</span>
														<select
															aria-label="Thinking request format"
															disabled={disabled}
															onChange={(event) => {
																const selected = reasoningFormatOptions.find(
																	(option) => option === event.target.value,
																)
																if (!selected) return
																const next = mark(
																	{ ...settings, reasoningFormat: selected },
																	"reasoningFormat",
																)
																setSettings(next)
																void save(next)
															}}
															style={inputStyle}
															value={effectiveReasoningFormat ?? ""}>
															{reasoningFormatOptions.map((value) => (
																<option key={value} value={value}>
																	{thinkingFormatOptionLabel(value)}
																</option>
															))}
														</select>
													</label>
												)}
											{descriptor &&
												!isEngineDefinedSetting(descriptor, "thinkingBudgetField") &&
												budgetFieldOptions.length > 0 && (
													<label style={{ display: "grid", gap: 4 }}>
														<span>Thinking budget field</span>
														<select
															aria-label="Thinking budget field"
															disabled={
																disabled || effectiveReasoningFormat === "reasoning-max-tokens"
															}
															onChange={(event) => {
																const selected = budgetFieldOptions.find(
																	(option) => option === event.target.value,
																)
																if (!selected) return
																const next = mark(
																	{ ...settings, thinkingBudgetField: selected },
																	"thinkingBudgetField",
																)
																setSettings(next)
																void save(next)
															}}
															style={inputStyle}
															value={effective.thinkingBudgetField ?? "none"}>
															{budgetFieldOptions.map((value) => (
																<option key={value} value={value}>
																	{value}
																</option>
															))}
														</select>
													</label>
												)}
										</div>
									</>
								) : (
									<>
										<div style={{ ...grid, alignItems: "start" }}>
											{descriptor?.thinking.supportsReasoningEffort !== false && (
												<label style={{ display: "grid", gap: 4 }}>
													<span>Reasoning effort</span>
													<input
														aria-label="Reasoning effort"
														onBlur={() => commitField("reasoningEffort")}
														onChange={(event) => {
															const value = event.target.value
															setFieldDrafts((drafts) => ({ ...drafts, reasoningEffort: value }))
															setSettings(
																mark(
																	{ ...settings, reasoningEffort: value || undefined },
																	"reasoningEffort",
																	!!value,
																),
															)
														}}
														placeholder="Server default"
														style={{
															...inputStyle,
															fontStyle: active("reasoningEffort") ? "normal" : "italic",
															color: active("reasoningEffort")
																? "var(--vscode-input-foreground)"
																: "var(--vscode-descriptionForeground)",
														}}
														value={effective.reasoningEffort ?? ""}
													/>
												</label>
											)}
											<label style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
												<span>Thinking</span>
												<select
													aria-label="Thinking"
													disabled={disabled}
													onChange={(event) => {
														const checked = event.target.value === "on"
														let updated: LocalInferenceSettings = { ...settings, thinking: checked }
														if (!checked)
															updated = { ...updated, thinking: false, thinkingBudgetTokens: 0 }
														else if (
															settings.thinkingBudgetTokens === 0 ||
															settings.thinkingBudgetTokens === undefined
														) {
															updated = {
																...updated,
																thinking: true,
																thinkingBudgetTokens: undefined,
															}
															setFieldDrafts((drafts) => {
																const copy = { ...drafts }
																delete copy.thinkingBudgetTokens
																return copy
															})
														}
														const next = mark(updated, "thinking", true)
														setSettings(next)
														void save(next)
													}}
													style={inputStyle}
													value={effective.thinking !== false ? "on" : "off"}>
													<option value="on">On</option>
													<option value="off">Off</option>
												</select>
											</label>
										</div>
										{(thinkingArguments?.budgetArgument !== undefined || !thinkingOffFormat?.selectable) && (
											<div
												style={{
													display: "grid",
													gap: 4,
													alignContent: "start",
													minWidth: 0,
													overflowWrap: "anywhere",
													marginTop: 12,
												}}>
												<span style={{ fontWeight: 600 }}>Engine wire format</span>
												{thinkingArguments?.budgetArgument && (
													<p style={{ margin: 0 }}>
														Budget setting: <code>{thinkingArguments.budgetArgument}</code>
													</p>
												)}
												{!thinkingOffFormat?.selectable && (
													<p style={{ margin: 0 }}>
														Thinking off sends:{" "}
														<code>{formatEngineThinkingOffParameters(config?.providerId)}</code>
													</p>
												)}
											</div>
										)}
									</>
								)}
							</section>
						)}
						<h4 style={{ marginTop: 16 }}>Sampling & penalties</h4>
						<div style={grid}>
							{editableSamplingFields.map(([key, label]) => numeric(key, label, effective[key]))}
						</div>
						<h4 style={{ marginTop: 16 }}>Model capabilities</h4>
						<div style={grid}>
							{select("supportsVision", "Image inputs")}
							{select("supportsTools", "Tool calling")}
							{select("supportsReasoning", "Reasoning support")}
						</div>
					</details>
				</div>
			) : (
				<div
					aria-labelledby="local-inference-tab-compaction"
					id="local-inference-panel-compaction"
					role="tabpanel"
					style={{ minWidth: 0 }}>
					<p style={hint}>
						Compaction (Non-Thinking): thinking is always off; these settings are shared for compaction and do not
						change your chat profiles.
					</p>
					<p style={hint}>
						Grey italic: server/calculated defaults. Normal: your overrides. Clear a value to use its default.
					</p>
					<div style={grid}>
						{numeric(
							"compaction.rawHistoryTokens",
							"Raw history budget",
							compactionRawFieldValue,
							"Messages retained",
						)}
						{numeric("compaction.summaryTokens", "Summarized history budget", budget?.summaryTokens)}
					</div>
					{budget && <ContextBudgetBreakdown budget={budget} />}
					<details style={{ marginTop: 16 }}>
						<summary style={{ cursor: "pointer", fontWeight: 600 }}>Advanced settings</summary>
						<div style={{ marginTop: 12 }}>
							<div style={grid}>
								{numeric(
									"compaction.chunkSizeTokens",
									"Raw History Compaction Chunk Size",
									effective.compaction?.chunkSizeTokens ??
										resolveDefaultCompactionChunkSizeTokens(activeEffective.contextWindow),
								)}
							</div>
							<div style={{ ...grid, marginTop: 12 }}>
								{numeric(
									"maxOutputTokens",
									"Max compacted note size",
									compactionMaxOutputValue,
									"Applied to each raw history chunk and merged note",
									{
										active: editingCompaction
											? compactionExplicitMaxOutput !== undefined
											: active("maxOutputTokens"),
									},
								)}
								{numeric(
									"compaction.notesToMerge",
									"Notes to merge",
									effective.compaction?.notesToMerge ?? DEFAULT_COMPACTION_NOTES_TO_MERGE,
									"Minimum 2",
								)}
							</div>
						</div>
						{engine && (
							<section aria-label="Token counting" data-testid="token-counting-section" style={{ marginTop: 16 }}>
								<h4>Token counting</h4>
								<p style={hint}>{tokenCountingDescription}</p>
								{forcedNativeCounting ? (
									<div style={grid}>
										<label style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
											<span>Token counting mode</span>
											<input
												aria-label="Token counting mode"
												disabled
												readOnly
												style={{ ...inputStyle, fontStyle: "normal" }}
												type="text"
												value="Native"
											/>
										</label>
										{numeric("compaction.bufferTokens", "Counting margin", compactionMarginValue)}
									</div>
								) : (
									<>
										<div
											style={{
												display: "grid",
												gap: 4,
												alignContent: "start",
												minWidth: 0,
												maxWidth: 360,
											}}>
											<span>Token counting mode</span>
											<div style={{ display: "flex", gap: 8, alignItems: "center" }}>
												<select
													aria-label="Token counting mode"
													disabled={disabled}
													onChange={(event) =>
														updateTokenCountMode(
															event.target.value as LocalInferenceSettings["tokenCountMode"],
														)
													}
													style={{ ...inputStyle, flex: 1, minWidth: 0 }}
													value={effectiveTokenCountMode}>
													{nativeCapable && <option value="native">Native</option>}
													<option value="estimate">Fixed estimate</option>
													<option value="plugin">Counting plugin</option>
												</select>
												<Button
													data-testid="token-counting-auto-detect-button"
													disabled={disabled || autoDetectBusy}
													onClick={() => void runTokenCountAutoDetect()}
													size="sm"
													type="button"
													variant="secondary">
													{autoDetectBusy ? "Detecting…" : "Auto-detect"}
												</Button>
											</div>
											{autoDetectStatus && (
												<p
													data-testid="token-counting-auto-detect-status"
													role="status"
													style={{ ...hint, margin: 0 }}>
													{autoDetectStatus}
												</p>
											)}
										</div>
										<div style={{ ...grid, marginTop: 12 }}>
											<div style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
												{numeric("compaction.bufferTokens", "Counting margin", compactionMarginValue)}
												{estimated && (
													<span style={{ ...hint, margin: 0 }}>
														Tokens reserved in case the server counts more input than the local
														estimate
													</span>
												)}
											</div>
											{effectiveTokenCountMode === "estimate" &&
												numeric(
													"tokenEstimateCharsPerToken",
													"Characters per token (fixed estimate)",
													effective.tokenEstimateCharsPerToken ??
														DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
													"From 1 to 16 with up to two decimals",
												)}
											{effectiveTokenCountMode === "plugin" && (
												<label style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
													<span>Counting plugin</span>
													<select
														aria-label="Counting plugin"
														disabled={disabled}
														onChange={(event) => selectTokenCounterPlugin(event.target.value)}
														style={inputStyle}
														value={settings.tokenCounterPlugin ?? ""}>
														<option value="">None (use fixed estimate)</option>
														{tokenPlugins.map((plugin) => (
															<option key={`${plugin.pluginName}:${plugin.id}`} value={plugin.id}>
																{plugin.displayName} ({plugin.pluginName})
															</option>
														))}
													</select>
												</label>
											)}
										</div>
									</>
								)}
							</section>
						)}
						{engine && (
							<section
								aria-label="Compaction retry prompt"
								data-testid="compaction-retry-prompt-section"
								style={{ marginTop: 16 }}>
								<h4>Compaction retry prompt</h4>
								<div className="flex items-center gap-2 rounded bg-text-block-background px-2 py-1.5 mb-2">
									<span className="flex flex-1 items-center gap-1.5 min-w-0 overflow-hidden">
										<FileTextIcon className="size-4 shrink-0 opacity-80" />
										<span className="truncate">Custom prompt</span>
										<Tooltip>
											<TooltipTrigger asChild className="cursor-help">
												<InfoIcon className="size-[0.85rem] shrink-0 opacity-70" />
											</TooltipTrigger>
											<TooltipContent>
												Used only on compaction retry attempts for {engine}. Enabling seeds a Markdown
												file with placeholders {"{{"}maxWords{"}}"}, {"{{"}maxChars{"}}"}, {"{{"}
												targetTokens{"}}"}, {"{{"}summaryTokens{"}}"}. Deleting removes the file from disk
												and disables the custom prompt; Edit seeds the built-in prompt when the file is
												absent.
											</TooltipContent>
										</Tooltip>
									</span>
									<div className="flex shrink-0 items-center gap-1">
										<Switch
											aria-label="Custom prompt"
											checked={retryPromptState?.enabled ?? false}
											disabled={retryPromptBusy}
											onCheckedChange={(checked) => void toggleRetryPrompt(checked)}
											title={retryPromptState?.enabled ? "Disable custom prompt" : "Enable custom prompt"}
										/>
										<Button
											aria-label="Edit custom prompt"
											disabled={retryPromptBusy}
											onClick={() => void editRetryPrompt()}
											size="xs"
											title="Edit custom prompt"
											type="button"
											variant="icon">
											<PenIcon />
										</Button>
										<Button
											aria-label="Delete custom prompt"
											disabled={retryPromptBusy || !retryPromptState?.exists}
											onClick={() => void deleteRetryPrompt()}
											size="xs"
											title="Delete custom prompt"
											type="button"
											variant="icon">
											<Trash2Icon />
										</Button>
									</div>
								</div>
								{retryPromptState?.enabled && retryPromptState.usingBuiltin && (
									<p role="status" style={{ ...hint, color: "var(--vscode-editorWarning-foreground)" }}>
										{retryPromptState.fallbackReason === "missing"
											? "Custom prompt file missing — using built-in; use Edit to create."
											: `Custom prompt file is ${retryPromptState.fallbackReason ?? "unavailable"} — using built-in; use Edit to fix.`}
									</p>
								)}
								{retryPromptStatus && (
									<p
										data-testid="compaction-retry-prompt-status"
										role="status"
										style={{ ...hint, color: "var(--vscode-foreground)" }}>
										{retryPromptStatus}
									</p>
								)}
							</section>
						)}
						{descriptor && thinkingOffFormat?.selectable && thinkingOffFormat.options?.length ? (
							<section aria-label="Thinking-off forcing parameters" style={{ marginTop: 16 }}>
								<h4 style={{ marginBottom: 4 }}>Thinking-off forcing parameters</h4>
								<label style={{ display: "grid", gap: 4, maxWidth: 320 }}>
									<span>Thinking off format</span>
									<select
										aria-label="Thinking off format"
										disabled={disabled}
										onChange={(event) => updateThinkingOffFormat(event.target.value)}
										style={inputStyle}
										value={
											resolvedEffective.compaction?.thinkingOffFormat &&
											thinkingOffFormat.options?.includes(resolvedEffective.compaction.thinkingOffFormat)
												? resolvedEffective.compaction.thinkingOffFormat
												: ""
										}>
										<option value="">
											Default ({thinkingOffOptionLabel(thinkingOffFormat.defaultFormat)})
										</option>
										{thinkingOffFormat.options.map((value) => (
											<option key={value} value={value}>
												{thinkingOffOptionLabel(value)}
											</option>
										))}
									</select>
								</label>
								{thinkingOffArguments?.warning && (
									<p role="status" style={{ ...hint, color: "var(--vscode-editorWarning-foreground)" }}>
										{thinkingOffArguments.warning}
									</p>
								)}
								<p style={hint}>
									Compaction always applies this thinking-off format and never lets thinking consume the summary
									budget.
								</p>
							</section>
						) : descriptor ? (
							<section aria-label="Thinking-off forcing parameters" style={{ marginTop: 16 }}>
								<h4 style={{ marginBottom: 4 }}>Thinking-off forcing parameters</h4>
								<code style={{ fontSize: 12 }}>{formatEngineThinkingOffParameters(config?.providerId)}</code>
								<p style={hint}>Compaction always sends this engine-defined form.</p>
							</section>
						) : null}
						<h4 style={{ marginTop: 16 }}>Sampling & penalties</h4>
						<div style={grid}>
							{editableSamplingFields.map(([key, label]) => numeric(key, label, effective[key]))}
						</div>
					</details>
				</div>
			)}
			{(error ?? budgetError) && (
				<p role="alert" style={{ color: "var(--vscode-errorForeground)" }}>
					{error ?? budgetError}
				</p>
			)}
		</fieldset>
	)
}
