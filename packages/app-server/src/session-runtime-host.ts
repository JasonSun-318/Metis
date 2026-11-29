import type {
	ClientParams,
	ClientResult,
	DomainEvent,
	ItemView,
	KnowledgeLibrary,
	PermissionScopePreview,
	RpcErrorContext,
	RpcErrorName,
	SessionSnapshot,
	SessionSummary,
} from "@metis/app-protocol";
import type { ResolvedSessionDeliveredArtifact } from "@metis/coding-agent/host";
import type { BotMessageRecord } from "./bot-message.ts";
import type { DurableSessionMutation, PreparedSessionMutation } from "./durable-mutation.ts";

export interface BotRuntimePrompt {
	readonly requestId: string;
	readonly text: string;
	readonly customType: "bot_message" | "bot_group_message";
	readonly expectsReply: boolean;
	readonly settings?: {
		readonly permissionPreset: ClientParams<"session/setPermissionPreset">["permissionPreset"];
		readonly model?: { provider: string; modelId: string };
		readonly thinkingLevel?: string;
	};
}

export interface SessionRef {
	readonly path: string;
	readonly relativePath: string;
	readonly summary: SessionSummary;
	readonly storageUpdatedAt?: string;
	readonly scheduled?: { readonly taskId: string; readonly runId: string };
	/** Set when the journal was written by a newer Metis; the runtime must not open it. */
	readonly unsupportedVersion?: number;
}

export interface PluginRuntimeStatus {
	readonly sessionId: string;
	readonly appliedFingerprint?: string;
	readonly error?: string;
}

export type SessionEventListener = (event: DomainEvent) => void;

