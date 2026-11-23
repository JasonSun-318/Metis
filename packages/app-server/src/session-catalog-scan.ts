import { createHash } from "node:crypto";
import { type Dir, constants as fsConstants } from "node:fs";
import { type FileHandle, lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { type BotSessionBinding, type CwdOrigin, MAX_NAME_UTF16_UNITS, type SessionSummary } from "@metis/app-protocol";
import {
	assertValidSessionId,
	CURRENT_SESSION_VERSION,
	canonicalizePathForCreation,
	MAX_SESSION_RECORD_BYTES,
	migrateSessionDisplayMetadata,
	readBotSessionBinding,
	readSessionDisplayMetadata,
	readSessionUnreadState,
	UnsupportedSessionVersionError,
} from "@metis/coding-agent/host";
import { botMessagePreviewEntry } from "./bot-message-preview.ts";
import { AppServerError } from "./session-runtime-host.ts";

const MAX_HEADER_BYTES = 64 * 1024;

const LAST_EVENT_READ_BUFFER_BYTES = 64 * 1024;

const MAX_SESSION_OUTCOME_TAIL_BYTES = 1024 * 1024;

const MAX_SESSION_INFO_BYTES = 8 * 1024;

export const MAX_CATALOG_FILES = 100_000;

const MAX_CONCURRENT_CATALOG_SCANS = 32;

interface ScannedSession {
	readonly key: string;
	readonly path: string;
	readonly relativePath: string;
	readonly archived: boolean;
	readonly name?: string;
	readonly unread: boolean;
	readonly useMemory: boolean;
	readonly contributeMemory: boolean;
	readonly header?: {
		readonly id: string;
		readonly timestamp: string;
		readonly cwd: string;
		readonly cwdOrigin: CwdOrigin;
		readonly lastTurnOutcome?: "completed" | "failed";
		readonly scheduled?: { readonly taskId: string; readonly runId: string };
		readonly bot?: BotSessionBinding;
		readonly botMessagePreview?: string;
		/** Set when the header parses but was written by a newer Metis; body records are never parsed. */
		readonly unsupportedVersion?: number;
	};
	readonly updatedAt: string;
	readonly storageUpdatedAt: string;
}

export interface CachedSessionName {
	readonly fingerprint: string;
	readonly dev: number;
	readonly ino: number;
	readonly scannedBytes: number;
	readonly updatedAt: string;
	readonly lastTurnOutcome?: "completed" | "failed";
	readonly botMessagePreview?: string;
	readonly name?: string;
}

export function errorCode(error: unknown): string | undefined {
	return typeof error === "object" && error !== null && "code" in error
		? String((error as NodeJS.ErrnoException).code)
		: undefined;
}

export function isInside(root: string, candidate: string): boolean {
	const child = relative(root, candidate);
	return child === "" || (child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child));
}

function safeIsoTimestamp(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= 40 &&
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
		Number.isFinite(Date.parse(value))
	);
}

// Settings bookkeeping (thinking level, model, rename, labels, permission
// records, extension state) is also written when a session is merely opened or
// configured; it must not move the session to the top of recency-sorted lists.
const BOOKKEEPING_ENTRY_TYPES: ReadonlySet<string> = new Set([
	"thinking_level_change",
	"model_change",
	"session_info",
	"label",
	"custom",
	"session_permission_preset",
	"session_permission_audit",
	"session_collaboration_mode",
]);

/** Whether a journal entry reflects conversation activity and so updates a session's recency. */
export function isSessionActivityEntry(entry: unknown): boolean {
	if (typeof entry !== "object" || entry === null) return false;
	const type = (entry as { type?: unknown }).type;
	return typeof type !== "string" || !BOOKKEEPING_ENTRY_TYPES.has(type);
}

interface SessionTailMetadata {
	readonly updatedAt?: string;
	readonly lastTurnOutcome?: "completed" | "failed";
	readonly botMessagePreview?: string;
}

