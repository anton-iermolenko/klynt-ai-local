import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ClineCore,
	type CoreSessionConfig,
	DefaultRuntimeBuilder,
	type ToolExecutors,
} from "@cline/core";
import { afterEach, expect, test, vi } from "vitest";
import type { Config } from "../../utils/types";
import { GoalTeam, NOTE_MAX_CHARS, truncateNote } from "./team";
import { git } from "./workspace";

const goalFile = `---
roles:
  - id: frontend
    instructions: Work on the UI.
  - id: backend
    instructions: Work on the API.
---
Create a working site.
`;
const root = await mkdtemp(join(tmpdir(), "cline-goal-team-"));
let team: GoalTeam | undefined;
afterEach(async () => {
	team?.close();
	await rm(root, { recursive: true, force: true });
});

test("continues named workers, routes mail, and resets only the requested role", async () => {
	await git(root, "init", "-q");
	await git(root, "config", "core.autocrlf", "false");
	await git(root, "config", "user.name", "Test");
	await git(root, "config", "user.email", "test@example.invalid");
	await writeFile(join(root, "goal.md"), goalFile);
	await git(root, "add", "goal.md");
	await git(
		root,
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@example.invalid",
		"commit",
		"-qm",
		"initial",
	);
	const starts = new Map<string, Config>();
	const sent: Array<{ sessionId: string; prompt: string }> = [];
	const history = new Set<string>();
	const start = vi.fn(async ({ config }: { config: Config }) => {
		if (!config.sessionId) throw new Error("Worker has no session ID");
		starts.set(config.sessionId, config);
	});
	const execute = (config: Config, name: string, args: unknown) => {
		const tool = config.extraTools?.find((tool) => tool.name === name);
		if (!tool) throw new Error(`Missing tool: ${name}`);
		return tool.execute(args, { agentId: "test", iteration: 1 });
	};
	const core = {
		start,
		update: vi.fn(async () => ({ updated: true })),
		readMessages: async (id: string) =>
			history.has(id) ? [{ role: "user", content: "earlier task" }] : [],
		send: async (input: { sessionId: string; prompt: string }) => {
			sent.push(input);
			const config = starts.get(input.sessionId);
			if (!config) throw new Error("Worker did not start");
			if (input.prompt.includes("Send API needs")) {
				await execute(config, "goal_message", {
					to: "coordinator",
					body: "Need the users endpoint.",
				});
			}
			await execute(config, "goal_report", {
				status: "done",
				summary: "Verified role work.",
			});
			history.add(input.sessionId);
			return { finishReason: "completed" };
		},
	} as unknown as ClineCore;
	const config = {
		providerId: "llamacpp",
		modelId: "test",
		toolPolicies: { "*": { autoApprove: false } },
	} as unknown as Config;
	const assign = (role: string, task: string, label?: string) =>
		execute(
			{ ...config, extraTools: team?.tools(core, config) },
			"goal_assign",
			{ role, task, label },
		);
	team = await GoalTeam.open("goal.md", root);
	const coordinator = team.coordinatorSessionId;
	await expect(assign("made-up", "Do something")).rejects.toThrow(
		/Unknown role/,
	);
	await assign("frontend", "Send API needs", "front1");
	expect(team.systemPrompt).toContain("Create a working site.");
	expect(team.systemPrompt).toContain("one coherent outcome");
	expect(sent[0].prompt).toContain(
		"Assignment from coordinator: Send API needs",
	);
	expect(sent[0].prompt).not.toContain("Create a working site.");
	expect(starts.get(sent[0].sessionId)?.systemPrompt).toContain(
		"The goal file is coordinator intake, not a worker work queue.",
	);
	expect(team.getSessionActor(sent[0].sessionId)).toEqual({
		label: "front1",
		worker: true,
	});
	expect(core.update).toHaveBeenCalledWith(sent[0].sessionId, {
		title: expect.stringMatching(/\[goal\.md\]\[front1\]$/),
	});
	await expect(assign("backend", "Duplicate label", "front1")).rejects.toThrow(
		/unique worker label/,
	);
	await execute(
		{ ...config, extraTools: team.tools(core, config) },
		"goal_message",
		{ to: "backend", body: "Need the users endpoint." },
	);
	await assign("backend", "Implement the endpoint");
	expect(sent[1].prompt).toContain("Need the users endpoint.");
	await assign("frontend", "Fix mobile layout");
	expect(sent[2].prompt).toContain(
		"Assignment from coordinator: Fix mobile layout",
	);
	expect(sent[2].prompt).not.toContain("Create a working site.");
	expect(sent[2].sessionId).toBe(sent[0].sessionId);
	expect(team.getSessionActor(sent[2].sessionId)?.label).toBe("front1");
	expect(start).toHaveBeenCalledTimes(2);
	expect(starts.get(sent[0].sessionId)?.systemPrompt).toContain(
		"Your identity and responsibilities:",
	);
	expect(starts.get(sent[0].sessionId)?.systemPrompt).not.toContain(
		"AI coding agent",
	);
	expect(
		starts.get(sent[0].sessionId)?.toolPolicies.run_commands?.autoApprove,
	).toBe(false);

	const worker = starts.get(sent[1].sessionId)!;
	await expect(
		execute(worker, "goal_message", {
			to: "frontend",
			body: "Direct peer message",
		}),
	).rejects.toThrow(/through the coordinator/);
	await git(root, "add", ".gitignore");
	await git(root, "commit", "-qm", "Ignore goal worktrees");
	await writeFile(join(worker.cwd!, "review.md"), "Product evidence\n");
	await expect(
		execute(worker, "goal_report", {
			status: "done",
			summary: "Premature completion",
		}),
	).rejects.toThrow(/uncommitted/);
	const merged = (await execute(worker, "goal_integrate", {
		paths: ["review.md"],
		summary: "Record evidence",
	})) as { commit: string };
	expect(await readFile(join(root, "review.md"), "utf8")).toBe(
		"Product evidence\n",
	);
	expect(merged.commit).toBe(await git(root, "rev-parse", "HEAD"));
	expect(team.systemPrompt).not.toContain("AI coding agent");
	const coordinatorTools = { ...config, extraTools: team.tools(core, config) };
	const bug = (await execute(worker, "goal_task", {
		action: "create",
		title: "[BUG] Checkout gap",
		description: "qa/defects/checkout.md",
		dependsOn: [],
	})) as { taskId: string };
	const status = (await execute(coordinatorTools, "goal_status", {})) as {
		board: { openDefects: string[] };
	};
	expect(status.board.openDefects).toContain(bug.taskId);
	await expect(
		execute(coordinatorTools, "goal_finish", {
			status: "done",
			evidence: "All roles reported",
		}),
	).rejects.toThrow(/open defects/);
	await execute(coordinatorTools, "goal_task", {
		action: "complete",
		taskId: bug.taskId,
		summary: "Tester verified the integrated fix",
	});
	await expect(
		execute(coordinatorTools, "goal_finish", {
			status: "done",
			evidence: "Tester verification recorded",
		}),
	).resolves.toMatchObject({ status: "done" });

	team.close();
	team = await GoalTeam.open("goal.md", root, "frontend");
	expect(team.coordinatorSessionId).toBe(coordinator);
	await assign("backend", "Check response");
	await assign("frontend", "Review current checkout");
	expect(sent[3].prompt).not.toContain("Create a working site.");
	expect(sent[4].prompt).not.toContain("Create a working site.");
	expect(sent[3].sessionId).toBe(sent[1].sessionId);
	expect(sent[4].sessionId).not.toBe(sent[0].sessionId);
	expect(team.getSessionActor(sent[4].sessionId)?.label).toBe("fronte-2");
	expect(starts.get(sent[4].sessionId)?.cwd).toBe(
		starts.get(sent[0].sessionId)?.cwd,
	);
	expect(start.mock.calls[2][0]).toMatchObject({
		initialMessages: [{ content: "earlier task" }],
	});
	const currentTools = () => ({
		...config,
		extraTools: team!.tools(core, config),
	});
	const input = (await execute(currentTools(), "goal_task", {
		action: "create",
		title: "[FEATURE] Research",
		description: "Required input",
		assignee: "backend",
		dependsOn: [],
	})) as { taskId: string };
	const review = (await execute(currentTools(), "goal_task", {
		action: "create",
		title: "[REVIEW] Research",
		description: "Review input",
		assignee: "frontend",
		dependsOn: [input.taskId],
	})) as { taskId: string };
	const tracked = (role: string, taskId: string) =>
		execute(currentTools(), "goal_assign", {
			role,
			taskId,
			task: "Review preserved inputs",
			refresh: false,
		});
	const before = (await execute(currentTools(), "goal_status", {})) as {
		remainingAssignments: number;
	};
	await expect(
		execute(currentTools(), "goal_assign", {
			role: "frontend",
			task: "Review without its board ID",
		}),
	).rejects.toThrow(/Pass taskId/);
	await expect(tracked("frontend", review.taskId)).rejects.toThrow(/blocked/);
	await expect(tracked("frontend", input.taskId)).rejects.toThrow(
		/belongs to backend/,
	);
	expect(await execute(currentTools(), "goal_status", {})).toMatchObject({
		remainingAssignments: before.remainingAssignments,
	});
	await execute(currentTools(), "goal_task", {
		action: "complete",
		taskId: input.taskId,
		summary: "Input verified",
	});
	const send = vi.spyOn(core, "send");
	send.mockImplementationOnce(async ({ prompt }) => {
		expect(prompt).toContain(`Board task: ${review.taskId}`);
		const status = (await execute(currentTools(), "goal_status", {})) as {
			board: { tasks: Array<{ id: string; status: string }> };
		};
		expect(
			status.board.tasks.find((task) => task.id === review.taskId)?.status,
		).toBe("in_progress");
		return { finishReason: "aborted" } as never;
	});
	expect(await tracked("frontend", review.taskId)).toMatchObject({
		status: "blocked",
		taskId: review.taskId,
	});
	const paused = (await execute(currentTools(), "goal_status", {})) as {
		board: { statePath: string; tasks: Array<{ id: string; status: string }> };
	};
	expect(
		paused.board.tasks.find((task) => task.id === review.taskId)?.status,
	).toBe("blocked");
	// Model a process disappearing after a card was claimed and state was saved.
	await execute(starts.get(sent[4].sessionId)!, "goal_task", {
		action: "claim",
		taskId: review.taskId,
	});
	const stateFile = paused.board.statePath.replace(
		/board\.json$/,
		"state.json",
	);
	const saved = JSON.parse(await readFile(stateFile, "utf8"));
	saved.members.frontend.status = "working";
	await writeFile(stateFile, JSON.stringify(saved));
	team.close();
	team = await GoalTeam.open("goal.md", root);
	const recovered = (await execute(currentTools(), "goal_status", {})) as {
		board: { tasks: Array<{ id: string; status: string }> };
	};
	expect(
		recovered.board.tasks.find((task) => task.id === review.taskId)?.status,
	).toBe("blocked");
	expect(await tracked("frontend", review.taskId)).toMatchObject({
		status: "done",
		taskId: review.taskId,
	});
});

