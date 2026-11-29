import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { ClientParams, ClientResult, SessionSummary } from "@metis/app-protocol";
import {
	encodePathForStorage,
	getDefaultSessionDir,
	getOwnedManagedWorkspace,
	moveSessionFileWithLease,
	readSessionDisplayMetadata,
	removeOwnedManagedWorkspace,
	resolveNewSessionWorkspace,
	type ScheduleRun,
	SessionManager,
	UnsupportedSessionVersionError,
} from "@metis/coding-agent/host";
import {
	completeSessionMutation,
	type DurableSessionMutation,
	type PreparedSessionMutation,
	prepareSessionMutation,
} from "./durable-mutation.ts";
import type { CachedSessionName } from "./session-catalog-scan.ts";
import {
	canonicalProjectCwd,
	collectJsonlFiles,
	corruptId,
	errorCode,
	isInside,
	MAX_CATALOG_FILES,
	normalizedSessionName,
	readHeader,
	scanCatalogCandidates,
	scannedSummary,
	summaryCwd,
} from "./session-catalog-scan.ts";
import { AppServerError, type SessionRef } from "./session-runtime-host.ts";

export { isSessionActivityEntry } from "./session-catalog-scan.ts";

const DEFAULT_LIST_LIMIT = 50;

export interface SessionCatalogOptions {
	readonly agentDir: string;
	readonly sessionsRoot?: string;
}

type SessionCreateInput = ClientParams<"session/create"> & {
	readonly bot?: NonNullable<SessionSummary["bot"]>;
};

export interface ProjectSnapshot {
	readonly cwd: string;
	readonly refs: readonly SessionRef[];
	readonly revision: string;
}

function isSameProjectCwd(cwd: string, canonicalCwd: string, cache: Map<string, string>): boolean {
	let candidate = cache.get(cwd);
	if (candidate === undefined) {
		candidate = canonicalProjectCwd(cwd);
		cache.set(cwd, candidate);
	}
	return candidate === canonicalCwd;
}

function projectKey(cwd: string): string {
	return cwd;
}

function storageRoot(relativePath: string): string {
	const index = relativePath.indexOf(sep);
	return index < 0 ? relativePath : relativePath.slice(0, index);
}

function isInStorage(relativePath: string, storageKey: string): boolean {
	return relativePath.startsWith(`${storageKey}${sep}`);
}

async function isAbsent(path: string): Promise<boolean> {
	try {
		await lstat(path);
		return false;
	} catch (error) {
		if (errorCode(error) === "ENOENT") return true;
		throw error;
	}
}

/** Bounded catalog reconstructed from session identity plus persisted display metadata. */
export class SessionCatalog {
	readonly agentDir: string;
	readonly sessionsRoot: string;
	readonly archiveRoot: string;
	private sessions = new Map<string, SessionRef>();
	private claimedSessionIds = new Set<string>();
	private readonly blockedProjectKeys = new Set<string>();
	private readonly activeSessionMutations = new Set<string>();
	private readonly sessionNames = new Map<string, CachedSessionName>();
	private mutationTail: Promise<void> = Promise.resolve();

	constructor(options: SessionCatalogOptions) {
		this.agentDir = resolve(options.agentDir);
		this.sessionsRoot = resolve(options.sessionsRoot ?? join(this.agentDir, "sessions"));
		this.archiveRoot = join(this.sessionsRoot, ".archive");
	}

