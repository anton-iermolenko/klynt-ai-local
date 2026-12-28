# Storage Architecture

Global settings, secrets and workspace state are stored in **file-backed JSON stores** under `~/.klynt/data/`. This is the shared storage layer used by the VS Code extension and CLI.

## Key Abstractions

### `StorageContext` (src/shared/storage/storage-context.ts)
The entry point. Created via `createStorageContext()` and passed to `StateManager.initialize()`. Contains three `ClineFileStorage` instances:
- `globalState` → `~/.klynt/data/globalState.json`
- `secrets` → `~/.klynt/data/secrets.json` (mode 0o600)
- `workspaceState` → `~/.klynt/data/workspaces/<hash>/workspaceState.json`

### `ClineFileStorage` (src/shared/storage/ClineFileStorage.ts)
Synchronous JSON key-value store backed by a single file. Supports `get()`, `set()`, `setBatch()`, `delete()`. Writes are atomic (write-then-rename).

### `StateManager` (src/core/storage/StateManager.ts)
In-memory cache on top of `StorageContext`. All runtime reads hit the cache; writes update cache immediately and debounce-flush to disk.

## ⚠️ Do NOT Use VSCode's ExtensionContext for Storage

**Do not** read from or write to `context.globalState`, `context.workspaceState`, or `context.secrets` for persistent data. These are VSCode-specific and not available on CLI.

Instead, use:
```typescript
// Reading state
StateManager.get().getGlobalStateKey("myKey")
StateManager.get().getSecretKey("mySecretKey")
StateManager.get().getWorkspaceStateKey("myWsKey")

// Writing state
StateManager.get().setGlobalState("myKey", value)
StateManager.get().setSecret("mySecretKey", value)
StateManager.get().setWorkspaceState("myWsKey", value)
```

Remember that your data may be read by a different client than the one that wrote it. For example, a value written by the VS Code extension may be read by the CLI.

## Storage schema migrations (src/core/storage/migration-registry.ts)

Klynt starts clean on the current storage schema: old Cline/Cline AI Local layouts and VSCode `ExtensionContext` storage are not migrated. Forward-only in-product migrations are registered as `StorageMigration` entries in `STORAGE_MIGRATIONS` and run once from `StateManager.initialize()` before state is loaded, in ascending `version` order; the applied version is recorded under `storageSchemaVersion` in global state. The registry is intentionally empty at the Klynt baseline (its no-op behavior is covered by `migration-registry.test.ts`). Never add migrations for pre-Klynt layouts.

## Adding New Storage Keys

1. Add to `src/shared/storage/state-keys.ts` (see existing patterns)
2. Read/write via `StateManager` (NOT via `context.globalState`)
3. If adding a secret, add to `SecretKeys` array in `state-keys.ts`

## File Layout

```
~/.klynt/
  data/
    globalState.json          # Global settings & state
    secrets.json              # API keys (mode 0o600)
    tasks/
      taskHistory.json        # Task history (separate file)
    workspaces/
      <hash>/
        workspaceState.json   # Per-workspace toggles
```
