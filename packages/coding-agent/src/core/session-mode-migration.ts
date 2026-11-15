import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { readSingleLinkTextFileSync, replaceFileAtomicallySync } from "./durable-file.ts";
import { MAX_SESSION_RECORD_BYTES, SESSION_READ_BUFFER_BYTES } from "./session-limits.ts";

const JOURNAL_ROOTS = ["sessions", "agents"] as const;
const SKIPPED_DIRECTORIES = new Set(["subagents"]);
const CHECKPOINT_VERSION = 1;
const CHECKPOINT_MAX_BYTES = 1024 * 1024;

export interface SessionModeMigrationResult {
	readonly scanned: number;
	readonly migrated: number;
	readonly failed: readonly string[];
	readonly diagnostics: readonly { readonly path: string; readonly message: string }[];
}

function checkpointPath(agentDir: string): string {
	return join(agentDir, ".session-mode-migration.json");
}

function readCompletedDirectories(agentDir: string): Set<string> {
	try {
		const contents = readSingleLinkTextFileSync(checkpointPath(agentDir), { maxBytes: CHECKPOINT_MAX_BYTES });
		if (contents === undefined) return new Set();
		const value = JSON.parse(contents) as unknown;
		if (!value || typeof value !== "object" || Array.isArray(value)) return new Set();
		const record = value as Record<string, unknown>;
		if (
			record.version !== CHECKPOINT_VERSION ||
			!Array.isArray(record.directories) ||
			record.directories.some((path) => typeof path !== "string" || !isAbsolute(path))
		) {
			return new Set();
		}
		return new Set(record.directories.map((path) => resolve(path)));
	} catch {
		return new Set();
	}
}

function isCompletedDirectory(completed: ReadonlySet<string>, candidate: string): boolean {
	for (const directory of completed) {
		const path = relative(directory, candidate);
		if (path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path))) return true;
	}
	return false;
}

function writeCheckpoint(agentDir: string, scannedDirectories: ReadonlySet<string>): void {
	try {
		// Merge again in case another process completed a different root concurrently.
		const directories = new Set([...readCompletedDirectories(agentDir), ...scannedDirectories]);
		const checkpoint = { version: CHECKPOINT_VERSION, directories: [...directories].sort() };
		replaceFileAtomicallySync(checkpointPath(agentDir), `${JSON.stringify(checkpoint)}\n`, { mode: 0o600 });
	} catch {
		// The journals are authoritative. A missing checkpoint only causes a later full scan.
	}
}

function readHeader(path: string): Buffer {
	const descriptor = openSync(path, "r");
	try {
		const chunks: Buffer[] = [];
		let total = 0;
		while (total <= MAX_SESSION_RECORD_BYTES) {
			const chunk = Buffer.allocUnsafe(SESSION_READ_BUFFER_BYTES);
			const length = readSync(descriptor, chunk);
			const bytes = chunk.subarray(0, length);
			const newline = bytes.indexOf(0x0a);
			const segment = newline === -1 ? bytes : bytes.subarray(0, newline);
			total += segment.length;
			if (total > MAX_SESSION_RECORD_BYTES) break;
			chunks.push(segment);
			if (newline !== -1 || length === 0) return Buffer.concat(chunks, total);
		}
		throw new Error("Session header exceeds the journal record limit");
	} finally {
		closeSync(descriptor);
	}
}

export function migrateLegacySessionModes(
	agentDir: string,
	additionalPaths: readonly string[] = [],
): SessionModeMigrationResult {
	const files = new Set<string>();
	const directories = new Set<string>();
	const scannedDirectories = new Set<string>();
	const completedDirectories = readCompletedDirectories(agentDir);
	const diagnostics: { path: string; message: string }[] = [];
	const failed = (path: string, cause: unknown) =>
		diagnostics.push({ path, message: cause instanceof Error ? cause.message : String(cause) });
	const collect = (path: string, scanRoot = false) => {
		try {
			if (!existsSync(path)) return;
			if (!statSync(path).isDirectory()) {
				// Explicit files are always checked, even inside a completed directory.
				if (path.endsWith(".jsonl")) files.add(resolve(path));
				return;
			}
			const directory = resolve(path);
			if (isCompletedDirectory(completedDirectories, directory)) return;
			if (scanRoot) scannedDirectories.add(directory);
			if (directories.has(directory)) return;
			directories.add(directory);
			for (const entry of readdirSync(directory, { withFileTypes: true })) {
				if (entry.isDirectory() && !SKIPPED_DIRECTORIES.has(entry.name)) collect(join(directory, entry.name));
				else if (entry.isFile() && entry.name.endsWith(".jsonl")) files.add(join(directory, entry.name));
			}
		} catch (cause) {
			failed(path, cause);
		}
	};
	for (const root of JOURNAL_ROOTS) collect(join(agentDir, root), true);
	for (const path of additionalPaths) collect(path, true);
	let migrated = 0;
	for (const path of [...files].sort()) {
		try {
			const header = JSON.parse(readHeader(path).toString("utf8")) as unknown;
			if (!header || typeof header !== "object" || Array.isArray(header)) throw new Error("Invalid session header");
			const record = header as Record<string, unknown>;
			if (!Object.hasOwn(record, "mode")) continue;
			const { mode: _mode, ...rest } = record;
			const bytes = readFileSync(path);
			const newline = bytes.indexOf(0x0a);
			const body = bytes.subarray(newline === -1 ? bytes.length : newline + 1);
			replaceFileAtomicallySync(path, Buffer.concat([Buffer.from(`${JSON.stringify(rest)}\n`, "utf8"), body]));
			migrated += 1;
		} catch (cause) {
			failed(path, cause);
		}
	}
	if (diagnostics.length === 0 && scannedDirectories.size > 0 && existsSync(agentDir)) {
		writeCheckpoint(agentDir, scannedDirectories);
	}
	return { scanned: files.size, migrated, failed: diagnostics.map(({ path }) => path), diagnostics };
}
