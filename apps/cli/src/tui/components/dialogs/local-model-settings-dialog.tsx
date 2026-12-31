import type { ProviderSettingsManager } from "@cline/core";
import {
	resolveLocalInferenceSettings,
	resolveLocalModelBudget,
} from "@cline/shared";
import type { ChoiceContext } from "@opentui-ui/dialog";
import { useDialogKeyboard } from "@opentui-ui/dialog/react";
import { useMemo, useState } from "react";
import {
	applyLocalModelSettingsEdits,
	LOCAL_MODEL_SETTINGS_FIELDS,
	type LocalModelSettingsEdit,
	type LocalModelSettingsFieldKey,
	type LocalModelSettingsSnapshot,
	readLocalModelSettingsFieldValue,
	saveLocalModelSettings,
	syncConfigWithProviderSettings,
} from "../../../utils/local-model-settings";
import type { Config } from "../../../utils/types";
import { useDialogPalette } from "../../hooks/use-theme";

function formatFieldValue(value: number | undefined): string {
	return value === undefined ? "" : String(value);
}

interface ParsedDraft {
	edits: LocalModelSettingsEdit[];
	error?: string;
}

function parseDrafts(
	snapshot: LocalModelSettingsSnapshot,
	drafts: Partial<Record<LocalModelSettingsFieldKey, string>>,
): ParsedDraft {
	const edits: LocalModelSettingsEdit[] = [];
	const effective = resolveLocalInferenceSettings(snapshot.settings);
	for (const field of LOCAL_MODEL_SETTINGS_FIELDS) {
		const draft = drafts[field.key];
		if (draft === undefined) continue;
		const current = readLocalModelSettingsFieldValue(effective, field.key);
		const trimmed = draft.trim();
		if (trimmed === "") {
			if (current !== undefined)
				edits.push({ key: field.key, value: undefined });
			continue;
		}
		const value = Number(trimmed);
		if (!Number.isFinite(value)) {
			return { edits, error: `${field.label} must be a number.` };
		}
		if (value !== current) edits.push({ key: field.key, value });
	}
	return { edits };
}

export function LocalModelSettingsContent(
	props: ChoiceContext<boolean> & {
		config: Config;
		snapshot: LocalModelSettingsSnapshot;
		providerSettingsManager: ProviderSettingsManager;
	},
) {
	const {
		resolve,
		dismiss,
		dialogId,
		config,
		snapshot,
		providerSettingsManager,
	} = props;
	const palette = useDialogPalette();
	const [saveError, setSaveError] = useState("");
	const [drafts, setDrafts] = useState<
		Partial<Record<LocalModelSettingsFieldKey, string>>
	>(() => {
		const initial: Partial<Record<LocalModelSettingsFieldKey, string>> = {};
		const effective = resolveLocalInferenceSettings(snapshot.settings);
		for (const field of LOCAL_MODEL_SETTINGS_FIELDS) {
			initial[field.key] = formatFieldValue(
				readLocalModelSettingsFieldValue(effective, field.key),
			);
		}
		return initial;
	});
	const [focusedField, setFocusedField] = useState<LocalModelSettingsFieldKey>(
		LOCAL_MODEL_SETTINGS_FIELDS[0]?.key ?? "contextWindow",
	);

	const preview = useMemo(() => {
		const parsed = parseDrafts(snapshot, drafts);
		if (parsed.error) {
			return { error: parsed.error, budget: undefined, budgetError: undefined };
		}
		try {
			const budget = resolveLocalModelBudget(
				applyLocalModelSettingsEdits(snapshot.settings, parsed.edits),
			);
			return { error: undefined, budget, budgetError: undefined };
		} catch (error) {
			return {
				error: undefined,
				budget: undefined,
				budgetError: error instanceof Error ? error.message : String(error),
			};
		}
	}, [snapshot, drafts]);

	const submit = () => {
		setSaveError("");
		const parsed = parseDrafts(snapshot, drafts);
		if (parsed.error) {
			setSaveError(parsed.error);
			return;
		}
		if (parsed.edits.length === 0) {
			resolve(false);
			return;
		}
		try {
			saveLocalModelSettings({
				manager: providerSettingsManager,
				providerId: snapshot.providerId,
				snapshot,
				edits: parsed.edits,
			});
			syncConfigWithProviderSettings(
				config,
				providerSettingsManager,
				snapshot.providerId,
			);
			resolve(true);
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		}
	};

	useDialogKeyboard((key) => {
		if (key.name === "escape") {
			dismiss();
			return;
		}
		if (key.name === "return") {
			submit();
			return;
		}
		if (key.name === "tab") {
			const idx = LOCAL_MODEL_SETTINGS_FIELDS.findIndex(
				(field) => field.key === focusedField,
			);
			const nextIdx = key.shift
				? (idx - 1 + LOCAL_MODEL_SETTINGS_FIELDS.length) %
					LOCAL_MODEL_SETTINGS_FIELDS.length
				: (idx + 1) % LOCAL_MODEL_SETTINGS_FIELDS.length;
			const next = LOCAL_MODEL_SETTINGS_FIELDS[nextIdx];
			if (next) setFocusedField(next.key);
		}
	}, dialogId);

	const budgetLine = preview.budget
		? `context ${preview.budget.contextWindow.toLocaleString("en-US")} · input cap ${preview.budget.inputCapTokens.toLocaleString("en-US")} · raw history ${preview.budget.rawHistoryTokens.toLocaleString("en-US")} · summary ${preview.budget.summaryTokens.toLocaleString("en-US")}`
		: undefined;

	return (
		<box flexDirection="column" paddingX={1} gap={1}>
			<text fg={palette.act}>
				<strong>Model settings — {config.modelId}</strong>
			</text>
			{saveError && <text fg="red">{saveError}</text>}
			{preview.error && <text fg="red">{preview.error}</text>}
			{preview.budgetError && <text fg="yellow">{preview.budgetError}</text>}
			{budgetLine && <text fg="gray">{budgetLine}</text>}

			{LOCAL_MODEL_SETTINGS_FIELDS.map((field) => {
				const focused = focusedField === field.key;
				const value = drafts[field.key] ?? "";
				return (
					<box key={field.key} flexDirection="column">
						<box flexDirection="row" gap={1}>
							<text fg={focused ? palette.act : "gray"} width={30}>
								{field.label}
							</text>
							<box
								border
								borderStyle="rounded"
								borderColor={focused ? palette.act : "gray"}
								paddingX={1}
								flexGrow={1}
							>
								<input
									value={value}
									onInput={(v: string) =>
										setDrafts((prev) => ({ ...prev, [field.key]: v }))
									}
									placeholder={
										field.key === "contextWindow"
											? "Required"
											: "Server default"
									}
									flexGrow={1}
									focused={focused}
								/>
							</box>
						</box>
						{focused && <text fg="gray">{field.caption}</text>}
					</box>
				);
			})}

			<text fg="gray">
				<em>
					Tab to switch fields, Enter to save, Esc to go back. Clear a field to
					restore its server default.
				</em>
			</text>
		</box>
	);
}