function eventMetadata(bytes: Buffer, includeBotPreview: boolean): SessionTailMetadata {
	const line = bytes.toString("utf8").trim();
	if (!line) return {};
	try {
		const value = JSON.parse(line) as Record<string, unknown>;
		const lastTurnOutcome =
			value.type === "runtime_turn" && value.state === "completed"
				? "completed"
				: value.type === "runtime_turn" && value.state === "interrupted"
					? "failed"
					: undefined;
		const botMessagePreview = includeBotPreview ? botMessagePreviewEntry(value) : undefined;
		return {
			...(isSessionActivityEntry(value) && safeIsoTimestamp(value.timestamp) ? { updatedAt: value.timestamp } : {}),
			...(lastTurnOutcome ? { lastTurnOutcome } : {}),
			...(botMessagePreview ? { botMessagePreview } : {}),
		};
	} catch {
		return {};
	}
}

async function readSessionTailMetadata(
	handle: FileHandle,
	size: number,
	includeBotPreview = false,
): Promise<SessionTailMetadata> {
	let position = size;
	let suffixBytes = 0;
	let suffixChunks: Buffer[] = [];
	let updatedAt: string | undefined;
	let lastTurnOutcome: "completed" | "failed" | undefined;
	let botMessagePreview: string | undefined;
	const inspect = (line: Buffer) => {
		const metadata = eventMetadata(line, includeBotPreview && !botMessagePreview);
		updatedAt ??= metadata.updatedAt;
		lastTurnOutcome ??= metadata.lastTurnOutcome;
		botMessagePreview ??= metadata.botMessagePreview;
	};
	while (position > 0) {
		const length = Math.min(position, LAST_EVENT_READ_BUFFER_BYTES);
		position -= length;
		const chunk = Buffer.allocUnsafe(length);
		const { bytesRead } = await handle.read(chunk, 0, length, position);
		if (bytesRead !== length) throw new Error("Session journal changed while reading its tail");
		let lineEnd = chunk.length;
		for (let index = chunk.length - 1; index >= 0; index -= 1) {
			if (chunk[index] !== 0x0a) continue;
			const segment = chunk.subarray(index + 1, lineEnd);
			if (segment.byteLength > 0 || suffixBytes > 0) {
				const line =
					suffixBytes > 0 ? Buffer.concat([segment, ...suffixChunks], segment.byteLength + suffixBytes) : segment;
				inspect(line);
				if (updatedAt && lastTurnOutcome && (!includeBotPreview || botMessagePreview)) {
					return { updatedAt, lastTurnOutcome, ...(botMessagePreview ? { botMessagePreview } : {}) };
				}
			}
			suffixBytes = 0;
			suffixChunks = [];
			lineEnd = index;
		}
		const prefix = chunk.subarray(0, lineEnd);
		if (position === 0) {
			const line =
				suffixBytes > 0 ? Buffer.concat([prefix, ...suffixChunks], prefix.byteLength + suffixBytes) : prefix;
			inspect(line);
			break;
		}
		if (prefix.byteLength > 0) {
			suffixChunks.unshift(prefix);
			suffixBytes += prefix.byteLength;
			if (suffixBytes > MAX_SESSION_RECORD_BYTES) break;
		}
		if (updatedAt && size - position >= MAX_SESSION_OUTCOME_TAIL_BYTES) break;
	}
	return {
		...(updatedAt ? { updatedAt } : {}),
		...(lastTurnOutcome ? { lastTurnOutcome } : {}),
		...(botMessagePreview ? { botMessagePreview } : {}),
	};
}

export function normalizedSessionName(value: string | undefined): string | undefined {
	const normalized = value
		?.replace(/[\r\n]+/g, " ")
		.trim()
		.slice(0, MAX_NAME_UTF16_UNITS);
	return normalized ? normalized : undefined;
}

export function corruptId(relativePath: string, discriminator = ""): string {
	return `corrupt-${createHash("sha256").update(relativePath).update(discriminator).digest("hex").slice(0, 32)}`;
}

function corruptSummary(
	sessionId: string,
	scanned: ScannedSession,
	known: {
		readonly cwd: string | null;
		readonly cwdOrigin: CwdOrigin;
		readonly createdAt?: string;
		readonly bot?: BotSessionBinding;
		readonly name?: string;
		readonly scheduled?: { readonly taskId: string; readonly runId: string };
	} = { cwd: null, cwdOrigin: "user-selected" },
): SessionSummary {
	return {
		sessionId,
		cwdOrigin: known.cwdOrigin,
		cwd: known.cwd,
		createdAt: known.createdAt ?? scanned.updatedAt,
		updatedAt: scanned.updatedAt,
		state: "corrupt",
		archived: scanned.archived,
		unread: false,
		recoveryNotice: "Session journal could not be opened safely.",
		useMemory: scanned.useMemory,
		contributeMemory: scanned.contributeMemory,
		...(known.bot ? { bot: known.bot } : {}),
		...(known.name ? { name: known.name } : {}),
		...(known.scheduled ? { scheduled: known.scheduled } : {}),
	};
}