test("goal role sessions supply processWait and isolate role checkouts", async () => {
	const repo = await mkdtemp(join(tmpdir(), "cline-goal-team-tools-"));
	const settings = await mkdtemp(join(tmpdir(), "cline-goal-settings-"));
	const previousSettings = process.env.KLYNT_GLOBAL_SETTINGS_PATH;
	process.env.KLYNT_GLOBAL_SETTINGS_PATH = join(
		settings,
		"global-settings.json",
	);
	try {
		await git(repo, "init", "-q");
		await git(repo, "config", "core.autocrlf", "false");
		await git(repo, "config", "user.name", "Test");
		await git(repo, "config", "user.email", "test@example.invalid");
		await writeFile(join(repo, "goal.md"), goalFile);
		await git(repo, "add", "goal.md");
		await git(
			repo,
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.invalid",
			"commit",
			"-qm",
			"initial",
		);
		interface StartInput {
			config: Config & {
				toolPolicies?: Record<
					string,
					{ enabled?: boolean; autoApprove?: boolean }
				>;
			};
			capabilities?: { toolExecutors?: Partial<ToolExecutors> };
		}
		const starts: StartInput[] = [];
		const core = {
			start: vi.fn(async (input: StartInput) => {
				starts.push(input);
			}),
			update: vi.fn(async () => ({ updated: true })),
			readMessages: async () => [],
			send: async () => ({ finishReason: "completed" }),
		} as unknown as ClineCore;
		const execute = (config: Config, name: string, args: unknown) => {
			const tool = config.extraTools?.find((tool) => tool.name === name);
			if (!tool) throw new Error(`Missing tool: ${name}`);
			return tool.execute(args, { agentId: "test", iteration: 1 });
		};
		const baseConfig = {
			toolPolicies: { "*": { autoApprove: false } },
		};
		const codexConfig = {
			...baseConfig,
			providerId: "openai",
			modelId: "openai/gpt-5.4",
		} as unknown as Config;
		const claudeConfig = {
			...baseConfig,
			providerId: "anthropic",
			modelId: "claude-sonnet-4-6",
		} as unknown as Config;
		team = await GoalTeam.open("goal.md", repo);
		for (const [config, role] of [
			[codexConfig, "frontend"],
			[claudeConfig, "backend"],
		] as const) {
			await execute(
				{ ...config, extraTools: team.tools(core, config) },
				"goal_assign",
				{ role, task: "Inspect tools" },
			);
		}
		expect(starts).toHaveLength(2);
		for (const start of starts) {
			expect(start.config.toolPolicies).toMatchObject({
				wait_for_process: { enabled: true },
			});
			const executors = start.capabilities?.toolExecutors;
			expect(typeof executors?.bash).toBe("function");
			expect(typeof executors?.processWait).toBe("function");
		}
		const toolNames = async (start: StartInput) => {
			const runtime = await new DefaultRuntimeBuilder().build({
				config: start.config as unknown as CoreSessionConfig,
				toolExecutors: start.capabilities?.toolExecutors,
			});
			try {
				return runtime.tools.map((tool) => tool.name);
			} finally {
				await runtime.shutdown("test");
			}
		};
		const codexTools = await toolNames(starts[0]);
		expect(codexTools).toContain("wait_for_process");
		const claudeTools = await toolNames(starts[1]);
		expect(claudeTools).toContain("wait_for_process");
		const codexStart = starts[0];
		const roleCheckout = codexStart.config.cwd;
		expect(roleCheckout).toContain(".klynt-goals");
		expect(roleCheckout).not.toBe(repo);
	} finally {
		team?.close();
		team = undefined;
		if (previousSettings === undefined) {
			delete process.env.KLYNT_GLOBAL_SETTINGS_PATH;
		} else {
			process.env.KLYNT_GLOBAL_SETTINGS_PATH = previousSettings;
		}
		await rm(repo, { recursive: true, force: true });
		await rm(settings, { recursive: true, force: true });
	}
});

