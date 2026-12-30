import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import {
	applyLocalModelProfile,
	DEFAULT_LOCAL_OUTPUT_TOKENS,
	getEngineDescriptor,
	LEGACY_COMPACTION_PROFILE_ID,
	type LocalInferenceOverrideField,
	type LocalInferenceSettings,
	type LocalModelProfileId,
	LocalModelProfileIdSchema,
	resolveDefaultLocalOutputTokens,
	resolveExecutionModelProfile,
	resolveExplicitCompactionMaxOutputTokens,
	resolveLocalModelLimits,
} from "@cline/shared";
import { resolveProviderSettingsPath } from "@cline/shared/storage";
import { getProviderAuthHandler } from "../../auth/provider-auth-registry";
import { sdkDebug } from "../../logging/early-logger";
import {
	emptyStoredProviderSettings,
	type ProviderConfig,
	type ProviderSettings,
	ProviderSettingsSchemaTyped as ProviderSettingsSchema,
	type ProviderTokenSource,
	type StoredProviderSettings,
	StoredProviderSettingsSchema,
	type ToProviderConfigOptions,
	toProviderConfig,
	type VoiceInputSettings,
	VoiceInputSettingsSchema,
} from "../../types/provider-settings";
import { getLiveModelsCatalog } from "../llms/provider-defaults";
import {
	getLocalModelDefaults,
	localInferenceModelInfo,
	localModelProfileKey,
} from "../providers/local-inference-discovery";
import {
	applyLocalModelLimits,
	ensureCustomProvidersLoadedSync,
	registerConfiguredProvidersFromSettings,
} from "../providers/local-provider-registry";
import {
	normalizePersistedProviderId,
	normalizeStoredProviderSettingsAliases,
} from "./provider-settings-normalization";

function nowIso(): string {
	return new Date().toISOString();
}

export interface ProviderSettingsManagerOptions {
	filePath?: string;
}

export interface SaveProviderSettingsOptions {
	/** Activate a saved slot for the currently selected native model. */
	localModelProfile?: LocalModelProfileId;
	setLastUsed?: boolean;
	tokenSource?: ProviderTokenSource;
}

/**
 * A pasted credential can carry invisible control or format characters (BOM,
 * zero-width spaces, bidirectional marks) that make the provider reject it
 * with a 401 indistinguishable from a genuinely wrong key — while masked
 * rendering hides the corruption from the user. Strip those characters and
 * surrounding whitespace from every credential-bearing field before the
 * value is persisted.
 */
const INVISIBLE_CHARS = /[\p{Cc}\p{Cf}]/gu;

function sanitizeSecret(value: string | undefined): string | undefined {
	if (typeof value !== "string") {
		return value;
	}
	const cleaned = value.replace(INVISIBLE_CHARS, "").trim();
	return cleaned.length > 0 ? cleaned : undefined;
}

function sanitizeCredentialFields(
	settings: ProviderSettings,
): ProviderSettings {
	const next: ProviderSettings = {
		...settings,
		apiKey: sanitizeSecret(settings.apiKey),
	};
	if (settings.auth) {
		next.auth = {
			...settings.auth,
			apiKey: sanitizeSecret(settings.auth.apiKey),
			accessToken: sanitizeSecret(settings.auth.accessToken),
			refreshToken: sanitizeSecret(settings.auth.refreshToken),
		};
	}
	if (settings.aws) {
		next.aws = {
			...settings.aws,
			accessKey: sanitizeSecret(settings.aws.accessKey),
			secretKey: sanitizeSecret(settings.aws.secretKey),
			sessionToken: sanitizeSecret(settings.aws.sessionToken),
		};
	}
	if (settings.gcp) {
		next.gcp = {
			...settings.gcp,
			projectId: sanitizeSecret(settings.gcp.projectId),
			region: sanitizeSecret(settings.gcp.region),
		};
	}
	if (settings.sap) {
		next.sap = {
			...settings.sap,
			clientId: sanitizeSecret(settings.sap.clientId),
			clientSecret: sanitizeSecret(settings.sap.clientSecret),
		};
	}
	if (settings.headers) {
		next.headers = Object.fromEntries(
			Object.entries(settings.headers).map(([name, value]) => [
				name,
				value.replace(INVISIBLE_CHARS, "").trim(),
			]),
		);
	}
	return next;
}

