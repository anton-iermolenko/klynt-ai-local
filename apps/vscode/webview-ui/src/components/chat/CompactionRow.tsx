import type { ClineCompactionInfo, ClineMessage } from "@shared/ExtensionMessage"
import { StringRequest } from "@shared/proto/klynt/common"
import { FoldVerticalIcon, LoaderCircleIcon } from "lucide-react"
import { useState } from "react"
import { cn } from "@/lib/utils"
import { SlashServiceClient } from "@/services/grpc-client"

/** Mirrors the CLI's formatTokenCount (apps/cli/src/tui/utils/compaction-status.ts). */
function formatTokenCount(count: number): string {
	if (count < 1_000) {
		return `${count}`
	}
	if (count < 1_000_000) {
		return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}k`
	}
	return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
}

function parseCompactionInfo(text: string | undefined): ClineCompactionInfo | undefined {
	if (!text) {
		return undefined
	}
	try {
		const parsed = JSON.parse(text)
		if (parsed && typeof parsed === "object" && typeof parsed.status === "string") {
			return parsed as ClineCompactionInfo
		}
	} catch {
		// Fall through to undefined for malformed payloads.
	}
	return undefined
}

/** Mirrors the CLI's formatCompactionDividerLabel wording for product consistency. */
function formatCompactionLabel(info: ClineCompactionInfo): string {
	if (info.status === "started") {
		return info.mode === "manual" ? "Compacting context" : "Auto compacting context"
	}
	if (info.status === "failed") {
		return "Compaction failed"
	}
	if (info.status === "cancelled") {
		return "Compaction cancelled"
	}
	if (info.status === "skipped") {
		return info.message ? `Compaction skipped: ${info.message}` : "Compaction skipped"
	}
	const parts: string[] = [info.mode === "manual" ? "Context compacted (manual)" : "Context compacted"]
	if (typeof info.tokensBefore === "number" && typeof info.tokensAfter === "number") {
		parts.push(`${formatTokenCount(info.tokensBefore)} → ${formatTokenCount(info.tokensAfter)} tokens`)
	}
	if (typeof info.messagesBefore === "number" && typeof info.messagesAfter === "number") {
		parts.push(`${info.messagesBefore} → ${info.messagesAfter} messages`)
	}
	return parts.join(" · ")
}

/**
 * Divider row for context compaction progress and results — the webview
 * counterpart of the CLI's CompactionDividerRow. Shows a spinner while a
 * compaction is running; the same message (same ts) is updated in place to
 * its terminal state when it finishes.
 */
export const CompactionRow = ({ message }: { message: ClineMessage }) => {
	const [retrying, setRetrying] = useState(false)
	const info = parseCompactionInfo(message.text)
	if (!info) {
		// Virtuoso cannot handle zero-height items; render a spacer instead of null.
		return <div aria-hidden className="h-px" />
	}

	const inProgress = info.status === "started"
	const isFailed = info.status === "failed"
	const isMuted = info.status === "skipped" || info.status === "cancelled"
	const failureMessage = isFailed ? (info.message ?? "Server or provider error, retry your request.") : undefined
	const showDetails = isFailed && Boolean(info.failureClass || info.httpStatus || info.detail || info.logHint)
	const canRetry = isFailed && info.retryable === true && !retrying
	const handleRetry = async () => {
		if (retrying) return
		setRetrying(true)
		try {
			await SlashServiceClient.condense(StringRequest.create({ value: "compact" }))
		} catch {
			// The coordinator emits a compaction row for any failure; keep local state tidy.
		} finally {
			setRetrying(false)
		}
	}

	return (
		<div className="py-1.5 text-description">
			<div
				className={cn("flex items-center gap-2", {
					"text-error": isFailed,
					"opacity-70": isMuted,
				})}>
				{inProgress ? (
					<LoaderCircleIcon className="size-2 shrink-0 animate-spin" />
				) : (
					<FoldVerticalIcon className="size-2 shrink-0" />
				)}
				<span className="min-w-0">
					{formatCompactionLabel(info)}
					{inProgress ? "…" : ""}
				</span>
				<div className="flex-1 min-w-4 border-t border-description/30" />
			</div>
			{isFailed && failureMessage && (
				<div className="mt-1 pl-4 text-xs text-description">
					{failureMessage}
					{showDetails && (
						<details className="mt-1">
							<summary className="cursor-pointer select-none text-xs opacity-80">Show details</summary>
							<div className="mt-1 space-y-0.5 text-xs opacity-80">
								{info.failureClass && <div>Reason: {info.failureClass}</div>}
								{info.httpStatus !== undefined && <div>HTTP status: {info.httpStatus}</div>}
								{info.attempts !== undefined && <div>Attempts: {info.attempts}</div>}
								{info.detail && <div>Details: {info.detail}</div>}
								{info.logHint && <div>{info.logHint}</div>}
							</div>
						</details>
					)}
					<div className="mt-1 flex items-center gap-3">
						{canRetry && (
							<button
								aria-label="Retry compaction"
								className="cursor-pointer text-xs underline underline-offset-2 hover:opacity-80"
								onClick={handleRetry}
								type="button">
								Retry
							</button>
						)}
						{retrying && <span className="text-xs opacity-80">Retrying…</span>}
					</div>
				</div>
			)}
		</div>
	)
}

export default CompactionRow