	async refresh(): Promise<void> {
		const [activeFiles, archivedFiles] = await Promise.all([
			collectJsonlFiles(this.sessionsRoot, true),
			collectJsonlFiles(this.archiveRoot, false),
		]);
		const candidates = [
			...activeFiles.map((path) => ({ path, archived: false })),
			...archivedFiles.map((path) => ({ path, archived: true })),
		];
		const candidatePaths = new Set(candidates.map((candidate) => candidate.path));
		for (const path of this.sessionNames.keys()) {
			if (!candidatePaths.has(path)) this.sessionNames.delete(path);
		}
		const scanned = await scanCatalogCandidates(candidates, this, this.sessionNames);
		const ordinary = scanned;
		const idCounts = new Map<string, number>();
		for (const item of ordinary) {
			if (item.header) idCounts.set(item.header.id, (idCounts.get(item.header.id) ?? 0) + 1);
		}
		this.claimedSessionIds = new Set(idCounts.keys());

		const next = new Map<string, SessionRef>();
		for (const item of ordinary) {
			const duplicate = item.header !== undefined && idCounts.get(item.header.id)! > 1;
			let sessionId = item.header && !duplicate ? item.header.id : corruptId(item.relativePath);
			if (next.has(sessionId)) sessionId = corruptId(item.relativePath, item.key);
			const summary = scannedSummary(sessionId, item, duplicate);
			next.set(sessionId, {
				path: item.path,
				relativePath: item.relativePath,
				storageUpdatedAt: item.storageUpdatedAt,
				summary,
				...(item.header?.scheduled ? { scheduled: item.header.scheduled } : {}),
				...(item.header?.unsupportedVersion !== undefined
					? { unsupportedVersion: item.header.unsupportedVersion }
					: {}),
			});
		}
		this.sessions = next;
	}

	async refreshProjectStorage(cwd: string): Promise<string> {
		const canonicalCwd = canonicalProjectCwd(cwd);
		const storageKeys = new Set([encodePathForStorage(canonicalCwd)]);
		const canonicalCwds = new Map<string, string>();
		for (const ref of this.sessions.values()) {
			if (
				ref.summary.cwd &&
				ref.summary.cwdOrigin === "user-selected" &&
				isSameProjectCwd(ref.summary.cwd, canonicalCwd, canonicalCwds)
			) {
				storageKeys.add(storageRoot(ref.relativePath));
			}
		}
		const files = await Promise.all(
			[...storageKeys].flatMap((storageKey) => [
				collectJsonlFiles(join(this.sessionsRoot, storageKey), false).then((paths) =>
					paths.map((path) => ({ path, archived: false })),
				),
				collectJsonlFiles(join(this.archiveRoot, storageKey), false).then((paths) =>
					paths.map((path) => ({ path, archived: true })),
				),
			]),
		);
		const candidates = files.flat();
		if (candidates.length > MAX_CATALOG_FILES) throw new AppServerError("OVERLOADED");
		const scanned = await scanCatalogCandidates([...candidates], this, this.sessionNames);
		await this.mutate(async () => {
			const storageKeyList = [...storageKeys];
			const next = new Map(
				[...this.sessions].filter(([, ref]) => !storageKeyList.some((key) => isInStorage(ref.relativePath, key))),
			);
			const idCounts = new Map<string, number>();
			for (const item of scanned) {
				if (item.header) idCounts.set(item.header.id, (idCounts.get(item.header.id) ?? 0) + 1);
			}
			for (const item of scanned) {
				const duplicate =
					item.header !== undefined && (idCounts.get(item.header.id)! > 1 || next.has(item.header.id));
				let sessionId = item.header && !duplicate ? item.header.id : corruptId(item.relativePath);
				if (next.has(sessionId)) sessionId = corruptId(item.relativePath, item.key);
				const summary = scannedSummary(sessionId, item, duplicate);
				next.set(sessionId, {
					path: item.path,
					relativePath: item.relativePath,
					storageUpdatedAt: item.storageUpdatedAt,
					summary,
					...(item.header?.scheduled ? { scheduled: item.header.scheduled } : {}),
					...(item.header?.unsupportedVersion !== undefined
						? { unsupportedVersion: item.header.unsupportedVersion }
						: {}),
				});
				if (item.header) this.claimedSessionIds.add(item.header.id);
			}
			this.sessions = next;
		});
		return canonicalCwd;
	}

