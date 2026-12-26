import { act, fireEvent, render, screen } from "@testing-library/react"
import type { ChangeEventHandler } from "react"
import { describe, expect, it, vi } from "vitest"
import { BaseUrlField } from "./BaseUrlField"

vi.mock("@vscode/webview-ui-toolkit/react", () => ({
	VSCodeTextField: ({
		disabled,
		onInput,
		placeholder,
		value,
	}: {
		disabled?: boolean
		onInput?: ChangeEventHandler<HTMLInputElement>
		placeholder?: string
		value?: string
	}) => <input disabled={disabled} onChange={onInput} placeholder={placeholder} value={value} />,
}))

async function flushDebounce() {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 150))
	})
}

describe("BaseUrlField", () => {
	it("shows an editable field immediately with the provider default prefilled and no enable checkbox", () => {
		const onChange = vi.fn()
		render(
			<BaseUrlField
				defaultValue="http://localhost:8000/v1"
				initialValue={undefined}
				onChange={onChange}
			/>,
		)

		expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
		expect(screen.getByRole("textbox")).toHaveValue("http://localhost:8000/v1")
		expect(screen.getByRole("textbox")).toBeEnabled()
		expect(onChange).not.toHaveBeenCalled()
	})

	it("updates to a saved custom URL once config loads asynchronously", () => {
		const onChange = vi.fn()
		const { rerender } = render(
			<BaseUrlField
				defaultValue="http://localhost:8000/v1"
				initialValue={undefined}
				onChange={onChange}
			/>,
		)

		rerender(
			<BaseUrlField
				defaultValue="http://localhost:8000/v1"
				initialValue="https://proxy.example.com"
				onChange={onChange}
			/>,
		)

		expect(screen.getByRole("textbox")).toHaveValue("https://proxy.example.com")
		expect(onChange).not.toHaveBeenCalled()
	})

	it("saves the trimmed URL after typing", async () => {
		const onChange = vi.fn()
		render(<BaseUrlField initialValue={undefined} onChange={onChange} />)

		fireEvent.change(screen.getByRole("textbox"), { target: { value: "https://proxy.example.com " } })

		await flushDebounce()
		expect(onChange).toHaveBeenLastCalledWith("https://proxy.example.com")
	})

	it("clears the saved custom URL when the field is emptied", async () => {
		const onChange = vi.fn()
		render(
			<BaseUrlField
				defaultValue="http://localhost:8000/v1"
				initialValue="https://proxy.example.com"
				onChange={onChange}
			/>,
		)

		fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } })
		await flushDebounce()
		expect(onChange).toHaveBeenCalledWith("")
	})

	it("supports disabled state and lock icon", () => {
		render(<BaseUrlField disabled initialValue="http://localhost:8000/v1" onChange={vi.fn()} showLockIcon />)
		expect(screen.getByRole("textbox")).toBeDisabled()
		expect(screen.getByRole("textbox")).toHaveValue("http://localhost:8000/v1")
	})
})
