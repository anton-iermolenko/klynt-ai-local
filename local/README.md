# Klynt builds and deployment

Both clients are built from the clean primary `local-main` checkout using the same committed SDK source. Develop and validate changes in temporary feature worktrees as described in [`LOCAL_DEVELOPMENT.md`](../LOCAL_DEVELOPMENT.md).

## Release identity

[`release.json`](release.json) owns the fork version, display name and description. Use `year.month.release`, with no leading zeroes: `2026.10.1`, `2026.10.2`, then `2026.11.1`. Increment for each new release, whether it includes fork fixes, an upstream merge, or both. Both clients receive the same release number. Core's package version remains its upstream SDK version.

Upstream merges do not automatically create a fork release. Integrate, validate, choose the release number and commit. Push an annotated tag `fork/<version>` on that source commit to let GitHub Actions build, verify and publish both clients. A duplicate workstation package build is optional. Never move an existing release tag or reuse its version for another source commit. Rebuilds of the same tagged source must still retain their own artifact hashes and build time.

Klynt source manifests carry Klynt display names, descriptions and repository metadata. The release helper temporarily stamps the version and release metadata from `release.json` during the build, and restores their exact original bytes on success, compiler failure or a handled interruption. The CLI package name `@cline/cli` remains for compatibility while the executable and command are `klynt`. Klynt VSIX builds use the fixed identity **`aiermolenko.klynt`** (publisher `aiermolenko`, package `klynt`), with separate command, view and VS Code configuration namespaces. Callback URIs and walkthrough links derive from the active manifest identity.

The new VSIX installs separately from upstream `saoudrizwan.claude-dev` and earlier fork builds that reused that ID. VS Code global/workspace extension storage and secrets belong to the new identity; they are not automatically copied. Carry over the settings you need before uninstalling the old extension. The notification setting is now `klynt.pushNotifications.responseCompleted`. The CLI, TUI, VS Code extension and local hub share Klynt's own data directory (`~/.klynt` / `~/.klynt/data`, overridable with `KLYNT_DIR` / `KLYNT_DATA_DIR`); Klynt starts on a clean slate and does not import old Cline directories, extension storage or provider settings. Installing and uninstalling the old extension are manual steps.

Do not edit source concurrently with a release build. The helper locks out a second release build in the same checkout. A forced process kill or machine shutdown cannot run cleanup; if that happens, review and restore the two package manifests and extension README before trying again.

## Hosted release packaging

The **Klynt GitHub Release** workflow is the normal release packager. After source validation, push integrated `local-main` and its annotated `fork/<version>` tag to `origin` (the fork). Actions waits for successful SDK/CLI Linux/Windows checks, extension unit/integration tests and extension end-to-end tests for that exact commit on `local-main` (or an explicit manual retry on the tag). It reuses those results instead of launching a duplicate test matrix. Extension end-to-end gating runs on Ubuntu and Windows only; macOS is not in the `ext-vscode-test-e2e` matrix because hosted macOS allocation depends on the Actions budget (queued macOS jobs are cancelled once the quota is exhausted). Missing, failed or cancelled checks block publication. After validation passes, packaging fetches the release tag, `local-main` ancestry, all `fork/*` release tags and upstream `main`, runs the release helper tests, builds and type-checks both clients, verifies their identity and hashes, generates the release notes from commits since the previous ancestor `fork/*` tag, and publishes the CLI archive, VSIX and checksums to GitHub Releases. In parallel, a macOS job that queued first builds the darwin-arm64 CLI archive on a hosted macOS runner and attaches it to the published release (appending to `SHA256SUMS`) as soon as a runner materializes; the Linux release never waits on it and nothing in the workflow cancels a queued macOS job — if no runner is ever allocated, that job fails visibly while the release ships without the darwin archive. A `windows-build` job cross-compiles and packages the Windows CLI zip on the Linux runner while `windows-test` runs the unpacked `klynt.exe` on `windows-latest` (`--version`, `--help`, the launch-directory isolation check and a hub `start/status/stop` cycle in an isolated `KLYNT_DIR`); only after those pass does `local/attach-release-asset.sh` attach the zip and append its checksum line. The macOS job attaches through the same script, which re-reads `SHA256SUMS` after uploading because both jobs can update it concurrently. The standalone SearXNG plugin is not attached to Klynt releases; it is published separately from `searxng/*` tags. Publication is automatic after verification. Hand off the run URL while it builds; inspect failures or verify published artifacts when the run has completed.