const LEGACY_COMPACTION_SETTING_FIELDS = [
	"bufferTokens",
	"targetTokens",
	"rawHistoryTokens",
	"summaryTokens",
	"maxTargetTokens",
	"preserveRecentTokens",
	"chunkSizeTokens",
	"notesToMerge",
	"thinkingOffFormat",
] as const;
const TOKEN_COUNTING_SETTING_FIELDS = [
	"tokenCountMode",
	"tokenCounterPlugin",
	"tokenEstimateCharsPerToken",
	"useServerTokenCounter",
] as const;

/**
 * Fold a legacy "Compaction (Non-Thinking)" profile (`p2`) into an execution
 * profile. Compaction is not a profile: its settings belong to Default and
 * Profile 1. Only compaction settings (budgets, thinking-off format and the
 * compacted summary output cap) and token-counting settings carry over; the
 * legacy profile's model settings (context window, thinking, sampling) are
 * ignored, and the execution profile's own model settings are never copied
 * into the legacy slot.
 */
/**
 * Legacy Compaction (p2) slots stored their explicit summary output cap as the
 * profile's top-level `maxOutputTokens` (with provenance) rather than under
 * `compaction`. Recover that cap for migration only.
 */
function legacyCompactionOutputCap(
	legacy: LocalInferenceSettings,
): number | undefined {
	const value = legacy.maxOutputTokens;
	if (!Number.isSafeInteger(value) || (value as number) <= 0) return undefined;
	if ((legacy.disabledOverrides ?? []).includes("maxOutputTokens"))
		return undefined;
	if (legacy.userOverrides !== undefined)
		return legacy.userOverrides.includes("maxOutputTokens") ? value : undefined;
	const inheritedDefault =
		legacy.serverDefaults?.maxOutputTokens ??
		resolveDefaultLocalOutputTokens(legacy.contextWindow) ??
		DEFAULT_LOCAL_OUTPUT_TOKENS;
	return value === inheritedDefault ? undefined : value;
}

function mergeLegacyCompactionProfile(
	profile: LocalInferenceSettings,
	legacy: LocalInferenceSettings,
): { settings: LocalInferenceSettings; changed: boolean } {
	const legacyDisabled = new Set<string>(legacy.disabledOverrides ?? []);
	const next: LocalInferenceSettings = { ...profile };
	const compaction: NonNullable<LocalInferenceSettings["compaction"]> = {
		...(profile.compaction ?? {}),
	};
	const migrated = new Set<LocalInferenceOverrideField>();
	const disabledToAdd = new Set<LocalInferenceOverrideField>();
	let changed = false;
	for (const field of LEGACY_COMPACTION_SETTING_FIELDS) {
		const key = `compaction.${field}` as LocalInferenceOverrideField;
		if (legacyDisabled.has(key)) {
			if (compaction[field] !== undefined) {
				delete compaction[field];
				changed = true;
			}
			disabledToAdd.add(key);
			continue;
		}
		const value = legacy.compaction?.[field];
		if (value !== undefined && compaction[field] === undefined) {
			(compaction as Record<string, unknown>)[field] = value;
			migrated.add(key);
		}
	}
	if (legacyDisabled.has("compaction.maxOutputTokens")) {
		if (compaction.maxOutputTokens !== undefined) {
			delete compaction.maxOutputTokens;
			changed = true;
		}
		disabledToAdd.add("compaction.maxOutputTokens");
	} else if (legacyDisabled.has("maxOutputTokens")) {
		if (compaction.maxOutputTokens !== undefined) {
			delete compaction.maxOutputTokens;
			changed = true;
		}
		disabledToAdd.add("compaction.maxOutputTokens");
	} else {
		const explicitCap =
			resolveExplicitCompactionMaxOutputTokens(legacy) ??
			legacyCompactionOutputCap(legacy);
		if (explicitCap !== undefined && compaction.maxOutputTokens === undefined) {
			compaction.maxOutputTokens = explicitCap;
			migrated.add("compaction.maxOutputTokens");
		}
	}
	if (
		compaction !== profile.compaction &&
		JSON.stringify(compaction) !== JSON.stringify(profile.compaction ?? {})
	) {
		next.compaction =
			Object.keys(compaction).length > 0 ? compaction : undefined;
		changed = true;
	}
	for (const field of TOKEN_COUNTING_SETTING_FIELDS) {
		if (legacyDisabled.has(field)) {
			if (next[field] !== undefined) {
				delete next[field];
				changed = true;
			}
			disabledToAdd.add(field);
			continue;
		}
		const value = legacy[field];
		if (value !== undefined && next[field] === undefined) {
			(next as Record<string, unknown>)[field] = value;
			migrated.add(field);
		}
	}
	if (migrated.size > 0) {
		next.userOverrides = [
			...new Set([...(profile.userOverrides ?? []), ...migrated]),
		];
		changed = true;
	}
	if (disabledToAdd.size > 0) {
		next.disabledOverrides = [
			...new Set([...(profile.disabledOverrides ?? []), ...disabledToAdd]),
		];
		changed = true;
	}
	return { settings: next, changed };
}