const UNSUPPORTED_SESSION_NOTICE =
	"This session uses a newer format. Open it with a compatible version of Metis. The source data is unchanged.";

export function scannedSummary(sessionId: string, scanned: ScannedSession, duplicate: boolean): SessionSummary {
	const header = scanned.header;
	if (!header || duplicate) {
		return corruptSummary(
			sessionId,
			scanned,
			header
				? {
						cwd: summaryCwd(header.cwd),
						cwdOrigin: header.cwdOrigin,
						createdAt: header.timestamp,
						...(scanned.name ? { name: scanned.name } : {}),
						...(header.scheduled ? { scheduled: header.scheduled } : {}),
						...(header.bot ? { bot: header.bot } : {}),
					}
				: undefined,
		);
	}
	const unsupported = header.unsupportedVersion !== undefined;
	return {
		sessionId,
		cwdOrigin: header.cwdOrigin,
		cwd: summaryCwd(header.cwd),
		createdAt: header.timestamp,
		updatedAt: scanned.updatedAt,
		state: unsupported ? "unsupported" : "idle",
		archived: scanned.archived,
		unread: unsupported ? false : scanned.unread,
		useMemory: scanned.useMemory,
		contributeMemory: scanned.contributeMemory,
		...(unsupported ? { recoveryNotice: UNSUPPORTED_SESSION_NOTICE } : {}),
		...(header.lastTurnOutcome ? { lastTurnOutcome: header.lastTurnOutcome } : {}),
		...(scanned.name ? { name: scanned.name } : {}),
		...(header.scheduled ? { scheduled: header.scheduled } : {}),
		...(header.bot ? { bot: header.bot } : {}),
		...(header.botMessagePreview ? { botMessagePreview: header.botMessagePreview } : {}),
	};
}

export function canonicalProjectCwd(cwd: string): string {
	return canonicalizePathForCreation(resolve(cwd));
}

export function summaryCwd(cwd: string): string | null {
	return cwd ? canonicalProjectCwd(cwd) : null;
}

