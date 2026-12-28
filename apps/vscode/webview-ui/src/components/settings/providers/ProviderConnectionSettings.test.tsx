import type { ProviderConfigResponse } from "@shared/proto/cline/models"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"
import { ProviderConnectionSettings } from "./ProviderConnectionSettings"

vi.mock("@vscode/webview-ui-toolkit/react", () => ({
	VSCodeButton: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
		<button type="button" onClick={onClick}>
			{children}
		</button>
	),
	VSCodeTextField: ({
		children,
		value,
		onInput,
		onFocus,
		placeholder,
	}: {
		children?: ReactNode
		value?: string
		onInput?: (event: { target: { value: string } }) => void
		onFocus?: () => void
		placeholder?: string
	}) => (
		<label>
			{children}
			<input
				aria-label={typeof children === "string" ? children : placeholder}
				placeholder={placeholder}
				value={value}
				onFocus={onFocus}
				onChange={(event) => onInput?.({ target: { value: event.target.value } })}
			/>
		</label>
	),
}))

const config = (partial: Partial<ProviderConfigResponse>): ProviderConfigResponse => partial as ProviderConfigResponse

describe("ProviderConnectionSettings", () => {
	it("renders masked headers and a default request timeout", () => {
		render(
			<ProviderConnectionSettings
				providerId="openai-compatible"
				config={config({ providerId: "openai-compatible", headers: { "X-Api-Key": "••••••••" } })}
				write={vi.fn()}
			/>,
		)
		expect(screen.getByText("Provider-specific connection settings")).toBeInTheDocument()
		expect(screen.getByPlaceholderText("Header name")).toHaveValue("X-Api-Key")
		expect(screen.getByPlaceholderText("Header value")).toHaveValue("••••••••")
		expect(screen.getByPlaceholderText("300000")).toHaveValue("300000")
	})

	it("adds a custom header through a provider config write", async () => {
		const write = vi.fn(async () => undefined)
		render(<ProviderConnectionSettings providerId="openai-compatible" config={config({ providerId: "openai-compatible" })} write={write} />)

		fireEvent.click(screen.getByText("Add header"))
		fireEvent.change(screen.getByPlaceholderText("Header name"), { target: { value: "X-Custom" } })
		fireEvent.change(screen.getByPlaceholderText("Header value"), { target: { value: "secret-value" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ headers: { "X-Custom": "secret-value" } }))
	})

	it("rejects an invalid timeout without writing", async () => {
		const write = vi.fn(async () => undefined)
		render(<ProviderConnectionSettings providerId="ollama" config={config({ providerId: "ollama" })} write={write} />)

		fireEvent.change(screen.getByPlaceholderText("300000"), { target: { value: "0" } })
		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("positive whole number"))
		expect(write).not.toHaveBeenCalled()
	})

	it("writes a valid request timeout", async () => {
		const write = vi.fn(async () => undefined)
		render(<ProviderConnectionSettings providerId="ollama" config={config({ providerId: "ollama" })} write={write} />)

		fireEvent.change(screen.getByPlaceholderText("300000"), { target: { value: "45000" } })
		await waitFor(() => expect(write).toHaveBeenCalledWith({ timeoutMs: 45000 }))
	})
})
