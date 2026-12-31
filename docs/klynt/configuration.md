# Klynt configuration

Klynt stores configuration and state as JSON files under the config directory. The default config directory is `~/.klynt`; the default data directory is `~/.klynt/data`. These locations are shared by the CLI, TUI, VS Code extension and local hub.

This reference is derived from the schemas at these source locations:

- `sdk/packages/core/src/services/global-settings.ts` — `global-settings.json`
- `sdk/packages/core/src/services/llms/provider-settings.ts` and `sdk/packages/core/src/types/provider-settings.ts` — `providers.json`
- `apps/vscode/src/shared/storage/state-keys.ts` — `globalState.json` and `secrets.json` storage keys
- `sdk/packages/core/src/extensions/mcp/config-loader.ts` — `klynt_mcp_settings.json`

## Locations and precedence

Klynt resolves paths as follows:

1. Explicit per-file environment variables always win for their file: `KLYNT_GLOBAL_SETTINGS_PATH` overrides `global-settings.json`; `KLYNT_PROVIDER_SETTINGS_PATH` overrides `providers.json`; `KLYNT_MCP_SETTINGS_PATH` overrides `klynt_mcp_settings.json`.
2. CLI flags: `--config <path>` selects the config directory and takes precedence over `KLYNT_DIR`; `--data-dir <path>` selects the data directory (overriding `KLYNT_DATA_DIR` for that process) and enables sandbox mode, isolating local state at that path; `--hooks-dir <path>` sets `KLYNT_HOOKS_DIR`.
3. Directory environment variables when no corresponding flag is given: `KLYNT_DIR` sets the config directory (default `~/.klynt`). `KLYNT_DATA_DIR` sets the data directory (default `<config>/data`) unless `--data-dir` was passed.
4. Otherwise Klynt uses `~/.klynt` and `~/.klynt/data`.

Default file layout:

| File | Default path | Owner |
| --- | --- | --- |
| Global settings | `~/.klynt/data/settings/global-settings.json` | CLI/TUI, VS Code extension, and shared SDK settings |
| Provider settings | `~/.klynt/data/settings/providers.json` | CLI/TUI and SDK provider configuration |
| MCP settings | `~/.klynt/data/settings/klynt_mcp_settings.json` | CLI/TUI and VS Code extension |
| Extension/general state | `~/.klynt/data/globalState.json` | VS Code extension/shared state layer |
| Secrets | `~/.klynt/data/secrets.json` (mode `0600`) | VS Code extension/shared state layer |

`providers.json` and the MCP settings file are written atomically (temporary file plus rename) and are shared by concurrent Klynt processes; `providers.json` is written with mode `0600` where the filesystem supports POSIX permissions. An unreadable or schema-invalid `providers.json` is treated as an empty provider store, so keep a valid JSON object when editing by hand.

### Bootstrap rule supplements

Both clients embed the six global rule supplements from `bootstrap/rules/` and deploy them automatically. On the first run that finds no `~/.klynt/rules` directory (or an empty one), Klynt writes the numbered `01-`–`06-*.md` files there and records each file's SHA-256 in `~/.klynt/data/rules-bootstrap.json`. On later runs and releases, Klynt upgrades only files whose on-disk checksum still matches the recorded one; a file you modified, deleted, or replaced with your own is left untouched and marked as skipped in the state file. A rules directory that already holds files without Klynt state — your own rules or a Homebrew tap rule pack — is never overwritten or taken over. Deployment is best-effort: failures are logged and never block a run. To re-take ownership after editing, remove the changed files (or the whole directory) together with `rules-bootstrap.json`; the next run deploys a fresh pack. The canonical sources, generator (`bun run rules:generate`) and the drift gate live in [`bootstrap/README.md`](../../bootstrap/README.md) and `local/README.md`.

## Global settings (`global-settings.json`)

Schema: `GlobalSettingsSchema` in `sdk/packages/core/src/services/global-settings.ts`.