export async function readHeader(
	path: string,
	nameStart: number | false | undefined = undefined,
	cachedTail?: SessionTailMetadata,
	allowUnsupported = false,
): Promise<{
	id: string;
	timestamp: string;
	updatedAt: string;
	lastTurnOutcome?: "completed" | "failed";
	cwd: string;
	cwdOrigin: CwdOrigin;
	name?: string;
	nameScannedThrough: number;
	scheduled?: { taskId: string; runId: string };
	bot?: BotSessionBinding;
	botMessagePreview?: string;
	unsupportedVersion?: number;
}> {
	const before = await lstat(path);
	if (!before.isFile() || before.nlink !== 1) throw new Error("Session journal is not a single-link regular file");
	const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
	const nonBlock = typeof fsConstants.O_NONBLOCK === "number" ? fsConstants.O_NONBLOCK : 0;
	const handle = await open(path, fsConstants.O_RDONLY | noFollow | nonBlock);
	try {
		const opened = await handle.stat();
		if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino) {
			throw new Error("Session journal changed while opening");
		}
		const bytes = Buffer.allocUnsafe(MAX_HEADER_BYTES + 1);
		const { bytesRead } = await handle.read(bytes, 0, bytes.byteLength, 0);
		const newline = bytes.subarray(0, bytesRead).indexOf(0x0a);
		if (newline < 0 && bytesRead > MAX_HEADER_BYTES) throw new Error("Session header exceeds its size limit");
		const length = newline < 0 ? bytesRead : newline;
		if (length === 0) throw new Error("Session header is empty");
		const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length))) as Record<
			string,
			unknown
		>;
		if (value.type !== "session") throw new Error("Session header has the wrong type");
		if (value.version !== undefined) {
			if (!Number.isInteger(value.version) || (value.version as number) < 1) {
				throw new Error("Session header version is unsupported");
			}
			if ((value.version as number) > CURRENT_SESSION_VERSION && !allowUnsupported) {
				throw new UnsupportedSessionVersionError({
					filePath: path,
					found: value.version as number,
					supported: CURRENT_SESSION_VERSION,
				});
			}
		}
		if (typeof value.id !== "string") throw new Error("Session header id is invalid");
		assertValidSessionId(value.id);
		let scheduled: { taskId: string; runId: string } | undefined;
		if (value.scheduled !== undefined) {
			if (
				typeof value.scheduled !== "object" ||
				value.scheduled === null ||
				Array.isArray(value.scheduled) ||
				Object.keys(value.scheduled).some((key) => key !== "taskId" && key !== "runId")
			) {
				throw new Error("Session scheduled metadata is invalid");
			}
			const marker = value.scheduled as Record<string, unknown>;
			if (typeof marker.taskId !== "string" || typeof marker.runId !== "string") {
				throw new Error("Session scheduled metadata is invalid");
			}
			assertValidSessionId(marker.taskId);
			assertValidSessionId(marker.runId);
			scheduled = { taskId: marker.taskId, runId: marker.runId };
		}

		if (!safeIsoTimestamp(value.timestamp)) throw new Error("Session header timestamp is invalid");
		if (typeof value.cwd !== "string" || Buffer.byteLength(value.cwd, "utf8") > 32 * 1024) {
			throw new Error("Session header cwd is invalid");
		}
		let bot: BotSessionBinding | undefined;
		const unsupported = typeof value.version === "number" && value.version > CURRENT_SESSION_VERSION;
		try {
			bot = readBotSessionBinding(value, path);
		} catch (cause) {
			// Future formats may introduce new Bot kinds. Their journals still belong in the unsupported state.
			if (!unsupported) throw cause;
		}
		if (unsupported) {
			const current = await lstat(path);
			if (!current.isFile() || current.nlink !== 1 || current.dev !== opened.dev || current.ino !== opened.ino) {
				throw new Error("Session journal identity changed while reading its header");
			}
			return {
				id: value.id,
				timestamp: value.timestamp,
				updatedAt: value.timestamp,
				cwd: value.cwd,
				cwdOrigin: value.cwdOrigin === "managed" ? "managed" : "user-selected",
				nameScannedThrough: 0,
				unsupportedVersion: value.version as number,
				...(bot ? { bot } : {}),
				...(scheduled ? { scheduled } : {}),
			};
		}
		let name: string | undefined;
		const scanStart = nameStart === false ? undefined : Math.max(newline + 1, nameStart ?? newline + 1);
		let nameScannedThrough = nameStart === false ? opened.size : (scanStart ?? newline + 1);
		if (scanStart !== undefined && newline >= 0 && scanStart < opened.size) {
			const buffer = Buffer.allocUnsafe(64 * 1024);
			let position = scanStart;
			let chunks: Buffer[] = [];
			let chunkBytes = 0;
			let oversized = false;
			const finishLine = () => {
				if (!oversized && chunkBytes > 0) {
					const line = Buffer.concat(chunks, chunkBytes);
					if (line.includes("session_info")) {
						try {
							const record = JSON.parse(line.toString("utf8")) as Record<string, unknown>;
							if (record.type === "session_info" && typeof record.name === "string") {
								name = normalizedSessionName(record.name);
							}
						} catch {
							// Transcript corruption remains an open-time concern; catalog identity is header-only.
						}
					}
				}
				chunks = [];
				chunkBytes = 0;
				oversized = false;
			};
			while (position < opened.size) {
				const { bytesRead: chunkLength } = await handle.read(
					buffer,
					0,
					Math.min(buffer.byteLength, opened.size - position),
					position,
				);
				if (chunkLength === 0) break;
				const chunk = buffer.subarray(0, chunkLength);
				let segmentStart = 0;
				let lineEnd = chunk.indexOf(0x0a);
				while (lineEnd >= 0) {
					const segment = chunk.subarray(segmentStart, lineEnd);
					if (!oversized && chunkBytes + segment.byteLength <= MAX_SESSION_INFO_BYTES) {
						chunks.push(Buffer.from(segment));
						chunkBytes += segment.byteLength;
					} else {
						chunks = [];
						chunkBytes = 0;
						oversized = true;
					}
					finishLine();
					nameScannedThrough = position + lineEnd + 1;
					segmentStart = lineEnd + 1;
					lineEnd = chunk.indexOf(0x0a, segmentStart);
				}
				const remainder = chunk.subarray(segmentStart);
				if (!oversized && chunkBytes + remainder.byteLength <= MAX_SESSION_INFO_BYTES) {
					chunks.push(Buffer.from(remainder));
					chunkBytes += remainder.byteLength;
				} else if (remainder.byteLength > 0) {
					chunks = [];
					chunkBytes = 0;
					oversized = true;
				}
				position += chunkLength;
			}
		}
		const tail = cachedTail ?? (await readSessionTailMetadata(handle, opened.size, bot?.kind === "main"));
		const updatedAt = tail.updatedAt ?? value.timestamp;
		const current = await lstat(path);
		if (!current.isFile() || current.nlink !== 1 || current.dev !== opened.dev || current.ino !== opened.ino) {
			throw new Error("Session journal identity changed while reading its header");
		}
		return {
			id: value.id,
			timestamp: value.timestamp,
			updatedAt,
			...(tail.lastTurnOutcome ? { lastTurnOutcome: tail.lastTurnOutcome } : {}),
			cwd: value.cwd,
			cwdOrigin:
				value.cwdOrigin === "managed" || value.cwdOrigin === "user-selected" ? value.cwdOrigin : "user-selected",
			...(name ? { name } : {}),
			nameScannedThrough,
			...(scheduled ? { scheduled } : {}),
			...(bot ? { bot } : {}),
			...(tail.botMessagePreview ? { botMessagePreview: tail.botMessagePreview } : {}),
		};
	} finally {
		await handle.close();
	}
}