	async registerScheduledRun(
		run: ScheduleRun,
	): Promise<{ readonly session: SessionSummary; readonly changed: boolean } | undefined> {
		if (!run.sessionId || !run.sessionFile) return;
		const sessionId = run.sessionId;
		const sessionFile = run.sessionFile;
		return await this.mutate(async () => {
			try {
				const expectedRoot = await realpath(getDefaultSessionDir(run.snapshot.target.cwd, this.agentDir));
				const expectedCwdOrigin = run.snapshot.target.workspace === "task" ? "managed" : "user-selected";
				const path = resolve(sessionFile);
				const canonicalPath = await realpath(path);
				if (!isInside(expectedRoot, canonicalPath)) throw new Error("Session is outside its task directory");
				const header = await readHeader(path, false);
				if (
					header.id !== sessionId ||
					header.scheduled?.taskId !== run.taskId ||
					header.scheduled.runId !== run.id ||
					header.cwdOrigin !== expectedCwdOrigin ||
					header.cwd !== run.snapshot.target.cwd
				) {
					throw new Error("Session identity does not match its run");
				}
				const existing = this.sessions.get(sessionId);
				if (existing && existing.path !== path) throw new Error("Session id is already claimed");
				const storageUpdatedAt = new Date((await lstat(path)).mtimeMs).toISOString();
				const metadata = readSessionDisplayMetadata(path);
				const summary: SessionSummary = {
					sessionId,
					cwdOrigin: header.cwdOrigin,
					cwd: summaryCwd(header.cwd),
					createdAt: header.timestamp,
					updatedAt: header.updatedAt,
					state: "idle",
					...(header.lastTurnOutcome ? { lastTurnOutcome: header.lastTurnOutcome } : {}),
					archived: false,
					unread: run.unread,
					useMemory: metadata?.useMemory !== false,
					contributeMemory: metadata?.contributeMemory !== false,
					scheduled: header.scheduled,
				};
				const changed = JSON.stringify(existing?.summary) !== JSON.stringify(summary);
				this.sessions.set(sessionId, {
					path,
					relativePath: relative(this.agentDir, path),
					storageUpdatedAt,
					scheduled: header.scheduled,
					summary,
				});
				this.claimedSessionIds.add(sessionId);
				return { session: summary, changed };
			} catch (error) {
				if (error instanceof UnsupportedSessionVersionError) {
					throw new AppServerError("SESSION_VERSION_UNSUPPORTED");
				}
				throw new AppServerError("SESSION_CORRUPT");
			}
		});
	}

	async removeScheduledTask(taskId: string): Promise<string[]> {
		return await this.mutate(async () => {
			const removed: string[] = [];
			for (const [sessionId, ref] of this.sessions) {
				if (ref.scheduled?.taskId !== taskId) continue;
				this.sessions.delete(sessionId);
				this.claimedSessionIds.delete(sessionId);
				removed.push(sessionId);
			}
			return removed;
		});
	}

	scheduledSessionIds(taskId: string): string[] {
		return [...this.sessions.entries()]
			.filter(([, ref]) => ref.scheduled?.taskId === taskId)
			.map(([sessionId]) => sessionId);
	}

	projectSnapshot(cwd: string): ProjectSnapshot {
		return this.snapshotProject(canonicalProjectCwd(cwd));
	}

	private async existingProjectStorageCwd(canonicalCwd: string): Promise<string | undefined> {
		const refs = [...this.sessions.values()].filter(
			(ref) =>
				!ref.scheduled &&
				!ref.summary.bot &&
				ref.summary.state !== "corrupt" &&
				ref.summary.state !== "unsupported" &&
				ref.summary.cwdOrigin === "user-selected" &&
				ref.summary.cwd !== null &&
				canonicalProjectCwd(ref.summary.cwd) === canonicalCwd,
		);
		if (refs.length === 0) return undefined;
		const roots = new Set(refs.map((ref) => storageRoot(ref.relativePath)));
		if (roots.size !== 1) throw new AppServerError("SESSION_CORRUPT");
		try {
			const header = await readHeader(refs[0]!.path, false);
			if (
				header.cwdOrigin !== "user-selected" ||
				canonicalProjectCwd(header.cwd) !== canonicalCwd ||
				encodePathForStorage(header.cwd) !== roots.values().next().value
			) {
				throw new Error("Project storage identity does not match its journal");
			}
			return header.cwd;
		} catch {
			throw new AppServerError("SESSION_CORRUPT");
		}
	}