function normalizeLocalProfiles(state: StoredProviderSettings): {
	state: StoredProviderSettings;
	changed: boolean;
} {
	let migratedFromP2 = false;
	let changed = false;
	for (const [providerId, entry] of Object.entries(state.providers)) {
		if (!getEngineDescriptor(providerId)) continue;
		const activeKey = entry.settings.model
			? localModelProfileKey(entry.settings.baseUrl, entry.settings.model)
			: undefined;
		for (const [key, slots] of Object.entries(
			entry.localModelProfileSlots ?? {},
		)) {
			const legacy = slots.p2;
			if (legacy) {
				const defaultProfile =
					entry.localModelProfiles?.[key] ??
					((slots.selected === "default" ||
						slots.selected === LEGACY_COMPACTION_PROFILE_ID) &&
					key === activeKey
						? entry.settings.localInference
						: undefined) ??
					{};
				const mergedDefault = mergeLegacyCompactionProfile(
					defaultProfile,
					legacy,
				);
				if (mergedDefault.changed) {
					entry.localModelProfiles = {
						...(entry.localModelProfiles ?? {}),
						[key]: mergedDefault.settings,
					};
					if (
						key === activeKey &&
						(slots.selected === "default" ||
							slots.selected === LEGACY_COMPACTION_PROFILE_ID)
					)
						entry.settings.localInference = mergedDefault.settings;
					changed = true;
				}
				if (slots.p1) {
					const mergedP1 = mergeLegacyCompactionProfile(slots.p1, legacy);
					if (mergedP1.changed) {
						slots.p1 = mergedP1.settings;
						if (key === activeKey && slots.selected === "p1")
							entry.settings.localInference = mergedP1.settings;
						changed = true;
					}
				}
				delete slots.p2;
				changed = true;
				migratedFromP2 = true;
			}
			if (slots.selected === LEGACY_COMPACTION_PROFILE_ID) {
				slots.selected = "default";
				if (key === activeKey)
					entry.settings.localInference =
						entry.localModelProfiles?.[key] ??
						entry.settings.localInference ??
						{};
				migratedFromP2 = true;
				changed = true;
			}
			if (slots.p1 && "profileId" in slots.p1) {
				slots.p1 = applyLocalModelProfile(slots.p1, "p1");
				changed = true;
			}
		}
		for (const [key, settings] of Object.entries(
			entry.localModelProfiles ?? {},
		)) {
			if ("profileId" in settings) {
				entry.localModelProfiles![key] = applyLocalModelProfile(
					settings,
					"default",
				);
				changed = true;
			}
		}
		if (entry.settings.model && entry.settings.localInference) {
			if ("profileId" in entry.settings.localInference) {
				entry.settings.localInference = applyLocalModelProfile(
					entry.settings.localInference,
					entry.localModelProfileSlots?.[activeKey ?? ""]?.selected ??
						"default",
				);
				changed = true;
			}
		}
	}
	if (migratedFromP2) state.localInferenceP2ExecutionMigrated = true;
	return { state, changed };
}

export class ProviderSettingsManager {
	private readonly filePath: string;

	constructor(options: ProviderSettingsManagerOptions = {}) {
		this.filePath = options.filePath ?? resolveProviderSettingsPath();
		ensureCustomProvidersLoadedSync(this);
		registerConfiguredProvidersFromSettings(this.read());
		// Harden permissions on any existing file at startup so that
		// pre-existing installations are also protected (best-effort; no-op on Windows).
		if (existsSync(this.filePath)) {
			try {
				chmodSync(this.filePath, 0o600);
			} catch {
				// Ignore — Windows does not support POSIX chmod.
			}
		}
	}

	getFilePath(): string {
		return this.filePath;
	}

