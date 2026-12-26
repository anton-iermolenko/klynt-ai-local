import { BASE_SLASH_COMMANDS } from "@shared/slashCommands"
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog"

interface HelpDialogProps {
	open: boolean
	onOpenChange: (open: boolean) => void
}

/**
 * Read-only slash command reference for the chat composer. Slash commands are
 * handled locally by the VS Code extension and are never sent to the model.
 */
export function HelpDialog({ open, onOpenChange }: HelpDialogProps) {
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="max-w-md" data-testid="slash-help-dialog">
				<DialogHeader>
					<DialogTitle>Slash commands</DialogTitle>
					<DialogDescription>
						Commands run locally in Klynt VS Code. Type one at the start of a message to run it instead of sending
text to the model.
					</DialogDescription>
				</DialogHeader>
				<div className="max-h-[50vh] overflow-y-auto">
					<ul className="space-y-1">
						{BASE_SLASH_COMMANDS.map((command) => (
							<li className="flex items-baseline gap-3 py-1" key={command.name}>
								<code className="min-w-20 shrink-0 font-mono text-xs">/{command.name}</code>
								<span className="text-xs text-description">{command.description}</span>
							</li>
						))}
					</ul>
					<p className="mt-3 border-t border-input-placeholder/10 pt-2 text-xs text-description">
						Workflow files and connected MCP prompts also appear in the menu. Use Plan mode for deep planning.
					</p>
					<p className="mt-1 text-xs text-description">
						Enter sends, Shift+Enter adds a newline, and typing @ opens context mentions. Goals (/goal) and agent teams
						(/team) are available in the Klynt CLI.
					</p>
				</div>
			</DialogContent>
		</Dialog>
	)
}
