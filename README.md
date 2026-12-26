<!-- KLYNT_README -->
# Klynt

<p align="center">
  <img src="assets/branding/klynt-banner.png" width="100%" alt="Klynt — Built for Local AI banner" />
</p>

<p align="center">
  <strong>Built for Local AI.</strong><br />
  A workflow for sustained coding and investigation.<br />
  <sub>Compaction · Execution · Autonomy</sub>
</p>

Klynt is a local-first coding agent for the CLI and VS Code. Bring your own model
endpoint — no account or sign-in required.

## What Klynt provides

- **Built for Local AI.** Use the local model server you already run — Ollama, LM Studio, llama.cpp, vLLM, LiteLLM and other OpenAI- or Anthropic-compatible endpoints — or connect the local inference stacks Klynt knows how to discover. Keys and project context stay on your machine unless your chosen provider requires them.
- **A workflow for sustained coding and investigation.** Plan, edit, run commands, review diffs and keep long sessions within a bounded working context without losing the recorded transcript.
- **Compaction · Execution · Autonomy.** Compaction is always on and always agentic; edits apply in the background without opening editor tabs; commands run in the background, including long-running ones. Checkpoints, undo and the CLI goal-team workflow cover longer multi-step work.
- **The same tools in both hosts.** Enable or disable core tools once: the CLI config view and VS Code **Customize → Tools** share the same `disabledTools` setting.

## Built for sustained work

Klynt keeps long sessions inside the model's context window by folding older
exchanges into chronological notes while retaining the latest instruction and
recent working context. Only the token budget is configurable — compaction
itself cannot be turned off.

![Context allocation and compaction thresholds for an illustrative 100,000-token native model request](assets/docs/context-budget.png)

See [Compaction deep dive](docs/klynt/compaction.md) for the budget
calculation, measured summaries, history recovery and manual `/compact`.

## Goals

Goals are Klynt's workflow for sustained multi-role work on one repository. A
Markdown goal file defines the outcome, acceptance criteria, coordinator
instructions and worker roster. Run it from the CLI with `/goal goal.md` in the
TUI or `klynt --goal goal.md --tui`; the current chat switches to the goal
coordinator, each role gets an isolated worktree, and `--restart-role <id>`
starts a fresh conversation for a role when needed. Use `/clear` to return to a
regular chat. The VS Code `/goal` command points to this CLI workflow.

## Install

### CLI (Homebrew)

Klynt is distributed through the owner's custom Homebrew tap (formula `klynt`):

```sh
brew install anton-iermolenko/repack/klynt
```

### VS Code Extension

Install the Klynt VS Code extension from the GitHub release VSIX
(`klynt-ai-local-<version>.vsix`):

1. Open the [Klynt releases page](https://github.com/anton-iermolenko/klynt-ai-local/releases) and download `klynt-ai-local-<version>.vsix` from the latest release.
2. In VS Code, open the Extensions view, choose the `...` menu, and select **Install from VSIX…** (or run `code --install-extension klynt-ai-local-<version>.vsix`).
3. Open the Klynt icon in the Activity Bar and connect your model endpoint.

The extension is published through GitHub releases rather than the VS Code
Marketplace.

## Documentation

- [What makes Klynt different](docs/klynt/differences.md) — local-first providers, removed hosted services, background execution, Goals and retained compatibility identifiers.
- [Compaction deep dive](docs/klynt/compaction.md) — always-on agentic compaction, budgets, progressive summaries, history resources and `/compact`.
- [CLI flags](docs/klynt/cli-flags.md) — root options, subcommands and slash-command surfaces.
- [Configuration](docs/klynt/configuration.md) — JSON config files, shared tool selection, providers and extension state.

## Credits and license

Klynt is based on Cline, originally created by Cline Bot Inc. and contributors. Cline remains available under its original license.

Klynt is licensed under the Apache License 2.0. See `LICENSE` for the full license text and `NOTICE` for attribution. Third-party notices are included with built artifacts as `THIRD_PARTY_NOTICES.txt`.