test("goal role sessions pass through listed MCP/plugin tools and skills", async () => {
	const repo = await mkdtemp(join(tmpdir(), "cline-goal-team-tools-"));
	const settings = await mkdtemp(join(tmpdir(), "cline-goal-settings-"));
	const previousSettings = process.env.KLYNT_GLOBAL_SETTINGS_PATH;
	process.env.KLYNT_GLOBAL_SETTINGS_PATH = join(
		settings,
		"global-settings.json",
	);
	try {
		await git(repo, "init", "-q");
		await git(repo, "config", "core.autocrlf", "false");
		await git(repo, "config", "user.name", "Test");
		await git(repo, "config", "user.email", "test@example.invalid");
		await writeFile(
			join(repo, "goal.md"),
			`---
roles:
  - id: frontend
    instructions: Work on the UI.
    mcpTools:
      - research__search
      - __internal__ping
      - start_background_command
      - goal_finish
      - disabled_tool
      - approved_tool
    skills:
      - tuistory
  - id: backend
    instructions: Work on the API.
---
Create a working site.
`,
		);
		await git(repo, "add", "goal.md");
		await git(
			repo,
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.invalid",
			"commit",
			"-qm",
			"initial",
		);
		interface StartInput {
			config: Config & {
				toolPolicies?: Record<
					string,
					{ enabled?: boolean; autoApprove?: boolean }
				>;
				skills?: string[];
			};
			capabilities?: {
				toolExecutors?: Partial<ToolExecutors>;
			};
		}
		const starts: StartInput[] = [];
		const core = {
			start: vi.fn(async (input: StartInput) => {
				starts.push(input);
			}),
			update: vi.fn(async () => ({ updated: true })),
			readMessages: async () => [],
			send: async () => ({ finishReason: "completed" }),
		} as unknown as ClineCore;
		const execute = (config: Config, name: string, args: unknown) => {
			const tool = config.extraTools?.find((tool) => tool.name === name);
			if (!tool) throw new Error(`Missing tool: ${name}`);
			return tool.execute(args, { agentId: "test", iteration: 1 });
		};
		const config = {
			providerId: "llamacpp",
			modelId: "test",
			toolPolicies: {
				"*": { autoApprove: false },
				disabled_tool: { enabled: false },
				approved_tool: { autoApprove: true },
			},
		} as unknown as Config;
		team = await GoalTeam.open("goal.md", repo);
		for (const role of ["frontend", "backend"]) {
			await execute(
				{ ...config, extraTools: team.tools(core, config) },
				"goal_assign",
				{ role, task: "Inspect tools" },
			);
		}
		expect(starts).toHaveLength(2);
		const [frontendStart, backendStart] = starts;
		const frontendPolicies = frontendStart.config.toolPolicies ?? {};
		// Exact MCP and plugin tool names pass through, including `__`-prefixed
		// and plain plugin names; autoApprove falls back to the `*` policy.
		expect(frontendPolicies.research__search).toEqual({
			enabled: true,
			autoApprove: false,
		});
		expect(frontendPolicies.__internal__ping).toEqual({
			enabled: true,
			autoApprove: false,
		});
		expect(frontendPolicies.start_background_command).toEqual({
			enabled: true,
			autoApprove: false,
		});
		expect(frontendPolicies.approved_tool).toEqual({
			enabled: true,
			autoApprove: true,
		});
		// Goal tools stay owned by the goal runtime and an explicit global
		// disable always wins.
		expect(frontendPolicies.goal_finish).toBeUndefined();
		expect(frontendPolicies.disabled_tool).toBeUndefined();
		// Listed skills enable the skills tool and restrict it to the allow
		// list; roles without skills keep it disabled.
		expect(frontendPolicies.skills).toEqual({
			enabled: true,
			autoApprove: true,
		});
		expect(frontendStart.config.skills).toEqual(["tuistory"]);
		expect(backendStart.config.toolPolicies?.skills).toBeUndefined();
		expect(backendStart.config.skills).toBeUndefined();
		// The role bash executor exposes the late-bind hook so the runtime
		// host can attach its run-command execution controller.
		expect(
			typeof frontendStart.capabilities?.toolExecutors?.bash
				?.bindExecutionController,
		).toBe("function");
	} finally {
		team?.close();
		team = undefined;
		if (previousSettings === undefined) {
			delete process.env.KLYNT_GLOBAL_SETTINGS_PATH;
		} else {
			process.env.KLYNT_GLOBAL_SETTINGS_PATH = previousSettings;
		}
		await rm(repo, { recursive: true, force: true });
		await rm(settings, { recursive: true, force: true });
	}
});
test("note truncation keeps bounded text within the cap with a visible marker", () => {
	const short = "Short report.";
	expect(truncateNote(short)).toBe(short);

	// A sentence boundary in the back half of the budget is preferred.
	const sentenceEnd = `${"A".repeat(NOTE_MAX_CHARS - 100)}. ${"B".repeat(400)}`;
	const truncated = truncateNote(sentenceEnd);
	expect(truncated.length).toBeLessThanOrEqual(NOTE_MAX_CHARS);
	expect(truncated.endsWith("[…truncated]")).toBe(true);
	expect(truncated.startsWith(`${"A".repeat(NOTE_MAX_CHARS - 100)}.`));

	// Without any boundary, cut hard at the budget.
	const hard = truncateNote("C".repeat(NOTE_MAX_CHARS + 400));
	expect(hard.length).toBeLessThanOrEqual(NOTE_MAX_CHARS);
	expect(hard.endsWith("[…truncated]")).toBe(true);

	// An early sentence boundary must not discard most of the content.
	const early = truncateNote("Stop.".padEnd(NOTE_MAX_CHARS + 400, "x"));
	expect(early.length).toBeLessThanOrEqual(NOTE_MAX_CHARS);
	expect(early).not.toBe("Stop. […truncated]");
});
