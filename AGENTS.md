This is the **Klynt** monorepo: workspace guidance for agents working here. It reflects the current state of the fork and the owner's intent; where it disagrees with conversation memory or older notes, this file and the docs it links are authoritative.

## What Klynt is

Klynt is a local-first coding agent for the terminal and VS Code, maintained by the owner as a personal derivative of Cline, originally created by Cline Bot Inc. and contributors. Product intent:

- **Local AI first, no accounts.** Klynt ships a fixed catalog of 10 built-in local and self-hosted providers (default `openai-compatible`); the user connects the model endpoint they already run. There is no Cline account, sign-in, credits or hosted billing, and no clients for Cline-hosted account, telemetry or remote-configuration services — the model endpoint is the only service Klynt requires. Details: `docs/klynt/differences.md`.
- **Long execution, done right.** Background commands, stable tracked-diff edits, checkpoints and undo, always-on agentic history compaction, selective reads into context, and goal-oriented multi-role workflows (`/goal`). The current pitch lives in `README.md`; keep it in sync with the implementation.
- **Solo-maintainer distribution.** The CLI installs through the owner's Homebrew tap (`brew install anton-iermolenko/repack/klynt`); the VS Code extension is published as `aiermolenko.klynt` to the Visual Studio Marketplace and the Eclipse Open VSX registry through the manual **Klynt Marketplace Publish** workflow, and every GitHub Release on `anton-iermolenko/klynt-ai-local` attaches the same VSIX for offline installs.
- **GitHub-only community and security channels.** Bugs and features go through issues on the fork; security reports through the fork's private vulnerability reporting; the CoC and security contact is the maintainer on GitHub (@anton-iermolenko). See `SECURITY.md` and `CODE_OF_CONDUCT.md`.
- **Attribution stays.** Legal attribution to Cline Bot Inc. is retained in `README.md` (Credits and license), `NOTICE` and `LICENSE`. Never remove or weaken it.

## Klynt identity policy

The rebrand moved user-visible surfaces to Klynt and intentionally kept internal compatibility identifiers:

- **Klynt (user-visible):** product name in UI, docs and releases; the `~/.klynt` config root; `KLYNT_*` environment variables; the `klynt` binary and commands; release manifests. Authoritative references: `docs/klynt/configuration.md` and `docs/klynt/cli-flags.md`.
- **Intentionally still Cline:** `@cline/*` package scopes and the `apps/cline-hub` directory/package; internal class/file/constant names (`ClineFileStorage`, `ClineTempManager`, `ClineAPI`/`cline.d.ts`, the `CLINE_DEFAULT_MODEL_ID`/`CLINE_ENVIRONMENTS`/`CLINE_METADATA`/`CLINE_RULES` TS constants); hub/connector/ACP compatibility ids (`--cline-hub-daemon`, `cline-acp`, `cline-slack`, `--agent cline`); upstream attribution links and historical docs/changelog. Protobuf wire names, VS Code command/config ids (`klynt.*`), the extension id (`aiermolenko.klynt`) and the tracked dev-rules docs (now under `.klynt/`, loaded as runtime tooling) have all moved to Klynt — do not re-introduce the old spellings. The full allowlist with rationale is `local/notes/rebrand-allowlist.md`: do not "fix" allowlisted items, and treat any non-allowlisted `.cline`/`.clinerules`/`CLINE_*`/legacy-storage-key hit as a regression. Run that note's audit command after upstream merges and identity work.
- Release tooling enforces the identity: `local/release.py` and `local/test_release.py` require Klynt product metadata and the synced pitch in release manifests.
- When merging from `upstream`, preserve attribution files and allowlisted wire compatibility, then re-run the identity audit before integrating.

## Toolchain

**Bun 1.4.2** (package manager + task runner) with **Node >=22** as the runtime. Do not use npm/yarn/pnpm. Don't add `.changeset/` files or other per-PR changelog entries; changesets aren't used here. Release notes are written into the relevant `CHANGELOG.md` at release time.

## Klynt CLI

- Run from source: `bun run cli` (interactive: `bun run cli -i`; one-shot: append a prompt). This resolves to `apps/cli` and **auto-spawns the `@cline/cline-hub` daemon** — you do not start the hub separately.
- Inspect local health with `bun run cli doctor`; `bun run cli version` prints the version.
- An actual agent turn requires a configured model endpoint. The default provider is `openai-compatible` (for example an Ollama, LM Studio, llama.cpp, vLLM or OpenAI-compatible server); configure it with `bun run cli auth` or edit `~/.klynt/data/settings/providers.json`; see `apps/cli/README.md`.
- Never let tests or smoke runs touch real user state: point `KLYNT_DIR` at a fresh temporary directory (see Local integration workflow).

## Build / Lint / test

