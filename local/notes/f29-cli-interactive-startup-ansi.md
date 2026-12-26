# F29 / S13 — interactive startup silent exit and raw ANSI (I-a, I-e)

Date: 2026-12-26. Base: `8f98e943e`.

## Root causes

### I-a — bare `klynt` opened then exited silently

Reproduced under a Linux PTY with the source CLI: the onboarding/chat TUI rendered
and the process exited `0` after ~2s with no visible stderr. The log at
`<data dir>/logs/Klynt.log` recorded `Interactive startup failed` with
`Error: Maximum context size is required: discover it from the server or enter it manually.`
(stack: `createContextCompactionPrepareTurn` -> `startResolvedSession` -> `startSession`).

Causal chain:

1. A bare interactive start on a fresh config still persisted the placeholder
   `openai-compatible` / `local-model` provider selection in `main.ts`, making the TUI
   treat the install as configured and start a session instead of showing onboarding.
2. The deferred `sessionRuntime.ensureReady()` in `run-interactive.ts` rejected because
   `createContextCompactionPrepareTurn` validated the local provider's missing
   `contextWindow` eagerly at session preparation time.
3. That deferred catch called `writeErr(...)` **after** `renderOpenTui` had installed
   `installTuiStdioCapture()`, which silently discards `process.stderr.write` while the
   TUI is mounted. It then destroyed the TUI and returned without setting
   `process.exitCode`, so the shell saw exit `0` and the user saw nothing.
4. Fatal process handlers in `index.ts` also wrote while capture could still be active.

Fixes:

- Defer the missing local-context-window error from session preparation to the turn
  handler in `sdk/packages/core/src/extensions/context/compaction.ts`, so a session/TUI
  can start and be configured before a budget is needed.
- Do not persist a placeholder provider/model on a bare interactive start in
  `apps/cli/src/main.ts`; onboarding is shown until the user chooses a provider.
- Track the active stdio capture (`restoreActiveTuiStdioCapture`), restore real streams
  in fatal handlers, and in the deferred startup catch record the failure, set
  `process.exitCode = 1`, destroy the TUI, then flush a formatted error + `Log file:`
  pointer after teardown (`run-interactive.ts`, `index.ts`).
- Interactive preflight rejects `--json`, non-TTY, and non-ANSI terminals
  (`TERM=dumb`, legacy Windows console) with a visible error, log pointer and exit 1.
- Onboarding completion catches setup errors and shows a toast instead of an
  unhandled rejection.

### I-e — raw ANSI escapes on a dumb/Windows console

- CLI color helpers emitted raw SGR codes unconditionally, and `console.error` under
  Bun colorizes every message red even when `TERM=dumb` or the stream is not a TTY.
- Child process output (e.g. `grep` highlight SGR `[7m`/`[0m`) was passed through to the
  TUI tool output and VS Code command-output rows without stripping.
- The SDK bash streaming marker itself prefixed a literal `\u001b[0m`.

Fixes:

- Added `apps/cli/src/utils/ansi.ts` (`stripAnsi`, `isAnsiSupported`,
  `supportsTerminalControl`) with TTY/`NO_COLOR`/`FORCE_COLOR`/`TERM=dumb` and legacy
  Windows console detection; deduplicated connector/paste ANSI strippers onto it.
- `output.ts` now degrades `c.*`, `write`, `writeDiagnostic` and `writeErr`/`writeWarn`
  to plain text; stderr writes bypass Bun's colored `console.error`; `--json` output
  contains no raw escapes.
- TUI tool output/summaries and errors strip ANSI before rendering (`tool-output.tsx`,
  `helpers.ts`); bash streaming marker is plain text. VS Code `CommandOutputRow`
  strips ANSI in both splitMessage and rendered output.
- Interactive preflight refuses non-ANSI terminals before mounting OpenTUI.

## Verification (Linux, this environment)

- PTY no-arg fresh source CLI: stayed open >9s (killed after timeout, not exited);
  stripped screen contains `Welcome to Klynt`. Local-openai-compatible fixture and
  removed-provider fixture also stayed open >8-9s (previously exited 0 ~2s).
- PTY dumb terminal (`TERM=dumb`, source and built `dist/index.js`): exit `1`, raw
  bytes contain no ESC (`has_esc False`), output:
  `error: interactive mode requires an ANSI-capable terminal ... \r\n`
  `Log file: <data>/cline/data/logs/Klynt.log`.
- CLI unit tests: full `test:unit` run 1268 passed + fixed pre-existing mock drift in
  `tui/index.test.ts` (5 tests now pass; rerun 5/5) and added
  `ansi`/`output`/`helpers`/`stdio-capture` tests; targeted `main.test.ts` 74/74.
- CLI interactive e2e: new fresh no-arg onboarding PTY test and dumb-terminal
  forced-failure test pass (2/2; harness Linux `script -q -e -c` portable fix).
- Core compaction tests: 102/102 pass. Webview `CommandOutputRow` test 4/4 pass;
  `tsc -b` clean. CLI `typecheck` and `build` clean.
- `--json version` with `FORCE_COLOR=1 TERM=dumb`: no raw ESC bytes.

### Verified vs inferred for Windows

Verified on Linux PTY/unit tests only. Windows behavior is inferred from the
platform/env checks in `ansi.ts` (legacy console without `WT_SESSION`/`TERM`/
`TERM_PROGRAM`/`ConEmu*` disables ANSI and interactive mode refuses it) plus the
shared stripping paths; no real Windows terminal run was available here.
