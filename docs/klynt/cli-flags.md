# Klynt CLI flags

This reference describes the `klynt` command as implemented by `apps/cli/src/commands/program.ts` and the subcommands registered in `apps/cli/src/main.ts`. Run `klynt --help` for the same root option list from an installed build, and `klynt <command> --help` for command-specific options. The CLI version is reported by `klynt --version`.

## Synopsis

```text
Usage: klynt [options] [command] [prompt]
```

- `prompt` is a single quoted positional argument. A bare `klynt "<prompt>"` runs in Act mode with tool approvals. Pass `--auto-approve true` to approve tools automatically, or `--plan` for plan mode.
- Piped stdin can be used instead of a prompt argument (for example `cat file.txt | klynt "Summarize this"`).
- `--json` in an agent run requires either a prompt or piped stdin; it is not supported with `-i/--tui`.
- `--data-dir` isolates local state at the given directory and enables sandbox mode automatically.

## Root options

| Option | Argument | Default | Behavior |
| --- | --- | --- | --- |
| `-V, --version` | | | Output the version number. |
| `-p, --plan` | | | Run in plan mode. |
| `--goal <file>` | Markdown goal file | | Run or resume a goal team defined in Markdown. |
| `--restart-role <id>` | Role id | | Start a fresh conversation for one goal role. |
| `--json` | | Off | Output messages as JSON instead of styled text. |
| `--auto-approve <boolean>` | `true` or `false` | `false` | Set tool auto-approval for all tools. Without it, tool calls require approval. |
| `-c, --cwd <path>` | Directory path | Current directory | Working directory. |
| `--thinking <level>` | `none`, `low`, `medium`, `high`, `xhigh` | Provider default / last `/model` choice | Set reasoning effort. Bare `--thinking` uses `medium`; omitting it uses the level last chosen with `/model`, or the provider default. |
| `-i, --tui` | | | Open the terminal user interface (TUI) for interactive sessions. |
| `--id <session-id>` | Session id | | Resume an existing session by ID. |
| `-P, --provider <id>` | Provider id | `openai-compatible` | Provider id for the session. |
| `-k, --key <api-key>` | API key | | API key for this run; also saved as the selected provider's key. |
| `-m, --model <model-id>` | Model id | Provider default | Model to use for the session with the selected provider. |
| `-s, --system <system-prompt>` | Prompt text | | Override the default system prompt. |
| `-z, --zen` | | | Start a session that runs in the background hub. |
| `--retries <count>` | Integer >= 1 | `3` | Maximum number of consecutive mistakes (retries) before exiting. |
| `-t, --timeout <seconds>` | Integer >= 1 | `0` (no timeout) | Optional timeout in seconds. |
| `--acp` | | | Run in Agent Client Protocol (ACP) mode for editor integration. |
| `--config <path>` | Directory path | `~/.klynt` | Configuration directory. |
| `--data-dir <path>` | Directory path | `~/.klynt/data` | Use isolated local state at this directory instead of the default data directory. Enables sandbox mode. |
| `--hooks-dir <path>` | Directory path | `~/.klynt/hooks` | Additional hooks directory for runtime hook injection. |
| `--worktree` | | | Auto-create a detached git worktree under `~/.klynt/worktrees/` and run the task there. |
| `--update` | | | Check for updates and install if available. |
| `--kanban` | | | Run the kanban app. |
| `-v, --verbose` | | | Show verbose output. |
| `-h, --help` | | | Display help for the command. |

## Slash commands

Slash commands are typed in the chat composer rather than passed as CLI flags. The Klynt CLI TUI supports `/model`, `/settings`, `/mcp`, `/plugins`, `/compact`, `/clear`, `/goal`, `/history`, `/undo`, `/help`, `/theme`, `/quit`, `/team`, and `/fork`; `/goal` starts or resumes a Markdown goal team (see `--goal <file>` above).

