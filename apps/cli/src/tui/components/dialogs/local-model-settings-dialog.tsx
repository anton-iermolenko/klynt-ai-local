import type { ProviderSettingsManager } from "@cline/core";
import {
	resolveLocalInferenceSettings,
	resolveLocalModelBudget,
} from "@cline/shared";
import { useTerminalDimensions } from "@opentui/react";
import type { ChoiceContext } from "@opentui-ui/dialog";
import { useDialogKeyboard } from "@opentui-ui/dialog/react";
import { useMemo, useState } from "react";
import {
	applyLocalModelSettingsEdits,
	buildInitialLocalModelSettingsDrafts,
	cycleLocalModelSettingsDraft,
	LOCAL_MODEL_SETTINGS_FIELDS,
	LOCAL_MODEL_SETTINGS_TABS,
	type LocalModelSettingsDrafts,
	type LocalModelSettingsFieldKey,
	type LocalModelSettingsSnapshot,
	type LocalModelSettingsTabId,
	parseLocalModelSettingsDrafts,
	saveLocalModelSettings,
	syncConfigWithProviderSettings,
} from "../../../utils/local-model-settings";
import type { Config } from "../../../utils/types";
import { useDialogPalette } from "../../hooks/use-theme";

/** Fixed columns keep labels and controls aligned across every row. */
const LABEL_WIDTH = 32;
const INPUT_WIDTH = 22;

/** Center the focused row in the visible window, mirroring the config view. */
function getVisibleWindow<T>(
	items: readonly T[],
	center: number,
	maxVisible: number,
): { items: T[]; startIndex: number } {
	if (items.length <= maxVisible) return { items: [...items], startIndex: 0 };
	const half = Math.floor(maxVisible / 2);
	let start = Math.max(0, center - half);
	const end = Math.min(items.length, start + maxVisible);
	if (end - start < maxVisible) start = Math.max(0, end - maxVisible);
	return { items: items.slice(start, end), startIndex: start };
}

