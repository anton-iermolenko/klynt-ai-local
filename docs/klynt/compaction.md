# Compaction deep dive

Klynt is built for long execution, and polished lossy history compaction is how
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
window, Klynt performs a deterministic emergency fold before the retry so
recovery does not depend on another model summary request that could overflow
the same window. That recovery path is not a selectable compaction strategy.

Legacy settings (`compactionStrategy: "basic"`, `compactionEnabled: false` and
the extension-state `useAutoCondense: false`) are accepted on load and ignored.
They do not disable compaction or restore the old strategy.


## Per-engine compaction retry prompts

Each canonical engine can override the prompt used on compaction retry attempts
(over-budget summary rewrites and empty-summary retries) without changing the
built-in defaults. Configure it in VS Code (**Compaction settings → Compaction
retry prompt**): the toggle enables an override file seeded on first use with
the built-in prompt, **Edit** opens the Markdown file, and **Reset to built-in**
restores the seed. The same state lives in
`$CLINE_DIR/data/settings/global-settings.json` under
`compactionRetryPrompt.engines.<engine>` (or an absolute `path`).

The file is plain UTF-8 Markdown up to 32 KiB with optional
`## Over-budget summary rewrite` and `## Empty summary retry` sections and
single-pass placeholders `{{maxWords}}`, `{{maxChars}}`, `{{targetTokens}}` and
`{{summaryTokens}}`. Missing or invalid override files never fail compaction:
Klynt warns and uses the built-in prompt. The override applies only to retry
attempts, not first attempts, merge/reduce folds, basic/overflow-recovery
fallbacks, or cancelled/aborted runs. See
[Configuration](configuration.md#compaction-retry-prompt-override) for the full
schema and validation rules.

## How the context budget is calculated

A known context size is required for local model profiles, either reported by
discovery or entered manually. Native-counting providers use the provider's
input token count before the request, after a non-blocking count-endpoint
probe (`present` uses native counting with a 128-token default margin;
`not_supported` offers a fixed estimate with editable characters per token or
a counting plugin). Generic OpenAI-compatible and Anthropic-compatible
endpoints estimate complete requests locally and also use provider-reported
usage as feedback. If provider usage shows the estimator is
undercounting, Klynt conservatively scales the budget down for subsequent
requests.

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
  preview) plus the history budget (`7.5%` summarized history plus `30%`
  recent suffix, inclusive, i.e. `37.5%` of context). At 100K this is 47,500
  tokens (`10,000 + 7,500 + 30,000`), bounded by the hard cap unless explicitly
  configured within it. This additive value is the **compaction target
  subtotal** (68.75% of context at 32K, 42.3% at 208K; the 10,000 instruction
  preview is additive, not a percentage of the context window). The old
  context breakdown and editable target/summary fields are no longer shown in
  the VS Code panel; a small-context warning still reports when the subtotal
  is smaller than the instruction allowance plus summarized history.
- **Growth after a checkpoint:** the input trigger minus the preferred target;
  this already includes the iteration reserve rather than adding it again.

Default allowances for local model profiles (Default and Profile 1) are linear
percentages of the profile context window `C`, rounded with integer `floor`,
with no anchor interpolation. Non-local cloud providers keep their existing
automatic compaction target curve unless a target is explicitly configured:

- summarized history: `max(1, floor(0.075 × C))`
- recent suffix: `max(0, floor(0.30 × C))`
- history budget: summarized history + recent suffix (37.5% of `C` inclusive)
- target subtotal: estimated instruction/tool overhead (10,000) + history budget
- default normal output: `max(1, floor(0.05 × C))`; thinking cap stays 65% of
  that normal output when thinking is enabled
- default chunk size: `max(12,000, floor(0.10 × C))` (used only when chunk size
  is not explicitly configured)
- default notes-to-merge group size: 3 (accepted range 2–8)

| Context window | Summarized history | Recent suffix | History budget | Target subtotal | Normal output | Thinking cap |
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
cap stays below normal output. Explicit overrides for target, summarized
history, normal output and thinking budget are preserved. For local model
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

- `cline://history/user-inputs.txt` — retained human requests and clarification
  answers.
- `cline://history/evidence.txt` — previously consulted source references,
  ranges and result hashes.
- `cline://history/files.txt` — recognized read and edit inventory from the
  canonical activity and saved summary metadata.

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

- In `~/.cline/data/settings/global-settings.json`, the optional `compaction`
  block accepts `maxTargetTokens`, `targetTokens`, `summaryTokens` and
  `bufferTokens` (positive integers except `bufferTokens >= 0`),
  `chunkSizeTokens` (positive integer) and `notesToMerge` (integer 2–8).
  `targetTokens` must not exceed `maxTargetTokens` when both are present.
  Invalid blocks are discarded. Missing fields receive the computed defaults;
  stored fields are never rewritten merely by reading the file.
- Local model profiles can set `localInference.compaction` values
  (`bufferTokens`, `targetTokens`, `summaryTokens`, `maxTargetTokens`,
  `preserveRecentTokens`, `chunkSizeTokens` and `notesToMerge`). VS Code's
  **Compaction settings** panel opens the shared `p2` slot without changing the
  active execution profile. It shows the history summary output allowance as
  read-only (fixed to `7.5%` of the selected profile's context), exposes chunk
  size (default `max(12,000, 10% × C)`) and notes to merge (default 3), keeps
  sampling parameters the engine accepts editable (engine-defined settings from
  the descriptor table in [configuration.md](configuration.md#engine-descriptor-contract)
  are hidden), and lists the provider-specific thinking-off forcing parameters
  read-only. The misleading target/summarized-history input
  fields and the context breakdown were removed; the counting margin is
  `bufferTokens`.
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