The Klynt VS Code chat composer exposes the mapped subset `/mcp`, `/settings`, `/model`, `/history`, `/compact`, `/clear`, `/goal`, `/undo`, `/plugins`, and `/help`; `/goal` shows a CLI pointer and `/theme`, `/quit`, and `/team` are not available in VS Code. `/deep-planning`, `/new-task`, and `/smol` are dropped from VS Code (use Plan mode, the New Task UI or `/clear`, and `/compact` respectively) and are rejected locally with a composer notice when typed. Custom workflow files and connected MCP prompts (`mcp:<server>:<prompt>`) remain available in VS Code. See [Configuration](configuration.md#chat-slash-commands-vs-code).

## Commands

| Command | Purpose |
| --- | --- |
| `auth [options] [provider]` | Authenticate a provider and configure the model it uses. |
| `config [options]` | Show current configuration. |
| `plugin` | Manage Klynt plugins. |
| `skill [args...]` | Manage Klynt skills through the open skills CLI (`npx skills`). |
| `connect [options] [channel]` | Connect to an external channel. |
| `mcp` | Manage MCP servers. |
| `doctor` | Diagnose and fix configuration issues. |
| `history` (`h`) `[options] [command]` | List session history or manage saved sessions. |
| `hook` | Handle a hook payload from stdin. |
| `schedule` | Manage scheduled tasks. |
| `hub` | Manage the local hub daemon. |
| `update [options]` | Check for updates and install if available. |
| `version` | Show the Klynt CLI version number. |
| `kanban` | Run the kanban app. |

### `klynt auth`

```text
Usage: klynt auth [options] [provider]
```

Authenticate a provider and configure what model is used. The positional `provider` is shorthand for `-p`. Options: `-p, --provider <id>`; `-k, --apikey <key>`; `-m, --modelid <id>`; `-b, --baseurl <url>`; `--config <dir>`; `-c, --cwd <path>`; `--data-dir <dir>` (isolated local state, enables sandbox mode); `-v, --verbose`; `-h, --help`.

### `klynt config`

```text
Usage: klynt config [options]
```

Options: `--json` (output as JSON); `--config <dir>`; `-h, --help`.

### `klynt history`

```text
Usage: klynt history|h [options] [command]
```

Options: `--json`; `--limit <count>` (default `50`); `--config <dir>`; `-h, --help`. Subcommands: `delete [options]`, `update [options]`, `export [options] <sessionId>` (exports a session as a standalone HTML file).

### `klynt update`

```text
Usage: klynt update [options]
```

Options: `-v, --verbose`; `--config <dir>`; `-h, --help`.

### `klynt plugin`

```text
Usage: klynt plugin [options] [command]
```

Subcommands:

- `plugin install|i [options] <source>` — install a Klynt plugin from an npm package, git repository, URL, or local path. The official plugin catalog is not available in this local build; use one of those sources.
- `plugin uninstall|remove [options] <name>` — uninstall a Klynt plugin by name or path.

### `klynt mcp`

```text
Usage: klynt mcp [options] [command]
```

Subcommands:

- `mcp install|add [options] <name> [targetArgs...]` — open the MCP add wizard with server fields prefilled.
- `mcp uninstall|remove [options] <name>` — uninstall an MCP server by name.

The MCP server definitions live in `~/.klynt/data/settings/klynt_mcp_settings.json` by default; see [Configuration](configuration.md).

### `klynt connect`

```text
Usage: klynt connect [options] [channel]
```

Options: `--stop` (kill all current channel connections); `--restart` (restart a channel connection); `--restart-instance <id>` (restart one connector instance, used by daemon recovery); `--cleanup-instance <id>` (reap one dead connector instance, preserving autostart, used by hub supervision); `-h, --help`. Run `connect <channel> --help` for channel-specific options.

### `klynt doctor`, `klynt hook`, `klynt skill`, `klynt hub`, `klynt schedule`

- `klynt doctor [options]` — diagnose and fix configuration issues; subcommands `fix` (kill all running processes) and `log` (open the CLI log file).
- `klynt hook [options]` — handle a hook payload from stdin.
- `klynt skill [args...]` — forward arguments to the open skills CLI via `npx skills`; `add`/`install` and `remove`/`uninstall` default to `--agent cline` unless you pass your own `--agent`.
- `klynt hub [options]` — manage the local hub daemon.
- `klynt schedule [options]` — manage scheduled tasks.
- `klynt version` — show the Klynt CLI version number.
- `klynt kanban` — run the kanban app.
