import type { ProviderConfigResponse } from "@shared/proto/klynt/models"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"
import { ProviderConnectionSettings } from "./ProviderConnectionSettings"

vi.mock("@vscode/webview-ui-toolkit/react", () => ({
	VSCodeButton: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
		<button onClick={onClick} type="button">
			{children}
		</button>
	),
	VSCodeTextField: ({
		children,
		value,
		onInput,
		onFocus,
		onBlur,
		placeholder,
		style,
	}: {
		children?: ReactNode
		value?: string
		onInput?: (event: { target: { value: string } }) => void
		onFocus?: () => void
		onBlur?: () => void
		placeholder?: string
		style?: React.CSSProperties
	}) => (
		<label>
			{children}
			<input
				aria-label={typeof children === "string" ? children : placeholder}
				onBlur={onBlur}
				onChange={(event) => onInput?.({ target: { value: event.target.value } })}
				onFocus={onFocus}
				placeholder={placeholder}
				style={style}
				value={value}
			/>
		</label>
	),
}))

const config = (partial: Partial<ProviderConfigResponse>): ProviderConfigResponse => partial as ProviderConfigResponse

describe("ProviderConnectionSettings", () => {
	it("renders masked headers and a default request timeout", () => {
		render(
			<ProviderConnectionSettings
				config={config({ providerId: "openai-compatible", headers: { "X-Api-Key": "••••••••" } })}
				providerId="openai-compatible"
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
		render(
			<ProviderConnectionSettings
				config={config({ providerId: "openai-compatible" })}
				providerId="openai-compatible"
				write={write}
			/>,
		)

		fireEvent.click(screen.getByText("Add header"))
		fireEvent.change(screen.getByPlaceholderText("Header name"), { target: { value: "X-Custom" } })
		fireEvent.change(screen.getByPlaceholderText("Header value"), { target: { value: "secret-value" } })

		await waitFor(() => expect(write).toHaveBeenCalledWith({ headers: { "X-Custom": "secret-value" } }))
	})

	it("rejects an invalid timeout without writing", async () => {
		const write = vi.fn(async () => undefined)
		render(<ProviderConnectionSettings config={config({ providerId: "ollama" })} providerId="ollama" write={write} />)

		fireEvent.change(screen.getByPlaceholderText("300000"), { target: { value: "0" } })
		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("positive whole number"))
		expect(write).not.toHaveBeenCalled()
	})

	it("writes a valid request timeout", async () => {
		const write = vi.fn(async () => undefined)
		render(<ProviderConnectionSettings config={config({ providerId: "ollama" })} providerId="ollama" write={write} />)

		fireEvent.change(screen.getByPlaceholderText("300000"), { target: { value: "45000" } })
		await waitFor(() => expect(write).toHaveBeenCalledWith({ timeoutMs: 45000 }))
	})

	it("keeps a masked header untouched on focus and blur", async () => {
		const write = vi.fn(async () => undefined)
		render(
			<ProviderConnectionSettings
				config={config({ providerId: "openai-compatible", headers: { "X-Api-Key": "••••••••" } })}
				providerId="openai-compatible"
				write={write}
			/>,
		)
		const input = screen.getByPlaceholderText("Header value")
		fireEvent.focus(input)
		await waitFor(() => expect(input).toHaveValue(""))
		fireEvent.blur(input)
		await waitFor(() => expect(input).toHaveValue("••••••••"))
		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(write).not.toHaveBeenCalled()
	})

	it("writes only a replacement value after editing a masked header", async () => {
		const write = vi.fn(async () => undefined)
		render(
			<ProviderConnectionSettings
				config={config({ providerId: "openai-compatible", headers: { "X-Api-Key": "••••••••" } })}
				providerId="openai-compatible"
				write={write}
			/>,
		)
		const input = screen.getByPlaceholderText("Header value")
		fireEvent.focus(input)
		await waitFor(() => expect(input).toHaveValue(""))
		fireEvent.change(input, { target: { value: "replacement" } })
		await waitFor(() => expect(write).toHaveBeenCalledWith({ headers: { "X-Api-Key": "replacement" } }))
		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(write).toHaveBeenCalledTimes(1)
	})

	it("shows and clears the provider's effective default timeout", async () => {
		const write = vi.fn(async () => undefined)
		const { rerender } = render(
			<ProviderConnectionSettings config={config({ providerId: "vllm" })} providerId="vllm" write={write} />,
		)
		const input = screen.getByPlaceholderText("900000")
		expect(input).toHaveValue("900000")
		expect(input).toHaveStyle({ fontStyle: "italic" })
		fireEvent.change(input, { target: { value: "900000" } })
		await new Promise((resolve) => setTimeout(resolve, 150))
		expect(write).not.toHaveBeenCalled()

		rerender(
			<ProviderConnectionSettings
				config={config({ providerId: "vllm", timeoutMs: 45000 })}
				providerId="vllm"
				write={write}
			/>,
		)
		expect(screen.getByPlaceholderText("900000")).toHaveValue("45000")
		expect(screen.getByPlaceholderText("900000")).not.toHaveStyle({ fontStyle: "italic" })
		fireEvent.change(screen.getByPlaceholderText("900000"), { target: { value: "900000" } })
		await waitFor(() => expect(write).toHaveBeenCalledWith({ timeoutMs: 0 }))
	})
})
