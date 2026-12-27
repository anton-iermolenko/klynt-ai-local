import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import AboutSection from "./AboutSection"

vi.mock("@/services/grpc-client", () => ({
	FileServiceClient: { openThirdPartyNotices: vi.fn().mockResolvedValue({}) },
}))

vi.mock("@vscode/webview-ui-toolkit/react", () => ({
	VSCodeLink: ({ href, children }: { href?: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}))

describe("AboutSection", () => {
	it("renders Klynt identity, owner repository and Cline credit without Cline links", () => {
		render(<AboutSection renderSectionHeader={() => null} version="2026.12.19" />)

		expect(screen.getByText(/Klynt v2026\.12\.19/)).toBeInTheDocument()
		const pitch =
			"Klynt is a local-first coding agent for your terminal and VS Code. Connect the model provider you already run — local or remote — and Klynt plans, edits, runs commands and tracks changes without an account or sign-in step."
		expect(screen.getByText(pitch)).toBeInTheDocument()
		expect(screen.queryByText(/Built for Local AI/)).not.toBeInTheDocument()
		expect(screen.queryByText(/A workflow for sustained coding and investigation/)).not.toBeInTheDocument()
		expect(screen.getByText(/originally created by Cline Bot Inc\. and contributors/)).toBeInTheDocument()

		// About states the product once: no repeated tagline or second pitch.
		const rendered = document.body.textContent ?? ""
		expect(rendered).not.toContain("Long execution, done right")
		expect(rendered).not.toContain("Klynt pairs")
		expect(rendered.match(/Klynt is a local-first coding agent/g)).toHaveLength(1)

		const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"))
		expect(links).toContain("https://github.com/anton-iermolenko/klynt-ai-local")
		expect(links.filter((href) => href?.startsWith("http"))).toEqual(["https://github.com/anton-iermolenko/klynt-ai-local"])

		expect(rendered).not.toMatch(
			/cline\.bot|app\.cline\.bot|docs\.cline\.bot|discord\.gg|discord\.com|reddit\.com|twitter\.com|x\.com|github\.com\/cline/i,
		)
	})
})