/** One opened runtime hidden behind app-server operations and projections. */
export interface OpenedSessionRuntime {
	/** Explicit opt-in: custom runtimes are retained unless they can safely reopen. */
	canEvictWhenIdle?(): boolean;
	readonly sessionId: string;
	isActive(): boolean;
	hasPendingInteractions(): boolean;
	getSummary(): SessionSummary;
	markRead(): Promise<SessionSummary>;
	renameSession(name: string): Promise<SessionSummary>;
	/** Create an independent branch session rooted at the given entry and return its session id. */
	fork(input: { entryId: string; name: string; requestId: string; targetSessionId: string }): Promise<string>;
	getKnowledgeLinks?(): ClientResult<"session/knowledge/get">;
	setKnowledgeLinks?(libraries: KnowledgeLibrary[]): ClientResult<"session/knowledge/set">;
	listSkills(): Promise<ClientResult<"skill/list">>;
	listMcpServers(): Promise<ClientResult<"mcp/list">>;
	inspectMcpImport(input: ClientParams<"mcp/import/inspect">): Promise<ClientResult<"mcp/import/inspect">>;
	importMcpServers(input: ClientParams<"mcp/import">): Promise<ClientResult<"mcp/import">>;
	getMcpServer(input: ClientParams<"mcp/get">): Promise<ClientResult<"mcp/get">>;
	getMcpCatalogItem(input: ClientParams<"mcp/catalog/get">): Promise<ClientResult<"mcp/catalog/get">>;
	upsertMcpServer(input: ClientParams<"mcp/upsert">): Promise<ClientResult<"mcp/upsert">>;
	removeMcpServer(input: ClientParams<"mcp/remove">): Promise<ClientResult<"mcp/remove">>;
	restartMcpServer(input: ClientParams<"mcp/restart">): Promise<ClientResult<"mcp/restart">>;
	setMcpCredential(input: ClientParams<"mcp/credential/set">): Promise<ClientResult<"mcp/credential/set">>;
	clearMcpCredential(input: ClientParams<"mcp/credential/clear">): Promise<ClientResult<"mcp/credential/clear">>;
	readProcess(input: ClientParams<"session/readProcess">): Promise<ClientResult<"session/readProcess">>;
	readItems(input: ClientParams<"session/readItems">): Promise<ClientResult<"session/readItems">>;
	readImage(input: ClientParams<"session/readImage">): Promise<ClientResult<"session/readImage">>;
	openDeliveredFile(
		input: ClientParams<"session/openDeliveredFile">,
	): Promise<ClientResult<"session/openDeliveredFile">>;
	readDeliveredFile(
		input: ClientParams<"session/readDeliveredFile">,
	): Promise<ClientResult<"session/readDeliveredFile">>;
	/** Optional live-child lookup; immutable asset access still validates root/descendant ownership. */
	resolveAgentDeliveredFile?(agentId: string, fileId: string): ResolvedSessionDeliveredArtifact | undefined;
	getStatus(input: ClientParams<"session/status">): Promise<ClientResult<"session/status">>;
	compact(input: ClientParams<"session/compact">): Promise<ClientResult<"session/compact">>;
	getGoal(input: ClientParams<"session/goal/get">): Promise<ClientResult<"session/goal/get">>;
	setGoal(input: ClientParams<"session/goal/set">): Promise<ClientResult<"session/goal/set">>;
	clearGoal(input: ClientParams<"session/goal/clear">): Promise<ClientResult<"session/goal/clear">>;
	listAgents(input: ClientParams<"agent/list">): Promise<ClientResult<"agent/list">>;
	readAgentItems(input: ClientParams<"agent/readItems">): Promise<ClientResult<"agent/readItems">>;
	sendAgentMessage(input: ClientParams<"agent/send">): Promise<ClientResult<"agent/send">>;
	readAgentQueuedMessages(input: ClientParams<"agent/queue/read">): Promise<ClientResult<"agent/queue/read">>;
	deleteAgentQueuedMessage(input: ClientParams<"agent/queue/delete">): Promise<ClientResult<"agent/queue/delete">>;
	sendAgentQueuedMessage(input: ClientParams<"agent/queue/send">): Promise<ClientResult<"agent/queue/send">>;
	controlAgent(input: ClientParams<"agent/control">): Promise<ClientResult<"agent/control">>;
	interruptAgent(input: ClientParams<"agent/interrupt">): Promise<ClientResult<"agent/interrupt">>;
	archiveAgent(input: ClientParams<"agent/archive">): Promise<ClientResult<"agent/archive">>;
	renameAgent(input: ClientParams<"agent/rename">): Promise<ClientResult<"agent/rename">>;
	deleteAgent(input: ClientParams<"agent/delete">): Promise<ClientResult<"agent/delete">>;
	setThinkingSelection(
		input: ClientParams<"session/setThinkingSelection">,
	): Promise<ClientResult<"session/setThinkingSelection">>;
	setPermissionPreset(
		input: ClientParams<"session/setPermissionPreset">,
	): Promise<ClientResult<"session/setPermissionPreset">>;
	setCollaborationMode(
		input: ClientParams<"session/setCollaborationMode">,
	): Promise<ClientResult<"session/setCollaborationMode">>;
	setMemoryFlags(input: ClientParams<"session/setMemoryFlags">): Promise<ClientResult<"session/setMemoryFlags">>;
	startPlanExecution(input: ClientParams<"plan/startExecution">): Promise<ClientResult<"plan/startExecution">>;
	cancelPlan(input: ClientParams<"plan/cancel">): Promise<ClientResult<"plan/cancel">>;
	setModel(input: ClientParams<"session/setModel">): Promise<ClientResult<"session/setModel">>;
	refreshWebSearchSettings?(): Promise<void>;
	refreshPermissionAutoSettings?(): Promise<void>;
	getPermissionScopePreview?(): PermissionScopePreview;
	refreshMemorySettings?(): Promise<void>;
	prepareModelServiceSettingsRefresh?(): Promise<void>;
	ensurePluginsCurrent?(): Promise<void>;
	getPluginRuntimeStatus?(): PluginRuntimeStatus;
	applyModelServiceSettingsRefresh?(): Promise<void>;
	notifyPermissionRulesChanged?(): Promise<void> | void;
	snapshot(serverEpoch: string, currentCursor: () => number): Promise<SessionSnapshot>;
	recordBotMessage?(record: BotMessageRecord): void;
	receiveBotPrompt?(
		input: BotRuntimePrompt,
	): Promise<{ busy: Promise<void> } | { completion: Promise<string | undefined> }>;
	startBotGreeting?(input: {
		botId: string;
		requestId: string;
		text: string;
		failureMessage: string;
	}): Promise<{ completion: Promise<boolean> }>;
	startTurn(input: ClientParams<"turn/start">): Promise<ClientResult<"turn/start">>;
	steer(input: ClientParams<"turn/steer">): Promise<ClientResult<"turn/steer">>;
	queueTurn(input: ClientParams<"turn/queue">): Promise<ClientResult<"turn/queue">>;
	updateQueuedTurn(input: ClientParams<"turn/queue/update">): Promise<ClientResult<"turn/queue/update">>;
	deleteQueuedTurn(input: ClientParams<"turn/queue/delete">): Promise<ClientResult<"turn/queue/delete">>;
	sendQueuedTurn(input: ClientParams<"turn/queue/send">): Promise<ClientResult<"turn/queue/send">>;
	interrupt(input: ClientParams<"turn/interrupt">): Promise<ClientResult<"turn/interrupt">>;
	prepareMutation(input: DurableSessionMutation): Promise<PreparedSessionMutation>;
	subscribe(listener: SessionEventListener): () => void;
	close(): Promise<void>;
}