## Optional workstation packaging

Requirements: Linux, Bun 1.4.2, Node >=22, Python 3 and Git. Inspect and validate the planned identity without building:

```sh
python3 local/release.py check
```

`check` prints the provenance record plus an `identity` block (Klynt display name, version, repository URL, `aiermolenko.klynt` extension ID, CLI command `klynt`, expected `klynt-ai-local-*` release artifact names) and a `packaging` block that verifies the kept workflows, absence of retired upstream workflows/paths, bun-only lockfile policy, and the `protobufjs` 7.6.6 pins. `build` runs the same checks before compiling.

Build from a clean, committed primary `local-main`:

```sh
bash local/build-wsl.sh
```

The helper installs locked dependencies before stamping, builds the SDK once, type-checks both clients, compiles and smoke-tests the native CLI with isolated Hub state, builds the CLI bundle and extension, writes provenance, then packages the VSIX. It checks the installed version fields inside the artifacts, preserved extension identity, fork README/banner and shared runtime fingerprint, and records SHA-256 hashes.

Artifacts:

- Native CLI: `apps/cli/dist/cli-linux-<architecture>/`.
- CLI bundle: `apps/cli/dist/index.js`, with its copied plugin runtime; smoke-tested with Bun, matching the repository CLI runner.
- Extension: `apps/vscode/dist/klynt-ai-local-<version>.vsix`.
- Build receipt: `apps/vscode/dist/release-artifacts.json`.
- GitHub assets: `dist/klynt-release/<version>/` contains the native CLI archive, matching VSIX and `SHA256SUMS` (two entries from the Linux job; the macOS and Windows jobs append their platform archives and checksum lines after verification; SearXNG is not packaged with Klynt).

SearXNG is not bundled with Klynt. For a standalone SearXNG-only release
compatible with the current CLI, append a plugin revision to the fork version
and build it from clean `local-main`:

```sh
python3 local/release.py searxng --plugin-version 2026.11.2.1
```

Test the archive with the CLI version recorded in its provenance, then push an
annotated `searxng/<plugin-version>` tag. The fork's release workflow publishes
that standalone plugin archive and its SHA-256 separately from Klynt releases
for use in the tap and `klynt-searxng install-plugin`.

The portable rules bundle is released the same way: append a plugin revision to
the fork version, build from clean `local-main` and push an annotated
`rules/<plugin-version>` tag. The workflow publishes
`klynt-ai-local-rules-<plugin-version>.tar.gz` — the seven rule files in their
bootstrap layout, provenance and license — separately from Klynt releases for
the tap's `klynt-ai-local-rules` formula.

Matching `source-provenance.json` files accompany both clients and are included inside the VSIX. They record the fork version and source/tree identity, the latest common ancestor with upstream `origin/main`, original upstream manifest versions, build time and Core runtime fingerprint. Provenance contains no workstation paths or credentials. Build artifacts and dependencies remain untracked.

After source validation, tag the exact integrated commit for hosted packaging, for example:

```sh
git tag -a fork/2026.10.1 -m "Klynt 2026.10.1"
```

The workflow publishes the release with `Klynt <version>` as its title;
`local/release.py notes` generates the body without a duplicate version
heading. An optional multi-line tag annotation body
(`-m "Klynt 2026.10.1" -m "Highlights..."`) is included in the generated
notes. The workflow renders the rest of the notes from commits after the
nearest ancestor `fork/*` release tag (fixes, features/enhancements, and
documentation/tooling), filtered to omit release-cut commits and chore/CI/test
noise. Preview notes before tagging or retrying publication:

```sh
python3 local/release.py notes --tag fork/2026.10.1
```

Pass `--previous fork/<older>` to choose a different ancestor range or
`--output <path>` to write the Markdown file. The helper fails clearly instead
of publishing empty notes when no ancestor tag is available and the tag
annotation has no body.

For an explicitly requested local testing iteration at the current version, use
`bash local/build-wsl.sh --development`. This permits new committed source after
the version was tagged, records `developmentBuild: true` with the exact source
commit and fresh artifact hashes, and leaves the existing tag untouched. Do not
tag these testing iterations; increment the version for the next release.

Push the integrated `local-main` branch and the annotated release tag to the fork. The fork's GitHub Actions release workflow rebuilds that source on Linux amd64, verifies both clients, and uploads the CLI archive, VSIX and SHA-256 checksums to GitHub Releases. The Linux amd64 CLI uses Bun's baseline x64 target. The archive includes the executable, version metadata, license and source provenance.