	read(): StoredProviderSettings {
		if (!existsSync(this.filePath)) {
			return emptyStoredProviderSettings();
		}

		try {
			const raw = readFileSync(this.filePath, "utf8");
			const parsed = JSON.parse(raw) as unknown;
			const result = StoredProviderSettingsSchema.safeParse(parsed);
			if (result.success) {
				const normalized = normalizeStoredProviderSettingsAliases(result.data);
				const pendingBeforeMigration =
					normalized.localInferenceP2ExecutionMigrated === true;
				const { changed } = normalizeLocalProfiles(normalized);
				const newlyPendingNotice =
					normalized.localInferenceP2ExecutionMigrated === true &&
					!pendingBeforeMigration;
				if (changed || newlyPendingNotice) {
					try {
						this.write(normalized);
					} catch {
						// Keep serving the migrated in-memory view; retry persistence on next read/write.
					}
				}
				registerConfiguredProvidersFromSettings(normalized);
				sdkDebug(
					`providers.read providers=[${Object.keys(normalized.providers).join(",")}] lastUsed=${normalized.lastUsedProvider ?? "none"}`,
				);
				return normalized;
			}
		} catch {
			// Invalid content falls back to a clean state.
		}

		return emptyStoredProviderSettings();
	}

	write(state: StoredProviderSettings): void {
		const { state: normalized } = normalizeLocalProfiles(
			normalizeStoredProviderSettingsAliases(
				StoredProviderSettingsSchema.parse(state),
			),
		);
		const dir = dirname(this.filePath);
		if (!existsSync(dir)) {
			mkdirSync(dir, { recursive: true, mode: 0o700 });
		}
		// Stage to a pid-unique temp file and rename into place. Concurrent
		// Cline processes (CLI, extension, hub) share this file; a bare
		// writeFileSync lets readers catch a partial file, which read() treats
		// as empty settings — indistinguishable from being logged out.
		const tempPath = `${this.filePath}.${process.pid}.tmp`;
		try {
			writeFileSync(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, {
				encoding: "utf8",
				mode: 0o600,
			});
			renameSync(tempPath, this.filePath);
		} catch (error) {
			rmSync(tempPath, { force: true });
			throw error;
		}
		// Restrict file to owner-only read/write (best-effort; no-op on Windows).
		try {
			chmodSync(this.filePath, 0o600);
		} catch {
			// Ignore — Windows does not support POSIX chmod.
		}
		registerConfiguredProvidersFromSettings(normalized);
	}

	saveProviderSettings(
		settings: unknown,
		options: SaveProviderSettingsOptions = {},
	): StoredProviderSettings {
		const validatedSettings = sanitizeCredentialFields(
			ProviderSettingsSchema.parse(settings),
		);
		validatedSettings.provider = normalizePersistedProviderId(
			validatedSettings.provider,
		) as typeof validatedSettings.provider;
		const previous = this.read();
		const providerId = validatedSettings.provider;
		const shouldSetLastUsed = options.setLastUsed !== false;
		const previousEntry = previous.providers[providerId];
		const localModelProfiles = { ...previousEntry?.localModelProfiles };
		const localModelProfileSlots = structuredClone(
			previousEntry?.localModelProfileSlots ?? {},
		);
		if (
			options.localModelProfile !== undefined &&
			!getEngineDescriptor(providerId)
		)
			throw new Error("Model profiles require a native local provider");
		if (getEngineDescriptor(providerId)) {
			const old = previousEntry?.settings;
			const oldKey = old?.model
				? localModelProfileKey(old.baseUrl, old.model)
				: undefined;
			if (old && oldKey) {
				const selected = localModelProfileSlots[oldKey]?.selected ?? "default";
				if (selected === "default")
					localModelProfiles[oldKey] = old.localInference ?? {};
				else
					localModelProfileSlots[oldKey][selected] = old.localInference ?? {};
			}
			if (validatedSettings.model) {
				const model = validatedSettings.model;
				const key = localModelProfileKey(
					validatedSettings.baseUrl,
					validatedSettings.model,
				);
				const slots = localModelProfileSlots[key] ?? {
					selected: "default" as const,
				};
				const selected =
					options.localModelProfile !== undefined
						? LocalModelProfileIdSchema.parse(options.localModelProfile)
						: slots.selected;
				const targetSlot = selected;
				const submittedLocalInference = validatedSettings.localInference;
				const modelChanged = oldKey !== key;
				const slotChanged = targetSlot !== slots.selected;
				const defaults = () =>
					localModelProfiles[key] ??
					mergeLocalDefaults(
						getLocalModelDefaults(validatedSettings.baseUrl, model, providerId),
						{
							...(getEngineDescriptor(providerId)?.tokenCount.kind !==
							"tokenized"
								? { inputTokenCounting: false }
								: {}),
							...(oldKey === undefined || oldKey === key
								? {
										contextWindow: validatedSettings.contextWindow,
										maxOutputTokens: validatedSettings.maxTokens,
										thinking: validatedSettings.reasoning?.enabled,
										reasoningEffort: validatedSettings.reasoning?.effort,
										thinkingBudgetTokens:
											validatedSettings.reasoning?.budgetTokens,
									}
								: {}),
						},
					);
				if (
					(modelChanged && oldKey !== undefined) ||
					slotChanged ||
					!submittedLocalInference
				) {
					validatedSettings.localInference = structuredClone(
						targetSlot === "default"
							? defaults()
							: (slots[targetSlot] ?? defaults()),
					);
					delete validatedSettings.reasoning;
					delete validatedSettings.maxTokens;
					delete validatedSettings.contextWindow;
				}
				validatedSettings.localInference = applyLocalModelProfile(
					validatedSettings.localInference ?? {},
					targetSlot,
				);
				if (options.localModelProfile !== undefined)
					resolveLocalModelLimits(validatedSettings.localInference);
				if (targetSlot === "default")
					localModelProfiles[key] = validatedSettings.localInference;
				else slots[targetSlot] = validatedSettings.localInference;
				slots.selected = selected;
				if (selected !== "default" || localModelProfileSlots[key])
					localModelProfileSlots[key] = slots;
			} else {
				if (options.localModelProfile !== undefined)
					throw new Error("Select a model before activating its profile");
				if (old?.baseUrl !== validatedSettings.baseUrl)
					delete validatedSettings.localInference;
			}
		}
		const tokenSource =
			options.tokenSource ?? previousEntry?.tokenSource ?? "manual";
		const next: StoredProviderSettings = {
			...previous,
			providers: {
				...previous.providers,
				[providerId]: {
					settings: validatedSettings,
					...(getEngineDescriptor(providerId)
						? {
								localModelProfiles,
								...(Object.keys(localModelProfileSlots).length
									? { localModelProfileSlots }
									: {}),
							}
						: {}),
					updatedAt: nowIso(),
					tokenSource,
				},
			},
			lastUsedProvider: shouldSetLastUsed
				? providerId
				: previous.lastUsedProvider,
		};
		this.write(next);
		sdkDebug(
			`providers.save providerId=${providerId} tokenSource=${tokenSource}`,
		);
		return next;
	}

