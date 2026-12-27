import type { TeamRuntimeStateDelta } from "../../extensions/tools/team";
import type { TeamPersistenceBatch } from "../../types/storage";

// Shared fixtures for sqlite-team-store tests (not a test file itself).

export const TEAM = "team-a";
export const fixedNow = new Date("2026-09-30T00:00:00.000Z");

export function emptyDelta(
	overrides: Partial<TeamRuntimeStateDelta> = {},
): TeamRuntimeStateDelta {
	return {
		teamId: "t_1",
		teamName: TEAM,
		reset: false,
		members: [{ agentId: "lead", role: "lead", status: "idle" }],
		tasks: [],
		mailbox: [],
		missionLog: [],
		runs: [],
		outcomes: [],
		outcomeFragments: [],
		...overrides,
	};
}

export function batch(
	delta: TeamRuntimeStateDelta,
	events: TeamPersistenceBatch["events"] = [],
	teammates: TeamPersistenceBatch["teammates"] = [],
): TeamPersistenceBatch {
	return {
		events,
		delta,
		teammates,
		getFullState: () => {
			throw new Error("sqlite store must not request full state");
		},
	};
}

export function task(id: string, status: "pending" | "completed" = "pending") {
	return {
		id,
		title: id,
		description: "d",
		status,
		createdAt: fixedNow,
		updatedAt: fixedNow,
		createdBy: "lead",
		dependsOn: [],
	};
}

export function run(id: string, extra: Record<string, unknown> = {}) {
	return {
		id,
		agentId: "worker",
		status: "running" as const,
		message: "m",
		priority: 0,
		retryCount: 0,
		maxRetries: 0,
		startedAt: fixedNow,
		...extra,
	};
}

export const fullAgentResult = {
	text: "done",
	iterations: 2,
	finishReason: "completed",
	durationMs: 5,
	usage: { inputTokens: 1, outputTokens: 2 },
	messages: [{ content: "TRANSCRIPT".repeat(100) }],
};
