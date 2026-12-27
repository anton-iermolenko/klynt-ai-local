<!-- KLYNT_README -->
# Klynt

<p align="center">
  <img src="assets/branding/klynt-banner.png" width="100%" alt="Klynt — Built for Local AI banner" />
</p>

<p align="center">
  <strong>Built for Local AI.</strong><br />
  Long execution, done right.<br />
  <sub>Compaction · Selective reads · Stable editing · Goals</sub>
</p>

Long execution, done right — Local AI first. Klynt pairs polished lossy history compaction, selective reads into context, and stable background editing with goal-oriented, self-coordinated multi-role workflows on Epic/Feature requirements. Runs on single-GPU RTX 3090 (Qwen3.8 27B, Qwen4 35B MoE) and multi-GPU (Muse Ember 1.1, DeepSeek v4.1 1214).

Klynt is a local-first coding agent for the CLI and VS Code. Bring your own model
endpoint — no account or sign-in required.

## What Klynt provides

- **Long execution, done right.** Background commands outlast a single tool call, edits apply as stable tracked diffs without taking over an editor tab, and checkpoints and undo keep long sessions recoverable.
- **Polished lossy history compaction.** Always-on agentic compaction folds older exchanges into chronological notes, verifies each candidate against the live budget, and keeps the canonical transcript intact.
- **Selective reads into context.** Klynt brings in the ranges, symbols, search hits and files a task needs instead of flooding the model with whole repositories.
- **Goal-oriented multi-role workflows.** Goals turn Epic/Feature-level requirements into a self-coordinated team with a coordinator, specialist workers, isolated worktrees and acceptance criteria; run them from the CLI with `/goal`.
- **Local AI first.** Use the local model server you already run — Ollama, LM Studio, llama.cpp, vLLM, LiteLLM or any OpenAI- or Anthropic-compatible endpoint — from single-GPU RTX 3090 models like Qwen3.8 27B and Qwen4 35B MoE to multi-GPU setups like Muse Ember 1.1 and DeepSeek v4.1 1214.

The CLI config view and VS Code **Customize → Tools** share the same `disabledTools` setting.

## Long execution, done right

Klynt keeps long sessions inside the model's context window by folding older
exchanges into chronological notes while retaining the latest instruction and
recent working context. Klynt verifies candidate summaries against the live
budget and keeps the canonical transcript intact; only the token budget is
configurable — compaction itself cannot be turned off.

![Context allocation and compaction thresholds for an illustrative 100,000-token native model request](assets/docs/context-budget.png)

See [Compaction deep dive](docs/klynt/compaction.md) for the budget
calculation, measured summaries, history recovery and manual `/compact`.

## Goals

Goals turn Epic/Feature-level requirements into a self-coordinated, multi-role
workflow on one repository. A Markdown goal file defines the outcome,
acceptance criteria, coordinator instructions and worker roster. Run it from
the CLI with `/goal goal.md` in the TUI or `klynt --goal goal.md --tui`; the
current chat switches to the goal coordinator, each role gets an isolated
worktree, and `--restart-role <id>` starts a fresh conversation for a role when
needed. Use `/clear` to return to a regular chat. The VS Code `/goal` command
points to this CLI workflow.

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

### Optional SearXNG web search

SearXNG is not bundled with Klynt. The standalone `searxng/*` GitHub release,
Homebrew formula `klynt-searxng`, and `klynt-searxng install-plugin` installer
are planned names and are not published yet. Until then, copy
`sdk/examples/plugins/searxng-search.ts` into your plugin directory so it
appears in **Plugins**; see [web research](docs/sdk/web-research.mdx). The
bundled DeepSeek v4.1 tokenizer sample ships with Klynt.

## Documentation

- [What makes Klynt different](docs/klynt/differences.md) — local-first providers, removed hosted services, background execution, Goals and retained compatibility identifiers.
- [Compaction deep dive](docs/klynt/compaction.md) — always-on agentic compaction, budgets, progressive summaries, history resources and `/compact`.
- [CLI flags](docs/klynt/cli-flags.md) — root options, subcommands and slash-command surfaces.
- [Configuration](docs/klynt/configuration.md) — JSON config files, shared tool selection, providers and extension state.

## Credits and license

Klynt is based on Cline, originally created by Cline Bot Inc. and contributors. Cline remains available under its original license.

Klynt is licensed under the Apache License 2.0. See `LICENSE` for the full license text and `NOTICE` for attribution. Third-party notices are included with built artifacts as `THIRD_PARTY_NOTICES.txt`.
