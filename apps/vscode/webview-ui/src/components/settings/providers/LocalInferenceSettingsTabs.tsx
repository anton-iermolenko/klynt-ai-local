import { LayersIcon, SlidersHorizontalIcon } from "lucide-react"
import { createContext, type KeyboardEvent, useRef } from "react"
import { TabList, TabTrigger } from "@/components/common/Tab"

export type LocalInferenceSettingsTab = "profile" | "compaction"

export const DEFAULT_LOCAL_INFERENCE_SETTINGS_TAB: LocalInferenceSettingsTab = "profile"

export interface LocalInferenceSettingsTabContextValue {
	activeTab: LocalInferenceSettingsTab
	setActiveTab: (tab: LocalInferenceSettingsTab) => void
}

/**
 * Optional owner for the Model profile / Compaction tab state. Settings sections
 * provide this so sibling controls (cost estimates, Plan/Act models) can hide on
 * the Compaction tab; standalone forms keep their own state.
 */
export const LocalInferenceSettingsTabContext = createContext<LocalInferenceSettingsTabContextValue | undefined>(undefined)

const TABS: ReadonlyArray<{
	id: LocalInferenceSettingsTab
	label: string
	icon: typeof SlidersHorizontalIcon
}> = [
	{ id: "profile", label: "Model profile", icon: SlidersHorizontalIcon },
	{ id: "compaction", label: "Compaction", icon: LayersIcon },
]

const TAB_ORDER = TABS.map((tab) => tab.id)

const styles = `
	.local-inference-tabs {
		align-items: center;
		min-width: 0;
		border-bottom: 1px solid var(--vscode-panel-border);
		background: var(--vscode-sideBar-background);
		padding: 0;
		margin: 8px 0 12px;
	}

	.local-inference-tab {
		width: auto;
		flex: 1 1 0;
		min-width: 0;
		height: 34px;
		border: 0;
		border-bottom: 2px solid transparent;
		background: transparent;
		color: var(--vscode-descriptionForeground);
		font: inherit;
		font-size: var(--vscode-font-size);
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 0 12px;
		text-align: center;
		cursor: pointer;
	}

	.local-inference-tab:hover:not(:disabled) {
		background: var(--vscode-list-hoverBackground);
		color: var(--vscode-foreground);
	}

	.local-inference-tab[aria-selected="true"] {
		background: var(--vscode-list-activeSelectionBackground);
		color: var(--vscode-list-activeSelectionForeground);
		border-bottom-color: var(--vscode-list-activeSelectionForeground, var(--vscode-foreground));
	}

	.local-inference-tab:disabled {
		cursor: default;
		opacity: 0.6;
	}

	.local-inference-tab-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
`

export function LocalInferenceSettingsTabs({
	activeTab,
	disabled,
	onTabChange,
}: {
	activeTab: LocalInferenceSettingsTab
	disabled?: boolean
	onTabChange: (tab: LocalInferenceSettingsTab) => void
}) {
	const tabRefs = useRef<Partial<Record<LocalInferenceSettingsTab, HTMLButtonElement | null>>>({})

	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const currentIndex = TAB_ORDER.indexOf(activeTab)
		let nextIndex: number | undefined
		switch (event.key) {
			case "ArrowRight":
			case "ArrowDown":
				nextIndex = (currentIndex + 1) % TAB_ORDER.length
				break
			case "ArrowLeft":
			case "ArrowUp":
				nextIndex = (currentIndex - 1 + TAB_ORDER.length) % TAB_ORDER.length
				break
			case "Home":
				nextIndex = 0
				break
			case "End":
				nextIndex = TAB_ORDER.length - 1
				break
			default:
				return
		}
		if (nextIndex === undefined) return
		event.preventDefault()
		const nextTab = TAB_ORDER[nextIndex]
		onTabChange(nextTab)
		tabRefs.current[nextTab]?.focus()
	}

	return (
		<>
			<style>{styles}</style>
			<TabList
				aria-label="Model context and compaction sections"
				className="local-inference-tabs"
				onKeyDown={handleKeyDown}
				onValueChange={(value) => onTabChange(value as LocalInferenceSettingsTab)}
				value={activeTab}>
				{TABS.map((tab) => (
					<TabTrigger
						aria-controls={`local-inference-panel-${tab.id}`}
						className="local-inference-tab"
						data-testid={`local-inference-tab-${tab.id}`}
						disabled={disabled}
						id={`local-inference-tab-${tab.id}`}
						key={tab.id}
						ref={(element) => {
							tabRefs.current[tab.id] = element
						}}
						value={tab.id}>
						<tab.icon aria-hidden className="h-4 w-4 shrink-0" />
						<span className="local-inference-tab-label">{tab.label}</span>
					</TabTrigger>
				))}
			</TabList>
		</>
	)
}