Release attempts for the same tag are serialized; pushing newer branch work does not automatically cancel a packaging job. If branch validation was superseded, manually rerun the required workflows on the exact release tag before retrying publication.

If publication fails before a release is created, retry **Klynt GitHub Release** with its manual trigger on `local-main`, supplying the existing annotated tag as `release_tag`. The workflow checks out and verifies that exact tagged source; it does not move the tag. Publication generates the release notes file with `local/release.py notes --tag` so the GitHub CLI can use it with an explicit repository.

### Publish the extension to the marketplaces (manual)

GitHub Release publication is automatic on the tag; publishing to the Visual
Studio Marketplace and the Eclipse Open VSX registry is opt-in. Dispatch
**Klynt Marketplace Publish**
(`.github/workflows/klynt-marketplace-publish.yml`) with an existing annotated
`fork/<version>` tag as `release_tag` and `targets` as `both` (the default),
`marketplace` or `open-vsx`. The run re-checks the same branch-CI gate,
downloads that release's `klynt-ai-local-<version>.vsix` and `SHA256SUMS`,
verifies the checksum, the Klynt identity and the version, then uploads that
same VSIX to each selected registry. `dry_run: true` performs every check
without publishing.

Marketplace publication uses **Trusted Publishing** (GitHub OIDC), so no
Personal Access Token is stored in the repository. The publisher's Trusted
Publishing policy must name this repository and the `klynt-marketplace-publish.yml`
workflow, with an empty environment field because the publishing job runs in no
GitHub environment. Trusted publishing needs `@vscode/vsce` 4.x, which the
workflow installs in a temporary tool directory; release packaging keeps the
workspace's 3.x CLI. Versions already on the Marketplace are not republished.

Open VSX publication has no OIDC policy for this workflow: it authenticates
with the `KLYNT_OVSX_MARKETPLACE_TOKEN` repository secret, a personal access
token for the `aiermolenko` namespace, and uploads with `ovsx publish`. The
namespace must exist before the first publish (`ovsx create-namespace
aiermolenko`); ownership is claimed separately through the Open VSX
namespace-claim process. This is also what makes the extension installable
from code-server and VSCodium, which read Open VSX rather than the Microsoft
Marketplace.

