import type { ProviderSettingsManager } from "@cline/core";
import { resolveLocalModelBudget } from "@cline/shared";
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
	type LocalModelSettingsDefault,
	type LocalModelSettingsDrafts,
	type LocalModelSettingsFieldKey,
	type LocalModelSettingsSnapshot,
	type LocalModelSettingsTabId,
	parseLocalModelSettingsDrafts,
	resolveLocalModelSettingsDefaults,
	saveLocalModelSettings,
	syncConfigWithProviderSettings,
} from "../../../utils/local-model-settings";
import type { Config } from "../../../utils/types";
import { useDialogPalette } from "../../hooks/use-theme";

/** Fixed columns keep labels and controls aligned across every row. */
const LABEL_WIDTH = 32;
const INPUT_WIDTH = 24;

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

/** Human-readable default value; booleans follow the rows' on/off convention. */
function formatDefaultDisplay(value: number | boolean | string): string {
	if (typeof value === "boolean") return value ? "on" : "off";
	return String(value);
}

/**
 * `Server (…)` when the value was resolved from values read off the model
 * endpoint, `Default (…)` for locally calculated or engine-catalog defaults.
 */
function formatDefaultLabel(
	entry: LocalModelSettingsDefault | undefined,
): string | undefined {
	if (entry === undefined) return undefined;
	const origin = entry.source === "server" ? "Server" : "Default";
	return `${origin} (${formatDefaultDisplay(entry.value)})`;
}

function placeholderFor(
	fieldKey: LocalModelSettingsFieldKey,
	defaultEntry: LocalModelSettingsDefault | undefined,
): string {
	// Unstored fields show their effective default — server-resolved or
	// calculated (budget allowances, chunk size, counting defaults) — as a
	// placeholder instead of a phantom set value.
	const label = formatDefaultLabel(defaultEntry);
	if (label) return label;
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
	// Drafts seed from STORED values only; server-resolved defaults surface as
	// placeholders so they are never mistaken for (or saved as) user values.
	const [drafts, setDrafts] = useState<LocalModelSettingsDrafts>(() =>
		buildInitialLocalModelSettingsDrafts(snapshot.settings),
	);
	// Two-mode rows: navigate mode leaves text inputs unfocused so ←/→ and
	// Space reach the dialog; Space opens the editor for one field, and the
	// input then consumes keys (arrows move the cursor) until Enter/Esc/Tab.
	const [editing, setEditing] = useState(false);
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
	const canCycleValue =
		focusedFieldDef?.type === "boolean" || focusedFieldDef?.type === "enum";
	const canEditValue =
		focusedFieldDef?.type === "number" || focusedFieldDef?.type === "text";

	// Live view of the draft edits: the settings object the runtime would see
	// right now, plus the validation errors surfaced in the chrome rows.
	const preview = useMemo(() => {
		const parsed = parseLocalModelSettingsDrafts(snapshot, drafts);
		if (parsed.error) {
			return {
				error: parsed.error,
				settings: snapshot.settings,
				budget: undefined,
				budgetError: undefined,
			};
		}
		const settings = applyLocalModelSettingsEdits(
			snapshot.settings,
			parsed.edits,
		);
		try {
			const budget = resolveLocalModelBudget(settings);
			return { error: undefined, settings, budget, budgetError: undefined };
		} catch (error) {
			return {
				error: undefined,
				settings,
				budget: undefined,
				budgetError: error instanceof Error ? error.message : String(error),
			};
		}
	}, [snapshot, drafts]);

	// Effective defaults per field for placeholders, recomputed from the live
	// edits so calculated values (budget allowances, counting defaults) track
	// the fields the user is editing.
	const effectiveDefaults = useMemo(
		() =>
			resolveLocalModelSettingsDefaults(preview.settings, snapshot.providerId),
		[preview.settings, snapshot.providerId],
	);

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
		setEditing(false);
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
		setEditing(false);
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
			// Esc leaves the text editor first, then closes the dialog.
			if (editing) setEditing(false);
			else dismiss();
			return;
		}
		if (key.name === "return") {
			// Enter commits the text editor first, then saves the dialog.
			if (editing) setEditing(false);
			else submit();
			return;
		}
		if (key.name === "tab" || key.name === "up" || key.name === "down") {
			const direction =
				key.name === "up" || (key.name === "tab" && key.shift) ? -1 : 1;
			moveField(direction);
			return;
		}
		if (key.name === "left" || key.name === "right") {
			// In navigate mode no input is focused, so section switching always
			// works here; while editing, the input consumes the arrows instead.
			if (editing) return;
			moveTab(key.name === "left" ? -1 : 1);
			return;
		}
		if (key.name === "space") {
			if (editing) return;
			if (canCycleValue) cycleValue();
			else if (canEditValue) setEditing(true);
		}
	}, dialogId);

	// Chrome rows: title, tab bar, scroll hints, caption, footer and dialog
	// padding. A conservative estimate keeps fields from clipping. The former
	// budget summary line is gone: every budget-derived value now shows as its
	// field's own `Default (...)` placeholder while the user browses.
	const maxFieldRows = Math.max(3, height - 15);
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
						? (formatDefaultLabel(effectiveDefaults[field.key]) ??
							"server default")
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
									placeholder={placeholderFor(
										field.key,
										effectiveDefaults[field.key],
									)}
									focused={focused && editing}
								/>
							) : (
								<text
									width={INPUT_WIDTH}
									fg={draft === "" ? "gray" : focused ? palette.act : "white"}
								>
									{display}
								</text>
							)}
						</box>
						{focused && (
							<text fg="gray">
								{editing
									? "Type a value · Enter or Esc to finish editing."
									: field.caption}
							</text>
						)}
					</box>
				);
			})}

			{belowCount > 0 && <text fg="gray">{belowCount} more ▼</text>}

			<text fg="gray">
				<em>
					Tab or ↑↓ field · ←/→ section · Space edit or cycle · Enter save · Esc
					back
				</em>
			</text>
		</box>
	);
}
