import { describe, expect, it } from "vitest";
import {
	COMPACTION_FAILURE_FALLBACK_MESSAGE,
	classifyCompactionError,
	hasReducibleCompactionHistory,
	isTransientCompactionFailure,
	redactCompactionDetail,
} from "./compaction-failure";

describe("compaction failure classification", () => {
	it("classifies transient endpoint failures as retryable without leaking secrets or home paths", () => {
		const error = Object.assign(
			new Error(
				"POST /v1/chat/completions failed at /home/alice/models: api_key=fixture-secret",
			),
			{ status: 429 },
		);
		const failure = classifyCompactionError(error, {
			attempts: 2,
			logHint: "See logs.",
		});
		expect(failure).toMatchObject({
			failureClass: "provider_transient",
			retryable: true,
			httpStatus: 429,
		});
		expect(isTransientCompactionFailure(failure)).toBe(true);
		expect(failure.message).toContain("Tried twice.");
		expect(failure.message).toContain("See logs.");
		expect(failure.detail).not.toContain("fixture-secret");
		expect(failure.detail).not.toContain("/home/alice");
	});

	it("classifies authentication, context, summary, configuration, cancellation and unknown errors", () => {
		expect(
			classifyCompactionError({ status: 401, message: "unauthorized" }),
		).toMatchObject({
			failureClass: "provider_auth",
			retryable: false,
		});
		expect(
			classifyCompactionError(new Error("maximum context length exceeded"))
				.failureClass,
		).toBe("context_overflow");
		expect(
			classifyCompactionError(new Error("empty summary returned")).failureClass,
		).toBe("invalid_summary");
		expect(
			classifyCompactionError(
				new Error("bufferTokens must be a positive integer"),
			).failureClass,
		).toBe("config_invalid");
		const aborted = new Error("aborted");
		aborted.name = "AbortError";
		expect(classifyCompactionError(aborted)).toMatchObject({
			failureClass: "cancelled",
			retryable: false,
		});
		expect(classifyCompactionError(new Error("unexpected"))).toMatchObject({
			failureClass: "internal",
			message: COMPACTION_FAILURE_FALLBACK_MESSAGE,
			retryable: false,
		});
	});

	it("redacts and bounds diagnostic detail", () => {
		const detail = redactCompactionDetail(`${"x".repeat(400)} token=abc123`);
		expect(detail.length).toBeLessThanOrEqual(280);
	});

	it("treats only transcripts beyond the current exchange as reducible", () => {
		expect(hasReducibleCompactionHistory([])).toBe(false);
		expect(
			hasReducibleCompactionHistory([{ role: "user" }, { role: "assistant" }]),
		).toBe(false);
		expect(
			hasReducibleCompactionHistory([
				{ role: "user" },
				{ role: "assistant" },
				{ role: "user", metadata: { displayOnly: true } },
			]),
		).toBe(false);
		expect(
			hasReducibleCompactionHistory([
				{ role: "user" },
				{ role: "assistant" },
				{ role: "user" },
				{ role: "assistant", metadata: { displayOnly: true } },
			]),
		).toBe(true);
	});
});
