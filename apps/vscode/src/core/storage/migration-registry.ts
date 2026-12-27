import type { StorageContext } from "@shared/storage/storage-context"

/**
 * A forward-only storage migration. Register future in-product schema changes
 * here; never add migrations for old Cline/Cline AI Local layouts (the Klynt
 * rebrand starts clean and does not migrate legacy data).
 */
export interface StorageMigration {
	/** Stable identifier for logs/tests. */
	id: string
	/** Monotonic schema version this migration upgrades the store to. */
	version: number
	/** Applies the migration. Must be idempotent for a given version. */
	migrate: (storage: StorageContext) => void | Promise<void>
}

const STORAGE_SCHEMA_VERSION_KEY = "storageSchemaVersion"

/**
 * Registry of forward storage migrations. Intentionally empty at the Klynt
 * baseline: the old Cline-to-file migrations were deleted (A5-3), and fresh
 * installs start on the current schema. Future schema changes add entries here.
 */
export const STORAGE_MIGRATIONS: readonly StorageMigration[] = []

function readSchemaVersion(storage: StorageContext): number {
	const value = storage.globalState.get<unknown>(STORAGE_SCHEMA_VERSION_KEY)
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

/**
 * Applies any registered migrations newer than the stored schema version, in
 * ascending version order, then records the highest applied version.
 *
 * With the built-in empty registry this is a no-op and performs no writes.
 */
export async function runStorageMigrations(
	storage: StorageContext,
	migrations: readonly StorageMigration[] = STORAGE_MIGRATIONS,
): Promise<number> {
	const current = readSchemaVersion(storage)
	const pending = [...migrations]
		.filter((migration) => migration.version > current)
		.sort((a, b) => a.version - b.version)
	if (pending.length === 0) {
		return current
	}
	for (const migration of pending) {
		await migration.migrate(storage)
		await storage.globalState.update(STORAGE_SCHEMA_VERSION_KEY, migration.version)
	}
	return pending[pending.length - 1].version
}