	async withProjectBlocked<T>(
		input: {
			readonly cwd: string;
			readonly expectedRevision: string;
		},
		operation: (snapshot: ProjectSnapshot) => Promise<T>,
	): Promise<T> {
		const canonicalCwd = canonicalProjectCwd(input.cwd);
		const key = projectKey(canonicalCwd);
		const snapshot = await this.mutate(async () => {
			if (this.blockedProjectKeys.has(key)) throw new AppServerError("BUSY");
			const value = this.snapshotProject(canonicalCwd);
			if (value.revision !== input.expectedRevision) throw new AppServerError("BUSY");
			if (value.refs.some((ref) => this.activeSessionMutations.has(ref.summary.sessionId))) {
				throw new AppServerError("BUSY");
			}
			this.blockedProjectKeys.add(key);
			return value;
		});
		let result: T;
		try {
			result = await operation(snapshot);
		} catch (error) {
			try {
				await this.refreshProjectStorage(canonicalCwd);
			} finally {
				await this.mutate(() => {
					this.blockedProjectKeys.delete(key);
				});
			}
			throw error;
		}

		try {
			await this.mutate(() => {
				for (const ref of snapshot.refs) {
					const sessionId = ref.summary.sessionId;
					const current = this.sessions.get(sessionId);
					if (
						current?.path === ref.path &&
						current.relativePath === ref.relativePath &&
						current.storageUpdatedAt === ref.storageUpdatedAt &&
						current.summary.archived === ref.summary.archived
					) {
						this.sessions.delete(sessionId);
						this.claimedSessionIds.delete(sessionId);
					}
				}
				this.blockedProjectKeys.delete(key);
			});
			return result;
		} catch (error) {
			const deleted = (await Promise.all(snapshot.refs.map((ref) => isAbsent(ref.path)))).every(Boolean);
			let refreshError: unknown;
			try {
				await this.refreshProjectStorage(canonicalCwd);
			} catch (reconcileError) {
				refreshError = reconcileError;
			} finally {
				await this.mutate(() => {
					this.blockedProjectKeys.delete(key);
				});
			}
			if (deleted) return result;
			throw refreshError ?? error;
		}
	}

	async withSessionProjectMutable<T>(sessionId: string, operation: (ref: SessionRef) => Promise<T>): Promise<T> {
		const ref = await this.mutate(() => {
			const current = this.get(sessionId);
			if (current.summary.state === "unsupported")
				throw new AppServerError("SESSION_VERSION_UNSUPPORTED", { sessionId });
			if (
				!current.scheduled &&
				!current.summary.bot &&
				current.summary.cwdOrigin === "user-selected" &&
				current.summary.cwd
			) {
				const key = projectKey(canonicalProjectCwd(current.summary.cwd));
				if (this.blockedProjectKeys.has(key)) throw new AppServerError("BUSY", { sessionId });
			}
			if (this.activeSessionMutations.has(sessionId)) throw new AppServerError("BUSY", { sessionId });
			this.activeSessionMutations.add(sessionId);
			return current;
		});
		try {
			return await operation(ref);
		} finally {
			await this.mutate(() => {
				this.activeSessionMutations.delete(sessionId);
			});
		}
	}