Install the released CLI on Linux amd64 through the [Homebrew tap](https://github.com/anton-iermolenko/homebrew-repack).

```sh
brew install anton-iermolenko/repack/klynt
brew upgrade anton-iermolenko/repack/klynt
```

The launcher and command are `klynt`. Install or replace the matching extension with **Install from VSIX**.

## Verify and deploy

`verify-binary.py` exercises an isolated local mock API. Its optional `--live` mode reads the configured provider and sends real inference; use it only when a live check is intended.

```sh
python3 local/verify-binary.py apps/cli/dist/cli-linux-x64/bin/klynt
sudo bash local/deploy-wsl.sh
```

Deployment checks the source commit and matching fork release in provenance, copies the CLI package into `/opt/klynt-local/releases/`, selects it atomically through `/opt/klynt-local/current`, and installs a launcher with automatic updates disabled. Previous releases are retained. It does not restart active clients or the shared Hub. Activate a new Hub after active work has finished; select the prior release to roll back.

Install the matching VSIX into the intended editor host, keep marketplace updates disabled for this local build, and reload the editor after active work has finished. Model profiles, provider endpoints, notification settings and saved transcripts belong in user state, not source commits.

## Retired upstream packaging (R12)

The Klynt fork is local-only: it no longer publishes to npm, JetBrains or
desktop app stores, and neither the VS Code Marketplace nor Open VSX is
published automatically from a tag — both are explicit dispatches of the manual
`klynt-marketplace-publish.yml`. The following upstream publish/test build
steps were retired in R12 and are checked absent by `python3 local/release.py check`:

- Workflows: `cli-publish.yml`, `sdk-publish.yml`, `desktop-publish.yml`,
  `ext-jb-test-integration.yml`, `ext-vscode-ab-package.yml`,
  `ext-vscode-publish*.yml`, `desktop-test.yml` and the upstream repo janitors
  (`repo-*.yml`). Kept workflows are `klynt-github-release.yml`, `sdk-test.yml`,
  `ext-vscode-test.yml` and `ext-vscode-test-e2e.yml`; their
  repository guards point at `anton-iermolenko/klynt-ai-local` and the upstream
  `cline/cline` guard conditions were removed. The manual
  `klynt-marketplace-publish.yml` is not a reintroduced upstream publish
  workflow: it reuses the release VSIX for one selected tag and needs an
  explicit dispatch.
- Build scripts: VS Code marketplace publish/nightly/report-issue scripts and
  `README.marketplace.md`, the cloud-session repro script and cloud vitest
  config (`test:cloud`), CLI `publish:npm` (`publish-npm.ts`), SDK
  `scripts/release.ts`/`scripts/version.ts` (root `release`/`version` scripts),
  the Windows CLI signing composite action, the upstream PR coverage/qlty
  upload scripts and the obsolete `KLYNT_ROLLOUT_VARIANT` esbuild define.
- `apps/vscode-rollout` (upstream A/B extension loader) was removed; no runtime
  or release path referenced it.

**D9 superseded (N1): standalone runtime removed.** The desktop app, menubar
example, desktop-test workflow and standalone `cline-core` build were removed;
no npm lockfile is reintroduced and `protobufjs` stays pinned to `7.6.6` in the
root overrides. `release.py check` fails if any
`package-lock.json`/`npm-shrinkwrap.json` is tracked or a removed desktop,
menubar or standalone path returns.

## Windows CLI build

The Windows CLI compiles natively on Windows (`--single`, x64) and cross-compiles
from the Linux release runner with `--target windows-x64`
(`--install-native-variants` supplies the target's OpenTUI FFI package); the
packaging step is [`package-cli-windows.ts`](package-cli-windows.ts), which
writes the Scoop-shaped release archive:

```powershell
bun run build:sdk
bun apps/cli/script/build.ts --single --skip-install --skip-sdk-build
bun local/package-cli-windows.ts --version 3.0.74-dev.1
```

`python3 local/release.py windows` runs that pipeline for a release — stamping,
provenance, cross-compile, packaging and archive verification — and writes
`dist/klynt-release/<version>/klynt-ai-local-<version>-windows-amd64.zip` holding
the same file set as the Linux tarball (`bin/klynt.exe`, `package.json`,
`THIRD_PARTY_NOTICES.txt`, `LICENSE` and `source-provenance.json`). Entries are
sorted and stamped with a fixed DOS timestamp, so identical inputs give the same
SHA-256 on Windows and Linux.

In the release workflow, `windows-build` cross-compiles and packages on the
Linux runner, `windows-test` unpacks the uploaded archive on `windows-latest` and
runs `klynt.exe --version`, `--help`, the launch-directory isolation check and a
hub `start/status/stop` cycle against an isolated `KLYNT_DIR`; only then does
[`attach-release-asset.sh`](attach-release-asset.sh) attach the zip and add its
line to `SHA256SUMS`. The macOS job attaches through the same script, and both
re-read `SHA256SUMS` after uploading because they run concurrently. A manual
workflow dispatch retries a published tag; the macOS build always uses the
hosted `macos-latest` runner.

Owners install it from a local-only Scoop bucket kept beside this checkout
(`../scoop-repack`), which regenerates `bucket/klynt.json` from the archive
hash. `build.ts --single` runs its own smoke tests on Windows: `--version`, the
launch-directory `.env`/`bunfig.toml` isolation check and `hub start/status/stop`.

## Local improvements

The fork retains native local providers and measured counting, per-model settings, bounded compaction and overflow recovery, resumed sessions and stable compacted prefixes, paged web evidence, a native editor, checkpoint/Undo lineage, reasoning previews, verified waits, shutdown logging guards and response-completion notification preferences. Feature branches remain available for review and upstream preparation; equivalent upstream changes can replace local patches as they arrive.

The global rule supplements under `bootstrap/rules/` ship with both clients: `bun run rules:generate` regenerates `bootstrap/rules/manifest.json` (the SHA-256 manifest) and the embedded module `sdk/packages/shared/src/storage/bootstrap-rule-pack.ts` from the six numbered sources. At startup both clients deploy the pack into `~/.klynt/rules` on first run and auto-upgrade unmodified files on later releases; user-modified, deleted or externally managed rules (for example a Homebrew tap `repack` pack) are never touched. A `@cline/shared` unit test fails when the manifest, the embedded module and the sources drift apart, so a stale pack cannot pass `bun run check` or the release workflow. See [`bootstrap/README.md`](../bootstrap/README.md) for the deployment contract.
