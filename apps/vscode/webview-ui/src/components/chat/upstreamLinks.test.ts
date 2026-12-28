import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const source = (relativePath: string) => readFileSync(resolve(process.cwd(), relativePath), "utf8")

describe("chat troubleshooting links", () => {
	it("does not point to the upstream Cline wiki", () => {
		for (const file of ["src/components/chat/ChatRow.tsx", "src/components/chat/ErrorRow.tsx"]) {
			expect(source(file)).not.toContain("github.com/cline/cline/wiki")
		}
		expect(source("src/components/chat/ChatRow.tsx")).toContain("code.visualstudio.com/docs/terminal/shell-integration")
	})
})
