export interface SlashCommand {
	name: string
	description?: string
	section?: "default" | "custom" | "mcp"
	cliCompatible?: boolean
}

/**
 * Built-in slash commands available in the Klynt VS Code chat composer.
 * Each entry maps to an existing VS Code surface or local action in
 * `useMessageHandlers.executeSlashCommand`; selecting one runs it immediately
 * rather than sending the literal command text to the model.
 */
export const BASE_SLASH_COMMANDS: SlashCommand[] = [
	{
		name: "mcp",
		description: "Manage MCP servers",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "settings",
		description: "Open settings",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "model",
		description: "Switch model or provider",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "history",
		description: "View and resume past sessions",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "compact",
		description: "Compact context window",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "clear",
		description: "Start a new session",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "goal",
		description: "Open or resume a goal from Markdown (Klynt CLI)",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "undo",
		description: "Restore the latest checkpoint",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "plugins",
		description: "Open Customize",
		section: "default",
		cliCompatible: true,
	},
	{
		name: "help",
		description: "Show slash command help",
		section: "default",
		cliCompatible: true,
	},
]

// VS Code-only slash commands (none currently; kept for platform merging).
export const VSCODE_ONLY_COMMANDS: SlashCommand[] = []

const BASE_SLASH_COMMAND_NAMES = new Set(BASE_SLASH_COMMANDS.map((command) => command.name))

const UNAVAILABLE_SLASH_COMMAND_HINTS: Record<string, string> = {
	"deep-planning": "Use Plan mode instead.",
	"new-task": "Use the New Task button or /clear instead.",
	newtask: "Use /clear to start a new task, or /compact to condense context.",
	smol: "Use /compact instead.",
	theme: "Use VS Code color themes instead.",
	quit: "Close Klynt from VS Code instead.",
	team: "Agent teams are available in the Klynt CLI.",
	fork: "Session forks are available in the Klynt CLI.",
	skills: "Browse skills and workflows in Customize.",
	config: "Use /settings instead.",
}

export function isBaseSlashCommand(name: string): boolean {
	return BASE_SLASH_COMMAND_NAMES.has(name.replace(/^\/+/, "").toLowerCase())
}

/**
 * Returns guidance for slash commands that used to exist or are CLI-only.
 * Unknown command names return undefined so callers can show the generic
 * unknown-command notice.
 */
export function getUnavailableSlashCommandHint(name: string): string | undefined {
	return UNAVAILABLE_SLASH_COMMAND_HINTS[name.replace(/^\/+/, "").toLowerCase()]
}

export interface LeadingSlashCommand {
	name: string
	rest: string
}

/**
 * Parses a slash command only when it is the first token of the message.
 * Paths and URLs that merely contain a slash are not treated as commands.
 */
export function parseLeadingSlashCommand(text: string): LeadingSlashCommand | undefined {
	const trimmed = text.trimStart()
	const match = /^\/([a-zA-Z0-9_.:@-]+)(?=\s|$)/.exec(trimmed)
	if (!match) {
		return undefined
	}
	return {
		name: match[1] ?? "",
		rest: trimmed.slice(match[0].length).trimStart(),
	}
}
