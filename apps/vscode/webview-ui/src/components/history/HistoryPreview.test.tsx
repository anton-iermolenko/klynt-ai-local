import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { KlyntFanActivityProvider } from "@/components/welcome/KlyntFanActivityContext"
import HistoryPreview from "./HistoryPreview"

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		taskHistory: [{ id: "task-1", ts: 1_700_000_000_000, task: "Fix the fan animation" }],
	}),
}))

vi.mock("@/hooks/useUsageCostVisibility", () => ({
	useUsageCostVisibility: () => () => false,
}))

vi.mock("@/services/grpc-client", () => ({
	TaskServiceClient: { showTaskWithId: vi.fn().mockResolvedValue({}) },
}))

describe("HistoryPreview Klynt fan activity zone", () => {
	it("wraps the recent chat list in the chat-select fan zone", () => {
		render(
			<KlyntFanActivityProvider>
				<HistoryPreview showHistoryView={vi.fn()} />
			</KlyntFanActivityProvider>,
		)

		const recent = screen.getByText("Recent")
		const zone = recent.closest('[data-klynt-fan-zone="chat-select"]')
		expect(zone).not.toBeNull()
		expect(zone).toContainElement(screen.getByText("Fix the fan animation"))
	})
})