export async function collectJsonlFiles(root: string, skipArchive: boolean): Promise<string[]> {
	let canonicalRoot: string;
	try {
		if (!(await lstat(root)).isDirectory()) return [];
		canonicalRoot = await realpath(root);
	} catch (error) {
		if (errorCode(error) === "ENOENT") return [];
		throw error;
	}
	const result: string[] = [];
	const pending = [root];
	while (pending.length > 0) {
		const directory = pending.pop()!;
		let iterator: Dir;
		try {
			if (!(await lstat(directory)).isDirectory()) continue;
			if (!isInside(canonicalRoot, await realpath(directory))) {
				throw new AppServerError("OPERATION_FAILED");
			}
			iterator = await opendir(directory);
		} catch (error) {
			if (errorCode(error) === "ENOENT") continue;
			throw error;
		}
		for await (const entry of iterator) {
			if (skipArchive && directory === root && entry.name === ".archive") continue;
			if (entry.isDirectory() && (entry.name === "subagents" || entry.name === "agents")) continue;
			const path = join(directory, entry.name);
			if (entry.isDirectory()) pending.push(path);
			else if (entry.isFile() && entry.name.endsWith(".jsonl")) result.push(path);
			if (result.length > MAX_CATALOG_FILES) throw new AppServerError("OVERLOADED");
		}
	}
	return result;
}

interface CatalogScanRoots {
	readonly sessionsRoot: string;
	readonly archiveRoot: string;
}