/** Factory seam used by the registry; production and tests provide different hosts. */
export interface SessionRuntimeHost {
	open(ref: SessionRef): Promise<OpenedSessionRuntime>;
	importWorkExtension?(input: ClientParams<"bot/extensions/import">): Promise<ClientResult<"bot/extensions/import">>;
	listSkills?(cwd: string | null): Promise<ClientResult<"skill/list">>;
	getSkill?(input: ClientParams<"skill/get">): Promise<ClientResult<"skill/get">>;
	upsertSkill?(input: ClientParams<"skill/upsert">): Promise<ClientResult<"skill/upsert">>;
	removeSkill?(input: ClientParams<"skill/remove">): Promise<ClientResult<"skill/remove">>;
	listAgentTypes?(input: ClientParams<"agentType/list">): Promise<ClientResult<"agentType/list">>;
	upsertAgentType?(input: ClientParams<"agentType/upsert">): Promise<ClientResult<"agentType/upsert">>;
	removeAgentType?(input: ClientParams<"agentType/remove">): Promise<ClientResult<"agentType/remove">>;
	inspectSkillImport?(input: ClientParams<"skill/import/inspect">): Promise<ClientResult<"skill/import/inspect">>;
	importSkills?(input: ClientParams<"skill/import">): Promise<ClientResult<"skill/import">>;
	listMcpServers?(cwd: string | null): Promise<ClientResult<"mcp/list">>;
	inspectMcpImport?(input: ClientParams<"mcp/import/inspect">): Promise<ClientResult<"mcp/import/inspect">>;
	importMcpServers?(input: ClientParams<"mcp/import">): Promise<ClientResult<"mcp/import">>;
	getMcpServer?(input: ClientParams<"mcp/get">): Promise<ClientResult<"mcp/get">>;
	upsertMcpServer?(input: ClientParams<"mcp/upsert">): Promise<ClientResult<"mcp/upsert">>;
	removeMcpServer?(input: ClientParams<"mcp/remove">): Promise<ClientResult<"mcp/remove">>;
}

export class AppServerError extends Error {
	readonly code: RpcErrorName;
	readonly context: RpcErrorContext;

	constructor(code: RpcErrorName, context: RpcErrorContext = {}) {
		super(code);
		this.name = "AppServerError";
		this.code = code;
		this.context = context;
	}
}

export function emptyItemPage(): { items: ItemView[]; nextBeforeItemId: null } {
	return { items: [], nextBeforeItemId: null };
}
