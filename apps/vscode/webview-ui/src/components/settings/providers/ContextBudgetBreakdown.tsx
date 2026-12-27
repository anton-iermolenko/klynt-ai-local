import type { LocalModelBudget } from "@cline/shared"
import type { CSSProperties } from "react"

const format = (value: number) => Math.floor(value).toLocaleString()

const barStyle: CSSProperties = {
	display: "flex",
	height: 12,
	overflow: "hidden",
	borderRadius: 3,
	marginBottom: 10,
}
const listStyle: CSSProperties = {
	display: "grid",
	gridTemplateColumns: "minmax(0, 1fr) auto",
	gap: "5px 12px",
	margin: 0,
}
const rowStyle: CSSProperties = { display: "contents" }
const valueStyle: CSSProperties = { margin: 0, fontVariantNumeric: "tabular-nums" }

export function ContextBudgetBreakdown({ budget }: { budget: LocalModelBudget }) {
	const parts = [
		{ label: "Tools & instructions (estimate)", tokens: budget.overheadTokens, color: "#64748b" },
		{ label: "Summarized history budget", tokens: budget.summaryTokens, color: "#a78bfa" },
		{ label: "Raw history budget (messages retained)", tokens: budget.recentTokens, color: "#2dd4bf" },
		{ label: "Next normal output (including thinking)", tokens: budget.maxOutputTokens, color: "#fb923c" },
		{ label: "Counting margin + boundary", tokens: budget.marginTokens + budget.boundaryTokens, color: "#f472b6" },
		{ label: "Minimum iteration reserve", tokens: budget.iterationReserveTokens, color: "#2563eb" },
		{ label: "Additional iteration space", tokens: budget.growthTokens - budget.iterationReserveTokens, color: "#60a5fa" },
	]
	const totals = [
		{ label: "Compaction target subtotal", tokens: budget.targetTokens, bold: true },
		{ label: "Total iteration space", tokens: budget.growthTokens, bold: false },
		{ label: "Compaction trigger (input)", tokens: budget.inputCapTokens, bold: false },
		{ label: "Hard compaction cap", tokens: budget.hardCapTokens, bold: false },
		{ label: "Maximum context size", tokens: budget.contextWindow, bold: true },
	]
	return (
		<section aria-label="Context budget breakdown" style={{ marginTop: 16 }}>
			<h4 style={{ marginBottom: 8 }}>Context budget breakdown</h4>
			<div aria-label="Estimated allocation of maximum context" role="img" style={barStyle}>
				{parts.map((part) => (
					<div
						key={part.label}
						style={{
							width: `${budget.contextWindow > 0 ? (Math.max(0, part.tokens) / budget.contextWindow) * 100 : 0}%`,
							background: part.color,
						}}
						title={`${part.label}: ${format(Math.max(0, part.tokens))} tokens`}
					/>
				))}
			</div>
			<dl style={listStyle}>
				{parts.map((part) => (
					<div key={part.label} style={rowStyle}>
						<dt>{part.label}</dt>
						<dd style={valueStyle}>{format(Math.max(0, part.tokens))}</dd>
					</div>
				))}
				{totals.map((row) => (
					<div key={row.label} style={{ ...rowStyle, fontWeight: row.bold ? 600 : undefined }}>
						<dt>{row.label}</dt>
						<dd style={{ ...valueStyle, fontWeight: row.bold ? 600 : undefined }}>{format(row.tokens)}</dd>
					</div>
				))}
			</dl>
			{budget.targetTokens < budget.overheadTokens + budget.summaryTokens && (
				<p role="status">
					This target leaves no raw history budget under the 10K overhead estimate. Increase the raw history budget or
					reduce the summarized history budget.
				</p>
			)}
		</section>
	)
}