| Key | Type | Default | Validation and behavior |
| --- | --- | --- | --- |
| `autoUpdateEnabled` | boolean | `true` | Missing or invalid values fall back to `true`; always emitted when Klynt writes the file. |
| `localOnlyProviders` | boolean | omitted | Deprecated compatibility key from older installations. It is accepted and preserved on load, but it no longer gates or filters providers; the provider set is fixed to local providers. |
| `compaction` | object | omitted | Optional context-budget keys: `maxTargetTokens` (positive integer), `targetTokens` (positive integer, must be `<= maxTargetTokens` when both are present), `summaryTokens` (positive integer), `bufferTokens` (integer `>= 0`), `chunkSizeTokens` (positive integer), `notesToMerge` (integer 2–8). Missing fields use the computed defaults; stored overrides are preserved. An invalid block is discarded. Compaction itself is always enabled and always uses the agentic strategy. |
| `compactionRetryPrompt` | object | omitted | Per-engine compaction retry-prompt overrides: `{ "engines": { "<engine>": { "enabled": boolean, "path": string \| null } } }`. `<engine>` is a canonical engine id (`qengine`, `ninfer-all`, `vllm`, `llamacpp`, `seppia`, `omlx`, `ollama`, `lmstudio`, `openai-compatible`, `anthropic-compatible`); aliases are normalized on read. Absent engines mean `{ "enabled": false, "path": null }`. `path` is an optional absolute path; when absent the file is `$KLYNT_DIR/data/prompts/compaction-retry.md`. See [Compaction retry prompt override](#compaction-retry-prompt-override). |
| `planActMode` | `"plan"` or `"act"` | omitted | Invalid values are ignored. |
| `toolAutoApprove` | boolean | omitted | Global tool auto-approval preference; invalid values are ignored. |
| `tuiTheme` | string | omitted | Trimmed; empty or whitespace-only values are ignored. |
| `disabledTools` | string array | omitted | Values are trimmed, de-duplicated and sorted. `web_pages` disables `load_web_page`, `search_web_page`, `read_web_page_content`; `editor` disables `read_file`, `apply_draft`, `create_from_draft`, `draft_create`, `draft_append`, `draft_finalize`, `draft_discard`. Written by the CLI config view and by VS Code **Customize → Tools** (through the group `toolNames`), and read through alias expansion by both hosts. Unknown names are tolerated. Changes take effect in the active VS Code session after the idle session rebuild, or on the next session. |
| `webSearchProvider` | string | omitted | Must match `^[a-z][a-z0-9-]*$`. |
| `webPageProvider` | string | omitted | Must match `^[a-z][a-z0-9-]*$`. |
| `fileEditor` | object | omitted | Optional keys: `maxChars` (positive integer, maximum `16777216`), `draftChunkChars` (positive integer, maximum `16777216`), `advertiseLengthBounds` (boolean), `lockTimeoutMs` (positive integer, maximum `30000`). |
| `tools` | object | omitted | Per-model-tool settings. Only `web_search` is configurable: `{"tools":{"web_search":{"enabled":true}}}`; any other tool key fails schema validation. The CLI config view and VS Code **Customize → Tools** both update `web_search` here instead of writing `disabledTools`. |
| `disabledPlugins` | string array | omitted | Plugin paths are trimmed, de-duplicated and sorted. |
| `disabledAgentPlugins` | string array | omitted | Agent plugin names are trimmed, de-duplicated and sorted. |

The top-level object strips unknown keys. If the file cannot be parsed, Klynt uses the defaults (`{"autoUpdateEnabled":true}`). Writes validate against the schema and throw when invalid values are supplied. The `webSearchProvider`/`webPageProvider` patterns and numeric bounds are enforced by the schema; a malformed value makes the file fail schema validation on load and fall back to defaults.

Example:

```json
{
  "autoUpdateEnabled": true,
  "compaction": {
    "maxTargetTokens": 60000,
    "targetTokens": 30000,
    "chunkSizeTokens": 18000,
    "notesToMerge": 3
  },
  "planActMode": "act",
  "toolAutoApprove": true,
  "tuiTheme": "dark",
  "disabledTools": ["web_pages"],
  "tools": {
    "web_search": {
      "enabled": true
    }
  },
  "fileEditor": {
    "maxChars": 500000,
    "advertiseLengthBounds": true
  }
}
```

## Tool selection (CLI and VS Code)

`disabledTools` and `tools.web_search.enabled` are the shared source of truth for per-tool enable/disable in both hosts. Per-tool auto-approve is not part of this setting.

- The CLI config view writes `disabledTools` (or `tools.web_search.enabled` for `web_search`) directly.
- VS Code exposes the same catalog under **Customize → Tools**. The catalog is built from the SDK built-in tool catalog for the VS Code host with the active mode and provider/model capability checks, so `read_files` and `web_search` appear alongside `spawn_agent` and `teams`; `tasks` is not shown in VS Code. Ready plugin tools (for example a configured, separately installed `searxng-search` plugin's `web_search`) appear in their own plugin group with plugin metadata; a failed plugin stays visible as an unavailable row with its error, and a disabled plugin shows an informational disabled row instead of silently disappearing. Each toggle sends the catalog row's `toolNames` group to the extension; the extension writes the shared settings file and requests a session rebuild with reason `tools` when the active session is idle.
- `web_search` is also shown in legacy VS Code feature settings; both surfaces read and write the same `tools.web_search.enabled` value.

## Plugins and MCP (VS Code Customize)

The Configure wrench opens **Customize** with two top-level tabs: **Plugins** and **MCP**. The former Skills marketplace tab is removed; MCP server management is unchanged.

- **Plugins** lists both Klynt plugins and portable Agent Plugins with their state (`ready`, `needs config`, `disabled`, or `failed`), source, path, capabilities, tools, and token counters. A plugin that declares `tokenCounter` capability (for example `deepseek-v41-tokenizer`) appears here and in the **Token counting** collapsible's plugin selector (for non-native engines).
- The enable/disable toggle writes the shared `disabledPlugins` (paths) or `disabledAgentPlugins` (names) setting, so the CLI and VS Code agree; it refreshes the tool catalog and rebuilds an idle session.
- **Uninstall** is offered only for installed plugin packages under the plugin directory (`_installed`). Local source files are never deleted from the UI: remove the file yourself or disable the plugin. Portable Agent Plugins managed outside the plugin directory are not uninstalled here.
- No sample plugins ship inside published CLI and VS Code builds. Optional plugins install separately: `deepseek-v41-tokenizer` comes from `brew install anton-iermolenko/repack/klynt-deepseek-tokenizer`, which delivers the plugin together with the complete DeepSeek tokenizer dictionary; `klynt-deepseek-tokenizer install-plugin` copies the dictionary to `<KLYNT_DIR>/data/tokenizers/deepseek-v41/tokenizer.json` and registers the plugin, after which **DeepSeek v4.1 Tokenizer** is selectable in the **Token counting** collapsible's plugin selector. SearXNG is not bundled with Klynt. The standalone `searxng/*` release and `klynt-searxng install-plugin` installer are planned names and are not published yet; until then, copy `sdk/examples/plugins/searxng-search.ts` into the plugin directory, after which it appears in **Plugins** and shows **Needs config** until a valid HTTP(S) SearXNG `baseUrl` is configured in `KLYNT_SEARXNG_CONFIG` or the plugin config file; once configured, its `web_search` tool appears in **Customize → Tools**.
- Discovery paths are shown when the list is empty: the workspace `.klynt/plugins`, `~/.klynt/plugins` (or `$KLYNT_DIR/plugins`), and the workspace Documents `Klynt/Plugins` folder. Source checkouts can copy plugins from `sdk/examples/plugins/` as described below.

## Chat slash commands (VS Code)

The VS Code chat composer runs built-in slash commands locally instead of sending them to the model. The `/` menu lists exactly these commands, each mapped to an existing VS Code surface or action:

| Command | Action |
| --- | --- |
| `/mcp` | Open the MCP view. |
| `/settings` | Open Settings. |
| `/model` | Open the model picker in Settings. |
| `/history` | Open task history. |
| `/compact` | Compact the active task context (unavailable with no active task or while error recovery is offered). |
| `/clear` | Start a new task and clear the composer, quote, and attachments. |
| `/goal` | Show a notice that Goals live in the Klynt CLI (`/goal`). |
| `/undo` | Restore the latest checkpoint (requires Checkpoints to be enabled and a checkpoint for the latest user message). |
| `/plugins` | Open Customize. |
| `/help` | Open the read-only slash-command help dialog. |

Workflow files and connected MCP prompts still appear in the menu and are inserted as `/name` prompts (for example `mcp:<server>:<prompt>`) and expanded on send. Built-in commands take no arguments. First-token commands that are unknown or were dropped (`/deep-planning`, `/new-task`, `/newtask`, `/smol`, `/theme`, `/quit`, `/team`, `/fork`) are rejected with a short notice in the composer and are never sent to the model; if a user workflow has one of those names and is enabled, the workflow still wins. Slash paths appearing later in a message (for example `/release/notes.txt`) are treated as ordinary text. A workflow named `newtask` or `smol` that is enabled is sent as a prompt rather than rejected as a dropped built-in.

CLI-only surfaces: Goals (`/goal`) and agent teams (`/team`) are documented for the Klynt CLI; VS Code shows a CLI pointer for `/goal` and rejects `/team`.

## Provider settings (`providers.json`)

Schema: `StoredProviderSettingsSchema` in `sdk/packages/core/src/types/provider-settings.ts`, using `ProviderSettingsSchema` and `LocalInferenceSettingsSchema`.

Top-level object:

| Key | Type | Required | Validation and behavior |
| --- | --- | --- | --- |
| `version` | number | yes | Must be the literal `1`. |
| `providers` | object | yes | Map of provider id to provider entry; may be `{}`. |
| `lastUsedProvider` | string | no | Non-empty provider id. |
| `modes` | object | no | Defaults to `{}`. Current key: `voiceInput` (`{"providerId": string, "modelId": string}`, both non-empty). |
| `repairs` | object | no | One-shot migration marker; optional boolean `bedrockProfile`. |

Each entry in `providers`:

| Key | Type | Required | Validation and behavior |
| --- | --- | --- | --- |
| `settings` | object | yes | Provider settings object (table below). |
| `updatedAt` | string | yes | ISO 8601 datetime string (for example `2026-01-15T12:00:00.000Z`). |
| `tokenSource` | `"manual"`, `"oauth"` or `"migration"` | no | Defaults to `"manual"` when omitted; written on save. |
| `localModelProfileSlots` | object | no | Map of profile key to `{"selected": "default" \| "p1", "p1"?: LocalInferenceSettings}`. `selected` defaults to `"default"`. `default` and `p1` are the execution profiles; Compaction is not a profile and its settings live on the selected profile. Legacy files with a `p2` Compaction slot are migrated on read: its compaction settings move into Default and Profile 1 (without overwriting their model or sampling settings), `localModelProfileSlots[key].p2` is removed, and `selected: "p2"` becomes `"default"`; a one-time one-line notice is shown in settings (VS Code) or at CLI startup. |
| `localModelProfiles` | object | no | Map of profile key to a `LocalInferenceSettings` object. |

### `settings` fields

| Field | Type | Validation |
| --- | --- | --- |
| `provider` | string | Required; matches `^[a-z0-9][a-z0-9-]*$` (case-insensitive). Canonical ids and aliases are listed in the provider table below. |
| `apiKey` | string | Optional credential. Leading/trailing whitespace and invisible control/format characters are stripped on save. |
| `auth` | object | Optional keys: `apiKey`, `accessToken`, `refreshToken`, `accountId`, `organizationId`, `organizationName`, `memberId` (strings) and `expiresAt` (positive integer); `metadata` is an object. |
| `model` | string | Optional model id. |
| `protocol` | enum | Optional: `"anthropic"`, `"gemini"`, `"openai-chat"`, `"openai-responses"`, `"openai-r1"`, `"ai-sdk"`. |
| `client` | enum | Optional: `"anthropic"`, `"ai-sdk"`, `"ai-sdk-community"`, `"openai"`, `"openai-compatible"`, `"openai-r1"`, `"gemini"`, `"bedrock"`, `"custom"`, `"fetch"`, `"vertex"`. |
| `routingProviderId` | string | Optional; same id pattern as `provider`. |
| `maxTokens` | integer | Optional; positive output-token limit. |
| `contextWindow` | integer | Optional; positive context-window limit. |
| `baseUrl` | string URL | Optional; must be a valid URL. Overrides the provider's default base URL. |
| `headers` | object | Optional map of header name to string value; values are stripped of invisible characters on save. |
| `timeout` | integer | Optional; positive request timeout in milliseconds. |
| `reasoning` | object | Optional keys: `enabled` (boolean), `effort` (`"none"`, `"minimal"`, `"low"`, `"medium"`, `"high"`, `"xhigh"`, `"max"`), `budgetTokens` (positive integer). |
| `region` | string | Optional region. |
| `apiLine` | enum | Optional: `"china"` or `"international"`. |
| `capabilities` | array | Optional subset of `"reasoning"`, `"prompt-cache"`, `"streaming"`, `"tools"`, `"vision"`, `"computer-use"`, `"oauth"`, `"popular"`. |
| `promptCache` | boolean | Optional "Force prompt caching" policy for Anthropic-lineage models on `anthropic-compatible` endpoints. `true` enables Anthropic `cache_control` prompt-cache markers; `false` suppresses all cache markers; when absent, no markers are sent. Compaction summaries always send the off policy, so they never spend cache writes regardless of the toggle. |
| `localInference` | object | Optional strict per-model local inference controls (details below). |
| `aws` | object | Optional compatibility block: `accessKey`, `secretKey`, `sessionToken`, `region`, `profile`, `authentication` (`"iam"`, `"api-key"`, `"apikey"`, `"profile"`), `usePromptCache`, `useCrossRegionInference`, `useGlobalInference`, `endpoint` (URL), `customModelBaseId`. |
| `gcp` | object | Optional compatibility block: `projectId`, `region`. |
| `azure` | object | Legacy Azure block (`apiVersion`, `useIdentity`); ignored in current files. |
| `sap` | object | Optional compatibility block: `clientId`, `clientSecret`, `tokenUrl` (URL), `resourceGroup`, `deploymentId`, `useOrchestrationMode`, `api` (`"orchestration"`, `"foundation-models"`), `defaultSettings` (object). |
| `oca` | object | Optional compatibility block: `mode` (`"internal"`, `"external"`), `usePromptCache`. |
| `modelCatalog` | object | Optional keys: `loadLatestOnInit` (boolean), `loadPrivateOnAuth` (boolean), `url` (URL), `cacheTtlMs` (positive integer), `failOnError` (boolean). |

`localInference` is a strict object: unknown keys are rejected. Its optional fields are:

- `profileId`: legacy profile identity tolerated on read and stripped by normalization. `"p2"` is no longer a valid profile; new saves accept `"default"` or `"p1"` only.
- `userOverrides`, `disabledOverrides`: arrays (maximum 40 entries) of override names: `"supportsVision"`, `"supportsTools"`, `"supportsReasoning"`, `"contextWindow"`, `"maxInputTokens"`, `"maxOutputTokens"`, `"temperature"`, `"topP"`, `"topK"`, `"minP"`, `"presencePenalty"`, `"frequencyPenalty"`, `"repeatPenalty"`, `"thinking"`, `"reasoningEffort"`, `"thinkingBudgetTokens"`, `"preserveThinking"`, `"useServerTokenCounter"`, `"tokenCountMode"`, `"tokenEstimateCharsPerToken"`, `"tokenCounterPlugin"`, `"reasoningFormat"`, `"thinkingBudgetField"`, `"compaction.bufferTokens"`, `"compaction.targetTokens"`, `"compaction.rawHistoryTokens"`, `"compaction.summaryTokens"`, `"compaction.maxTargetTokens"`, `"compaction.preserveRecentTokens"`, `"compaction.chunkSizeTokens"`, `"compaction.notesToMerge"`, `"compaction.thinkingOffFormat"`, `"compaction.maxOutputTokens"`, `"compaction.samplingTemperature"`, `"compaction.samplingTopP"`, `"compaction.samplingTopK"`, `"compaction.samplingMinP"`, `"compaction.samplingPresencePenalty"`, `"compaction.samplingFrequencyPenalty"`, `"compaction.samplingRepeatPenalty"`.
- `serverDefaults`: `{"contextWindow"?: positive integer, "maxOutputTokens"?: positive integer}`.
- Capability booleans: `supportsVision`, `supportsTools`, `supportsReasoning`, `thinking`, `preserveThinking`, `useServerTokenCounter`, `inputTokenCounting`.
- Limits and sampling: `contextWindow`, `maxInputTokens`, `maxOutputTokens` (positive integers); `temperature` (`0`–`2`); `topP` and `minP` (`0`–`1`); `topK` (integer `>= 0`); `presencePenalty` and `frequencyPenalty` (`-2`–`2`); `repeatPenalty` (`> 0`).
- Reasoning: `reasoningFormat` (`"chat-template"`, `"thinking"`, `"reasoning-effort"`, `"reasoning-max-tokens"`, `"none"`); `thinkingBudgetField` (`"thinking_budget"`, `"thinking_token_budget"`, `"reasoning_budget_tokens"`, `"none"`); `reasoningEffort` (1–64 characters); `thinkingBudgetTokens` (integer `>= 0`). In the VS Code engine/model settings the **Thinking token budget** field sits at the top level next to the context/output fields, while the thinking on/off control stays under **Advanced settings**. When thinking is off the field is disabled and displays `0`, and the effective stored value is `0`; when thinking is on an unset budget derives `floor(0.65 × maxOutputTokens)` (for example 6,760 at the 208K context default of 10,400 output tokens) and is shown as a derived default until edited. The CLI has no budget input widget; edit the same `localInference.thinkingBudgetTokens` JSON key or profile value directly (or leave it unset to use the 65% default). Compaction always forces thinking off with `thinkingBudgetTokens: 0`. Settings that are engine-defined for the selected provider (see the engine descriptor table below) are hidden in the VS Code model settings UI but remain accepted in the JSON so existing configurations do not fail or lose values.
- `tokenCountMode`: `"auto"` (default), `"native"`, `"estimate"` or `"plugin"`. Precedence: explicit `tokenCountMode`; otherwise legacy `inputTokenCounting: false` means `estimate`; otherwise `auto`. Engine descriptors with a native count endpoint (`tokenized`) always use fixed Native counting in the UI and ignore saved mode switches; other engines offer Auto, Fixed estimate and counting plugin, where Auto uses the fixed estimate unless a plugin is selected.
- `tokenEstimateCharsPerToken`: whole number 1–16 (default 3), used by the fixed estimate for text tokens. Image tokens remain a flat 2,048-token estimate.
- `tokenCounterPlugin`: id of an enabled token counting plugin (for example `deepseek-v41` from the DeepSeek tokenizer plugin below). Required when `tokenCountMode` is `"plugin"`; a missing or disabled plugin is an actionable error and never silently falls back to an estimate. A selected plugin owns counting end to end: its count feeds compaction measurement and the auto-compaction trigger evaluation (replacing the estimate-only fallback used when no native counter is available) and pre-flights every assembled request before it is sent — an over-allowance payload fails as a context-window error before the server is contacted, exactly like native counting. A server-declared native counter route stays idle in plugin mode.
- `compaction`: object with `bufferTokens` (`>= 0`), `rawHistoryTokens` (`>= 0`), `summaryTokens` (`> 0`), `targetTokens` (`> 0`, legacy subtotal override), `maxTargetTokens` (`> 0`), `preserveRecentTokens` (`>= 0`), `chunkSizeTokens` (`> 0`), `notesToMerge` (`2`–`8`), `thinkingOffFormat` (`"chat-template"`, `"thinking"`, `"reasoning-effort"`, `"reasoning-max-tokens"`, `"none"`; used only by generic compatible compaction) and `maxOutputTokens` (`> 0`, explicit cap for each compaction summarizer request). The sampling overrides `samplingTemperature` (`0`–`2`), `samplingTopP` (`0`–`1`), `samplingTopK` (integer `>= 0`), `samplingMinP` (`0`–`1`), `samplingPresencePenalty` and `samplingFrequencyPenalty` (`-2`–`2`), and `samplingRepeatPenalty` (`> 0`) replace the profile's sampling values on compaction summary requests only — compaction always runs non-thinking, so profiles may need different values than their thinking-mode defaults. Compaction settings belong to the selected model profile and are ignored by normal inference and its model limits; Klynt projects them only when building a compaction summary request. When absent, defaults derive from the profile's context window: raw history budget `max(1, floor(0.30 × C))`, summarized history budget `max(1, floor(0.075 × C))`, history budget their sum, target subtotal `10,000 + history budget`, normal output `max(1, floor(0.05 × C))`, chunk size `max(12,000, floor(0.10 × C))`, notes to merge `3`. Stored explicit values remain overrides; reading never rewrites them. A legacy explicit `targetTokens` without `rawHistoryTokens` is treated as the target subtotal with the summarized-history default and the remaining raw-history budget; editing either new budget writes both fields and clears `targetTokens`. The VS Code **Model profile** and **Compaction** tabs split profile fields from compaction fields. **Model profile** lists Maximum context size, Normal output tokens, Thinking token budget, cost estimates and the Plan/Act models option, with Advanced settings containing Thinking controls, **Reasoning transport** (a dropdown for generic OpenAI/Anthropic-compatible endpoints; for known engines a descriptor-derived **Selected JSON argument** summary plus **Send budget setting** toggle), Sampling & penalties and Model capabilities. The **Compaction** tab exposes editable **Raw history budget (messages retained)** (default 30% of `C`) and **Summarized history budget** (default 7.5% of `C`), the 12-row **Context budget breakdown** and a **Compaction sampling & penalties** section (engine-gated sampling overrides stored under `compaction.sampling*`; unset fields reuse the profile's values). Its collapsed **Advanced settings** lists Raw History Compaction Chunk Size, Max compacted note size (`compaction.maxOutputTokens`, defaulting to the current Summarized history budget until overridden), Notes to merge (default 3, minimum 2, no maximum displayed; schema accepts 2–8), the styled **Compaction retry prompt** row (info tooltip, **Custom prompt** label/switch, **Edit custom prompt** and **Delete custom prompt** icon buttons, with no file path, size or date shown), and thinking-off forcing parameters (a **Thinking off format** dropdown for generic compatible endpoints; read-only engine-defined form for known engines). Profile sampling controls stay on the **Model profile** tab; the **Compaction** tab's sampling section overrides them for compaction summary requests only. Compaction edits save to the active model profile; it has no profile budget, cost estimates, Plan/Act controls or token-counting probe.


### Token counting probe and fallbacks

The **Token counting** collapsible below the model picker — outside the Model profile/Compaction tabs — shows the capability-gated **Token counting** section. Engine descriptors decide available controls, and the UI does not call a count probe on mount, model change or tab open:

- **Descriptor-native engines** (`ninfer-all`, `qengine`, `seppia`, `omlx`, `vllm`, `llamacpp`) show a fixed **Native** mode with an editable **Counting margin** defaulting to 128. No mode dropdown, probe button or status row is shown, and no probe request is issued.
- **Non-native engines** (`openai-compatible`, `anthropic-compatible`, `ollama`, `lmstudio`) offer **Auto** (default), **Fixed estimate** (`tokenEstimateCharsPerToken`, default 3, editable 1–16) and **Counting plugin**. Auto behaves as the fixed estimate unless a plugin is explicitly selected. The default margin is 2,048 tokens.

Existing backend probe endpoints and status classification (`present`, `not_supported`, `auth_error`, `unreachable`, `invalid_response`) remain for compatibility and diagnostics, with results cached for the process lifetime (maximum 64 entries, FIFO) keyed by provider id, base URL, model id, auth fingerprint and descriptor revision. The UI no longer shows **Test counting** or probe statuses. A probe is never issued for descriptor-native counters, and no probe blocks Save, session start or send.

Buffer defaults: native 128 tokens + 1 server boundary token; exact plugin 128 + 1; estimate 2,048 + 0. The 128 default is only a default and never overrides an explicit `compaction.bufferTokens`. A plugin declared `exact: false` is treated like the estimate for margins (2,048, labeled approximate) and is never trusted for overflow rejection. When a declared native counter fails during a request, Klynt reports `Declared <engine> input counter failed (HTTP n); request was not sent: ...` instead of silently estimating.

### DeepSeek v4.1 counting plugin

The DeepSeek v4.1 tokenizer plugin is distributed on its own, not bundled with Klynt: `brew install anton-iermolenko/repack/klynt-deepseek-tokenizer` delivers the plugin and the complete DeepSeek tokenizer dictionary (the standalone `deepseek-tokenizer/*` release feeds that archive), and `klynt-deepseek-tokenizer install-plugin` copies the dictionary to `<KLYNT_DIR>/data/tokenizers/deepseek-v41/tokenizer.json` and registers the plugin, after which **DeepSeek v4.1 Tokenizer** is selectable in the **Token counting** collapsible's plugin selector. For a source checkout without the tap install, copy `sdk/examples/plugins/deepseek-v41-tokenizer.ts` to `<KLYNT_DIR>/plugins/` and the tokenizer definition (DeepSeek's `tokenizer.json` export, shipped beside the plugin in `sdk/examples/plugins/deepseek-v41-tokenizer/`) to `<KLYNT_DIR>/data/tokenizers/deepseek-v41/tokenizer.json` (or place it beside the plugin, or set `DEEPSEEK_V41_TOKENIZER_PATH`). The plugin understands DeepSeek's official export (`deepseek_v4_tokenizer/tokenizer.json` from the zip linked in DeepSeek's token-usage docs, a Hugging Face `tokenizers` BPE export): it renders DeepSeek's v4.1 chat template (system → tools → messages with `<｜User｜>`, `<｜Assistant｜>`, `<｜tool▁calls▁begin｜>` and friends) and applies the export's BPE merges for the token count; unsupported export features are rejected with an `unsupported tokenizer format` error. The plugin reads disk data only, never the network, and returns `{ inputTokens, exact: true, fingerprint: "deepseek-v41@<sha256 prefix>" }`; missing or invalid tokenizer data produces an actionable error. Plugins declare `capabilities: ["tokenCounter"]`; the host validates a safe nonnegative integer count, applies a 5,000 ms abortable timeout, counts once per request, and never allows generation calls. Token counting plugins are unavailable in `KLYNT_PLUGIN_MODE=sandbox`; worker mode (the default) supports them.

### Compaction retry prompt override

In the **Compaction** tab's **Advanced settings**, the styled **Compaction retry prompt** row (info tooltip, **Custom prompt** label/switch, **Edit custom prompt** and **Delete custom prompt** buttons) overrides the prompts used only on compaction retry attempts for the selected canonical engine. Enabling seeds a file on first use without overwriting an existing file; **Edit custom prompt** opens it (creating and seeding it only if missing) in the VS Code editor or `$EDITOR` in the CLI (printing the absolute path when there is no TTY); **Delete custom prompt** is enabled while the file exists, asks for confirmation, removes the file from disk and disables the engine override so compaction uses the built-in prompt again; disabling leaves the file in place. File location, size and modification time are not displayed.

The file is plain UTF-8 Markdown without frontmatter, at most 32 KiB (32,768 bytes), and must not be empty or whitespace-only. Placeholders `{{maxWords}}`, `{{maxChars}}`, `{{targetTokens}}` and `{{summaryTokens}}` expand in a single pass; an unavailable value drops the sentence rather than printing `undefined`. Sections are `## Over-budget summary rewrite` and `## Empty summary retry`. If an over-budget section has no `{{maxWords}}`/`{{maxChars}}` placeholder, the built-in hard-limit sentence (`Stay under N words and M characters...`) is appended. Compaction runtime never creates or modifies this file: a missing, empty, unreadable, oversized or non-UTF-8 file logs a warning and uses the built-in prompt without failing compaction, and the UI shows “override file missing — using built-in; Edit to create”. Validation rejects files over 32 KiB, invalid UTF-8 and empty files; the optional `path` is config-only and must be absolute or null. The UI shows byte size and last-modified time. The prompt is resolved once per compaction attempt from the effective summarizer provider's canonical engine and honors abort; retries log `compaction_retry_prompt` with engine, attempt kind (`over_budget` / `empty_summary`), source, home-redacted path, bytes and hash prefix — never prompt text.

### Built-in provider ids and defaults

Aliases normalize to canonical ids: `openai` → `openai-compatible`, `ninfer` → `ninfer-all`. This applies on read to keys in `providers.json` and `models.json`, `lastUsedProvider`, and persisted plan/act provider selections; legacy files are left in place and a save rewrites canonical keys. If both an alias and a canonical entry exist, canonical values win and missing fields (such as an auth token or server URL) are filled from the alias without overwriting configured values. Removed-provider ids in saved files are tolerated on load and reported with a notice; they are not silently run as another provider.

| Canonical id | Alias | Family/protocol | Default base URL | Default model |
| --- | --- | --- | --- | --- |
| `ninfer-all` | `ninfer` | Anthropic Messages | `http://localhost:8080/v1` | selected from server models or configuration |
| `qengine` | | Anthropic Messages | `http://localhost:8080/v1` | selected from server models or configuration |
| `seppia` | | Anthropic Messages | `http://localhost:8080/v1` | selected from server models or configuration |
| `omlx` | | Anthropic Messages | `http://localhost:8000/v1` | selected from server models or configuration |
| `vllm` | | OpenAI chat completions | `http://localhost:8000/v1` | selected from server models or configuration |
| `llamacpp` | | OpenAI chat completions | `http://localhost:8080/v1` | selected from server models or configuration |
| `ollama` | | Ollama native | `http://localhost:11434` | discovered from `/api/tags` |
| `lmstudio` | | OpenAI chat completions | `http://localhost:1234/v1` | discovered from `/v1/models` |
| `openai-compatible` | `openai` | OpenAI chat completions | `http://localhost:8000/v1` | `local-model` |
| `anthropic-compatible` | | Anthropic Messages | `http://localhost:8080/v1` | selected from server models or configuration |

`baseUrl` and `model` in `providers.json` override these defaults. For providers with a model-list endpoint, an empty model can be filled from the running local server.

### Engine descriptor contract

The 10 frozen local-first providers are described by one pure, serializable descriptor table in `sdk/packages/shared/src/llms/engine-descriptors.ts` (re-exported from `@cline/shared`). Each descriptor fixes the API style and inference path, token-count route and counting form, thinking-off adapter, sampling fields, and the `localInference` settings owned by the server engine. Request normalization is shared through the OpenAI-compatible and Anthropic Messages codecs; custom adapters remain only where the wire contract needs them (llama.cpp tokenizer, ninfer/QEngine counting, Ollama options). Unknown or custom provider ids fall back to the `openai-compatible` descriptor, or to `anthropic-compatible` when Anthropic Messages is declared, and all existing `localInference` JSON keys remain valid. No HTTP route or wire body changed for these providers.

| Provider | API style / inference path | Token-count route | Thinking-off form | Engine-defined settings (hidden in VS Code) |
| --- | --- | --- | --- | --- |
| `ninfer-all` (`ninfer`) | Anthropic Messages `/v1/messages` | `/v1/messages/count_tokens` (native, `input_tokens`) | `thinking: { type: "disabled" }`; deletes `reasoning_effort`; `preserve_thinking` via `chat_template_kwargs` | `reasoningFormat`, `reasoningEffort`, `thinkingBudgetField`, `useServerTokenCounter`, `repeatPenalty` |
| `qengine` | Anthropic Messages `/v1/messages` | `/v1/messages/count_tokens` (native, `input_tokens`) | `thinking_budget: 0`, `loop_guard: false`; deletes `thinking` | `reasoningFormat`, `reasoningEffort`, `thinkingBudgetField`, `useServerTokenCounter`, `preserveThinking`, `repeatPenalty` |
| `seppia` | Anthropic Messages `/v1/messages` | `/v1/messages/count_tokens` (native, `input_tokens`) | `thinking: { type: "disabled" }` | `reasoningFormat`, `reasoningEffort`, `thinkingBudgetField`, `useServerTokenCounter` |
| `omlx` | Anthropic Messages `/v1/messages` | `/v1/messages/count_tokens` (native, `input_tokens`) | `thinking: { type: "disabled" }` | `reasoningFormat`, `repeatPenalty`, `minP`, `presencePenalty`, `frequencyPenalty`, `useServerTokenCounter` |
| `anthropic-compatible` | Anthropic Messages `/v1/messages` | none (estimated) | selectable: `thinking` (`thinking: { type: "disabled" }`, default), `reasoning-effort` (`output_config: { effort: "none" }`), `none` (omit) | `thinkingBudgetField`, `useServerTokenCounter`, `minP`, `presencePenalty`, `frequencyPenalty`, `repeatPenalty` |
| `vllm` | OpenAI chat `/v1/chat/completions` | `/tokenize` (native, `count`) | `thinking_token_budget: 0, enable_thinking: false` | `reasoningFormat`, `thinkingBudgetField`, `useServerTokenCounter` |
| `llamacpp` | OpenAI chat `/v1/chat/completions` | `/v1/chat/completions/input_tokens` (native, `input_tokens`) | `reasoning_budget_tokens: 0`, `enable_thinking: false`, `reasoning_effort: "none"` | `reasoningFormat`, `thinkingBudgetField`, `useServerTokenCounter` |
| `ollama` | Ollama `/api/chat` | none (estimated; metadata from `/api/show`) | `think: false` | `reasoningFormat`, `thinkingBudgetField`, `thinkingBudgetTokens`, `preserveThinking`, `useServerTokenCounter` |
| `lmstudio` | OpenAI chat `/v1/chat/completions` | none (estimated; metadata from `/api/v1/models`) | `enable_thinking: false, reasoning_effort: "none"` | `useServerTokenCounter`, `preserveThinking` |
| `openai-compatible` (`openai`) | OpenAI chat `/v1/chat/completions` | none (estimated) | selectable: `chat-template` (`chat_template_kwargs.enable_thinking: false`, default), `thinking` (`thinking: { type: "disabled" }`), `reasoning-effort` (`reasoning_effort: "none"`), `reasoning-max-tokens` (`reasoning: { enabled: false }`), `none` (omit) | `useServerTokenCounter`, `preserveThinking` |

VS Code's model settings render only the editable fields from this table: engine-defined controls (for example vLLM's request format and thinking-budget field, or oMLX's Min P/penalties) are hidden, while saved values stay in `providers.json` and can be edited directly in the CLI or JSON. Compaction uses the engine's thinking-off form shown above; generic OpenAI/Anthropic-compatible endpoints can choose among their supported forms, while known engines ignore any stored selection. Sampling and penalties are capability-gated: temperature, top-p, top-k, min-p, presence penalty, frequency penalty and repeat/repetition penalty are shown only where the descriptor supports them (vLLM names the wire field `repetition_penalty`). oMLX and Anthropic-compatible hide unsupported penalties and reject them on the wire; ninfer-all and QEngine expose temperature/top-p/top-k only; Seppia, vLLM, llama.cpp, LM Studio, OpenAI-compatible and Ollama list all seven. `preserveThinking` is shown only for ninfer-all. `localInference` values such as `reasoningFormat`, `thinkingBudgetField`, `preserveThinking`, and `useServerTokenCounter` remain accepted for compatibility even when the active engine ignores or hides them; `useServerTokenCounter` is no longer shown as a UI dropdown.

Example:

```json
{
  "version": 1,
  "lastUsedProvider": "openai-compatible",
  "modes": {},
  "providers": {
    "openai-compatible": {
      "settings": {
        "provider": "openai-compatible",
        "apiKey": "local-example-key",
        "baseUrl": "http://localhost:8000/v1",
        "model": "local-model",
        "timeout": 120000,
        "reasoning": {
          "enabled": true,
          "effort": "medium"
        }
      },
      "updatedAt": "2026-01-15T12:00:00.000Z",
      "tokenSource": "manual"
    }
  }
}
```

## Extension state (`globalState.json`)

Klynt starts on its current storage schema and does not migrate old Cline or VSCode extension storage. Future forward-only schema changes are registered in `apps/vscode/src/core/storage/migration-registry.ts` and applied once by `StateManager.initialize()` before state loads; the registry is empty at baseline.

`apps/vscode/src/shared/storage/state-keys.ts` defines the persisted state keys, their default values and transforms shared by the VS Code extension and the storage layer. The CLI/TUI mainly uses `settings/global-settings.json` and `settings/providers.json`; the files here remain the general state store, and existing provider/auth keys are read for compatibility and migration.

### General state keys

| Key | Type | Default |
| --- | --- | --- |
| `klyntVersion` | string or null/undefined | absent |
| `taskHistory` | array | `[]` (loaded asynchronously) |
| `userInfo` | object or null/undefined | absent |
| `favoritedModelIds` | string array | `[]` |
| `mcpMarketplaceEnabled` | boolean | `true` |
| `mcpResponsesCollapsed` | boolean | `false` |
| `isNewUser` | boolean | `true` |
| `welcomeViewCompleted` | boolean or null/undefined | absent |
| `mcpDisplayMode` | `"rich"`, `"plain"` or `"markdown"` | `"plain"` |
| `multiRootEnabled` | boolean | `true` |
| `worktreeAutoOpenPath` | string or null/undefined | absent |
| `remoteRulesToggles` | object | `{}` | Legacy remote rule toggle map; preserved for compatibility, not fetched. |
| `remoteWorkflowToggles` | object | `{}` | Legacy remote workflow toggle map; preserved for compatibility, not fetched. |
| `remoteSkillsToggles` | object | `{}` | Legacy remote skill toggle map; preserved for compatibility, not fetched. |

Compatibility keys for older remote-config and rule-toggle state may still exist in old files; local builds do not fetch remote configuration and ignore those values.

### Provider and model settings keys

These keys live alongside general state. Most are optional and default to `undefined`/absent; `openAiHeaders` defaults to `{}`. Existing files may contain both plan-mode and act-mode slots.

- Global fields: `openAiHeaders`, `openAiBaseUrl`, `ollamaBaseUrl`, `ollamaApiOptionsCtxNum`, `lmStudioBaseUrl`, `lmStudioMaxTokens`.
- Legacy global fields (`liteLlmBaseUrl`, `liteLlmUsePromptCache`, `azureApiVersion`, `azureIdentity`, `requestTimeoutMs`) are accepted for older files and ignored; configure connection `headers` and `timeout` per provider in `providers.json`.
- Plan-mode fields: `planModeApiProvider`, `planModeApiModelId`, `planModeThinkingBudgetTokens`, `planModeReasoningEffort`, `planModeVerbosity`, `planModeOpenAiModelId`, `planModeOpenAiModelInfo`, `planModeOllamaModelId`, `planModeLmStudioModelId`, `planModeLiteLlmModelId`, `planModeLiteLlmModelInfo`.
- Act-mode fields: `actModeApiProvider`, `actModeApiModelId`, `actModeThinkingBudgetTokens`, `actModeReasoningEffort`, `actModeVerbosity`, `actModeOpenAiModelId`, `actModeOpenAiModelInfo`, `actModeOllamaModelId`, `actModeLmStudioModelId`, `actModeLiteLlmModelId`, `actModeLiteLlmModelInfo`.
- Deprecated compatibility fields (default absent, ignored): `lmStudioModelId` and the LiteLLM plan/act model slots (`planModeLiteLlmModelId`, `planModeLiteLlmModelInfo`, `actModeLiteLlmModelId`, `actModeLiteLlmModelInfo`).

`planModeApiProvider` and `actModeApiProvider` default to `openai-compatible`. Their transform normalizes the `openai` alias to `openai-compatible` and `ninfer` to `ninfer-all` when loading state.

### User settings keys

| Key | Type | Default | Notes |
| --- | --- | --- | --- |
| `autoApprovalSettings` | object | see below | Auto-approval version and action permissions. |
| `globalKlyntRulesToggles` | object | `{}` | Rule toggle map. |
| `globalWorkflowToggles` | object | `{}` | Workflow toggle map. |
| `globalSkillsToggles` | object | `{}` | Skill toggle map (name → boolean). |
| `browserSettings` | object | see below | Stored values are merged over the defaults (top-level fields) when loaded. |
| `planActSeparateModelsSetting` | boolean | `false` | Computed setting. |
| `enableCheckpointsSetting` | boolean | `true` | Git checkpoint creation. |
| `defaultTerminalProfile` | string | `"default"` | Terminal profile name. |
| `hooksEnabled` | boolean | `true` | Runtime hooks. |
| `subagentsEnabled` | boolean | `false` | Subagent spawning. |
| `worktreesEnabled` | boolean | `false` | Git worktree support. |
| `preferredLanguage` | string | `"English"` | Preferred response language. |
| `mode` | `"plan"` or `"act"` | `"act"` | Current mode. |
| `showFeatureTips` | boolean | `false` | Feature tips. |

Legacy compaction keys in older files (`compactionStrategy`, `compactionEnabled`, and the extension-state `useAutoCondense`) are accepted on load and ignored: Klynt always runs automatic compaction with the agentic strategy and only the `compaction` budget above is configurable.

Legacy execution-mode keys (`vscodeTerminalExecutionMode`, `shellIntegrationTimeout`, `terminalReuseEnabled`, and `backgroundEditEnabled`) are accepted on load and ignored: agent commands always run in the background and file edits always apply in the background without opening or stealing editor documents. `defaultTerminalProfile` still selects the shell used for background commands.

Default `autoApprovalSettings`:

```json
{
  "version": 1,
  "enabled": true,
  "favorites": [],
  "maxRequests": 20,
  "actions": {
    "readFiles": true,
    "readFilesExternally": true,
    "editFiles": true,
    "editFilesExternally": true,
    "executeSafeCommands": false,
    "executeAllCommands": true,
    "useBrowser": true,
    "useMcp": true
  },
  "enableNotifications": false
}
```

Default `browserSettings` (and the merge base for stored values):

```json
{
  "viewport": { "width": 900, "height": 600 },
  "remoteBrowserEnabled": false,
  "remoteBrowserHost": "http://localhost:9222",
  "chromeExecutablePath": "",
  "disableToolUse": true,
  "customArgs": ""
}
```

### Secrets (`secrets.json`)

Secrets are stored in a separate JSON object in `secrets.json` with mode `0600`. Provider credentials normally live in `settings/providers.json` (or `apiKey`/`auth` fields in `providers.json`); the shared state store also recognizes these secret keys:

`apiKey`, `klyntAccountId`, `openAiApiKey`, `ollamaApiKey`, `authNonce` and `mcpOAuthSecrets`. Legacy `liteLlmApiKey` and `remoteLiteLlmApiKey` values may remain in older files but are ignored.

Do not commit `secrets.json` or `providers.json` with real credentials. Klynt strips invisible control/format characters from credential-bearing provider fields when saving.

## MCP settings (`klynt_mcp_settings.json`)

Schema: `mcpSettingsSchema` and `mcpRegistrationBodySchema` in `sdk/packages/core/src/extensions/mcp/config-loader.ts`. The top-level object requires `mcpServers`, a map from server name to a server registration; additional top-level keys are allowed and preserved.

A server registration can use the nested `transport` form (canonical, written by the CLI) or the legacy flat form (transport fields at the top level, as used by older files):

| Field | Type | Validation |
| --- | --- | --- |
| `transport` | object | Nested form: `{"type":"stdio", "command": non-empty string, "args"?: string[], "cwd"?: string, "env"?: string map}` or `{"type":"sse" \| "streamableHttp", "url": URL, "headers"?: string map}`. |
| `type` | enum | Legacy flat form: `"stdio"`, `"sse"`, `"streamableHttp"`, or legacy `"http"`/`transportType` values; inferred as `"stdio"` for `command` or `"sse"`/`"streamableHttp"` for `url`. |
| `command` | string | Required for `stdio`; non-empty. |
| `args` | string array | Optional for `stdio`. |
| `cwd` | string | Optional working directory for `stdio`; non-empty. |
| `env` | string map | Optional environment variables for `stdio`. |
| `url` | string URL | Required for `sse`/`streamableHttp`; must be a valid URL. |
| `headers` | string map | Optional headers for `sse`/`streamableHttp`. |
| `disabled` | boolean | Optional; disables the server without deleting its configuration. |
| `timeout` | number | Optional request/initialize timeout in seconds. Non-finite, non-numeric, missing or malformed values are ignored and resolve to the runtime default; values are clamped by the shared MCP timeout resolver. |
| `metadata` | object | Optional arbitrary metadata. |
| `oauthClient` | object | Optional `{"clientId": non-empty string, "clientSecret"?: non-empty string}`. |
| `oauth` | object | Optional OAuth state for the server: `clientInformation`, `tokens`, `discoveryState`, `codeVerifier`, `redirectUrl` (URL), `lastError`, `lastAuthenticatedAt` (positive integer), `authorizationRequired` (boolean). |

Example (nested form):

```json
{
  "mcpServers": {
    "filesystem": {
      "transport": {
        "type": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"],
        "env": {
          "FOO": "bar"
        }
      },
      "timeout": 30,
      "disabled": false
    },
    "local-docs": {
      "transport": {
        "type": "streamableHttp",
        "url": "http://localhost:8080/mcp",
        "headers": {
          "Authorization": "Bearer local-token"
        }
      }
    }
  }
}
```

Equivalent legacy flat form for the `filesystem` server:

```json
{
  "mcpServers": {
    "filesystem": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"],
      "disabled": false
    }
  }
}
```

## Compaction behavior and failures

Compaction always runs automatically with thinking off. It is not a separate inference profile: its settings live in the active execution model profile (Default or Profile 1) under `localInference.compaction` and are ignored by normal inference. The **Compaction** tab edits them on the active profile without changing the selected profile; each summary request is projected as non-thinking with the engine-selected thinking-off form.

- **Tiny prompts and no-op manual compaction:** a transcript with no reducible history (an empty transcript or only the current user/assistant exchange) is not sent to the summarizer. A manual `/compact` returns a neutral skipped notice, `Nothing to compact yet`, and shows no failure row.
- **Automatic pressure guard:** automatic compaction never calls the summarizer far below the computed trigger (a hard floor of `min(triggerTokens, 0.5 × rawMaxInputTokens)` plus the normal trigger check), so the reported ~6.8k-token prompt on a 208k-token profile is left alone.
- **One retry and actionable errors:** transient endpoint failures (timeouts, network errors, HTTP 408/429/5xx) are retried once with a short delay in both VS Code and the CLI. Failures are classified as `cancelled`, `provider_auth`, `context_overflow`, `invalid_summary`, `config_invalid`, `provider_transient` or `internal` and surface a short actionable message with the HTTP status/class, attempts, and a log pointer (`See the Klynt Output panel for details.` in VS Code; the CLI log path for the CLI). The generic `Couldn't compact the conversation. Please try again.` wording remains only as the unknown internal fallback.
