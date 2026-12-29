import {
	type CompactionFailureClass,
	classifyCompactionError,
} from "@cline/core";
import {
	createCliLoggerAdapter,
	flushCliLoggerAdapters,
} from "../../logging/adapter";
import { resolveCliLogPath } from "../../logging/log-path";
import type { ChatEntry, InteractiveCompactionResult } from "../types";

export type CompactionDividerEntry = Extract<ChatEntry, { kind: "compaction" }>;

export interface CompactionFailureFields {
	status: "failed" | "cancelled";
	failureClass: CompactionFailureClass;
	httpStatus?: number;
	detail?: string;
	logHint?: string;
	retryable: boolean;
	attempts: number;
	message?: string;
}

/**
 * Classify an auto or manual compaction failure with the CLI log pointer so
 * both hosts surface the same class, retry outcome and log hint. Uses the
 * shared classifier in @cline/core (same as VS Code).
 */
export function buildCompactionFailureFields(
	error: unknown,
	options: { attempts?: number; logPath?: string } = {},
): CompactionFailureFields {
	const attempts = options.attempts ?? 2;
	const logPath = options.logPath ?? resolveCliLogPath();
	const logHint = `See ${logPath} for details.`;
	const failure = classifyCompactionError(error, { attempts, logHint });
	const cancelled = failure.failureClass === "cancelled";
	return {
		status: cancelled ? "cancelled" : "failed",
		failureClass: failure.failureClass,
		httpStatus: failure.httpStatus,
		detail: failure.detail,
		logHint,
		retryable: failure.retryable,
		attempts: failure.retryable ? Math.max(attempts, 2) : 1,
		message: cancelled ? undefined : failure.message,
	};
}

/** Append a structured compaction_failure entry to the CLI log (best effort). */
export function logCliCompactionFailure(
	mode: "auto" | "manual" | "overflow_recovery",
	fields: CompactionFailureFields,
): void {
	try {
		const logger = createCliLoggerAdapter({
			runtime: "cli",
			component: "compaction",
		});
		logger.core.log("compaction_failure", {
			severity: "error",
			trigger: mode,
			failureClass: fields.failureClass,
			attempt: fields.attempts,
			httpStatus: fields.httpStatus,
			detail: fields.detail,
			retryable: fields.retryable,
		});
		flushCliLoggerAdapters();
	} catch {
		// Failure logging is best-effort; the divider still shows the log pointer.
	}
}

function formatMessageCount(count: number): string {
	return `${count} ${count === 1 ? "message" : "messages"}`;
}

function asFiniteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value)
		? value
		: undefined;
}

/**
 * Extracts a compaction divider entry from a status notice's metadata.
 * "started" notices produce a streaming (in-progress) divider; "completed"
 * notices produce the final divider with counters. Returns undefined for
 * non-compaction notices.
 */
export function parseCompactionNoticeMetadata(
	metadata: Record<string, unknown> | undefined,
): Omit<CompactionDividerEntry, "kind"> | undefined {
	if (
		!metadata ||
		(metadata.phase !== "started" &&
			metadata.phase !== "completed" &&
			metadata.phase !== "skipped")
	) {
		return undefined;
	}
	const kind = metadata.kind ?? metadata.reason;
	if (kind !== "auto_compaction" && kind !== "manual_compaction") {
		return undefined;
	}
	const compactionMode = kind === "manual_compaction" ? "manual" : "auto";
	if (metadata.phase === "started") {
		return { compactionMode, status: "started" };
	}
	if (metadata.phase === "skipped") {
		return { compactionMode, status: "skipped" };
	}
	return {
		compactionMode,
		status: "completed",
		countSource:
			metadata.countSource === "tokenized" ||
			metadata.countSource === "bounded" ||
			metadata.countSource === "plugin" ||
			metadata.countSource === "estimated"
				? metadata.countSource
				: undefined,
		tokensBefore: asFiniteNumber(metadata.tokensBefore),
		tokensAfter: asFiniteNumber(metadata.tokensAfter),
		messagesBefore: asFiniteNumber(metadata.messagesBefore),
		messagesAfter: asFiniteNumber(metadata.messagesAfter),
	};
}

export function formatTokenCount(count: number): string {
	if (count < 1_000) {
		return `${count}`;
	}
	if (count < 1_000_000) {
		return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
	}
	return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function formatCompactionDividerLabel(
	entry: CompactionDividerEntry,
): string {
	if (entry.status === "started") {
		return entry.compactionMode === "manual"
			? "Compacting messages"
			: "Auto compacting messages";
	}
	if (entry.status === "failed") {
		return "Compaction failed";
	}
	if (entry.status === "cancelled") {
		return "Compaction cancelled";
	}
	if (entry.status === "skipped") {
		return entry.message
			? `Compaction skipped: ${entry.message}`
			: "Compaction skipped";
	}
	const parts: string[] = [
		entry.compactionMode === "manual"
			? "Context compacted (manual)"
			: entry.compactionMode === "inherited"
				? "Compacted working context carried over"
				: "Context compacted",
	];
	if (
		typeof entry.tokensBefore === "number" &&
		typeof entry.tokensAfter === "number"
	) {
		parts.push(
			`${formatTokenCount(entry.tokensBefore)} → ${formatTokenCount(entry.tokensAfter)} ${entry.countSource === "tokenized" ? "input tokens" : entry.countSource === "bounded" ? "input tokens (bounded)" : entry.countSource === "plugin" ? "input tokens (plugin)" : entry.countSource === "estimated" ? "tokens (estimated)" : "tokens"}`,
		);
	}
	if (
		typeof entry.messagesBefore === "number" &&
		typeof entry.messagesAfter === "number"
	) {
		parts.push(`${entry.messagesBefore} → ${entry.messagesAfter} messages`);
	}
	return parts.join(" · ");
}

export function formatCompactionStatus(
	result: InteractiveCompactionResult,
): string {
	if (result.messagesBefore === 0) {
		return "No messages to compact.";
	}
	if (!result.compacted) {
		return "No compaction needed.";
	}
	if (typeof result.workingContextMessagesAfter === "number") {
		return `Compacted working context to ${formatMessageCount(result.workingContextMessagesAfter)}; saved history remains ${formatMessageCount(result.messagesAfter)}.`;
	}
	if (result.messagesBefore === result.messagesAfter) {
		return `Compacted context; message count stayed at ${formatMessageCount(result.messagesAfter)}.`;
	}
	return `Compacted ${formatMessageCount(result.messagesBefore)} to ${formatMessageCount(result.messagesAfter)}.`;
}
