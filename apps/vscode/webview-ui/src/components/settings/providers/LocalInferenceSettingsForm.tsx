import {
	applyLocalModelProfile,
	COMPACTION_MODEL_PROFILE_ID,
	DEFAULT_COMPACTION_BUFFER_TOKENS,
	DEFAULT_COMPACTION_NOTES_TO_MERGE,
	DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS,
	DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
	type ExecutionModelProfileId,
	ExecutionModelProfileIdSchema,
	formatEngineThinkingOffParameters,
	getEngineDescriptor,
	hasLocalInferenceTokenCounter,
	isEngineDefinedSetting,
	type LocalInferenceOverrideField,
	type LocalInferenceSettings,
	type LocalModelBudget,
	type LocalModelProfileId,
	type TokenCountProbeStatus,
	LocalModelProfileIdSchema,
	localInferenceUserOverrides,
	resolveDefaultCompactionChunkSizeTokens,
	resolveDefaultThinkingBudgetTokens,
	resolveExecutionModelProfile,
	resolveLocalInferenceSettings,
	resolveLocalModelBudget,
	resolveTokenCountMode,
	usesNativeTokenBudget,
} from "@cline/shared"
import { EmptyRequest } from "@shared/proto/cline/common"
import type { ProviderConfigResponse } from "@shared/proto/cline/models"
import {
	CompactionRetryPromptRequest,
	type CompactionRetryPromptState,
	CompactionRetryPromptToggleRequest,
	ProbeTokenCountingRequest,
	type TokenCountingProbeResponse,
	type TokenCounterPluginEntry,
} from "@shared/proto/cline/state"
import { type CSSProperties, type ReactNode, useContext, useEffect, useState } from "react"
import { StateServiceClient } from "@/services/grpc-client"
import {
	DEFAULT_LOCAL_INFERENCE_SETTINGS_TAB,
	LocalInferenceSettingsTabContext,
	type LocalInferenceSettingsTab,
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
const format = (value: number) => Math.floor(value).toLocaleString()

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
	const [probe, setProbe] = useState<TokenCountingProbeResponse>()
	const [probeBusy, setProbeBusy] = useState(false)
	const [probeRefresh, setProbeRefresh] = useState(0)
	const [tokenPlugins, setTokenPlugins] = useState<TokenCounterPluginEntry[]>([])
	const [retryPromptState, setRetryPromptState] = useState<CompactionRetryPromptState>()
	const [retryPromptBusy, setRetryPromptBusy] = useState(false)
	const [retryPromptRefresh, setRetryPromptRefresh] = useState(0)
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
	const tokenCountMode = resolveTokenCountMode(settings)
	const estimated =
		!usesNativeTokenBudget(settings) ||
		(tokenCountMode !== "plugin" &&
			!hasLocalInferenceTokenCounter(
				config?.providerId ?? "",
				settings,
				probe?.status as TokenCountProbeStatus | undefined,
			))
	const messagesCompatible = descriptor?.thinking.normalizeOutputConfig === true
	const showReasoningTransport = descriptor?.thinking.reasoningFormatOptions !== undefined
	const editableSamplingFields = samplingFields.filter(
		([key]) => descriptor?.sampling.fields.includes(key) && !isEngineDefinedSetting(descriptor, key),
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
	let budget: LocalModelBudget | undefined
	let budgetError: string | undefined
	try {
		budget = resolveLocalModelBudget({ ...(estimated ? { inputTokenCounting: false } : {}), ...settings })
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
				(!Number.isInteger(next.tokenEstimateCharsPerToken) ||
					next.tokenEstimateCharsPerToken < 1 ||
					next.tokenEstimateCharsPerToken > 16)
			)
				throw new Error("Characters per token must be a whole number from 1 to 16.")
			next = applyLocalModelProfile({ ...(estimated ? { inputTokenCounting: false } : {}), ...next }, profile)
			resolveLocalModelBudget(next)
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
	const numeric = (key: LocalInferenceOverrideField, label: string, value: number | undefined, caption?: string) => {
		const custom = active(key)
		return (
			<label key={key} style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
				<input
					aria-label={label}
					disabled={disabled || (thinkingLocked && (key === "thinkingBudgetTokens" || key === "maxOutputTokens"))}
					onBlur={() => commitField(key)}
					onChange={(event) => {
						const text = event.target.value
						setFieldDrafts((drafts) => ({ ...drafts, [key]: text }))
						const value = text === "" ? undefined : Number(text)
						const restoreDefault =
							value === undefined &&
							(key === "contextWindow" || key === "maxOutputTokens" || key.startsWith("compaction."))
						// Clearing a budget restores its default while retaining the old
						// number in storage; the next explicit edit activates its new value.
						const next = restoreDefault
							? { ...settings, disabledOverrides: [...new Set([...(settings.disabledOverrides ?? []), key])] }
							: key.startsWith("compaction.")
								? { ...settings, compaction: { ...settings.compaction, [key.slice(11)]: value } }
								: { ...settings, [key]: value }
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
				<span>{caption ?? label}</span>
			</label>
		)
	}
	const select = (
		key: "supportsVision" | "supportsTools" | "supportsReasoning" | "thinking" | "preserveThinking" | "useServerTokenCounter",
		label: string,
	) => (
		<label key={key} style={{ display: "grid", gap: 4 }}>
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
			<span>{label}</span>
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
	// biome-ignore lint/correctness/useExhaustiveDependencies: probe inputs are explicit; settings json is read at trigger time.
	useEffect(() => {
		if (!engine || !config?.localInferenceModelId || editingCompaction) {
			setProbe(undefined)
			return
		}
		let cancelled = false
		const client = StateServiceClient as unknown as {
			probeLocalInferenceTokenCounting?: (request: ProbeTokenCountingRequest) => Promise<TokenCountingProbeResponse>
		}
		if (typeof client.probeLocalInferenceTokenCounting !== "function") return
		setProbeBusy(true)
		void client
			.probeLocalInferenceTokenCounting(
				ProbeTokenCountingRequest.create({
					providerId: config.providerId,
					modelId: config.localInferenceModelId,
					localInferenceJson: JSON.stringify(settings),
				}),
			)
			.then((result) => {
				if (!cancelled) setProbe(result)
			})
			.catch(() => {
				if (!cancelled) setProbe({ status: "unreachable", elapsedMs: 0, engine } as TokenCountingProbeResponse)
			})
			.finally(() => {
				if (!cancelled) setProbeBusy(false)
			})
		return () => {
			cancelled = true
		}
	}, [
		engine,
		config?.providerId,
		config?.localInferenceModelId,
		config?.baseUrl,
		settings.tokenCountMode,
		settings.useServerTokenCounter,
		editingCompaction,
		probeRefresh,
	])
	// biome-ignore lint/correctness/useExhaustiveDependencies: refresh state when engine or explicit refresh changes.
	useEffect(() => {
		if (!engine || !editingCompaction) {
			setRetryPromptState(undefined)
			return
		}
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
	const toggleRetryPrompt = async (enabled: boolean) => {
		const client = StateServiceClient as unknown as {
			setCompactionRetryPromptEnabled?: (request: CompactionRetryPromptToggleRequest) => Promise<CompactionRetryPromptState>
		}
		if (!engine || typeof client.setCompactionRetryPromptEnabled !== "function") return
		setRetryPromptBusy(true)
		setError(undefined)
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
		try {
			await client.editCompactionRetryPrompt(CompactionRetryPromptRequest.create({ engine }))
			setRetryPromptRefresh((value) => value + 1)
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setRetryPromptBusy(false)
		}
	}
	const resetRetryPrompt = async () => {
		const client = StateServiceClient as unknown as {
			resetCompactionRetryPrompt?: (request: CompactionRetryPromptRequest) => Promise<CompactionRetryPromptState>
		}
		if (!engine || typeof client.resetCompactionRetryPrompt !== "function") return
		if (!window.confirm("Reset the compaction retry prompt to the built-in seed?")) return
		setRetryPromptBusy(true)
		setError(undefined)
		try {
			const next = await client.resetCompactionRetryPrompt(CompactionRetryPromptRequest.create({ engine }))
			setRetryPromptState(next)
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setRetryPromptBusy(false)
		}
	}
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
						{numeric("contextWindow", "Maximum context size (tokens)", effective.contextWindow)}
						{numeric("maxOutputTokens", "Normal output tokens (including thinking)", effective.maxOutputTokens)}
						{descriptor?.thinking.supportsThinkingBudget !== false && effective.supportsReasoning !== false && (
							<label style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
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
								<span>Thinking token budget</span>
								{!thinkingOff && explicitThinkingBudget === undefined && (
									<span style={{ ...hint, margin: 0 }}>
										Default:{" "}
										{thinkingBudgetValue !== undefined ? format(thinkingBudgetValue) : "65% of output"} (65%
										of normal output)
									</span>
								)}
								{thinkingOff && <span style={{ ...hint, margin: 0 }}>Thinking is off, so the budget is 0.</span>}
							</label>
						)}
					</div>
					{modelCost}
					{budget && budget.targetTokens < budget.overheadTokens + budget.summaryTokens && (
						<p style={{ ...hint, color: "var(--vscode-editorWarning-foreground)" }}>
							Compaction target subtotal is smaller than the instruction allowance plus summarized history budget.
						</p>
					)}
					{engine && (
						<section aria-label="Token counting" data-testid="token-counting-section" style={{ marginTop: 16 }}>
							<h4>Token counting</h4>
							<p style={hint}>
								Counts input tokens before requests and compaction. Counting present uses native endpoint counts
								with a 128-token default margin; counting not supported keeps a fixed estimate (default 3
								characters per token) or a counting plugin.
							</p>
							<div style={grid}>
								<label style={{ display: "grid", gap: 4 }}>
									<select
										aria-label="Token counting mode"
										disabled={disabled}
										onChange={(event) =>
											updateTokenCountMode(event.target.value as LocalInferenceSettings["tokenCountMode"])
										}
										style={inputStyle}
										value={tokenCountMode}>
										<option value="auto">Auto (native when available)</option>
										<option value="native">Native counting</option>
										<option value="estimate">Fixed estimate</option>
										<option value="plugin">Counting plugin</option>
									</select>
									<span>Token counting mode</span>
								</label>
								{(tokenCountMode === "estimate" ||
									tokenCountMode === "plugin" ||
									probe?.status === "not_supported" ||
									probe?.status === "invalid_response") &&
									numeric(
										"tokenEstimateCharsPerToken",
										"Characters per token (fixed estimate)",
										effective.tokenEstimateCharsPerToken ?? DEFAULT_TOKEN_ESTIMATE_CHARS_PER_TOKEN,
										"Whole number 1-16; default 3.",
									)}
								{(tokenCountMode === "estimate" ||
									tokenCountMode === "plugin" ||
									probe?.status === "not_supported" ||
									probe?.status === "invalid_response") && (
									<label style={{ display: "grid", gap: 4 }}>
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
										<span>Counting plugin</span>
									</label>
								)}
							</div>
							{descriptor?.tokenCount.kind === "bounded" && (
								<>
									<div style={grid}>{select("useServerTokenCounter", "LiteLLM server token counter")}</div>
									<p style={hint}>
										Uses /utils/token_counter for complete messages and tools. LiteLLM can estimate counts;
										conservative margins remain enabled. A failed declared counter stops the request.
									</p>
								</>
							)}
							{numeric(
								"compaction.bufferTokens",
								"Counting margin (tokens)",
								effective.compaction?.bufferTokens ??
									(estimated ? DEFAULT_COMPACTION_BUFFER_TOKENS : DEFAULT_NATIVE_COMPACTION_BUFFER_TOKENS),
								estimated
									? "Tokens reserved in case the server counts more input than the local estimate. Default: 2,048."
									: "Adjustment if preflight and final token counts differ.",
							)}
							<p data-testid="token-counting-status" role={probe || probeBusy ? "status" : undefined} style={hint}>
								{probeBusy
									? "Checking token counting…"
									: probe?.status === "present"
										? probe.source === "bounded"
											? "Counting present (bounded input tokens)."
											: "Counting present (exact input tokens; default margin 128 tokens)."
										: probe?.status === "not_supported"
											? "Counting not supported by this endpoint. Choose Fixed estimate or a counting plugin."
											: probe?.status === "auth_error"
												? `Counting check could not authenticate (HTTP ${probe.httpStatus ?? "401/403"}); keeping the configured mode.`
												: probe?.status === "invalid_response"
													? "Counting endpoint returned an invalid response. Choose Fixed estimate or a plugin."
													: probe?.status === "unreachable"
														? "Counting endpoint unreachable or timed out; keeping the configured mode. Retry when ready."
														: descriptor?.tokenCount.kind === "none"
															? "Counting not supported by this engine. Using the fixed estimate unless a plugin is selected."
															: "Counting has not been checked yet."}
							</p>
							<button
								data-testid="token-counting-probe-button"
								disabled={disabled || probeBusy}
								onClick={() => setProbeRefresh((value) => value + 1)}
								type="button">
								Test counting
							</button>
						</section>
					)}
					<details style={{ marginTop: 16 }}>
						<summary style={{ cursor: "pointer", fontWeight: 600 }}>Advanced settings</summary>
						{effective.supportsReasoning !== false && (
							<>
								<h4>Thinking controls</h4>
								<div style={grid}>
									{select("thinking", "Thinking")}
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
						{effective.supportsReasoning !== false &&
							(showReasoningTransport || descriptor?.thinking.supportsReasoningEffort !== false) && (
								<>
									<h4>Provider-specific reasoning transport</h4>
									{showReasoningTransport && (
										<>
											<p style={hint}>
												Choose the reasoning fields your server accepts for this endpoint.
												{messagesCompatible
													? " The thinking format uses Messages thinking.budget_tokens and supports adaptive thinking. The reasoning-effort format uses output_config.effort."
													: " The thinking format requires a token budget when enabled. The reasoning-effort format requires an effort."}
											</p>
											{effective.reasoningFormat === "reasoning-max-tokens" && (
												<p style={hint}>
													Sends reasoning.max_tokens or reasoning.effort. Choose a token budget or an
													effort, not both. OpenRouter may translate token budgets to effort levels for
													models without a hard token cap.
												</p>
											)}
										</>
									)}
									<div style={grid}>
										{descriptor?.thinking.supportsReasoningEffort !== false && (
											<label style={{ display: "grid", gap: 4 }}>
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
												<span>Reasoning effort</span>
											</label>
										)}
										{showReasoningTransport &&
											(
												[
													[
														"reasoningFormat",
														"Thinking request format",
														messagesCompatible
															? ["thinking", "reasoning-effort", "none"]
															: [
																	"chat-template",
																	"thinking",
																	"reasoning-effort",
																	"reasoning-max-tokens",
																	"none",
																],
													],
													[
														"thinkingBudgetField",
														"Thinking budget field",
														[
															"none",
															"thinking_budget",
															"thinking_token_budget",
															"reasoning_budget_tokens",
														],
													],
												] as const
											)
												.filter(([key]) => !isEngineDefinedSetting(descriptor, key))
												.map(([key, label, values]) => (
													<label key={key} style={{ display: "grid", gap: 4 }}>
														<select
															aria-label={label}
															disabled={
																disabled ||
																(key === "thinkingBudgetField" &&
																	effective.reasoningFormat === "reasoning-max-tokens")
															}
															onChange={(event) => {
																const next = mark({ ...settings, [key]: event.target.value }, key)
																setSettings(next)
																void save(next)
															}}
															style={inputStyle}
															value={
																effective[key] ??
																(key === "reasoningFormat"
																	? (descriptor?.thinking.defaultReasoningFormat ??
																		"chat-template")
																	: "none")
															}>
															{values.map((value) => (
																<option key={value} value={value}>
																	{value === "reasoning-max-tokens"
																		? "reasoning.max_tokens"
																		: messagesCompatible && value === "thinking"
																			? "thinking.budget_tokens"
																			: messagesCompatible && value === "reasoning-effort"
																				? "output_config.effort"
																				: value}
																</option>
															))}
														</select>
														<span>{label}</span>
													</label>
												))}
									</div>
								</>
							)}
						<h4>Sampling & penalties</h4>
						<div style={grid}>
							{editableSamplingFields.map(([key, label]) => numeric(key, label, effective[key]))}
						</div>
						<h4 style={{ marginTop: 32 }}>Model capabilities</h4>
						<div style={grid}>
							{select("supportsVision", "Image inputs")}
							{select("supportsTools", "Tool calling")}
							{select("supportsReasoning", "Reasoning support")}
						</div>
					</details>
					<p style={hint}>
						Input counting:{" "}
						{estimated
							? "estimated; 2,048 tokens per image. Estimation can trigger compaction earlier."
							: tokenCountMode === "plugin"
								? "plugin counting; approximate plugin counts use estimate-style margins and never reject requests."
								: "native preflight; counting errors stop the request."}
					</p>
				</div>
			) : (
				<div
					aria-labelledby="local-inference-tab-compaction"
					id="local-inference-panel-compaction"
					role="tabpanel"
					style={{ minWidth: 0 }}>
					<p style={hint}>
						Compaction (Non-Thinking): thinking is always off and the summary output is fixed to the selected
						profile's history summary size while editing these settings.
					</p>
					<p style={hint}>
						Grey italic: server/calculated defaults. Normal: your overrides. Clear a value to use its default.
					</p>
					<div style={grid}>
						<label style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
							<input
								aria-label="Compaction summary output tokens (read-only)"
								disabled
								readOnly
								style={{ ...inputStyle, fontStyle: "normal" }}
								type="number"
								value={budget?.summaryTokens ?? ""}
							/>
							<span>Compaction summary output tokens (read-only)</span>
						</label>
						{numeric(
							"compaction.chunkSizeTokens",
							"Compaction chunk size (tokens)",
							effective.compaction?.chunkSizeTokens ??
								resolveDefaultCompactionChunkSizeTokens(effective.contextWindow),
						)}
						{numeric(
							"compaction.notesToMerge",
							"Notes to merge (2-8)",
							effective.compaction?.notesToMerge ?? DEFAULT_COMPACTION_NOTES_TO_MERGE,
						)}
					</div>
					{budget && budget.targetTokens < budget.overheadTokens + budget.summaryTokens && (
						<p style={{ ...hint, color: "var(--vscode-editorWarning-foreground)" }}>
							Compaction target subtotal is smaller than the instruction allowance plus summarized history budget.
						</p>
					)}
					<section aria-label="Thinking-off forcing parameters" style={{ marginTop: 12 }}>
						<h4 style={{ marginBottom: 4 }}>Thinking-off forcing parameters (read-only)</h4>
						<code style={{ fontSize: 12 }}>{formatEngineThinkingOffParameters(config?.providerId)}</code>
						<p style={hint}>
							Compaction always sends this engine-defined thinking-off form and never lets thinking consume the
							summary budget.
						</p>
					</section>
					{engine && (
						<section
							aria-label="Compaction retry prompt"
							data-testid="compaction-retry-prompt-section"
							style={{ marginTop: 16 }}>
							<h4>Compaction retry prompt</h4>
							<p style={hint}>
								Override the prompt used only on compaction retry attempts for {engine}. Enabling seeds a Markdown
								file with placeholders {"{{"}maxWords{"}}"}, {"{{"}maxChars{"}}"}, {"{{"}targetTokens{"}}"},{" "}
								{"{{"}summaryTokens{"}}"}; resetting restores the built-in seed.
							</p>
							<label style={{ display: "flex", gap: 8, alignItems: "center" }}>
								<input
									aria-label="Override compaction retry prompt"
									checked={retryPromptState?.enabled ?? false}
									disabled={retryPromptBusy}
									onChange={(event) => void toggleRetryPrompt(event.target.checked)}
									type="checkbox"
								/>
								<span>Use custom retry prompt</span>
							</label>
							{retryPromptState && (
								<>
									<p style={hint}>
										File: <code>{retryPromptState.path}</code>
										{retryPromptState.exists && retryPromptState.bytes !== undefined
											? ` · ${Number(retryPromptState.bytes).toLocaleString("en-US")} bytes`
											: ""}
										{retryPromptState.exists && retryPromptState.modifiedMs !== undefined
											? ` · modified ${new Date(Number(retryPromptState.modifiedMs)).toLocaleString()}`
											: ""}
									</p>
									{retryPromptState.enabled && retryPromptState.usingBuiltin && (
										<p role="status" style={{ ...hint, color: "var(--vscode-editorWarning-foreground)" }}>
											{retryPromptState.fallbackReason === "missing"
												? "Override file missing — using built-in; Edit to create."
												: `Override file is ${retryPromptState.fallbackReason ?? "unavailable"} — using built-in; Edit to fix.`}
										</p>
									)}
									<div style={{ display: "flex", gap: 8, marginTop: 8 }}>
										<button disabled={retryPromptBusy} onClick={() => void editRetryPrompt()} type="button">
											Edit
										</button>
										<button disabled={retryPromptBusy} onClick={() => void resetRetryPrompt()} type="button">
											Reset to built-in
										</button>
									</div>
								</>
							)}
						</section>
					)}
					<h4>Sampling & penalties</h4>
					<div style={grid}>{editableSamplingFields.map(([key, label]) => numeric(key, label, effective[key]))}</div>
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
