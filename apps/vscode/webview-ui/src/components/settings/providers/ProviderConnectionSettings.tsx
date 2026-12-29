import { resolveProviderDefaultTimeoutMs } from "@cline/shared"
import type { ProviderConfigResponse } from "@shared/proto/klynt/models"
import { VSCodeButton } from "@vscode/webview-ui-toolkit/react"
import { useEffect, useRef, useState } from "react"
import type { ProviderConfigWritePatch } from "@/hooks/useProviderConfig"
import { DebouncedTextField } from "../common/DebouncedTextField"

const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const MASKED_HEADER_VALUE = "••••••••"

interface HeaderRow {
	id: number
	name: string
	value: string
}

interface ProviderConnectionSettingsProps {
	providerId: string
	config?: ProviderConfigResponse
	write: (patch: ProviderConfigWritePatch) => Promise<unknown>
}

function rowsFromHeaders(headers: Record<string, string> | undefined): HeaderRow[] {
	return Object.entries(headers ?? {}).map(([name, value], index) => ({
		id: -(index + 1),
		name,
		value,
	}))
}

function validateAndBuildHeaders(rows: HeaderRow[]): { headers?: Record<string, string>; error?: string } {
	const headers: Record<string, string> = {}
	const seen = new Set<string>()
	for (const row of rows) {
		const name = row.name.trim()
		const value = row.value
		if (!name && !value) {
			continue
		}
		if (!name) {
			return { error: "Header name cannot be empty" }
		}
		if (!HEADER_NAME_PATTERN.test(name)) {
			return { error: `Invalid header name: ${name}` }
		}
		if (/[\r\n]/.test(value)) {
			return { error: `Invalid header value for ${name}` }
		}
		const normalized = name.toLowerCase()
		if (seen.has(normalized)) {
			return { error: `Duplicate header name: ${name}` }
		}
		seen.add(normalized)
		headers[name] = value
	}
	return { headers }
}

export function ProviderConnectionSettings({ providerId, config, write }: ProviderConnectionSettingsProps) {
	const configHeaders = config?.headers ?? {}
	const [rows, setRows] = useState<HeaderRow[]>(() => rowsFromHeaders(configHeaders))
	const [error, setError] = useState<string>()
	const [nextRowId, setNextRowId] = useState(1)
	const [focusedMaskedRowId, setFocusedMaskedRowId] = useState<number>()
	const defaultTimeoutMs =
		config?.defaultTimeoutMs && config.defaultTimeoutMs > 0
			? config.defaultTimeoutMs
			: resolveProviderDefaultTimeoutMs(providerId)
	const lastConfigHeaderSignature = useRef(JSON.stringify(configHeaders))
	const lastSavedHeaderSignature = useRef(JSON.stringify(configHeaders))
	const writeChain = useRef<Promise<unknown>>(Promise.resolve())
	const rowsRef = useRef(rows)
	rowsRef.current = rows

	useEffect(() => {
		const signature = JSON.stringify(configHeaders)
		if (signature === lastConfigHeaderSignature.current) {
			return
		}
		lastConfigHeaderSignature.current = signature
		lastSavedHeaderSignature.current = signature
		setRows((previous) => [...rowsFromHeaders(configHeaders), ...previous.filter((row) => !row.name.trim() && !row.value)])
	}, [configHeaders])

	useEffect(() => {
		const result = validateAndBuildHeaders(rows)
		if (result.error || !result.headers) {
			setError(result.error)
			return
		}
		const signature = JSON.stringify(result.headers)
		if (signature === lastSavedHeaderSignature.current) {
			setError(undefined)
			return
		}
		const timer = setTimeout(() => {
			writeChain.current = writeChain.current
				.then(async () => {
					await write({ headers: result.headers })
					lastSavedHeaderSignature.current = signature
					setError(undefined)
				})
				.catch((writeError) => {
					setError(writeError instanceof Error ? writeError.message : String(writeError))
				})
		}, 100)
		return () => clearTimeout(timer)
	}, [rows, write])

	const updateRow = (id: number, field: "name" | "value", value: string) => {
		setRows((previous) => previous.map((row) => (row.id === id ? { ...row, [field]: value } : row)))
	}

	const handleTimeoutChange = (value: string) => {
		const trimmed = value.trim()
		const timeout = Number(trimmed)
		if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(timeout) || timeout <= 0) {
			setError("Request timeout must be a positive whole number of milliseconds")
			return
		}
		const configuredTimeoutMs = config?.timeoutMs && config.timeoutMs > 0 ? config.timeoutMs : undefined
		const nextTimeoutMs =
			timeout === defaultTimeoutMs
				? configuredTimeoutMs === undefined || configuredTimeoutMs === defaultTimeoutMs
					? undefined
					: 0
				: timeout
		if (nextTimeoutMs === undefined || nextTimeoutMs === configuredTimeoutMs) {
			setError(undefined)
			return
		}
		writeChain.current = writeChain.current
			.then(async () => {
				await write({ timeoutMs: nextTimeoutMs })
				setError(undefined)
			})
			.catch((writeError) => {
				setError(writeError instanceof Error ? writeError.message : String(writeError))
			})
	}

	const timeoutUsesDefault = !(config?.timeoutMs && config.timeoutMs > 0)
	return (
		<details style={{ marginTop: 12 }}>
			<summary>Provider-specific connection settings</summary>
			<div style={{ marginTop: 8 }}>
				<div
					style={{
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
						marginBottom: 4,
					}}>
					<span style={{ fontWeight: 500 }}>Custom headers</span>
					<VSCodeButton
						appearance="secondary"
						onClick={() => {
							setRows((previous) => [...previous, { id: nextRowId, name: "", value: "" }])
							setNextRowId((id) => id + 1)
						}}>
						Add header
					</VSCodeButton>
				</div>
				{rows.map((row) => (
					<div key={row.id} style={{ display: "flex", gap: 5, marginTop: 5 }}>
						<DebouncedTextField
							initialValue={row.name}
							onChange={(value) => updateRow(row.id, "name", value)}
							placeholder="Header name"
							style={{ width: "40%" }}>
							<span className="sr-only">Header name</span>
						</DebouncedTextField>
						<DebouncedTextField
							initialValue={focusedMaskedRowId === row.id ? "" : row.value}
							onBlur={() => setFocusedMaskedRowId((current) => (current === row.id ? undefined : current))}
							onChange={(value) => updateRow(row.id, "value", value)}
							onFocus={() => {
								if (row.value === MASKED_HEADER_VALUE) {
									setFocusedMaskedRowId(row.id)
								}
							}}
							placeholder="Header value"
							style={{ width: "40%" }}>
							<span className="sr-only">Header value</span>
						</DebouncedTextField>
						<VSCodeButton
							appearance="secondary"
							onClick={() => setRows((previous) => previous.filter((candidate) => candidate.id !== row.id))}>
							Remove
						</VSCodeButton>
					</div>
				))}
				<DebouncedTextField
					initialValue={String(config?.timeoutMs ?? defaultTimeoutMs)}
					onChange={handleTimeoutChange}
					placeholder={String(defaultTimeoutMs)}
					style={
						timeoutUsesDefault ? { color: "var(--vscode-descriptionForeground)", fontStyle: "italic" } : undefined
					}>
					<span style={timeoutUsesDefault ? { fontStyle: "normal" } : undefined}>Request timeout (ms)</span>
				</DebouncedTextField>
				{error && (
					<p role="alert" style={{ color: "var(--vscode-errorForeground)", margin: "4px 0 0 0" }}>
						{error}
					</p>
				)}
			</div>
		</details>
	)
}