	private snapshotProject(canonicalCwd: string): ProjectSnapshot {
		const key = projectKey(canonicalCwd);
		if (this.blockedProjectKeys.has(key)) throw new AppServerError("BUSY");
		const canonicalCwds = new Map<string, string>();
		for (const ref of this.sessions.values()) {
			if (
				ref.summary.state === "unsupported" &&
				!ref.scheduled &&
				!ref.summary.bot &&
				ref.summary.cwdOrigin === "user-selected" &&
				ref.summary.cwd &&
				isSameProjectCwd(ref.summary.cwd, canonicalCwd, canonicalCwds)
			) {
				throw new AppServerError("SESSION_VERSION_UNSUPPORTED");
			}
		}
		const refs = [...this.sessions.values()].filter(
			(ref) =>
				!ref.scheduled &&
				!ref.summary.bot &&
				ref.summary.state !== "corrupt" &&
				ref.summary.state !== "unsupported" &&
				ref.summary.cwdOrigin === "user-selected" &&
				ref.summary.cwd !== null &&
				isSameProjectCwd(ref.summary.cwd, canonicalCwd, canonicalCwds),
		);
		const storageKeys = new Set([encodePathForStorage(canonicalCwd)]);
		for (const ref of this.sessions.values()) {
			if (
				ref.summary.state !== "corrupt" &&
				ref.summary.cwdOrigin === "user-selected" &&
				ref.summary.cwd &&
				isSameProjectCwd(ref.summary.cwd, canonicalCwd, canonicalCwds)
			) {
				storageKeys.add(storageRoot(ref.relativePath));
			}
		}
		const storageKeyList = [...storageKeys];
		for (const ref of this.sessions.values()) {
			if (
				ref.summary.state === "corrupt" &&
				storageKeyList.some((storageKey) => isInStorage(ref.relativePath, storageKey))
			) {
				throw new AppServerError("SESSION_CORRUPT");
			}
		}
		for (const ref of refs) {
			if (dirname(ref.relativePath) !== storageRoot(ref.relativePath)) {
				throw new AppServerError("SESSION_CORRUPT", {
					sessionId: ref.summary.sessionId,
				});
			}
		}
		refs.sort((left, right) => left.summary.sessionId.localeCompare(right.summary.sessionId));
		const hash = createHash("sha256").update(canonicalCwd).update("\0");
		for (const ref of refs) {
			hash
				.update(ref.summary.sessionId)
				.update("\0")
				.update(ref.summary.archived ? "1" : "0")
				.update("\0")
				.update(ref.relativePath)
				.update("\0")
				.update(ref.storageUpdatedAt ?? ref.summary.updatedAt)
				.update("\0");
		}
		return { cwd: canonicalCwd, refs, revision: hash.digest("hex") };
	}

