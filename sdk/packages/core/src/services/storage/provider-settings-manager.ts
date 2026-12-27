import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname } from "node:path";
import {
	applyLocalModelProfile,
	COMPACTION_MODEL_PROFILE_ID,
	getEngineDescriptor,
	type LocalModelProfileId,
	LocalModelProfileIdSchema,
	resolveLocalModelBudget,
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
	localModelProfileConfig,
	localModelProfileKey,
} from "../providers/local-inference-discovery";
import {
	applyLocalModelLimits,
	ensureCustomProvidersLoadedSync,
	registerConfiguredProvidersFromSettings,
} from "../providers/local-provider-registry";
import { migrateLegacyProviderSettings } from "./provider-settings-legacy-migration";
import {
	normalizePersistedProviderId,
	normalizeStoredProviderSettingsAliases,
} from "./provider-settings-normalization";

function nowIso(): string {
	return new Date().toISOString();
}

export interface ProviderSettingsManagerOptions {
	filePath?: string;
	dataDir?: string;
}

export interface SaveProviderSettingsOptions {
	/** Activate a saved slot for the currently selected native model. */
	localModelProfile?: LocalModelProfileId;
	/** Save settings into a non-executable slot without changing execution selection. */
	localModelProfileSlot?: LocalModelProfileId;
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

function inferLegacyDataDir(filePath: string): string | undefined {
	if (basename(filePath) !== "providers.json") {
		return undefined;
	}
	const settingsDir = dirname(filePath);
	if (basename(settingsDir) !== "settings") {
		return undefined;
	}
	return dirname(settingsDir);
}

function normalizeLocalProfiles(
	state: StoredProviderSettings,
): StoredProviderSettings {
	let migratedFromP2 = false;
	for (const [providerId, entry] of Object.entries(state.providers)) {
		if (!getEngineDescriptor(providerId)) continue;
		for (const slots of Object.values(entry.localModelProfileSlots ?? {})) {
			if (slots.selected === COMPACTION_MODEL_PROFILE_ID) {
				slots.selected = "default";
				migratedFromP2 = true;
			}
			if (slots.p1) slots.p1 = applyLocalModelProfile(slots.p1, "p1");
			if (slots.p2)
				slots.p2 = applyLocalModelProfile(
					slots.p2,
					COMPACTION_MODEL_PROFILE_ID,
				);
		}
		for (const [key, settings] of Object.entries(
			entry.localModelProfiles ?? {},
		)) {
			entry.localModelProfiles![key] = applyLocalModelProfile(
				settings,
				"default",
			);
		}
		if (entry.settings.model && entry.settings.localInference) {
			const key = localModelProfileKey(
				entry.settings.baseUrl,
				entry.settings.model,
			);
			entry.settings.localInference = applyLocalModelProfile(
				entry.settings.localInference,
				entry.localModelProfileSlots?.[key]?.selected ?? "default",
			);
		}
	}
	if (migratedFromP2) state.localInferenceP2ExecutionMigrated = true;
	return state;
}

export class ProviderSettingsManager {
	private readonly filePath: string;
	private readonly dataDir?: string;

