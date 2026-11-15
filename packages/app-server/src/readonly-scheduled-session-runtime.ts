import type { ClientParams, ClientResult, SessionSnapshot, SessionSummary } from "@metis/app-protocol";
import {
	readThreadGoal,
	reduceRuntimeJournal,
	SessionDeliveredArtifacts,
	SessionManager,
} from "@metis/coding-agent/host";
import type { PreparedSessionMutation } from "./durable-mutation.ts";
import {
	opaqueId,
	projectGoal,
	projectLatestTasks,
	projectPermissionDecisions,
	projectSessionEntry,
} from "./item-projection.ts";
import { publicMcpDetail } from "./mcp-projection.ts";
import { openDeliveredFile as openDeliveredFileOnDisk } from "./open-delivered-file.ts";
import { ProcessHistory } from "./process-history.ts";
import { JournalItemHistory, type ProjectedItemCache } from "./projection/journal-item-history.ts";
import { SessionProjection } from "./projection/session-projection.ts";
import { readDeliveredFile as readDeliveredFileOnDisk } from "./read-delivered-file.ts";
import { mapRuntimeTurns } from "./runtime-turn-projection.ts";
import { AppServerError, type OpenedSessionRuntime, type SessionRef } from "./session-runtime-host.ts";

export class ReadonlyScheduledSessionRuntime implements OpenedSessionRuntime {
	canEvictWhenIdle(): boolean {
		// This viewer owns no scheduler, writer lease or execution resources.
		return true;
	}

	readonly sessionId: string;
	private readonly deliveredArtifacts: SessionDeliveredArtifacts;
	private readonly projection: SessionProjection;
	private readonly processHistory = new ProcessHistory();
	private readonly manager: ReturnType<typeof SessionManager.openReadOnly>;
	private readonly mcpServers: ClientResult<"mcp/list">;

	constructor(
		ref: SessionRef,
		agentDir: string,
		historyCache: ProjectedItemCache,
		mcpServers: ClientResult<"mcp/list"> = { servers: [] },
	) {
		this.sessionId = ref.summary.sessionId;
		this.mcpServers = mcpServers;
		let manager: ReturnType<typeof SessionManager.openReadOnly>;
		try {
			manager = SessionManager.openReadOnly(ref.path);
			const header = manager.getHeader();
			if (
				header?.id !== this.sessionId ||
				header.scheduled?.taskId !== ref.scheduled?.taskId ||
				header.scheduled?.runId !== ref.scheduled?.runId ||
				header.cwdOrigin !== ref.summary.cwdOrigin ||
				(header.cwd || null) !== ref.summary.cwd ||
				header.timestamp !== ref.summary.createdAt
			) {
				throw new Error("Scheduled session identity changed");
			}
		} catch (error) {
			if (error instanceof Error && error.name === "UnsupportedSessionVersionError") {
				throw new AppServerError("SESSION_VERSION_UNSUPPORTED", { sessionId: this.sessionId });
			}
			throw new AppServerError("SESSION_CORRUPT", { sessionId: this.sessionId });
		}
		this.manager = manager;
		this.deliveredArtifacts = new SessionDeliveredArtifacts(agentDir, manager);
		const deliveredFiles = this.deliveredArtifacts.list();
		const deliveredFileMap = new Map(deliveredFiles.map((file) => [file.fileId, file]));
		const journal = manager.getJournalMetadata();
		const reduced = reduceRuntimeJournal(journal);
		const legacyTurnId =
			reduced.turns.length === 0 ? opaqueId(`scheduled-turn:${ref.scheduled!.runId}`, "turn") : undefined;
		const turns =
			legacyTurnId === undefined
				? mapRuntimeTurns(journal, reduced, this.sessionId, ref.summary.createdAt)
				: [
						{
							turnId: legacyTurnId,
							sessionId: this.sessionId,
							operationIds: [opaqueId(`scheduled-operation:${ref.scheduled!.runId}`, "operation")],
							state: "completed" as const,
							startedAt: ref.summary.createdAt,
							completedAt: ref.summary.updatedAt,
						},
					];
		const turnStates = new Map(reduced.turns.map((turn) => [opaqueId(turn.turnId, "turn"), turn.state]));
		if (legacyTurnId !== undefined) turnStates.set(legacyTurnId, "completed");
		const toolStates = new Map(reduced.tools.map((tool) => [opaqueId(tool.toolCallId, "tool"), tool.state]));
		const permissionDecisions = projectPermissionDecisions(journal);
		const history = new JournalItemHistory(
			journal,
			(record) => {
				return projectSessionEntry({
					entry:
						legacyTurnId !== undefined && record.type === "message" && record.turnId === undefined
							? { ...record, turnId: legacyTurnId }
							: record,
					sessionId: this.sessionId,
					turnStates,
					toolStates,
					permissionDecisions,
					deliveredFiles: deliveredFileMap,
					fallbackTimestamp: ref.summary.createdAt,
				});
			},
			historyCache,
		);
		this.projection = new SessionProjection({
			session: ref.summary,
			turns,
			history,
			tasks: projectLatestTasks(manager.getBranch()),
			deliveredFiles,
			goal: projectGoal(readThreadGoal(manager)),
		});
	}

