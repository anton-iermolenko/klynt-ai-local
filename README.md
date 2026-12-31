<!-- KLYNT_README -->
# Klynt

<p align="center">
  <img src="assets/branding/klynt-banner.png" width="100%" alt="Klynt — Built for Local AI banner" />
</p>

Klynt delivers polished context and compaction control for Local AI. It pairs
lossy hierarchical compaction, selective reads, and chunked editing with
goal-oriented, self-coordinated multi-role workflows on Epic/Feature
requirements. Executes on 32K to 1M configured context, from RTX 3090 GPU +
Qwen, to larger models via platforms like OpenRouter.

## What Klynt provides

- **Polished lossy hierarchical compaction.** Always-on agentic compaction folds older exchanges into chronological notes, verifies each candidate against the live budget, and keeps the canonical transcript intact.
- **Selective reads into context.** Klynt brings in the ranges, symbols, search hits and files a task needs instead of flooding the model with whole repositories.
- **Goal-oriented multi-role workflows.** Goals turn Epic/Feature-level requirements into a self-coordinated team with a coordinator, specialist workers, isolated worktrees and acceptance criteria; run them from the CLI with `/goal`.
- **Local AI first.** Use the local model server you already run — oMLX, llama.cpp, QEngine, ninfer, vLLM, HyperQwen or any OpenAI- or Anthropic-compatible endpoint — from single-GPU RTX 3090 models like Qwen3.8 27B and Qwen4 35B MoE to multi-GPU setups like Muse Ember 1.1 and DeepSeek v4.1 1214.
- **No hidden outbound traffic.** No accounts or sign-in, no telemetry, analytics, crash or usage reporting, and no subscription or license checks. The model endpoint you run is the only service Klynt requires, so the whole chain — editor, agent, storage and model — stays on hardware you control and can be audited end to end.

The CLI config view and VS Code share the same JSON settings storage. Ask Klynt for help, or use the VS Code extension for convenient editing.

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

Install the Klynt VS Code extension from the [Visual Studio
Marketplace](https://marketplace.visualstudio.com/items?itemName=aiermolenko.klynt),
or search for **Klynt** in the VS Code Extensions view. Open the Klynt icon in
the Activity Bar and connect your model endpoint.

Every [GitHub release](https://github.com/anton-iermolenko/klynt-ai-local/releases)
also attaches the same VSIX (`klynt-ai-local-<version>.vsix`) for offline
installs: download it, open the Extensions view, choose the `...` menu and
select **Install from VSIX…** (or run
`code --install-extension klynt-ai-local-<version>.vsix`).

### Optional SearXNG web search

SearXNG is not bundled with Klynt. The standalone `searxng/*` GitHub release,
Homebrew formula `klynt-searxng`, and `klynt-searxng install-plugin` installer
are planned names and are not published yet. Until then, copy
`sdk/examples/plugins/searxng-search.ts` into your plugin directory so it
appears in **Plugins**; see [web research](docs/sdk/web-research.mdx).

### Optional DeepSeek v4.1 token counting

The DeepSeek v4.1 tokenizer plugin is not bundled with Klynt. Install it with
`brew install anton-iermolenko/repack/klynt-deepseek-tokenizer` — the formula
delivers the plugin together with the complete DeepSeek tokenizer dictionary —
then run `klynt-deepseek-tokenizer install-plugin` and select the counting
plugin in the local inference settings of a DeepSeek model.

## Documentation

- [What makes Klynt different](docs/klynt/differences.md) — local-first providers, removed hosted services, background execution, Goals and retained compatibility identifiers.
- [Compaction deep dive](docs/klynt/compaction.md) — always-on agentic compaction, budgets, progressive summaries, history resources and `/compact`.
- [CLI flags](docs/klynt/cli-flags.md) — root options, subcommands and slash-command surfaces.
- [Configuration](docs/klynt/configuration.md) — JSON config files, shared tool selection, providers and extension state.

## Credits and license

Klynt is based on Cline, originally created by Cline Bot Inc. and contributors. Cline remains available under its original license.

Klynt is licensed under the Apache License 2.0. See `LICENSE` for the full license text and `NOTICE` for attribution. Third-party notices are included with built artifacts as `THIRD_PARTY_NOTICES.txt`.