	constructor(options: ProviderSettingsManagerOptions = {}) {
		this.filePath = options.filePath ?? resolveProviderSettingsPath();
		this.dataDir = options.dataDir ?? inferLegacyDataDir(this.filePath);
		if (this.dataDir || !options.filePath) {
			migrateLegacyProviderSettings({
				providerSettingsManager: this,
				dataDir: this.dataDir,
			});
		}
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
				normalizeLocalProfiles(normalized);
				if (
					normalized.localInferenceP2ExecutionMigrated &&
					!pendingBeforeMigration
				) {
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
		const normalized = normalizeLocalProfiles(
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
			(options.localModelProfile !== undefined ||
				options.localModelProfileSlot !== undefined) &&
			!getEngineDescriptor(providerId)
		)
			throw new Error("Model profiles require a native local provider");
		if (options.localModelProfile === COMPACTION_MODEL_PROFILE_ID)
			throw new Error(
				"Compaction is not an execution profile; choose Default or Profile 1.",
			);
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
				const targetSlot =
					options.localModelProfileSlot !== undefined
						? LocalModelProfileIdSchema.parse(options.localModelProfileSlot)
						: selected;
				const compactionSlotEdit = targetSlot === COMPACTION_MODEL_PROFILE_ID;
				const missingCompactionSlot =
					compactionSlotEdit && !slots[COMPACTION_MODEL_PROFILE_ID];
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
				if (missingCompactionSlot) {
					// Seed a missing Compaction slot from Default, then overlay the
					// submitted p2 patch (or full legacy settings) so the first
					// Compaction save is not discarded.
					validatedSettings.localInference = {
						...stripInheritedCompactionOutput(defaults()),
						...structuredClone(submittedLocalInference ?? {}),
					};
					delete validatedSettings.reasoning;
					delete validatedSettings.maxTokens;
					delete validatedSettings.contextWindow;
				} else if (
					(modelChanged && oldKey !== undefined) ||
					(slotChanged && !compactionSlotEdit) ||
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
				if (
					options.localModelProfile !== undefined ||
					options.localModelProfileSlot !== undefined
				)
					resolveLocalModelBudget({
						...getLocalModelDefaults(
							validatedSettings.baseUrl,
							validatedSettings.model,
							providerId,
						),
						...validatedSettings.localInference,
					});
				validatedSettings.localInference = applyLocalModelProfile(
					validatedSettings.localInference ?? {},
					targetSlot,
				);
				if (targetSlot === "default")
					localModelProfiles[key] = validatedSettings.localInference;
				else slots[targetSlot] = validatedSettings.localInference;
				if (!compactionSlotEdit) slots.selected = selected;
				if (
					compactionSlotEdit ||
					selected !== "default" ||
					localModelProfileSlots[key]
				)
					localModelProfileSlots[key] = slots;
				if (compactionSlotEdit) {
					// Editing Compaction settings must not replace the active
					// execution profile's saved local inference settings.
					validatedSettings.localInference = structuredClone(
						selected === "default"
							? defaults()
							: (slots[selected] ?? defaults()),
					);
				}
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
			? (entry.localModelProfileSlots?.[
					localModelProfileKey(entry.settings.baseUrl, model)
				]?.selected ?? "default")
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

	/** Read a saved slot's settings without activating it (e.g. Compaction panel). */
	getLocalModelProfileSettings(
		providerId: string,
		modelId: string,
		profileId: LocalModelProfileId,
	): import("@cline/shared").LocalInferenceSettings | undefined {
		const normalizedProviderId = normalizePersistedProviderId(providerId);
		const entry = this.read().providers[normalizedProviderId];
		if (!entry || !getEngineDescriptor(normalizedProviderId)) return undefined;
		const key = localModelProfileKey(entry.settings.baseUrl, modelId);
		const slots = entry.localModelProfileSlots?.[key];
		if (profileId === "default") {
			return entry.settings.model === modelId
				? entry.settings.localInference
				: entry.localModelProfiles?.[key];
		}
		return slots?.[profileId];
	}

	/** Resolve or initialize a slot without selecting it for normal conversation. */
	getLocalModelProfileConfig(
		config: ProviderConfig,
		profileId: LocalModelProfileId,
	): ProviderConfig {
		if (!getEngineDescriptor(config.providerId)) return config;
		const state = this.read();
		const entry = state.providers[config.providerId];
		const baseUrl = config.baseUrl ?? entry?.settings.baseUrl;
		const key = localModelProfileKey(baseUrl, config.modelId);
		const activeKey = entry?.settings.model
			? localModelProfileKey(entry.settings.baseUrl, entry.settings.model)
			: undefined;
		const slots = entry?.localModelProfileSlots?.[key];
		const defaults = getLocalModelDefaults(
			baseUrl,
			config.modelId,
			config.providerId,
		);
		const defaultSettings =
			(activeKey === key && (slots?.selected ?? "default") === "default"
				? entry?.settings.localInference
				: entry?.localModelProfiles?.[key]) ??
			defaults ??
			config.localInference ??
			{};
		const saved =
			activeKey === key && (slots?.selected ?? "default") === profileId
				? entry?.settings.localInference
				: profileId === "default"
					? defaultSettings
					: slots?.[profileId];
		const missingCompactionSlot =
			profileId === COMPACTION_MODEL_PROFILE_ID && !slots?.[profileId];
		const seed = saved ?? defaultSettings;
		const settings = applyLocalModelProfile(
			{
				...(getEngineDescriptor(config.providerId)?.tokenCount.kind !==
				"tokenized"
					? { inputTokenCounting: false }
					: {}),
				...structuredClone(
					missingCompactionSlot ? stripInheritedCompactionOutput(seed) : seed,
				),
			},
			profileId,
		);
		if (entry && profileId !== "default" && !slots?.[profileId]) {
			entry.localModelProfileSlots ??= {};
			entry.localModelProfileSlots[key] = {
				...slots,
				selected: slots?.selected ?? "default",
				[profileId]: settings,
			};
			this.write(state);
		}
		return localModelProfileConfig(
			{ ...config, baseUrl },
			{
				...defaults,
				...settings,
				serverDefaults: defaults?.serverDefaults ?? settings.serverDefaults,
			},
			profileId,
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

/**
 * A missing Compaction (`p2`) slot is seeded from the Default execution
 * profile, but normal execution output is not an explicit summarizer cap.
 * Drop the inherited `maxOutputTokens` value and its override provenance so
 * compaction defaults to the summarized-history budget until explicitly set.
 */
function stripInheritedCompactionOutput(
	settings: import("@cline/shared").LocalInferenceSettings | undefined,
): import("@cline/shared").LocalInferenceSettings {
	const next = structuredClone(settings ?? {});
	delete next.maxOutputTokens;
	const withoutOutput = (fields: string[] | undefined) =>
		fields?.filter((field) => field !== "maxOutputTokens");
	if (next.userOverrides) {
		next.userOverrides = withoutOutput(
			next.userOverrides,
		) as typeof next.userOverrides;
	}
	if (next.disabledOverrides) {
		next.disabledOverrides = withoutOutput(
			next.disabledOverrides,
		) as typeof next.disabledOverrides;
	}
	return next;
}
