# Compaction deep dive

Klynt is built for long execution, and polished lossy hierarchical compaction is how
it keeps long coding and investigation sessions inside the model's context
window. Compaction is **always on and always agentic**: there is no Auto
Compact on/off setting, no basic strategy selector and no CLI flag to disable
it. The CLI TUI and the VS Code extension both run the same SDK compaction
implementation.

Compaction is lossy semantic compression of the working context. A summary
cannot preserve every observation, quotation, failed attempt or reasoning step.
Klynt therefore keeps the canonical recorded transcript separately from the
compacted projection, so shrinking what the model receives does not delete the
session history.

## When compaction runs

Compaction runs automatically while Klynt prepares a turn, before the normal
model request. It uses the agentic strategy to fold older exchanges into
chronological notes while keeping the latest instruction and a recent working
suffix next to those notes. After folding, Klynt measures or estimates the
complete prepared request again and only replaces the working projection when
the result fits the live allowance and compaction cap. If a candidate cannot be
admitted, the original working context is preserved and the failure is
reported rather than silently replacing context with a worse transcript.

Manual `/compact` is available in the CLI TUI and in the VS Code chat composer.
It runs the same agentic strategy over the full canonical transcript and saves
the resulting compaction state. The CLI refuses a manual compaction while a
turn is running. In VS Code, `/compact` is unavailable when there is no active
task or while error recovery is being offered.

When a provider rejects a request because it is already over the context
window, Klynt runs the same agentic compaction as an overflow recovery before
the retry. A custom compactor configured for the task gets first shot, but its
transcript must be strictly smaller than the input and within the recovery
token target; a custom failure or an unacceptable transcript fails the turn
instead of falling back to a mechanical fold. A declined custom compactor — or
no custom compactor at all — hands the retry to the agentic method. If the
agentic method cannot produce an acceptable summary, the turn fails loudly and
the original context is preserved. That recovery path is not a selectable
compaction strategy.

Legacy settings (`compactionStrategy: "basic"`, `compactionEnabled: false` and
the extension-state `useAutoCondense: false`) are accepted on load and ignored.
They do not disable compaction or restore the old strategy.


## Per-engine compaction retry prompts

Each canonical engine can override the prompt used on compaction retry attempts
(over-budget summary rewrites and empty-summary retries) without changing the
built-in defaults. Configure it in VS Code (**Compaction tab → Compaction
retry prompt**): the **Custom prompt** switch enables an override file seeded on
first use with the built-in prompt, **Edit custom prompt** opens the Markdown
file (seeding it when absent), and **Delete custom prompt** removes the file and
disables the override. The same state lives in
`$KLYNT_DIR/data/settings/global-settings.json` under
`compactionRetryPrompt.engines.<engine>` (or an absolute `path`).