	private resolveProviderSettings(
		state: StoredProviderSettings,
		providerId: string,
	): ProviderSettings | undefined {
		const normalizedProviderId = normalizePersistedProviderId(providerId);
		const directSettings = state.providers[normalizedProviderId]?.settings;
		const authHandler = getProviderAuthHandler(normalizedProviderId);
		const storageProviderId = authHandler?.storageProviderId;
		if (
			!storageProviderId ||
			normalizePersistedProviderId(storageProviderId) === normalizedProviderId
		) {
			return directSettings;
		}

		const authSettings =
			state.providers[normalizePersistedProviderId(storageProviderId)]
				?.settings;
		if (!authSettings) {
			return directSettings;
		}

		return ProviderSettingsSchema.parse({
			...(authSettings.auth ? { auth: authSettings.auth } : {}),
			...(authSettings.apiKey ? { apiKey: authSettings.apiKey } : {}),
			...(authSettings.baseUrl ? { baseUrl: authSettings.baseUrl } : {}),
			...(directSettings ?? {}),
			provider: normalizedProviderId,
		});
	}

	getProviderSettings(providerId: string): ProviderSettings | undefined {
		const state = this.read();
		return this.resolveProviderSettings(state, providerId);
	}

	getVoiceInputSettings(): VoiceInputSettings | undefined {
		return this.read().modes.voiceInput;
	}

	setVoiceInputSettings(
		settings: VoiceInputSettings | undefined,
	): StoredProviderSettings {
		const state = this.read();
		if (settings) {
			state.modes.voiceInput = VoiceInputSettingsSchema.parse(settings);
		} else {
			delete state.modes.voiceInput;
		}
		this.write(state);
		return state;
	}

	getLastUsedProviderSettings(): ProviderSettings | undefined {
		const state = this.read();
		const providerId = state.lastUsedProvider;
		if (!providerId) {
			return undefined;
		}
		return this.resolveProviderSettings(state, providerId);
	}

	/** True while the one-time execution-profile migration notice is pending. */
	hasPendingLocalInferenceP2MigrationNotice(): boolean {
		return this.read().localInferenceP2ExecutionMigrated === true;
	}

