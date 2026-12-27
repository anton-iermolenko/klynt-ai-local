# DeepSeek v4.1 Tokenizer sample plugin

This sample Klynt plugin implements the `tokenCounter` extension point. It
reads a tokenizer definition from disk, renders the system prompt, tools and
messages in engine order, and returns an exact input token count for local
engines.

## Install

1. Copy `../deepseek-v41-tokenizer.ts` to `<CLINE_DIR>/plugins/deepseek-v41-tokenizer.ts`.
2. Copy `tokenizer.json` from this directory to
   `<CLINE_DIR>/data/tokenizers/deepseek-v41/tokenizer.json` (or point
   `DEEPSEEK_V41_TOKENIZER_PATH` at a tokenizer export).
3. Open a local engine profile in Settings and choose **Counting plugin →
   DeepSeek v4.1 Tokenizer**. The plugin is never selected by default.

The bundled `tokenizer.json` is a tiny synthetic fixture for tests. It is not a
DeepSeek vocabulary and must not be used to predict production billing. Replace
it with a licensed DeepSeek tokenizer export if you need real counts.

If the data file is missing, counting fails with an actionable
"needs tokenizer data" error instead of silently falling back to estimates.
