# Always-reasoning models: compaction support

Branch `feature/always-reasoning-compaction`, based on `fork/2026.12.44`.
Work in progress — not merged into `local-main`.

## Goal

Compaction (and every thinking-off request) must work for models that
always reason and reject "thinking disabled" requests. Target families:

| Family | Status |
|---|---|
| Claude Opus/Sonnet 5.5+, Fable, Mythos | First stab landed (see below) |
| GPT / Astra 6.1+ | Not addressed |
| Gemini 3.8 Flash, Helium, Gemini 4+ | Not addressed |

## Claude first stab

1. **Least thinking instead of disabled** — `llms/src/providers/model-facts.ts`
   + `local-messages.ts`: `claudeRejectsDisabledThinking()` gates the shared
   Messages codec. For affected models, thinking-off requests omit
   `thinking` entirely and send `output_config.effort: "low"`, the closest
   request the API accepts. Affected: Opus/Sonnet from 5.5, Fable/Mythos,
   and Claude ids whose version cannot be read (treated as newer, matching
   `resolveClaudeThinkingEra`). Unchanged: Haiku, pre-5.5, non-Claude.
   Scope note: this applies to every thinking-off request on the codec,
   not only compaction.
2. **Signed thinking kept away from compactors** —
   `core/src/extensions/context/compaction-shared.ts` + `compaction.ts`:
   Claude binds a thinking block's signature to the history before it and
   400s a replayed block after compaction rewrites that history.
   `dropSignedThinking()` filters `redacted_thinking` and signed
   `thinking` blocks from the copy of history handed to compactors (and
   drops messages left empty); unsigned reasoning from local models stays.
   The stored history is never modified in place — it changes only when a
   compactor's result replaces it.

## Verified / not verified

- Author-verified on 2026.12.39/.43 bases: raw endpoint probes
  (`disabled` → 400; no-thinking + low effort → 200; replayed signed
  block after history edit → signature error), one live compaction
  (signed blocks 3 → 0, next request 200), and a manual `/compact`
  goal run (six summary calls, no error).
- Verified on this branch: unit tests for both changes, full llms and
  core context suites, SDK build, monorepo typecheck, biome.
- Not verified: goal run since either change; live compaction on the
  2026.12.44 base; any provider route other than `anthropic-compatible`.

## Next steps

- Audit the openai-chat codec for GPT/Astra 6.1+ compaction summaries
  (reasoning-effort transport; sampling-parameter stripping for
  reasoning-era models already lives in `local-openai.ts`).
- Audit Gemini-family thinking-off representation (3.8 Flash, Helium,
  Gemini 4+) across the Messages and OpenAI codecs.
- Decide per family whether compaction should request minimal effort or
  full reasoning-off, and pin the behavior with codec tests.