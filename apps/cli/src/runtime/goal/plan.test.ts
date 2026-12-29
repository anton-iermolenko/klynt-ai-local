import { expect, test } from "vitest";
import { parseGoalPlan } from "./plan";

const goal = `---
roles:
  - id: frontend
    instructions: Build the UI.
  - id: backend
    instructions: Implement the API.
---
# Goal
Build the site and verify signup.
`;

test("takes the exact roster from Markdown", () => {
	const plan = parseGoalPlan(goal);
	expect(plan.roles.map(({ id }) => id)).toEqual(["frontend", "backend"]);
	expect(plan.maxAssignments).toBe(24);
	expect(plan.objective).toContain("verify signup");
});

test("rejects duplicate and reserved role IDs", () => {
	expect(() =>
		parseGoalPlan(goal.replace("id: backend", "id: frontend")),
	).toThrow(/unique id/);
	expect(() =>
		parseGoalPlan(goal.replace("id: backend", "id: coordinator")),
	).toThrow();
	expect(() =>
		parseGoalPlan(goal.replace("id: backend", "id: constructor")),
	).toThrow();
});

test("carries per-role MCP/plugin tool and skill allowlists", () => {
	const plan = parseGoalPlan(
		goal.replace(
			"instructions: Build the UI.",
			`instructions: Build the UI.
    mcpTools:
      - research__search
      - __internal__ping
      - research_server_ab12cd34
      - start_background_command
    skills:
      - tuistory
      - ms-office-suite:pdf`,
		),
	);
	const [frontend, backend] = plan.roles;
	expect(frontend.mcpTools).toEqual([
		"research__search",
		"__internal__ping",
		"research_server_ab12cd34",
		"start_background_command",
	]);
	expect(frontend.skills).toEqual(["tuistory", "ms-office-suite:pdf"]);
	expect(backend.mcpTools).toEqual([]);
	expect(backend.skills).toEqual([]);
});

test("rejects malformed tool and skill names", () => {
	expect(() =>
		parseGoalPlan(
			goal.replace(
				"instructions: Build the UI.",
				'instructions: Build the UI.\n    mcpTools: ["bad name"]',
			),
		),
	).toThrow();
	expect(() =>
		parseGoalPlan(
			goal.replace(
				"instructions: Build the UI.",
				'instructions: Build the UI.\n    skills: [""]',
			),
		),
	).toThrow();
});
