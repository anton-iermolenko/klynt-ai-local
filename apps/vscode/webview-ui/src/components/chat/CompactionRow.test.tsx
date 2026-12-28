import type { KlyntMessage } from "@shared/ExtensionMessage"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { CompactionRow } from "./CompactionRow"

const condense = vi.fn(async () => undefined)
vi.mock("@/services/grpc-client", () => ({
	SlashServiceClient: { condense: (...args: unknown[]) => (condense as (...args: unknown[]) => unknown)(...args) },
}))

const message = (info: Record<string, unknown>): KlyntMessage =>
	({
		ts: 1,
		say: "compaction",
		text: JSON.stringify({ mode: "manual", ...info }),
	}) as KlyntMessage

describe("CompactionRow A3-4 failure UX", () => {
	it("renders an actionable classified failure with details and a retry action", async () => {
		condense.mockClear()
		render(
			<CompactionRow
				message={message({
					status: "failed",
					failureClass: "provider_transient",
					httpStatus: 429,
					attempts: 2,
					retryable: true,
					message:
						"Compaction failed: the model endpoint did not respond. Tried twice. Check that the server is running and retry. See the Klynt Output panel for details.",
					logHint: "See the Klynt Output panel for details.",
					detail: "rate limit",
				})}
			/>,
		)
		expect(screen.getByText("Compaction failed")).toBeInTheDocument()
		expect(screen.getByText(/the model endpoint did not respond/)).toBeInTheDocument()
		expect(screen.queryByText("Couldn't compact the conversation. Please try again.")).not.toBeInTheDocument()
		fireEvent.click(screen.getByText("Show details"))
		expect(screen.getByText("Reason: provider_transient")).toBeInTheDocument()
		expect(screen.getByText("HTTP status: 429")).toBeInTheDocument()
		expect(screen.getByText("Attempts: 2")).toBeInTheDocument()
		fireEvent.click(screen.getByRole("button", { name: "Retry compaction" }))
		await waitFor(() => expect(condense).toHaveBeenCalledTimes(1))
	})

	it("renders an auto-compaction failure with the same retry action", async () => {
		condense.mockClear()
		render(
			<CompactionRow
				message={message({
					status: "failed",
					mode: "auto",
					failureClass: "provider_transient",
					httpStatus: 503,
					attempts: 2,
					retryable: true,
					message: "Compaction failed: the model endpoint did not respond. Tried twice.",
					logHint: "See the Klynt Output panel for details.",
				})}
			/>,
		)
		expect(screen.getByText("Compaction failed")).toBeInTheDocument()
		expect(screen.getByText(/Tried twice/)).toBeInTheDocument()
		fireEvent.click(screen.getByRole("button", { name: "Retry compaction" }))
		await waitFor(() => expect(condense).toHaveBeenCalledTimes(1))
	})

	it("renders a tiny conversation as a neutral skipped notice, not a failure", () => {
		render(<CompactionRow message={message({ status: "skipped", message: "Nothing to compact yet" })} />)
		expect(screen.getByText("Compaction skipped: Nothing to compact yet")).toBeInTheDocument()
		expect(screen.queryByText("Compaction failed")).not.toBeInTheDocument()
		expect(screen.queryByRole("button", { name: "Retry compaction" })).not.toBeInTheDocument()
	})
})