- SDK packages (`@cline/shared|llms|agents|core|sdk`) resolve each other through compiled `dist/` (their `exports` point only at `dist/`, with no `development` source condition). You **must** run `bun run build:sdk` after changing SDK dependencies/source before running the CLI or SDK tests, otherwise imports fail with missing `@cline/*` / missing `dist/` errors. Running processes do **not** hot-reload SDK source changes — rebuild and restart.
- Repo-wide gate: `bun run check` (biome, SDK build, CLI build, hub webview, typechecks, publish check). Individual pieces: `bun run format`, `bun run lint`, `bun run fix`, `bun run types`, `bun run test:unit`.
- Fixtures that start real runtime services must isolate their persistence paths; an in-memory Hub discovery owner does not isolate user history.
- Known cloud-env test artifact: `@cline/core` test `src/services/workspace/workspace-manifest.test.ts > readGitWorkspaceState > prefers origin and returns the current branch` fails because cloud VMs configure git `insteadOf` rules that rewrite GitHub remotes to `https://x-access-token:...@github.com/...`. This is an environment artifact, not a code bug.
- Some `@cline/cli` e2e assertions (`bun -F @cline/cli test:e2e`) may fail on exact tool-listing string formats; treat as pre-existing test drift, not an environment problem.

## VS Code extension (`apps/vscode`, package `klynt`)

- **Codegen prerequisite:** `bun run protos` (from `apps/vscode`) regenerates `src/generated/*` and the webview grpc client. The `dev`, `build:webview`, and `check-types` scripts already run it, so proto changes are picked up by those commands; run it manually only if you edit `.proto` files without a full build.
- **Build:** `bun run build:webview` (webview UI, ~15s) then `bun esbuild.mjs` (extension bundle). `bun run package` does the full production build.
- **Test:** `bun run test:unit` (bun-based, ~984 tests, no VS Code host needed). `bun run test:integration` (`@vscode/test-electron`, downloads a VS Code build) and `bun run test:e2e` (Playwright) exercise a real extension host — heavier.

## Cloud environment (this VM)

- Toolchain is pre-installed and persisted: generated gRPC/proto code, the bundled `ripgrep` binaries (`apps/vscode/bin/`), the built webview (`webview-ui/build`), the esbuild bundle (`dist/extension.js`), VS Code itself (`/usr/bin/code`), and the GUI system libraries the extension tests need (listed in `CONTRIBUTING.md` in case they must be recreated).
- A virtual X display is live at **`DISPLAY=:1`** (the same desktop used for screenshots). GUI apps such as VS Code launched with `DISPLAY=:1` render there and can be screenshotted — no need to start your own `xvfb`. Prefer `tmux` for long-running GUI/dev processes so they survive.
- Run the extension dev host with `DISPLAY=:1 code --no-sandbox --user-data-dir=/tmp/vscode-userdata --extensionDevelopmentPath=/home/coder/klynt-rebrand/apps/vscode <some-folder>`, then click the Klynt icon in the Activity Bar to open the webview. (`--no-sandbox` is required in this container.)
- For driving and testing terminal apps (the CLI TUI), the tuistory skill at `.klynt/skills/tuistory/SKILL.md` provides named background PTY sessions — read, wait, snapshot, screenshot, type — instead of blind sleeps.

## Local integration workflow

Use `feature/` for new features and `fix/` for repairs. Do not create branches with a `codex/` prefix.

`local-main` is the shared integration branch for the CLI, the VS Code extension and the SDK. The primary checkout stays on this branch. Keep individual fixes as branches in this repository; use temporary worktrees to develop and verify new changes, then merge the reviewed fix into `local-main` and remove the worktree after preserving its work.

Remotes: `origin` is the personal fork `anton-iermolenko/klynt-ai-local` and the publishing destination for `local-main`, work branches and annotated `fork/<version>` release tags. `upstream` is `github.com/cline/cline` — fetch/merge only, never push. Local consolidation does not publish any branch automatically; review the entire branch diff and its history before publishing.

Releases: tag a verified `local-main` commit `fork/<version>`; the **Klynt GitHub Release** workflow reuses that commit's successful SDK/CLI and extension test runs, then builds, verifies and publishes the CLI archive and VSIX to GitHub Releases. Build both clients from the refreshed primary checkout and the same committed SDK source; build caches and installed release directories are artifacts, never independent source checkouts. Record the source commit with build artifacts and deploy only verified builds after integration. See `LOCAL_DEVELOPMENT.md` and `local/README.md`.

Run workstation test suites with a fresh temporary `KLYNT_DIR`.

Before every new commit, review the staged diff and commit message for secrets, personal paths, private hosts and saved session data; run `gitleaks git --pre-commit --staged --redact`. Use repository-local author and committer identity `Anton I <inflyer@hotmail.com>`. Preserve existing published history unless a history rewrite is explicitly requested.

For user-facing positioning changes, update the root `README.md` and keep the documentation linked from it (`docs/klynt/differences.md`, `docs/klynt/compaction.md`, `docs/klynt/cli-flags.md`, `docs/klynt/configuration.md`) accurate against the implementation and help output. Check merged history and the final implementation rather than relying on conversation memory. Keep routine fix details in `local/` notes rather than adding a new README headline for every commit.

## Long workstation build handoff

Start long builds in the background and provide the build command and log path. Ask the user to ping the chat when the build has finished; do not repeatedly poll, wait, or send unchanged progress updates. Resume artifact verification after that ping. Focused tests and short checks can run during the active turn.