	/**
	 * Acknowledge the one-time migration notice. Returns true if it was pending.
	 * Persistence failure leaves it pending so a later read can retry.
	 */
	acknowledgeLocalInferenceP2MigrationNotice(): boolean {
		const state = this.read();
		if (!state.localInferenceP2ExecutionMigrated) return false;
		const next = { ...state };
		delete next.localInferenceP2ExecutionMigrated;
		this.write(next);
		return true;
	}

	getLocalModelProfileId(
		providerId: string,
		modelId?: string,
	): LocalModelProfileId {
		const normalizedProviderId = normalizePersistedProviderId(providerId);
		const entry = this.read().providers[normalizedProviderId];
		const model = modelId ?? entry?.settings.model;
		return entry && model && getEngineDescriptor(normalizedProviderId)
			? resolveExecutionModelProfile(
					entry.localModelProfileSlots?.[
						localModelProfileKey(entry.settings.baseUrl, model)
					]?.selected,
				)
			: "default";
	}

	hasLocalModelProfile(providerId: string, modelId: string): boolean {
		const entry =
			this.read().providers[normalizePersistedProviderId(providerId)];
		return Boolean(
			entry?.localModelProfiles?.[
				localModelProfileKey(entry.settings.baseUrl, modelId)
			],
		);
	}

	getLocalModelSettings(
		providerId: string,
		modelId: string,
	): import("@cline/shared").LocalInferenceSettings | undefined {
		const normalizedProviderId = normalizePersistedProviderId(providerId);
		const entry = this.read().providers[normalizedProviderId];
		if (!entry || !getEngineDescriptor(normalizedProviderId)) return undefined;
		if (entry.settings.model === modelId) return entry.settings.localInference;
		const key = localModelProfileKey(entry.settings.baseUrl, modelId);
		const slots = entry.localModelProfileSlots?.[key];
		return (
			(slots && slots.selected !== "default"
				? slots[slots.selected]
				: entry.localModelProfiles?.[key]) ??
			getLocalModelDefaults(
				entry.settings.baseUrl,
				modelId,
				normalizedProviderId,
			)
		);
	}

	getProviderConfig(
		providerId: string,
		options?: ToProviderConfigOptions,
	): ProviderConfig | undefined {
		const normalizedProviderId = normalizePersistedProviderId(providerId);
		const settings = this.getProviderSettings(normalizedProviderId);
		if (!settings) {
			return undefined;
		}
		const defaults =
			getEngineDescriptor(normalizedProviderId) && settings.model
				? getLocalModelDefaults(
						settings.baseUrl,
						settings.model,
						normalizedProviderId,
					)
				: undefined;
		const localInference =
			settings.localInference || defaults
				? {
						...defaults,
						...settings.localInference,
						serverDefaults:
							defaults?.serverDefaults ??
							settings.localInference?.serverDefaults,
					}
				: undefined;
		const config = toProviderConfig({ ...settings, localInference }, options);
		applyLocalModelLimits(config, this);
		if (getEngineDescriptor(normalizedProviderId) && settings.model) {
			const previousModel = config.knownModels?.[settings.model];
			const local = {
				...config.localInference,
				contextWindow:
					config.localInference?.contextWindow ?? previousModel?.contextWindow,
				...(getEngineDescriptor(normalizedProviderId)?.tokenCount.kind !==
					"tokenized" && config.localInference?.inputTokenCounting === undefined
					? { inputTokenCounting: false }
					: {}),
			};
			config.localInference = local;
			config.knownModels = {
				...config.knownModels,
				[settings.model]: localInferenceModelInfo(
					settings.model,
					local,
					previousModel,
				),
			};
		}
		if (options?.includeKnownModels === false) delete config.knownModels;
		return config;
	}

	getLastUsedProviderConfig(
		options: ToProviderConfigOptions = {},
	): ProviderConfig | undefined {
		const settings = this.getLastUsedProviderSettings();
		if (!settings) {
			return undefined;
		}
		return this.getProviderConfig(settings.provider, options);
	}

	async refreshCatalog(): Promise<void> {
		try {
			await getLiveModelsCatalog({});
		} catch {
			// Ignore errors
		}
	}
}

function mergeLocalDefaults(
	discovered: import("@cline/shared").LocalInferenceSettings | undefined,
	legacy: import("@cline/shared").LocalInferenceSettings,
): import("@cline/shared").LocalInferenceSettings {
	return {
		...discovered,
		...Object.fromEntries(
			Object.entries(legacy).filter(([, value]) => value !== undefined),
		),
	};
}
