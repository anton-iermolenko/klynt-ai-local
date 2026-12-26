import { VSCodeTextField } from "@vscode/webview-ui-toolkit/react"
import { useDebouncedInput } from "../utils/useDebouncedInput"

/**
 * Props for the BaseUrlField component
 */
interface BaseUrlFieldProps {
	initialValue: string | undefined
	onChange: (value: string) => void
	/** Provider default shown prefilled when no custom URL is saved. */
	defaultValue?: string
	label?: string
	placeholder?: string
	disabled?: boolean
	showLockIcon?: boolean
}

/**
 * Always-visible, editable server/base URL field. Provider defaults are
 * prefilled and clearing the field restores the provider default (the saved
 * custom value is cleared).
 */
export const BaseUrlField = ({
	initialValue,
	onChange,
	defaultValue,
	label = "Server URL",
	placeholder = "Default: https://api.example.com",
	disabled = false,
	showLockIcon = false,
}: BaseUrlFieldProps) => {
	const fallbackValue = initialValue || defaultValue || ""
	const [localValue, setLocalValue] = useDebouncedInput(fallbackValue, (value: string) => onChange(value.trim()))

	return (
		<div>
			<div className="flex items-center gap-2">
				<span style={{ fontWeight: 500 }}>{label}</span>
				{showLockIcon && <i className="codicon codicon-lock text-(--vscode-descriptionForeground) text-sm" />}
			</div>
			<VSCodeTextField
				disabled={disabled}
				onInput={(e: any) => setLocalValue(e.target.value)}
				placeholder={placeholder}
				style={{ width: "100%", marginTop: 3 }}
				type="text"
				value={localValue}
			/>
		</div>
	)
}