function placeholderFor(fieldKey: LocalModelSettingsFieldKey): string {
	if (fieldKey === "contextWindow") return "Required";
	if (fieldKey === "tokenCounterPlugin") return "Plugin id";
	return "Server default";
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
	const { height } = useTerminalDimensions();
	const [saveError, setSaveError] = useState("");
	const [drafts, setDrafts] = useState<LocalModelSettingsDrafts>(() =>
		buildInitialLocalModelSettingsDrafts(
			resolveLocalInferenceSettings(snapshot.settings),
		),
	);
	const [activeTab, setActiveTab] =
		useState<LocalModelSettingsTabId>("context");
	const [focusedField, setFocusedField] = useState<LocalModelSettingsFieldKey>(
		LOCAL_MODEL_SETTINGS_FIELDS[0]?.key ?? "contextWindow",
	);

	const tabFields = useMemo(
		() =>
			LOCAL_MODEL_SETTINGS_FIELDS.filter((field) => field.tab === activeTab),
		[activeTab],
	);
	const focusedIdx = Math.max(
		0,
		tabFields.findIndex((field) => field.key === focusedField),
	);
	const focusedFieldDef = tabFields[focusedIdx];
	// Arrow keys and Space only drive tab/section/value navigation on rows
	// without a text input; on input rows they belong to the editor.
	const canCycleValue =
		focusedFieldDef?.type === "boolean" || focusedFieldDef?.type === "enum";

	const preview = useMemo(() => {
		const parsed = parseLocalModelSettingsDrafts(snapshot, drafts);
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
		const parsed = parseLocalModelSettingsDrafts(snapshot, drafts);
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

	const moveTab = (direction: -1 | 1) => {
		const idx = LOCAL_MODEL_SETTINGS_TABS.findIndex(
			(tab) => tab.id === activeTab,
		);
		const nextTab =
			LOCAL_MODEL_SETTINGS_TABS[
				(idx + direction + LOCAL_MODEL_SETTINGS_TABS.length) %
					LOCAL_MODEL_SETTINGS_TABS.length
			];
		if (!nextTab) return;
		setActiveTab(nextTab.id);
		const firstField = LOCAL_MODEL_SETTINGS_FIELDS.find(
			(field) => field.tab === nextTab.id,
		);
		if (firstField) setFocusedField(firstField.key);
	};

	const moveField = (direction: -1 | 1) => {
		if (tabFields.length === 0) return;
		const nextIdx =
			(focusedIdx + direction + tabFields.length) % tabFields.length;
		const next = tabFields[nextIdx];
		if (next) setFocusedField(next.key);
	};

	const cycleValue = () => {
		const field = focusedFieldDef;
		if (!field || !canCycleValue) return;
		const draft = drafts[field.key] ?? "";
		const next = cycleLocalModelSettingsDraft(field, draft);
		if (next !== undefined) {
			setDrafts((prev) => ({ ...prev, [field.key]: next }));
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
			moveField(key.shift ? -1 : 1);
			return;
		}
		if (key.name === "up") {
			moveField(-1);
			return;
		}
		if (key.name === "down") {
			moveField(1);
			return;
		}
		if (key.name === "left" || key.name === "right") {
			if (!canCycleValue) return;
			moveTab(key.name === "left" ? -1 : 1);
			return;
		}
		if (key.name === "space" && canCycleValue) {
			cycleValue();
		}
	}, dialogId);

	const budgetLine = preview.budget
		? `context ${preview.budget.contextWindow.toLocaleString("en-US")} · input cap ${preview.budget.inputCapTokens.toLocaleString("en-US")} · raw history ${preview.budget.rawHistoryTokens.toLocaleString("en-US")} · summary ${preview.budget.summaryTokens.toLocaleString("en-US")}`
		: undefined;

	// Chrome rows: title, tab bar, budget line, scroll hints, caption, footer
	// and dialog padding. A conservative estimate keeps fields from clipping.
	const maxFieldRows = Math.max(3, height - 16);
	const win = getVisibleWindow(tabFields, focusedIdx, maxFieldRows);
	const aboveCount = win.startIndex;
	const belowCount = tabFields.length - win.startIndex - win.items.length;

	return (
		<box flexDirection="column" paddingX={1} gap={1}>
			<text fg={palette.act}>
				<strong>Model settings — {config.modelId}</strong>
			</text>

			<box flexDirection="row" flexWrap="wrap">
				{LOCAL_MODEL_SETTINGS_TABS.map((tab) => {
					const isActive = tab.id === activeTab;
					return (
						<box
							key={tab.id}
							height={1}
							backgroundColor={isActive ? palette.selection : undefined}
						>
							<text fg={isActive ? palette.textOnSelection : "gray"}>
								{` ${tab.label} `}
							</text>
						</box>
					);
				})}
			</box>

			{saveError && <text fg="red">{saveError}</text>}
			{preview.error && <text fg="red">{preview.error}</text>}
			{preview.budgetError && <text fg="yellow">{preview.budgetError}</text>}
			{budgetLine && <text fg="gray">{budgetLine}</text>}

			{aboveCount > 0 && (
				<text fg="gray">
					{"▲ "}
					{aboveCount} more
				</text>
			)}

			{win.items.map((field) => {
				const focused = focusedField === field.key;
				const draft = drafts[field.key] ?? "";
				const display =
					draft === ""
						? "server default"
						: draft === "true"
							? "on"
							: draft === "false"
								? "off"
								: draft;
				return (
					<box key={field.key} flexDirection="column">
						<box flexDirection="row" gap={1} height={1}>
							<text width={2} fg={focused ? palette.act : undefined}>
								{focused ? "▸" : " "}
							</text>
							<text width={LABEL_WIDTH} fg={focused ? palette.act : "gray"}>
								{field.label}
							</text>
							{field.type === "number" || field.type === "text" ? (
								<input
									width={INPUT_WIDTH}
									value={draft}
									onInput={(v: string) =>
										setDrafts((prev) => ({ ...prev, [field.key]: v }))
									}
									placeholder={placeholderFor(field.key)}
									focused={focused}
								/>
							) : (
								<text
									fg={draft === "" ? "gray" : focused ? palette.act : "white"}
								>
									{display}
								</text>
							)}
						</box>
						{focused && <text fg="gray">{field.caption}</text>}
					</box>
				);
			})}

			{belowCount > 0 && <text fg="gray">{belowCount} more ▼</text>}

			<text fg="gray">
				<em>
					Tab or ↑↓ field · ←/→ section · Space on/off or next option · Enter
					save · Esc back. Clear a field to reset it.
				</em>
			</text>
		</box>
	);
}