	isActive(): boolean {
		return false;
	}

	hasPendingInteractions(): boolean {
		return false;
	}

	getSummary(): SessionSummary {
		return this.projection.getSummary();
	}

	async markRead(): Promise<SessionSummary> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async renameSession(): Promise<SessionSummary> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async fork(): Promise<string> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async listSkills(): Promise<ClientResult<"skill/list">> {
		return { skills: [] };
	}

	async listMcpServers(): Promise<ClientResult<"mcp/list">> {
		return this.mcpServers;
	}

	async getMcpServer(input: ClientParams<"mcp/get">): Promise<ClientResult<"mcp/get">> {
		if (!("sessionId" in input) || input.sessionId !== this.sessionId) {
			throw new AppServerError("INVALID_REQUEST", { sessionId: this.sessionId });
		}
		const server = this.mcpServers.servers.find((row) => row.scope === input.scope && row.name === input.name);
		if (!server) throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
		return publicMcpDetail(server);
	}

	async getMcpCatalogItem(): Promise<ClientResult<"mcp/catalog/get">> {
		throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
	}

	async upsertMcpServer(): Promise<ClientResult<"mcp/upsert">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async inspectMcpImport(): Promise<ClientResult<"mcp/import/inspect">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async importMcpServers(): Promise<ClientResult<"mcp/import">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async removeMcpServer(): Promise<ClientResult<"mcp/remove">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async restartMcpServer(): Promise<ClientResult<"mcp/restart">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async setMcpCredential(): Promise<ClientResult<"mcp/credential/set">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async clearMcpCredential(): Promise<ClientResult<"mcp/credential/clear">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async readProcess(input: ClientParams<"session/readProcess">): Promise<ClientResult<"session/readProcess">> {
		return this.processHistory.read(this.manager.getJournalMetadata(), input);
	}

	async readItems(input: ClientParams<"session/readItems">): Promise<ClientResult<"session/readItems">> {
		return this.projection.readItems(input);
	}

	async readImage(): Promise<ClientResult<"session/readImage">> {
		throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
	}