async function scanOne(
	path: string,
	archived: boolean,
	roots: CatalogScanRoots,
	sessionNames: Map<string, CachedSessionName>,
): Promise<ScannedSession> {
	const root = archived ? roots.archiveRoot : roots.sessionsRoot;
	const relativePath = relative(root, path);
	const key = `${archived ? "archive" : "active"}:${relativePath}`;
	try {
		const stats = await lstat(path);
		const fingerprint = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}`;
		const cachedName = sessionNames.get(path);
		const sameIdentity = cachedName?.dev === stats.dev && cachedName.ino === stats.ino;
		const canContinueNameScan = sameIdentity && stats.size > cachedName.scannedBytes;
		// The sidecar is tiny; read it every scan so flag-only updates (which do
		// not dirty the journal fingerprint) still reach the summary.
		const displayMetadata = readSessionDisplayMetadata(path);
		let persistedName = cachedName ? undefined : displayMetadata;
		const nameStart =
			cachedName?.fingerprint === fingerprint
				? false
				: canContinueNameScan
					? cachedName.scannedBytes
					: persistedName
						? false
						: undefined;
		const unchanged = cachedName?.fingerprint === fingerprint;
		const cachedTail = unchanged
			? {
					updatedAt: cachedName.updatedAt,
					...(cachedName.lastTurnOutcome ? { lastTurnOutcome: cachedName.lastTurnOutcome } : {}),
					...(cachedName.botMessagePreview ? { botMessagePreview: cachedName.botMessagePreview } : {}),
				}
			: undefined;
		let metadata = await readHeader(path, nameStart, cachedTail, true);
		if (persistedName && persistedName.sessionId !== metadata.id) {
			persistedName = undefined;
			metadata = await readHeader(path, undefined, cachedTail, true);
		}
		if (metadata.unsupportedVersion !== undefined) {
			sessionNames.delete(path);
			return {
				key,
				path,
				relativePath,
				archived,
				unread: false,
				useMemory: displayMetadata?.useMemory !== false,
				contributeMemory: displayMetadata?.contributeMemory !== false,
				header: metadata,
				updatedAt: metadata.timestamp,
				storageUpdatedAt: new Date(stats.mtimeMs).toISOString(),
				...(displayMetadata?.sessionId === metadata.id && displayMetadata.name
					? { name: normalizedSessionName(displayMetadata.name) }
					: {}),
			};
		}
		const { name: scannedName, nameScannedThrough, updatedAt, ...header } = metadata;
		const name =
			cachedName?.fingerprint === fingerprint || canContinueNameScan
				? (scannedName ?? cachedName.name)
				: (persistedName?.name ?? scannedName);
		const after = await lstat(path);
		if (!after.isFile() || after.nlink !== 1 || after.dev !== stats.dev || after.ino !== stats.ino) {
			throw new Error("Session journal identity changed while reading its metadata");
		}
		if (cachedName?.fingerprint !== fingerprint) {
			sessionNames.set(path, {
				fingerprint,
				dev: stats.dev,
				ino: stats.ino,
				scannedBytes: nameScannedThrough,
				updatedAt,
				...(header.lastTurnOutcome ? { lastTurnOutcome: header.lastTurnOutcome } : {}),
				...(header.botMessagePreview ? { botMessagePreview: header.botMessagePreview } : {}),
				...(name ? { name } : {}),
			});
		}
		if (nameStart === undefined) {
			migrateSessionDisplayMetadata(path, {
				sessionId: header.id,
				...(name ? { name } : {}),
				dev: stats.dev,
				ino: stats.ino,
				size: stats.size,
				mtimeMs: stats.mtimeMs,
				ctimeMs: stats.ctimeMs,
			});
		}
		return {
			key,
			path,
			relativePath,
			archived,
			unread: readSessionUnreadState(path, header.id),
			useMemory: displayMetadata?.useMemory !== false,
			contributeMemory: displayMetadata?.contributeMemory !== false,
			header,
			...(name ? { name } : {}),
			updatedAt,
			storageUpdatedAt: new Date(after.mtimeMs).toISOString(),
		};
	} catch {
		sessionNames.delete(path);
		let storageUpdatedAt = new Date(0).toISOString();
		try {
			storageUpdatedAt = new Date((await lstat(path)).mtimeMs).toISOString();
		} catch {
			// Keep the deterministic epoch fallback for a disappearing file.
		}
		return {
			key,
			path,
			relativePath,
			archived,
			unread: false,
			useMemory: true,
			contributeMemory: true,
			updatedAt: storageUpdatedAt,
			storageUpdatedAt,
		};
	}
}

export async function scanCatalogCandidates(
	candidates: readonly {
		readonly path: string;
		readonly archived: boolean;
	}[],
	roots: CatalogScanRoots,
	sessionNames: Map<string, CachedSessionName>,
): Promise<ScannedSession[]> {
	const scanned = new Array<ScannedSession>(candidates.length);
	let nextCandidate = 0;
	await Promise.all(
		Array.from({ length: Math.min(MAX_CONCURRENT_CATALOG_SCANS, candidates.length) }, async () => {
			while (nextCandidate < candidates.length) {
				const index = nextCandidate++;
				const candidate = candidates[index]!;
				scanned[index] = await scanOne(candidate.path, candidate.archived, roots, sessionNames);
			}
		}),
	);
	return scanned;
}