The file is plain UTF-8 Markdown up to 32 KiB with optional
`## Over-budget summary rewrite` and `## Empty summary retry` sections and
single-pass placeholders `{{maxWords}}`, `{{maxChars}}`, `{{targetTokens}}` and
`{{summaryTokens}}`. Missing or invalid override files never fail compaction:
Klynt warns and uses the built-in prompt. The override applies only to retry
attempts, not first attempts, merge/reduce folds, or cancelled/aborted runs.
See
[Configuration](configuration.md#compaction-retry-prompt-override) for the full
schema and validation rules.

## How the context budget is calculated

A known context size is required for local model profiles, either reported by
discovery or entered manually. Engine descriptors decide counting: engines with
a native count-only endpoint (`ninfer-all`, `qengine`, `seppia`, `omlx`, `vllm`,
`llamacpp`) count automatically with a fixed **Native** mode and a 128-token
default margin, without probing. Generic engines (`openai-compatible`,
`anthropic-compatible`, `ollama`, `lmstudio`) estimate complete requests
locally by default (2,048-token default margin) and can optionally use a
counting plugin. A selected plugin owns counting end to end: the same plugin
count drives compaction measurement and the early auto-compaction trigger
evaluation (instead of the estimate-only fallback used when no native counter
is available) and pre-flights the assembled request before it is sent, so an
over-allowance payload fails as a context-window error before the server is
contacted — the same contract as native counting. Token counting lives in
the **Compaction** tab's **Advanced settings**. If provider usage shows the
estimator is undercounting, Klynt conservatively scales the budget down for
subsequent requests.

![Context allocation and thresholds for an illustrative 100,000-token native model request](../../assets/docs/context-budget.png)

The diagram is an example, not a live measurement. Its numbers follow the
shared budget calculation:

- **Input allowance:** context window minus normal output allowance, the native
  boundary token and the counting margin. The default counting margin is 128
  tokens for native counting and 2,048 tokens for estimated requests, and can
  be changed per local model profile in advanced settings.
- **Iteration reserve:** `ceil(context window × 2 / 15)`, leaving room for
  follow-up tool iterations after a checkpoint. At 100K this is 13,334 tokens.
- **Hard compaction cap:** input allowance minus the iteration reserve. At 100K
  with the default 5% output allowance (5,000 tokens) and native counting this
  is 81,537 tokens.
- **Preferred checkpoint:** estimated instruction and tool overhead (10K
  preview) plus the history budget, which is the raw history budget for messages
  retained verbatim (`30%` of context by default) plus the summarized history
  budget (`7.5%` of context by default). At 100K the history budget is 37,500
  tokens (`30,000` raw + `7,500` summarized) and the **compaction target
  subtotal** is 47,500 tokens (`10,000 + 37,500`), bounded by the hard cap
  unless explicitly configured within it. This additive value is the
  **compaction target subtotal** (68.75% of context at 32K, 42.3% at 208K; the
  10,000 instruction preview is additive, not a percentage of the context
  window). The VS Code **Compaction** tab exposes editable **Raw history budget
  (messages retained)** and **Summarized history budget** fields, both defaulting
  to the ratios above until overridden. A 12-row **Context budget breakdown**
  shows the allocation. A legacy explicit `compaction.targetTokens` subtotal is
  still honored until either new budget is edited, which converts it to the two
  fields and clears `targetTokens`.
- **Growth after a checkpoint:** the input trigger minus the preferred target;
  this already includes the iteration reserve rather than adding it again.

Default allowances for local model profiles (Default and Profile 1) are linear
percentages of the profile context window `C`, rounded with integer `floor`,
with no anchor interpolation. Non-local cloud providers keep their existing
automatic compaction target curve unless a target is explicitly configured:

- raw history budget: messages retained verbatim, `max(1, floor(0.30 × C))`
  (`compaction.rawHistoryTokens`); a legacy explicit `targetTokens` derives
  `max(0, targetTokens - 10,000 - summaryTokens)` until converted
- summarized history budget: `max(1, floor(0.075 × C))`
  (`compaction.summaryTokens`). The continuity note reservation is charged to
  this budget: the note's byte cap is estimated with the same calibrated token
  estimator the compaction budgets use (native/plugin counting when available),
  fixed once per compaction, and the remainder goes to the summary. The
  summarizer generation allowance and the measured checkpoint cap are
  `summaryTokens` minus that reservation, so the summarized surface
  (continuity note + summary + activity tasting) fits inside the budget while
  the retained raw window stays untouched. On budgets smaller than twice the
  reservation the reservation clamps to half the budget so the summary always
  keeps generation room.
- history budget: raw history budget + summarized history budget (`37.5%` of `C`
  by default, with each component floored separately)
- target subtotal: estimated instruction/tool overhead (10,000) + raw history
  budget + summarized history budget (stored legacy `compaction.targetTokens`
  when explicit)
- default normal output: `max(1, floor(0.05 × C))`; thinking cap stays 65% of
  that normal output when thinking is enabled. **Max Output tokens** in
  Compaction Advanced defaults to the current summarized-history budget until
  explicitly overridden, and an explicit override caps summarizer generation
- default chunk size: `max(12,000, floor(0.10 × C))` (used only when chunk size
  is not explicitly configured)
- default notes-to-merge group size: 3 (minimum 2; the UI does not display a
  maximum, while the stored schema accepts 2–8)

| Context window | Summarized history budget | Raw history budget | History budget | Target subtotal | Normal output | Thinking cap |
| --- | --- | --- | --- | --- | --- | --- |
| 32K | 2,400 | 9,600 | 12,000 | 22,000 | 1,600 | 1,040 |
| 64K | 4,800 | 19,200 | 24,000 | 34,000 | 3,200 | 2,080 |
| 100K | 7,500 | 30,000 | 37,500 | 47,500 | 5,000 | 3,250 |
| 128K | 9,600 | 38,400 | 48,000 | 58,000 | 6,400 | 4,160 |
| 150K | 11,250 | 45,000 | 56,250 | 66,250 | 7,500 | 4,875 |
| 200K | 15,000 | 60,000 | 75,000 | 85,000 | 10,000 | 6,500 |
| 208K | 15,600 | 62,400 | 78,000 | 88,000 | 10,400 | 6,760 |
| 256K | 19,200 | 76,800 | 96,000 | 106,000 | 12,800 | 8,320 |

At tiny context windows the existing clamps still apply: summarized history
stays below the target and the hard cap bounds the target; the 65% thinking
cap stays below normal output. Explicit overrides for raw history,
summarized history, legacy target, normal output and thinking budget are
preserved. For local model
profiles, the trigger is the input allowance with no additional 90% factor,
because the counting margin and iteration reserve already reserve headroom.
Generic estimated endpoints use a 90% trigger of the input allowance when no
pre-request measurement is available; with a measurement, the trigger is the
measured allowance minus the counting margin. Explicit configuration, provider
limits, actual request overhead and whole-exchange boundaries can change the
final allocation.

## Incremental windows and balanced consolidation

Klynt builds history notes incrementally instead of rewriting one rolling
summary on every compaction:

1. **Choose a retention boundary.** Account for system and tool overhead, the
   summary reservation, the latest human instruction and the recent suffix.
   Preview the prepared request and adjust whole-exchange boundaries before
   summarizing.
2. **Map newly folded history.** Partition older messages and their tool
   calls/results into intact windows. Each window is summarized with only its
   own historical material.
3. **Append independent notes.** A new window becomes a level-zero chronological
   record with round numbers. When the existing checkpoint plus new records
   fits the history quota, Klynt preserves the old checkpoint and appends the
   additions.
4. **Consolidate only under pressure.** If the rendered checkpoint exceeds its
   quota, Klynt merges adjacent chronological records in groups of three,
   preferring the oldest triple at the lowest equal merge level, with a
   shallowest-adjacent fallback and pair/whole remainder handling. A merged
   record spans its children's rounds and records a depth of
   `max(source levels) + 1`.
5. **Admit the complete result.** Recount or estimate the prepared request,
   including the latest instruction, retained recent messages and wrappers,
   before replacing the working projection. An oversized summary can remain in
   place for a later merge within bounded work limits.

Existing checkpoints keep their recorded round spans and merge depths. Older
summary formats are converted to the current chronological format on load
without an extra model call, while canonical history stays unchanged.

## History resources and rediscovery

Summaries keep bounded metadata alongside the notes: a human-input ledger, a
source reference index and a recognized file inventory. The normal
`read_files` tool can read these conversation-scoped resources with line
ranges:

- `klynt://history/user-inputs.txt` — retained human requests and clarification
  answers.
- `klynt://history/evidence.txt` — active index of every source consulted so
  far, including reads still in the current window: ranges and result hashes.
- `klynt://history/file-activity.txt` — the recognized file-activity ledger
  persisted in the compaction summary metadata: folded rounds are recorded at
  compaction time and carried forward across compaction generations. Newest
  first, up to 100 entries. Each entry carries the path, the last access
  timestamp, the last operation kind (`read`, `edit`, `create`, `attach`) and
  every observed operation kind. Only activity folded into compaction is
  listed; rounds still verbatim in context are not. The five newest entries
  are also nested inside the compacted-history summary wrapper, after the
  history itself. Entries cover only operations recognized from file tools
  (`read_files`, `editor`, `apply_draft`, `create_from_draft`) and attached
  files; changes made outside those tools are not recorded per-path. Accesses
  of all three resources are counted per session in the session manifest
  metadata (`history_access_counts`) — purely local evaluation data.

These resources aid targeted source checks; they are not a complete
cross-session search service, and a recorded hash describes a past result
rather than proving the current file is unchanged.

![Conceptual lifecycle of an observation losing detail through summarization and a later source check refreshing it](../../assets/docs/rediscovery.png)

Rediscovery is the deliberate counterpart to lossy notes. If a later step needs
an exact value, condition or line range that a summary compressed away, Klynt
can reopen the current source or rerun an appropriate check and treat the new
result as recent evidence. It does not automatically reread every old source
after compaction, and a fresh check cannot recreate transient logs, pages or
one-time failures that were never saved elsewhere.

## Persistence, resume and undo

The canonical transcript and the compacted working projection are stored
separately. The active projection is saved in a compaction sidecar with its
covered history boundary and metadata. On resume, Klynt validates the sidecar
against the covered canonical prefix before reusing it, then appends newer
canonical messages. Checkpoint restore and undo reconstruct provenance from the
appropriate history boundary. Sessions imported from another coding agent fold
their foreign transcript into a summary on the first turn and fall back to the
raw transcript if that summary cannot be produced.

## Configuration

Defaults are derived from the selected model profile's context window; stored
explicit values remain overrides.

- In `~/.klynt/data/settings/global-settings.json`, the optional `compaction`
  block accepts `maxTargetTokens`, `targetTokens`, `rawHistoryTokens`,
  `summaryTokens`, `bufferTokens` and `thinkingOffFormat` (positive integers
  except `rawHistoryTokens` and `bufferTokens >= 0`), `chunkSizeTokens`
  (positive integer) and `notesToMerge` (integer 2–8). `targetTokens` must not
  exceed `maxTargetTokens` when both are present. Invalid blocks are discarded.
  Missing fields receive the computed defaults; stored fields are never
  rewritten merely by reading the file.
- Local model profiles can set `localInference.compaction` values
  (`bufferTokens`, `rawHistoryTokens`, `targetTokens`, `summaryTokens`,
  `maxTargetTokens`, `preserveRecentTokens`, `chunkSizeTokens`,
  `notesToMerge`, `thinkingOffFormat` and `maxOutputTokens`). These settings
  live on the active execution profile (Default or Profile 1); normal
  inference ignores them. VS Code's **Compaction** tab edits them on the
  active profile without changing the selected profile or its model settings.
  It exposes editable **Raw history budget (messages retained)** (default 30%
  of `C`), editable **Summarized history budget** (default 7.5% of `C`), legacy
  `targetTokens` conversion on first edit, and the 12-row **Context budget
  breakdown**. A collapsed **Advanced settings** section lists, in order, Raw
  History Compaction Chunk Size, Max compacted note size
  (`compaction.maxOutputTokens`, defaulting to the summarized-history budget),
  Notes to merge (default 3, minimum 2), capability-gated **Token counting**
  (fixed Native with editable **Counting margin** for native engines; Auto,
  Fixed estimate chars-per-token or plugin for non-native engines; no probe
  button), the styled **Compaction retry prompt** row (info tooltip, **Custom
  prompt** label/switch, **Edit custom prompt** and **Delete custom prompt**
  buttons; no path/size/date), and thinking-off forcing parameters (a
  **Thinking off format** dropdown for generic compatible endpoints;
  read-only engine-defined form for known engines). Sampling controls stay on
  the **Model profile** tab. Engine-defined settings from the descriptor table
  in [configuration.md](configuration.md#engine-descriptor-contract) are
  hidden. The CLI edits the same JSON keys directly. Legacy files with a
  separate `p2` Compaction slot are migrated on read into Default and Profile 1
  and the slot is removed.
- The task header's context-window display shows current usage and, when
  reported, the auto-compaction threshold. It is a display, not an on/off
  switch.

See [Configuration](configuration.md) for the complete schema and validation
rules, and [CLI flags](cli-flags.md) for the `/compact` command surfaces.

## Implementation references

- `sdk/packages/core/src/extensions/context/compaction.ts` — trigger, final
  admission and overflow recovery.
- `sdk/packages/core/src/extensions/context/agentic-compaction.ts` — retention
  boundary, summaries and consolidation.
- `sdk/packages/core/src/extensions/context/measured-summary.ts` — measured
  windows and factual note prompts.
- `sdk/packages/shared/src/llms/local-model-budget.ts` — shared context budget
  and linear default ratios.
- `sdk/packages/core/src/session/services/context-recovery.ts` — history
  resources and continuity metadata.
- `sdk/packages/core/src/session/models/session-compaction.ts` — sidecar
  persistence and validation.

## Guards, retries and failure reporting

Automatic compaction does not call the summarizer far below the effective
budget: it requires the normal trigger check and a hard pressure floor of
`min(triggerTokens, 0.5 × rawMaxInputTokens)`. A manual `/compact` (or the VS
Code Compaction action) with no reducible history — an empty transcript or
only the current exchange — is a neutral no-op reported as `Compaction
skipped: Nothing to compact yet` rather than a failure. Early manual
compaction of a conversation with real reducible history remains allowed.

A transient endpoint failure (timeout, network error, HTTP 408/429/5xx) is
retried once after a short delay on both VS Code and the CLI. Persistent
failures are classified (`provider_transient`, `provider_auth`,
`context_overflow`, `invalid_summary`, `config_invalid`, `cancelled`,
`internal`) and shown with an actionable message, HTTP status/class,
attempt count and a log pointer instead of the generic retry wording; the VS
Code row offers **Retry** when the failure is retryable. The structured
`compaction_failure` log entry records the trigger (`auto`, `manual` or
`overflow_recovery`), class, status, attempt and session without prompt or
secret contents.