	private mutate<T>(operation: () => T | Promise<T>): Promise<T> {
		const result = this.mutationTail.then(operation);
		this.mutationTail = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	/** Every persisted session journal path the catalog knows, active and archived. */
	getMemorySessionPaths(): readonly string[] {
		return [...new Set([...this.sessions.values()].map((ref) => ref.path))];
	}

	find(sessionId: string): SessionRef | undefined {
		return this.sessions.get(sessionId);
	}

	allRefs(): readonly SessionRef[] {
		return [...this.sessions.values()];
	}

	get(sessionId: string): SessionRef {
		const ref = this.find(sessionId);
		if (!ref) throw new AppServerError("NOT_FOUND", { sessionId });
		return ref;
	}

	list(input: ClientParams<"session/list">): ClientResult<"session/list"> {
		const sessions = [...this.sessions.values()]
			.map((ref) => ref.summary)
			.filter((summary) => summary.bot?.kind !== "group" && (input.includeArchived === true || !summary.archived))
			.sort(
				(left, right) =>
					right.updatedAt.localeCompare(left.updatedAt) || left.sessionId.localeCompare(right.sessionId),
			);
		let offset = 0;
		if (input.afterSessionId) {
			const index = sessions.findIndex((summary) => summary.sessionId === input.afterSessionId);
			if (index < 0)
				throw new AppServerError("NOT_FOUND", {
					sessionId: input.afterSessionId,
				});
			offset = index + 1;
		}
		const limit = input.limit ?? DEFAULT_LIST_LIMIT;
		const page = sessions.slice(offset, offset + limit);
		return {
			sessions: page,
			nextAfterSessionId: offset + page.length < sessions.length ? page.at(-1)!.sessionId : null,
		};
	}

	create(input: SessionCreateInput): Promise<SessionSummary> {
		return this.mutate(async () => {
			const projectCwd = input.cwd === undefined ? null : canonicalProjectCwd(input.cwd);
			if (projectCwd && this.blockedProjectKeys.has(projectKey(projectCwd))) {
				throw new AppServerError("BUSY", { requestId: input.requestId });
			}
			const requestedName = normalizedSessionName(input.name);
			const requestedPermissionPreset = input.permissionPreset ?? "auto";
			const requestedUseMemory = input.useMemory !== false;
			const requestedContributeMemory = input.contributeMemory !== false;
			const mutation: DurableSessionMutation = {
				method: "session/create",
				kind: "session_create",
				requestId: input.requestId,
				params: {
					...(input.cwd === undefined ? {} : { cwd: input.cwd }),
					...(input.name === undefined ? {} : { name: input.name }),
					...(input.permissionPreset === undefined ? {} : { permissionPreset: input.permissionPreset }),
					...(input.useMemory === undefined ? {} : { useMemory: input.useMemory }),
					...(input.contributeMemory === undefined ? {} : { contributeMemory: input.contributeMemory }),
					...(input.bot === undefined ? {} : { bot: input.bot }),
				},
			};
			const existing = this.sessions.get(input.requestId);
			if (existing?.scheduled) {
				throw new AppServerError("REQUEST_ID_REUSED", {
					requestId: input.requestId,
				});
			}
			if (existing) {
				if (existing.summary.state === "unsupported") {
					throw new AppServerError("SESSION_VERSION_UNSUPPORTED", { requestId: input.requestId });
				}
				if (existing.summary.state === "corrupt") {
					throw new AppServerError("SESSION_CORRUPT", { requestId: input.requestId });
				}
				const existingBot = existing.summary.bot;
				if (
					existingBot?.botId !== input.bot?.botId ||
					existingBot?.kind !== input.bot?.kind ||
					existingBot?.sourceSessionId !== input.bot?.sourceSessionId
				) {
					throw new AppServerError("REQUEST_ID_REUSED", { requestId: input.requestId });
				}
				const manager = SessionManager.open(existing.path);
				try {
					const prepared = prepareSessionMutation(manager, mutation);
					if (prepared.state === "completed") return prepared.result as SessionSummary;
					const name = normalizedSessionName(manager.getSessionName());
					const requestedCwd = input.cwd === undefined ? undefined : await realpath(resolve(input.cwd));
					const workspaceMatches = requestedCwd
						? manager.getCwd() === requestedCwd && manager.getCwdOrigin() === "user-selected"
						: getOwnedManagedWorkspace({
								id: input.requestId,
								cwd: manager.getCwd(),
								cwdOrigin: manager.getCwdOrigin(),
								agentDir: this.agentDir,
							}) !== undefined;
					if (
						!workspaceMatches ||
						name !== requestedName ||
						manager.getPermissionPreset() !== requestedPermissionPreset ||
						manager.getUseMemory() !== requestedUseMemory ||
						manager.getContributeMemory() !== requestedContributeMemory
					) {
						throw new AppServerError("REQUEST_ID_REUSED", {
							requestId: input.requestId,
						});
					}
					const summary = {
						...existing.summary,
						...(name === undefined ? {} : { name }),
					};
					return completeSessionMutation(manager, mutation, summary) as SessionSummary;
				} finally {
					manager.close();
				}
			}
			if (this.claimedSessionIds.has(input.requestId)) {
				throw new AppServerError("REQUEST_ID_REUSED", {
					requestId: input.requestId,
				});
			}

			const existingStorageCwd = projectCwd ? await this.existingProjectStorageCwd(projectCwd) : undefined;
			const workspace = existingStorageCwd
				? { cwd: existingStorageCwd, cwdOrigin: "user-selected" as const }
				: resolveNewSessionWorkspace({
						id: input.requestId,
						requestedCwd: input.cwd,
						hostCwd: process.cwd(),
						agentDir: this.agentDir,
					});
			let manager: SessionManager | undefined;
			try {
				try {
					manager = SessionManager.create(workspace.cwd, getDefaultSessionDir(workspace.cwd, this.agentDir), {
						id: input.requestId,
						cwdOrigin: workspace.cwdOrigin,
						...(input.permissionPreset === undefined ? {} : { permissionPreset: input.permissionPreset }),
						...(input.useMemory === undefined ? {} : { useMemory: input.useMemory }),
						...(input.contributeMemory === undefined ? {} : { contributeMemory: input.contributeMemory }),
						...(input.bot === undefined ? {} : { bot: input.bot }),
					});
				} catch (error) {
					if (workspace.cwdOrigin === "managed") {
						removeOwnedManagedWorkspace({
							id: input.requestId,
							cwd: workspace.cwd,
							cwdOrigin: workspace.cwdOrigin,
							agentDir: this.agentDir,
						});
					}
					throw error;
				}
				if (requestedName !== undefined) manager.appendSessionInfo(requestedName);
				prepareSessionMutation(manager, mutation);
			} finally {
				manager?.close();
			}
			await this.refresh();
			const summary =
				requestedName === undefined
					? this.get(input.requestId).summary
					: this.updateSummary(input.requestId, { name: requestedName });
			const completed = SessionManager.open(this.get(input.requestId).path);
			try {
				return completeSessionMutation(completed, mutation, summary) as SessionSummary;
			} finally {
				completed.close();
				await this.refresh();
			}
		});
	}

	prepareDurableMutation(sessionId: string, input: DurableSessionMutation): PreparedSessionMutation {
		const manager = SessionManager.open(this.get(sessionId).path);
		try {
			return prepareSessionMutation(manager, input);
		} finally {
			manager.close();
		}
	}

	completeDurableMutation(sessionId: string, input: DurableSessionMutation, result: unknown): unknown {
		const manager = SessionManager.open(this.get(sessionId).path);
		try {
			return completeSessionMutation(manager, input, result);
		} finally {
			manager.close();
		}
	}

	updateSummary(sessionId: string, update: Partial<SessionSummary>): SessionSummary {
		const ref = this.get(sessionId);
		const { cwd, name, ...merged } = { ...ref.summary, ...update };
		const normalizedName = normalizedSessionName(name);
		const summary: SessionSummary = {
			...merged,
			cwd: cwd && merged.cwdOrigin === "user-selected" ? summaryCwd(cwd) : cwd,
			...(normalizedName === undefined ? {} : { name: normalizedName }),
			sessionId,
			archived: ref.summary.archived,
		};
		this.sessions.set(sessionId, { ...ref, summary });
		return summary;
	}

	renameClosedSession(sessionId: string, value: string): Promise<SessionSummary> {
		return this.mutate(() => {
			const ref = this.get(sessionId);
			if (ref.summary.state === "unsupported") {
				throw new AppServerError("SESSION_VERSION_UNSUPPORTED", { sessionId });
			}
			if (ref.summary.state === "corrupt") throw new AppServerError("SESSION_CORRUPT", { sessionId });
			if (ref.scheduled) throw new AppServerError("READ_ONLY_SESSION", { sessionId });
			const name = normalizedSessionName(value);
			if (!name) throw new AppServerError("INVALID_REQUEST", { sessionId });
			const manager = SessionManager.open(ref.path);
			try {
				manager.appendSessionInfo(name);
			} finally {
				manager.close();
			}
			return this.updateSummary(sessionId, { name });
		});
	}

	markClosedSessionRead(sessionId: string): Promise<{ readonly session: SessionSummary; readonly changed: boolean }> {
		return this.mutate(() => {
			const ref = this.get(sessionId);
			if (ref.summary.state === "unsupported") {
				throw new AppServerError("SESSION_VERSION_UNSUPPORTED", { sessionId });
			}
			if (ref.summary.state === "corrupt") throw new AppServerError("SESSION_CORRUPT", { sessionId });
			if (ref.scheduled) throw new AppServerError("READ_ONLY_SESSION", { sessionId });
			if (!ref.summary.unread) return { session: ref.summary, changed: false };
			const manager = SessionManager.open(ref.path);
			try {
				manager.setSessionUnread(false);
			} finally {
				manager.close();
			}
			return { session: this.updateSummary(sessionId, { unread: false }), changed: true };
		});
	}

	removeDeletedSession(sessionId: string, path: string): Promise<void> {
		return this.mutate(() => {
			if (this.sessions.get(sessionId)?.path !== path) return;
			this.sessions.delete(sessionId);
			this.claimedSessionIds.delete(sessionId);
		});
	}

	markCorrupt(sessionId: string): void {
		const ref = this.get(sessionId);
		this.sessions.set(sessionId, {
			...ref,
			summary: {
				...ref.summary,
				state: "corrupt",
				recoveryNotice: "Session journal could not be opened safely.",
			},
		});
	}

	archive(sessionId: string, requestId: string): Promise<SessionSummary> {
		return this.move(sessionId, requestId, true);
	}

	unarchive(sessionId: string, requestId: string): Promise<SessionSummary> {
		return this.move(sessionId, requestId, false);
	}

	private move(sessionId: string, requestId: string, archived: boolean): Promise<SessionSummary> {
		return this.mutate(async () => {
			let ref = this.get(sessionId);
			if (ref.summary.state === "unsupported")
				throw new AppServerError("SESSION_VERSION_UNSUPPORTED", { sessionId });
			if (!ref.scheduled && !ref.summary.bot && ref.summary.cwdOrigin === "user-selected" && ref.summary.cwd) {
				const key = projectKey(canonicalProjectCwd(ref.summary.cwd));
				if (this.blockedProjectKeys.has(key)) throw new AppServerError("BUSY", { sessionId });
			}
			const mutation: DurableSessionMutation = {
				method: archived ? "session/archive" : "session/unarchive",
				kind: archived ? "session_archive" : "session_unarchive",
				requestId,
				params: { sessionId },
			};
			const prepared = this.prepareDurableMutation(sessionId, mutation);
			if (prepared.state === "completed") return prepared.result as SessionSummary;
			if (ref.summary.archived === archived) {
				return this.completeDurableMutation(sessionId, mutation, ref.summary) as SessionSummary;
			}
			const destination = join(archived ? this.archiveRoot : this.sessionsRoot, ref.relativePath);
			const expectedRoot = archived ? this.archiveRoot : this.sessionsRoot;
			if (!isInside(expectedRoot, destination)) throw new AppServerError("OPERATION_FAILED", { sessionId });
			try {
				moveSessionFileWithLease(ref.path, destination);
			} catch (error) {
				if (errorCode(error) === "EEXIST") throw new AppServerError("SESSION_IN_USE", { sessionId });
				if (error instanceof Error && error.name === "SessionLeaseError") {
					throw new AppServerError("SESSION_IN_USE", { sessionId });
				}
				throw new AppServerError("OPERATION_FAILED", { sessionId });
			}
			await this.refresh();
			ref = this.get(sessionId);
			return this.completeDurableMutation(sessionId, mutation, ref.summary) as SessionSummary;
		});
	}
}
