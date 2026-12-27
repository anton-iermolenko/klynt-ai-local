# What makes Klynt different

Klynt is a local-first derivative of Cline, reworked for long execution:
polished lossy history compaction, selective reads into context, stable
background editing and goal-oriented, self-coordinated multi-role workflows on
Epic/Feature requirements. It puts Local AI first — from single-GPU RTX 3090
models such as Qwen3.8 27B and Qwen4 35B MoE to multi-GPU stacks such as Muse
Ember 1.1 and DeepSeek v4.1 1214. This page summarizes the differences that
matter when you install, configure or use Klynt. For the exact flags and JSON
schema, see [CLI flags](cli-flags.md) and [Configuration](configuration.md).

## Local-first providers

- Klynt ships a fixed catalog of **11 built-in local and self-hosted providers**:
  `ninfer-all` (alias `ninfer`), `qengine`, `seppia`, `omlx`, `vllm`,
  `llamacpp`, `ollama`, `lmstudio`, `litellm`, `openai-compatible` (alias
  `openai`) and `anthropic-compatible`.
- The default provider is `openai-compatible`. Point it at any local or remote
  OpenAI chat-completions endpoint (for example Ollama, LM Studio, llama.cpp,
  vLLM or LiteLLM) and set its base URL and model; no account is created.
- Provider settings live in `~/.cline/data/settings/providers.json` and are
  shared by the CLI and the VS Code extension. Aliases normalize to canonical
  ids on read, and legacy provider ids that are no longer supported load with a
  one-line notice instead of crashing or silently running as another provider.
- Klynt has no Cline account, sign-in, credits, pass or hosted billing flow, and
  no clients for Cline-hosted account, telemetry or remote-configuration
  services. Your model endpoint is the only service Klynt requires.

## Compaction is always on and always agentic

There is no Auto Compact on/off switch and no non-agentic strategy selector.
Klynt always manages long conversations with the agentic compaction path:
older exchanges are folded into chronological notes while the latest
instruction and recent working context stay in the request. Only the token
budget and summary allowance are configurable.

Legacy settings such as `compactionStrategy: "basic"`, `compactionEnabled: false`
or `useAutoCondense: false` are accepted on load and ignored; they do not turn
compaction off or bring back the old strategy. See the
[Compaction deep dive](compaction.md) for details, configuration and manual
`/compact`.

## Background edits and background command execution

- File edits apply in the background and never open or take over an editor tab.
  Read-only diff review and checkpoint restore remain available; undo is still
  exposed through checkpoints.
- Agent commands run through the background executor, including long-running
  commands that keep running after the tool call returns. Klynt does not switch
  between editor and terminal execution modes.
- Legacy `vscodeTerminalExecutionMode`, `shellIntegrationTimeout`,
  `terminalReuseEnabled` and `backgroundEditEnabled` settings are accepted on
  load and ignored. `defaultTerminalProfile` still chooses the shell used for
  background commands.

## Goals as a CLI workflow

Goals are built around a Markdown goal file and the CLI:

- Start a goal team with `/goal goal.md` in the CLI TUI or
  `klynt --goal goal.md --tui` (quote paths with spaces). The file defines the
  outcome, acceptance criteria, coordinator instructions and exact worker
  roster.
- The current chat switches to the goal coordinator; each role works in its own
  worktree and branch. Use `--restart-role <id>` to start a fresh conversation
  for a role, and `/clear` to return to regular chat.
- Goals are currently CLI-only. The VS Code `/goal` command shows a pointer to
  the CLI workflow rather than opening a VS Code Goals view.

## Slash commands and tool selection

- The CLI TUI retains its full local command set, including `/model`,
  `/settings`, `/mcp`, `/plugins`, `/compact`, `/clear`, `/goal`, `/history`,
  `/undo`, `/team`, `/fork`, `/theme`, `/quit` and `/help`.
- The VS Code chat composer exposes the mapped subset `/mcp`, `/settings`,
  `/model`, `/history`, `/compact`, `/clear`, `/goal`, `/undo`, `/plugins` and
  `/help`. `/theme`, `/quit` and `/team` do not apply in VS Code. The old
  `/deep-planning`, `/new-task` and `/smol` commands are dropped: use Plan mode,
  the New Task UI or `/clear`, and `/compact` instead. Unknown or dropped
  commands are rejected locally with a notice and are never sent to the model.
- Custom workflow files and connected MCP prompts (`mcp:<server>:<prompt>`) still
  work in VS Code. `/undo` restores the latest checkpoint when checkpoints are
  enabled; `/plugins` opens Customize; `/help` opens a read-only command list.
- Tool enable/disable is shared between hosts through the `disabledTools` and
  `tools.web_search.enabled` settings. VS Code exposes it under
  **Customize → Tools**, including `spawn_agent`, `teams`, and ready plugin tools
  such as a configured, separately installed `searxng-search` plugin's `web_search`; the CLI exposes
  the same catalog in its config view. Per-tool auto-approval is not part of
  this setting.
- The VS Code **Customize** wrench shows **Plugins** and **MCP** only: the Skills
  marketplace tab is removed, while MCP server management is unchanged. Plugins
  can be listed, enabled/disabled (stored in `disabledPlugins` /
  `disabledAgentPlugins`), and installed packages uninstalled; local plugin
  source files are never deleted from the UI. Token counting plugins from the
  provider counting settings appear in this list.

## CLI runs use explicit approvals

Klynt removed the CLI YOLO mode and its `-y`/`--yolo` flag. A bare
`klynt "<prompt>"` runs in Act mode with normal tool approvals. Pass
`--auto-approve true` when you want automatic approval for a run, or `--plan`
for plan mode. There is no implicit auto-approve default.

## Compatibility identifiers and data

Klynt keeps several internal identifiers for compatibility with existing
installations and integrations:

- Shared packages use the `@cline/*` scope, environment variables use the
  `CLINE_*` prefix (for example `CLINE_DIR`), and the default config and data
  directories remain `~/.cline` and `~/.cline/data`.
- Some VS Code view and storage identifiers remain internal strings; the
  extension's published identity is Klynt (`aiermolenko.klynt`) and its UI is
  branded Klynt.
- Provider settings, credentials, MCP settings and state remain in the shared
  data directory so the CLI, hub and VS Code extension read the same files and
  the extension keeps provider configuration across upgrades.
- The retained upstream `docs/` tree is reference material from the Cline
  lineage and may still use Cline product wording. Current Klynt documentation
  lives in `docs/klynt/`.

## Attribution

Klynt is based on Cline, originally created by Cline Bot Inc. and contributors.
Cline remains available under its original license. Klynt is licensed under the
Apache License 2.0; see `LICENSE` and `NOTICE` for details.
