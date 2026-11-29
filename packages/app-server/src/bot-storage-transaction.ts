import type { DatabaseSync } from "node:sqlite";

export function botStorageTransaction<T>(db: DatabaseSync, write: () => T): T {
	db.exec("BEGIN IMMEDIATE");
	try {
		const result = write();
		db.exec("COMMIT");
		return result;
	} catch (error) {
		// Some SQLite failures have already rolled back the entire transaction.
		if (db.isTransaction) {
			try {
				db.exec("ROLLBACK");
			} catch (rollbackError) {
				throw new AggregateError([error, rollbackError], "Could not roll back Bot storage", { cause: error });
			}
		}
		throw error;
	}
}
