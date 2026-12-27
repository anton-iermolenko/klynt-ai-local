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
		expect(screen.getByText(/Built for Local AI\. — Long execution, done right\./)).toBeInTheDocument()
		expect(
			screen.getByText(
				/Long execution, done right — Local AI first\. Klynt pairs polished lossy history compaction, selective reads into context, and stable background editing with goal-oriented, self-coordinated multi-role workflows on Epic\/Feature requirements\. Runs on single-GPU RTX 3090 \(Qwen3\.8 27B, Qwen4 35B MoE\) and multi-GPU \(Muse Ember 1\.1, DeepSeek v4\.1 1214\)\./,
			),
		).toBeInTheDocument()
		expect(screen.queryByText(/A workflow for sustained coding and investigation/)).not.toBeInTheDocument()
		expect(screen.getByText(/originally created by Cline Bot Inc\. and contributors/)).toBeInTheDocument()

		const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"))
		expect(links).toContain("https://github.com/anton-iermolenko/klynt-ai-local")
		expect(links.filter((href) => href?.startsWith("http"))).toEqual(["https://github.com/anton-iermolenko/klynt-ai-local"])

		const rendered = document.body.textContent ?? ""
		expect(rendered).not.toMatch(
			/cline\.bot|app\.cline\.bot|docs\.cline\.bot|discord\.gg|discord\.com|reddit\.com|twitter\.com|x\.com|github\.com\/cline/i,
		)
	})
})
