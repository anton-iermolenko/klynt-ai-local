# Compaction deep dive

Klynt keeps a bounded working context for long coding and investigation
sessions. Compaction is **always on and always agentic**: there is no Auto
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

## How the context budget is calculated

A known context size is required for local model profiles, either reported by
discovery or entered manually. Native-counting providers use the provider's
input token count before the request; generic OpenAI-compatible and
Anthropic-compatible endpoints estimate complete requests locally and also use
provider-reported usage as feedback. If provider usage shows the estimator is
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
  with a 10K output allowance and native counting this is 76,537 tokens.
- **Preferred checkpoint:** estimated instruction and tool overhead (10K
  preview) plus the summarized-history allowance and recent suffix. At the 100K
  default anchor this is 45,000 tokens (`10,000 + 10,000 + 25,000`), bounded by
  the hard cap unless explicitly configured within it.
- **Growth after a checkpoint:** the input trigger minus the preferred target;
  this already includes the iteration reserve rather than adding it again.

Default summary and recent-history allowances scale continuously with context
capacity rather than by counting conversation pairs:

| Context window | Summarized history | Recent suffix |
| --- | --- | --- |
| 40K | 4K | 10K |
| 64K | 8K | 14K |
| 100K | 10K | 25K |
| 150K | 14K | 40K |
| 200K | 16K | 60K |

Between anchors the values interpolate linearly; below 40K they scale down with
the context window. For local model profiles, the trigger is the input
allowance with no additional 90% factor, because the counting margin and
iteration reserve already reserve headroom. Generic estimated endpoints use a
90% trigger of the input allowance when no pre-request measurement is
available; with a measurement, the trigger is the measured allowance minus the
counting margin. Explicit configuration, provider limits, actual request
overhead and whole-exchange boundaries can change the final allocation.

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

Only the budget and summary allowance are configurable:

- In `~/.cline/data/settings/global-settings.json`, the optional `compaction`
  block accepts `maxTargetTokens`, `targetTokens` and `summaryTokens` (positive
  integers; `targetTokens` must not exceed `maxTargetTokens`). Invalid blocks
  are discarded.
- Local model profiles can set `localInference.compaction` values
  (`bufferTokens`, `targetTokens`, `summaryTokens`, `maxTargetTokens` and
  `preserveRecentTokens`). VS Code exposes the profile budget under the local
  model's advanced settings; the counting margin is `bufferTokens`.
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
  and default anchors.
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
