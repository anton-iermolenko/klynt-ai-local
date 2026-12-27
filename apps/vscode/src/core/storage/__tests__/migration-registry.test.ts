import { beforeEach, describe, expect, it, vi } from "vitest"
import type { StorageContext } from "@shared/storage/storage-context"
import { runStorageMigrations, STORAGE_MIGRATIONS, type StorageMigration } from "../migration-registry"

function makeStorage(initial: Record<string, unknown> = {}) {
	const data = { ...initial }
	const globalState = {
		get: vi.fn((key: string) => data[key]),
		update: vi.fn((key: string, value: unknown) => {
			data[key] = value
			return Promise.resolve()
		}),
	}
	return { storage: { globalState } as unknown as StorageContext, globalState, data }
}

describe("storage migration registry", () => {
	beforeEach(() => {
		vi.restoreAllMocks()
	})

	it("ships with no legacy migration entries", () => {
		expect(STORAGE_MIGRATIONS).toEqual([])
	})

	it("is a documented no-op when the registry is empty", async () => {
		const { storage, globalState, data } = makeStorage({ someKey: "kept" })

		await expect(runStorageMigrations(storage)).resolves.toBe(0)

		expect(data).toEqual({ someKey: "kept" })
		expect(globalState.update).not.toHaveBeenCalled()
	})

	it("runs registered forward migrations in version order and records the version", async () => {
		const calls: string[] = []
		const migrations: StorageMigration[] = [
			{ id: "second", version: 2, migrate: () => void calls.push("second") },
			{ id: "first", version: 1, migrate: () => void calls.push("first") },
		]
		const { storage, data } = makeStorage({ storageSchemaVersion: 1 })

		await expect(runStorageMigrations(storage, migrations)).resolves.toBe(2)
		await expect(runStorageMigrations(storage, migrations)).resolves.toBe(2)

		expect(calls).toEqual(["second"])
		expect(data.storageSchemaVersion).toBe(2)
	})
})
