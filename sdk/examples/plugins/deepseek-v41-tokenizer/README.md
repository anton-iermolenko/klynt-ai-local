# DeepSeek v4.1 Tokenizer sample plugin

This sample Klynt plugin implements the `tokenCounter` extension point. It
reads a tokenizer definition from disk, renders the request with DeepSeek's
v4.1 chat template (system prompt, tool schemas, then messages with the
`<｜User｜>` / `<｜Assistant｜>` / tool-call markers), and returns the input token
count for local engines.

## Tokenizer data

The plugin understands two tokenizer definition formats:

- **DeepSeek's official tokenizer export** — the `deepseek_v4_tokenizer.zip`
  linked from <https://api-docs.deepseek.com/quick_start/token_usage/>. Extract
  its `deepseek_v4_tokenizer/tokenizer.json` (a Hugging Face `tokenizers` BPE
  export) and place it at `<KLYNT_DIR>/data/tokenizers/deepseek-v41/tokenizer.json`.
  The plugin runs the same pipeline as DeepSeek's tokenizer (Split
  pre-tokenization, ByteLevel encoding, merge ranks, added tokens) and counts
  the tokens of the rendered v4.1 chat prompt. Exports that use features the
  plugin does not implement (normalizers, `lstrip`/`rstrip` added-token
  modifiers, other model types) are rejected with an
  `unsupported tokenizer format` error instead of drifting silently.
- **The bundled `klynt-synthetic-deepseek-v41` fixture** — a tiny 3 characters
  per token stand-in used by the sample tests. It is not a DeepSeek vocabulary
  and must not be used to predict production billing.

## Install

Published CLI and VS Code builds bundle this sample and the synthetic
`tokenizer.json` fixture in their `sample-plugins` folder, so **DeepSeek v4.1
Tokenizer** is listed in **Plugins** and selectable in a local engine profile
after a fresh install — no file copying is required. The bundled sample is
never selected by default.

For a source checkout without staged samples:

1. Copy `../deepseek-v41-tokenizer.ts` to `<KLYNT_DIR>/plugins/deepseek-v41-tokenizer.ts`.
2. Copy DeepSeek's `tokenizer.json` export (or this directory's fixture) to
   `<KLYNT_DIR>/data/tokenizers/deepseek-v41/tokenizer.json` (or place it next
   to the plugin file, or point `DEEPSEEK_V41_TOKENIZER_PATH` at a tokenizer
   export).
3. Open a local engine profile in Settings and choose **Counting plugin →
   DeepSeek v4.1 Tokenizer**.

If the data file is missing, counting fails with an actionable
"needs tokenizer data" error instead of silently falling back to estimates.