	async openDeliveredFile(
		input: ClientParams<"session/openDeliveredFile">,
	): Promise<ClientResult<"session/openDeliveredFile">> {
		try {
			const resolved = this.deliveredArtifacts.resolve(input.fileId);
			if (!resolved) throw new Error("Delivered file was not found");
			await openDeliveredFileOnDisk({
				path: resolved.path,
				action: input.action,
			});
			return {};
		} catch (error) {
			if (error instanceof Error && error.message === "Delivered file was not found") {
				throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
			}
			throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId });
		}
	}

	async readDeliveredFile(
		input: ClientParams<"session/readDeliveredFile">,
	): Promise<ClientResult<"session/readDeliveredFile">> {
		try {
			const resolved = this.deliveredArtifacts.resolve(input.fileId);
			if (!resolved) throw new Error("Delivered file was not found");
			return await readDeliveredFileOnDisk(resolved, input.metadataOnly);
		} catch (error) {
			if (error instanceof Error && error.message === "Delivered file was not found") {
				throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
			}
			throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId });
		}
	}

	async getStatus(input: ClientParams<"session/status">): Promise<ClientResult<"session/status">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: input.sessionId });
	}

	async compact(input: ClientParams<"session/compact">): Promise<ClientResult<"session/compact">> {
		throw new AppServerError("READ_ONLY_SESSION", {
			sessionId: input.sessionId,
			requestId: input.requestId,
		});
	}

	async getGoal(input: ClientParams<"session/goal/get">): Promise<ClientResult<"session/goal/get">> {
		return { sessionId: input.sessionId, goal: this.projection.snapshot("", 0).goal };
	}

	async setGoal(input: ClientParams<"session/goal/set">): Promise<ClientResult<"session/goal/set">> {
		throw new AppServerError("READ_ONLY_SESSION", {
			sessionId: input.sessionId,
			requestId: input.requestId,
		});
	}

	async clearGoal(input: ClientParams<"session/goal/clear">): Promise<ClientResult<"session/goal/clear">> {
		throw new AppServerError("READ_ONLY_SESSION", {
			sessionId: input.sessionId,
			requestId: input.requestId,
		});
	}

	async readAgentItems(): Promise<ClientResult<"agent/readItems">> {
		throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
	}

	async listAgents(): Promise<ClientResult<"agent/list">> {
		throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
	}

	async interruptAgent(): Promise<ClientResult<"agent/interrupt">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async sendAgentMessage(): Promise<ClientResult<"agent/send">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async readAgentQueuedMessages(): Promise<ClientResult<"agent/queue/read">> {
		throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
	}

	async deleteAgentQueuedMessage(): Promise<ClientResult<"agent/queue/delete">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async sendAgentQueuedMessage(): Promise<ClientResult<"agent/queue/send">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async controlAgent(): Promise<ClientResult<"agent/control">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async archiveAgent(): Promise<ClientResult<"agent/archive">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async renameAgent(): Promise<ClientResult<"agent/rename">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async deleteAgent(): Promise<ClientResult<"agent/delete">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async setThinkingSelection(): Promise<ClientResult<"session/setThinkingSelection">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async setPermissionPreset(): Promise<ClientResult<"session/setPermissionPreset">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async setCollaborationMode(): Promise<ClientResult<"session/setCollaborationMode">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async setMemoryFlags(): Promise<ClientResult<"session/setMemoryFlags">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async startPlanExecution(): Promise<ClientResult<"plan/startExecution">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async cancelPlan(): Promise<ClientResult<"plan/cancel">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async setModel(): Promise<ClientResult<"session/setModel">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async snapshot(serverEpoch: string, currentCursor: () => number): Promise<SessionSnapshot> {
		return this.projection.snapshot(serverEpoch, currentCursor());
	}

	async startTurn(): Promise<ClientResult<"turn/start">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async steer(): Promise<ClientResult<"turn/steer">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async queueTurn(input: ClientParams<"turn/queue">): Promise<ClientResult<"turn/queue">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: input.sessionId, requestId: input.requestId });
	}

	async updateQueuedTurn(input: ClientParams<"turn/queue/update">): Promise<ClientResult<"turn/queue/update">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: input.sessionId, requestId: input.requestId });
	}

	async deleteQueuedTurn(input: ClientParams<"turn/queue/delete">): Promise<ClientResult<"turn/queue/delete">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: input.sessionId, requestId: input.requestId });
	}

	async sendQueuedTurn(input: ClientParams<"turn/queue/send">): Promise<ClientResult<"turn/queue/send">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: input.sessionId, requestId: input.requestId });
	}

	async interrupt(): Promise<ClientResult<"turn/interrupt">> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	async prepareMutation(): Promise<PreparedSessionMutation> {
		throw new AppServerError("READ_ONLY_SESSION", { sessionId: this.sessionId });
	}

	subscribe(): () => void {
		return () => {};
	}

	async close(): Promise<void> {}
}
