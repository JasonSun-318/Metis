import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
	type BotView,
	type ClientParams,
	type ClientResult,
	type DomainEvent,
	type ItemView,
	MAX_READ_IMAGE_DATA_UTF8_BYTES,
	type McpCredentialInput,
	type QueuedTurnView,
	type SessionDeliveredFileView,
	type SessionSnapshot,
	type SessionSummary,
	type TurnView,
} from "@metis/app-protocol";
import {
	AgentError,
	type AgentSession,
	type AgentSessionEvent,
	type AgentSessionRuntime,
	AuthStorage,
	assertSessionConversationQuotes,
	BUILT_IN_TOOL_NAMES,
	buildChildSystemPrompt,
	type CreateAgentSessionRuntimeFactory,
	copyMcpCredential,
	createAgentSessionFromServices,
	createAgentSessionRuntime,
	createAgentSessionServices,
	createDeclarativeHooksBridge,
	DefaultResourceLoader,
	type FileEntry,
	formatSessionConversationQuotes,
	getLatestCacheHitPercent,
	getProjectTrustOptions,
	hasTrustRequiringProjectResources,
	installScheduleHost,
	isScheduleSessionEligible,
	KNOWLEDGE_LINKS_CUSTOM_TYPE,
	loadAgentTypeDefinitions,
	McpConfigurationConflictError,
	McpConfigurationCoordinator,
	type McpCredentialChange,
	type McpServerSettings,
	type MemoryEvents,
	mcpCredentialState,
	mcpCredentialStatus,
	type PluginSnapshot,
	ProjectTrustStore,
	QueuedTurnBusyError,
	QueuedTurnConflictError,
	type QueuedTurnDraft,
	QueuedTurnLimitError,
	QueuedTurnNotFoundError,
	RequestIdReusedError,
	readCustomAgentTypes,
	readKnowledgeCatalog,
	readKnowledgeLinks,
	readPluginSnapshot,
	reducePlanState,
	type reduceRuntimeJournal,
	removeCustomAgentType,
	removeSessionAttachment,
	resolveMcpServerSettings,
	resolvePluginMcpSettings,
	SCHEDULE_MAIN_PROMPT,
	type ScheduleManager,
	SessionManager,
	type SessionPermissionRule,
	SettingsManager,
	type Skill,
	splitSessionAttachmentPrompt,
	storePluginMcpCredential,
	upsertCustomAgentType,
} from "@metis/coding-agent/host";
import { AgentCatalog, projectAgentItems } from "./agent-catalog.ts";
import {
	type AgentInputDelivery,
	latestAgentInputs,
	projectAgentMailboxItem,
} from "./agent-conversation-projection.ts";
import { createAgentHostTools, DELEGATABLE_HOST_TOOL_NAMES } from "./agent-host-tools.ts";
import { AgentLiveProjector } from "./agent-live-projector.ts";
import { prepareAgentMessage } from "./agent-message-service.ts";
import { AgentProcessHistory } from "./agent-process-history.ts";
import { projectAgentQueuedTurns } from "./agent-queued-message-projection.ts";
import { agentSummaryView, boundedAgentSummaryViews } from "./agent-summary-projection.ts";
import type { BotExtensions } from "./bot-extensions.ts";
import type { BotGroups } from "./bot-groups.ts";
import { createBotHostTools } from "./bot-host-tools.ts";
import {
	BOT_MESSAGE_ENTRY,
	type BotMessageRecord,
	botMessageId,
	botReplyText,
	projectBotMessage,
	resolveBotMessageFile,
} from "./bot-message.ts";
import { latestBotMessagePreview } from "./bot-message-preview.ts";
import type { BotMessaging } from "./bot-messaging.ts";
import type { BotService } from "./bot-service.ts";
import { createBrowserPermissionAudit } from "./browser-permission-audit.ts";
import type { CredentialCoordinator } from "./credential-coordinator.ts";
import {
	type DurableSessionMutation,
	type PreparedSessionMutation,
	prepareSessionMutation,
} from "./durable-mutation.ts";
import type { InteractionBroker } from "./interactions.ts";
import {
	opaqueId,
	projectAssistantOutputTokens,
	projectGoal,
	projectLatestTasks,
	projectLiveMessage as projectLiveItemMessage,
	projectPermissionDecisions,
	projectPlanEntry,
	projectPlanView,
	projectSessionEntry,
	projectTasksFromToolResult,
	timestamp,
} from "./item-projection.ts";
import { inspectMcpImport as inspectMcpImportSource, resolveMcpImport } from "./mcp-import.ts";
import {
	inputMcpServer,
	mcpDefinitionAtScope,
	mcpRevision,
	publicMcpDetail,
	publicMcpServers,
} from "./mcp-projection.ts";
import { openDeliveredFile as openDeliveredFileOnDisk } from "./open-delivered-file.ts";
import { ProcessHistory } from "./process-history.ts";
import { ProcessProjector } from "./process-projector.ts";
import { JournalItemHistory, ProjectedItemCache } from "./projection/journal-item-history.ts";
import { SessionProjection } from "./projection/session-projection.ts";
import { readDeliveredFile as readDeliveredFileOnDisk } from "./read-delivered-file.ts";
import { ReadonlyScheduledSessionRuntime } from "./readonly-scheduled-session-runtime.ts";
import { isRuntimeBusy } from "./runtime-activity.ts";
import { completedTurnHasVisibleAssistantText, mapRuntimeTurns } from "./runtime-turn-projection.ts";
import { isSessionActivityEntry } from "./session-catalog.ts";
import { prepareSessionMessage } from "./session-message-input.ts";
import {
	AppServerError,
	type BotRuntimePrompt,
	type OpenedSessionRuntime,
	type PluginRuntimeStatus,
	type SessionEventListener,
	type SessionRef,
	type SessionRuntimeHost,
} from "./session-runtime-host.ts";
import {
	copyWorkSkill,
	importSkills,
	inspectSkillImport,
	publicSkills,
	readSkillDetail,
	trashSkill,
	writeSkill,
} from "./skill-files.ts";

function mcpCredentialChange(input?: McpCredentialInput): McpCredentialChange {
	return input
		? {
				action: "replace",
				...(input.bearerToken ? { bearerToken: input.bearerToken } : {}),
				...(input.environment ? { environment: input.environment } : {}),
			}
		: { action: "preserve" };
}

function queuedTurnView(draft: QueuedTurnDraft): QueuedTurnView {
	const { text, attachments } = splitSessionAttachmentPrompt(draft.input.text);
	return {
		queueItemId: opaqueId(draft.queueItemId, "queue"),
		revision: opaqueId(draft.revision, "entry"),
		state: draft.state,
		text,
		attachments: attachments.map(({ name, size }) => ({ name, byteLength: size })),
	};
}

function throwQueuedTurnError(error: unknown, input: { sessionId: string; requestId: string }): never {
	const context = { sessionId: input.sessionId, requestId: input.requestId };
	if (error instanceof QueuedTurnNotFoundError) throw new AppServerError("NOT_FOUND", context);
	if (error instanceof QueuedTurnConflictError) throw new AppServerError("CONFLICT", context);
	if (error instanceof QueuedTurnBusyError) throw new AppServerError("BUSY", context);
	if (error instanceof QueuedTurnLimitError) throw new AppServerError("OVERLOADED", context);
	if (error instanceof RequestIdReusedError) throw new AppServerError("REQUEST_ID_REUSED", context);
	throw new AppServerError("OPERATION_FAILED", context);
}

function throwAgentError(error: unknown, input: { sessionId: string; requestId?: string }): never {
	if (error instanceof AppServerError) throw error;
	if (error instanceof AgentError) {
		if (error.code === "UNKNOWN_AGENT" || error.code === "NOT_DESCENDANT") {
			throw new AppServerError("NOT_FOUND", input);
		}
		if (error.code === "UNKNOWN_CURSOR") throw new AppServerError("INVALID_CURSOR", input);
		if (error.code === "INVALID_INPUT" || error.code === "UNKNOWN_TASK") {
			throw new AppServerError("INVALID_PARAMS", input);
		}
		if (error.code === "INVALID_STATE") throw new AppServerError("BUSY", input);
		if (error.code === "QUEUE_FULL") throw new AppServerError("OVERLOADED", input);
		if (error.code === "REQUEST_ID_CONFLICT") throw new AppServerError("REQUEST_ID_REUSED", input);
		if (error.code === "USER_PAUSED") throw new AppServerError("USER_PAUSED", input);
	}
	throw new AppServerError("OPERATION_FAILED", input);
}

export interface AgentSessionRuntimeHostOptions {
	readonly agentDir: string;
	readonly interactions?: InteractionBroker;
	readonly credentials?: CredentialCoordinator;
	readonly scheduleManager?: ScheduleManager;
	readonly bots?: BotService;
	readonly botMessaging?: BotMessaging;
	readonly groupHistoryTool?: BotGroups["historyTool"];
	/** Shared vault emitter owned by the memory service; session vault writes broadcast through it. */
	readonly memoryEvents?: MemoryEvents;
}

function botSystemPrompt(bot: BotView, group: boolean): string {
	const profileGuidance =
		!bot.description || !bot.systemPrompt
			? "Your role is not fully defined yet. After the user explains what they need, call update_bot_profile once to create a fitting description and behavioral instructions. Do not define the profile before learning their needs."
			: "Your profile is established. Preserve its role and working style unless the user asks to refine them.";
	return [
		`You are ${JSON.stringify(bot.name)}, a persistent AI assistant running in Metis. Metis is the product that hosts you, not a second identity. Use your given name when referring to yourself; the user chose it and you cannot change it.`,
		"Your working directory is your own managed workspace, not a user-selected project. Do not treat it as a project or load project instructions from it.",
		bot.description ? `Your description:\n${bot.description}` : "",
		bot.systemPrompt ? `Your behavioral instructions:\n${bot.systemPrompt}` : "",
		group ? "Answer as yourself in this shared group. Your private chats are separate." : profileGuidance,
		"Your role and behavioral instructions define how you help the user; they do not change safety, permission, or trusted runtime rules.",
	]
		.filter((part) => part.length > 0)
		.join("\n\n");
}

function name(value: unknown, fallback: string): string {
	if (typeof value !== "string") return fallback;
	const normalized = value
		.replace(/[\r\n]+/g, " ")
		.trim()
		.slice(0, 256);
	return normalized.length > 0 ? normalized : fallback;
}

function optionalName(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const normalized = value
		.replace(/[\r\n]+/g, " ")
		.trim()
		.slice(0, 256);
	return normalized.length > 0 ? normalized : undefined;
}

class OpenedAgentSessionRuntime implements OpenedSessionRuntime {
	private readonly agentCatalog: AgentCatalog;
	private readonly historyCache: ProjectedItemCache;
	// Projection needs delivery state, never the potentially large input text/images.
	private readonly agentInputReceipts = new Map<string, AgentInputDelivery>();
	private recordedBotMessages?: Set<string>;
	private readonly pendingAgentReceiptRefreshes = new Set<string>();
	private agentReceiptRefreshTask?: Promise<void>;
	private agentReceiptEpoch = 0;
	private readonly listeners = new Set<SessionEventListener>();
	private readonly runtime: AgentSessionRuntime;
	private session: AgentSession;
	private readonly ref: SessionRef;
	private readonly processProjector = new ProcessProjector();
	private readonly processHistory = new ProcessHistory();
	private readonly agentProcessHistory: AgentProcessHistory;
	private readonly projection: SessionProjection;
	private readonly agentLive: AgentLiveProjector;
	private readonly liveItemIds = new WeakMap<object, string>();
	private readonly liveMessagesByItemId = new Map<string, object>();
	private readonly durableEntryIdsByLiveItemId = new Map<string, string>();
	private liveAssistantItemId?: string;
	private readonly projectedTurnStates = new Map<string, TurnView["state"]>();
	private liveItemSequence = 0;
	private unsubscribeAgent?: () => void;
	private unsubscribeSubagents?: () => void;
	private unsubscribeQueuedTurns?: () => void;
	private closed = false;
	private closePromise?: Promise<void>;
	private readonly interactions?: InteractionBroker;
	private readonly agentDir: string;
	private readonly authStorage: AuthStorage;
	private readonly mcpConfiguration: McpConfigurationCoordinator;
	private readonly bots?: BotService;
	private readonly botExtensions?: BotExtensions;
	private appliedBotRevision: number;
	private unread: boolean;
	private readonly notifiedQueueFailureRevisions = new Set<string>();
	private appliedPluginFingerprint?: string;
	private pluginReloadError?: string;
	private pluginReloadPromise?: Promise<void>;

	constructor(
		runtime: AgentSessionRuntime,
		ref: SessionRef,
		options: Pick<AgentSessionRuntimeHostOptions, "agentDir" | "interactions" | "bots"> & {
			agentCatalog: AgentCatalog;
			historyCache: ProjectedItemCache;
			authStorage: AuthStorage;
			mcpConfiguration: McpConfigurationCoordinator;
			botExtensions?: BotExtensions;
			initialBotRevision: number;
		},
	) {
		this.runtime = runtime;
		this.session = runtime.session;
		this.ref = ref;
		this.agentDir = options.agentDir;
		this.agentProcessHistory = new AgentProcessHistory(options.agentDir);
		this.agentCatalog = options.agentCatalog;
		this.historyCache = options.historyCache;
		this.interactions = options.interactions;
		this.botExtensions = options.botExtensions;
		this.appliedBotRevision = options.initialBotRevision;
		this.authStorage = options.authStorage;
		this.mcpConfiguration = options.mcpConfiguration;
		this.bots = options.bots;
		this.unread = ref.summary.unread;
		try {
			if (!this.botExtensions) this.appliedPluginFingerprint = readPluginSnapshot(this.agentDir).fingerprint;
		} catch (error) {
			this.appliedPluginFingerprint = undefined;
			this.pluginReloadError = error instanceof Error ? error.message : String(error);
		}
		const journal = this.journal();
		const reduced = this.reduced();
		const history = this.historyFromJournal(journal, reduced);
		const turns = this.turnsFromJournal(journal, reduced);
		for (const turn of turns) this.projectedTurnStates.set(turn.turnId, turn.state);
		const queuedTurns = this.runtime.queuedTurns;
		for (const turn of queuedTurns) {
			if (turn.state === "paused" && turn.reason === "delivery_failed") {
				this.notifiedQueueFailureRevisions.add(turn.revision);
			}
		}
		const deliveredFiles = this.deliveredFileViews();
		this.projection = new SessionProjection({
			session: this.summaryFromRuntime(journal, reduced),
			turns,
			history,
			tasks: projectLatestTasks(this.session.sessionManager.getBranch()),
			deliveredFiles,
			goal: projectGoal(this.session.getGoal()),
			queuedTurns: queuedTurns.map(queuedTurnView),
		});
		this.agentLive = new AgentLiveProjector(
			this.sessionId,
			(event) => this.publish(event),
			this.ref.summary.updatedAt,
		);
		this.bind(this.session);
		this.unsubscribeQueuedTurns = this.runtime.subscribeQueuedTurns((turns) => {
			this.publish({
				type: "turn/queueChanged",
				sessionId: this.sessionId,
				queuedTurns: turns.map(queuedTurnView),
			});
			for (const turn of turns) {
				if (
					turn.state !== "paused" ||
					turn.reason !== "delivery_failed" ||
					this.notifiedQueueFailureRevisions.has(turn.revision)
				)
					continue;
				this.notifiedQueueFailureRevisions.add(turn.revision);
				this.publish({
					type: "interaction/notify",
					notificationId: randomUUID(),
					sessionId: this.sessionId,
					level: "error",
					message: "A queued message could not be started and remains paused.",
					createdAt: new Date().toISOString(),
				});
			}
		});
	}

	async initialize(): Promise<void> {
		await this.bindExtensionUI(this.session);
		this.runtime.setRebindSession(async (session) => {
			this.bind(session);
			await this.bindExtensionUI(session);
		});
		this.runtime.setBeforeTurnAdmission(async () => {
			await this.ensurePluginsCurrent();
		});
	}

	async ensurePluginsCurrent(): Promise<void> {
		if (this.closed || this.isActive()) {
			return;
		}
		if (this.pluginReloadPromise) {
			await this.pluginReloadPromise;
			return;
		}
		if (this.botExtensions) {
			const revision = this.botExtensions.revision;
			if (revision !== this.appliedBotRevision) {
				this.pluginReloadPromise = this.session
					.reload({ reloadMcp: false })
					.then(() => {
						this.appliedBotRevision = revision;
						this.pluginReloadError = undefined;
					})
					.catch((error: unknown) => {
						const message = error instanceof Error ? error.message : String(error);
						if (this.pluginReloadError !== message) {
							console.error("Could not reload Bot extensions", this.sessionId, error);
							this.publish({
								type: "interaction/notify",
								notificationId: randomUUID(),
								sessionId: this.sessionId,
								level: "error",
								message: "Could not reload this Bot's extensions. Check its Skills and Hooks, then retry.",
								createdAt: new Date().toISOString(),
							});
						}
						this.pluginReloadError = message;
						throw error;
					})
					.finally(() => {
						this.pluginReloadPromise = undefined;
					});
				await this.pluginReloadPromise;
			}
			return;
		}
		let snapshot: PluginSnapshot;
		try {
			snapshot = readPluginSnapshot(this.agentDir);
		} catch (error) {
			this.pluginReloadError = error instanceof Error ? error.message : String(error);
			return;
		}
		if (snapshot.fingerprint === this.appliedPluginFingerprint) {
			return;
		}
		this.pluginReloadPromise = (async () => {
			try {
				if (this.isActive()) return;
				await this.session.reload({ pluginSnapshot: snapshot });
				this.appliedPluginFingerprint = snapshot.fingerprint;
				this.pluginReloadError = undefined;
			} catch (error) {
				this.pluginReloadError = error instanceof Error ? error.message : String(error);
				// Retain existing session runtime so user turns and queues are not lost if reload fails
			} finally {
				this.pluginReloadPromise = undefined;
			}
		})();
		await this.pluginReloadPromise;
	}

	getPluginRuntimeStatus(): PluginRuntimeStatus {
		return {
			sessionId: this.sessionId,
			...(this.appliedPluginFingerprint ? { appliedFingerprint: this.appliedPluginFingerprint } : {}),
			...(this.pluginReloadError ? { error: this.pluginReloadError } : {}),
		};
	}

	private async bindExtensionUI(session: AgentSession): Promise<void> {
		const uiContext = this.interactions?.createExtensionUIContext(this.sessionId, (event) => this.publish(event));
		if (this.interactions) {
			const deliveredArtifacts = session.deliveredArtifacts;
			if (!deliveredArtifacts) throw new Error("Interactive session is missing delivered artifact storage");
			const hostTools = createAgentHostTools({
				rootSessionId: this.sessionId,
				allowedToolNames: DELEGATABLE_HOST_TOOL_NAMES,
				interactions: this.interactions,
				deliveredArtifacts,
				audit: createBrowserPermissionAudit({
					sessionId: this.sessionId,
					sink: {
						append: async (event) => {
							await session.appendPermissionAuditEvent(event);
						},
					},
				}),
			});
			session.installHostTools(hostTools.tools, hostTools);
		}
		session.setPermissionApprovalHandler((request) =>
			this.interactions
				? this.interactions.requestPermissionApproval(this.sessionId, request)
				: Promise.resolve({ decision: "deny", reason: "No interactive session owner is available" }),
		);
		await session.bindExtensions({
			...(uiContext ? { uiContext, mode: "rpc" } : {}),
			onError: (error) => {
				if (uiContext) {
					uiContext.notify(`[${error.event}] ${error.error}`, "error");
				}
			},
		});
	}

	get sessionId(): string {
		return this.ref.summary.sessionId;
	}

	private bind(session: AgentSession): void {
		this.unsubscribeAgent?.();
		this.unsubscribeSubagents?.();
		this.agentLive.clear();
		this.agentReceiptEpoch += 1;
		this.agentInputReceipts.clear();
		this.pendingAgentReceiptRefreshes.clear();
		this.session = session;
		this.unsubscribeAgent = session.subscribe((event) => this.onAgentEvent(event));
		this.unsubscribeSubagents = this.runtime.subagentManager?.subscribe((event) => {
			if (event.type === "notification_ready") {
				if (event.event.parentSessionId === this.sessionId) {
					const entry = this.session.sessionManager
						.getJournalMetadata()
						.find(
							(candidate) =>
								candidate.type === "agent_mailbox_event" && candidate.event.eventId === event.event.eventId,
						);
					if (entry?.type === "agent_mailbox_event")
						this.publish({
							type: "item/completed",
							item: projectAgentMailboxItem(
								entry,
								this.sessionId,
								this.ref.summary.createdAt,
								this.agentInputReceipts,
							),
						});
				} else {
					this.publish({
						type: "agent/itemsChanged",
						sessionId: this.sessionId,
						agentId: event.event.parentSessionId,
						taskId: event.event.taskId,
					});
				}
				return;
			}
			if (event.type === "activity") {
				this.publishProcess(event.event, event.agentId, event.taskId);
				this.agentLive.apply(event.agentId, event.taskId, event.event);
				return;
			}
			if (event.type === "deleted") {
				this.agentReceiptEpoch += 1;
				for (let index = 0; index < event.deletedAgentIds.length; index += 256) {
					this.publish({
						type: "agent/deleted",
						sessionId: this.sessionId,
						agentId: event.agentId,
						deletedAgentIds: event.deletedAgentIds.slice(index, index + 256),
					});
				}
				for (const agentId of event.deletedAgentIds) {
					this.agentLive.clear(agentId);
					this.pendingAgentReceiptRefreshes.delete(agentId);
					for (const [id, receipt] of this.agentInputReceipts) {
						if (receipt.agentId === agentId) this.agentInputReceipts.delete(id);
					}
				}
				return;
			}
			if (event.type !== "updated") return;
			void this.refreshAgentReceipts(event.summary.agentId);
			this.publish({
				type: "agent/updated",
				sessionId: this.sessionId,
				agent: agentSummaryView(event.summary),
			});
			if (
				event.summary.status === "done" ||
				event.summary.status === "failed" ||
				event.summary.status === "stopped" ||
				event.summary.archived
			) {
				this.agentLive.clear(event.summary.agentId);
				const taskId = event.summary.currentTask?.taskId ?? event.summary.latestTask?.taskId;
				if (taskId) {
					this.publish({
						type: "agent/itemsChanged",
						sessionId: this.sessionId,
						agentId: event.summary.agentId,
						taskId,
					});
				}
			}
		});
		const notificationAgents = new Set(
			this.session.sessionManager
				.getJournalMetadata()
				.flatMap((entry) =>
					entry.type === "agent_mailbox_event" && entry.event.type === "intervention" ? [entry.event.agentId] : [],
				),
		);
		for (const agentId of notificationAgents) {
			void this.refreshAgentReceipts(agentId);
		}
	}

	private refreshAgentReceipts(agentId: string): Promise<void> {
		if (this.closed || this.closePromise) return Promise.resolve();
		this.pendingAgentReceiptRefreshes.add(agentId);
		if (!this.agentReceiptRefreshTask) {
			this.agentReceiptRefreshTask = Promise.resolve()
				.then(async () => {
					while (!this.closed && !this.closePromise && this.pendingAgentReceiptRefreshes.size) {
						const next = this.pendingAgentReceiptRefreshes.values().next().value!;
						this.pendingAgentReceiptRefreshes.delete(next);
						await this.readAgentReceipts(next);
					}
				})
				.finally(() => {
					this.agentReceiptRefreshTask = undefined;
				});
		}
		return this.agentReceiptRefreshTask;
	}

	private async readAgentReceipts(agentId: string): Promise<void> {
		const manager = this.runtime.subagentManager;
		if (!manager) return;
		const epoch = this.agentReceiptEpoch;
		try {
			const journal = await manager.readJournal(this.sessionId, agentId);
			if (this.closed || this.closePromise || manager !== this.runtime.subagentManager) return;
			if (epoch !== this.agentReceiptEpoch) {
				this.pendingAgentReceiptRefreshes.add(agentId);
				return;
			}
			const inputs = latestAgentInputs(journal);
			const changed = new Set<string>();
			for (const [id, receipt] of inputs) {
				if (this.agentInputReceipts.get(id)?.state !== receipt.state) changed.add(id);
				this.agentInputReceipts.set(id, { agentId, state: receipt.state });
			}
			if (!changed.size) return;
			for (const entry of this.session.sessionManager.getJournalMetadata()) {
				if (
					entry.type !== "agent_mailbox_event" ||
					entry.event.agentId !== agentId ||
					entry.event.type !== "intervention" ||
					!changed.has(entry.event.messageId)
				)
					continue;
				this.publish({
					type: "item/completed",
					item: projectAgentMailboxItem(
						entry,
						this.sessionId,
						this.ref.summary.createdAt,
						this.agentInputReceipts,
					),
				});
			}
			const taskId = [...inputs.values()].at(-1)?.taskId;
			if (taskId) this.publish({ type: "agent/itemsChanged", sessionId: this.sessionId, agentId, taskId });
		} catch (error) {
			// A concurrent delete may remove the child before its final projection refresh;
			// a close in progress is about to clear every listener, so neither should notify.
			if (!(error instanceof AgentError && error.code === "UNKNOWN_AGENT") && !this.closed && !this.closePromise) {
				this.publish({
					type: "interaction/notify",
					sessionId: this.sessionId,
					notificationId: randomUUID(),
					level: "error",
					message: "Could not refresh agent message receipts",
					createdAt: new Date().toISOString(),
				});
			}
		}
	}

	private publish(event: DomainEvent): void {
		const projected = this.projection.apply(event);
		if (!projected) return;
		for (const listener of this.listeners) {
			try {
				listener(projected);
			} catch {
				// A renderer listener cannot break runtime persistence or other listeners.
			}
		}
	}

	private deliveredFileViews(): SessionDeliveredFileView[] {
		return this.session.deliveredArtifacts?.list() ?? [];
	}

	private deliveredFileMap(): ReadonlyMap<string, SessionDeliveredFileView> {
		return new Map(this.deliveredFileViews().map((file) => [file.fileId, file]));
	}

	private publishProcess(event: AgentSessionEvent, agentId?: string, taskId?: string): void {
		const turnId = this.currentTurnId() ?? (taskId ? opaqueId(taskId, "turn") : undefined);
		if (agentId && event.type === "tool_execution_start" && event.toolName === "bash") {
			this.session.sessionManager.appendCustomEntry("metis.process", {
				agentId,
				toolCallId: event.toolCallId,
				...(turnId ? { turnId } : {}),
			});
		}
		const process = this.processProjector.apply(event, agentId, turnId);
		if (process) this.publish({ type: "session/processChanged", sessionId: this.sessionId, process });
	}

	private onAgentEvent(event: AgentSessionEvent): void {
		this.publishProcess(event);
		if (event.type === "tool_execution_update" && event.toolName === "image_generate") {
			this.publishStartedItem({
				role: "toolResult",
				toolCallId: event.toolCallId,
				toolName: event.toolName,
				content: event.partialResult.content,
				details: event.partialResult.details,
				isError: false,
			});
			return;
		}
		if (event.type === "auto_retry_start" || event.type === "auto_retry_end") {
			this.publish({
				type: "session/retryChanged",
				sessionId: this.sessionId,
				retry:
					event.type === "auto_retry_start"
						? { attempt: event.attempt, maxAttempts: event.maxAttempts, delayMs: event.delayMs }
						: null,
			});
			return;
		}
		if (event.type === "message_start") {
			const assistant = event.message.role === "assistant";
			if (assistant) this.liveAssistantItemId = undefined;
			const itemId = this.publishStartedItem(event.message);
			if (assistant) this.liveAssistantItemId = itemId;
			return;
		}
		if (event.type === "message_update") {
			if (
				event.assistantMessageEvent.type === "text_delta" ||
				event.assistantMessageEvent.type === "thinking_delta"
			) {
				const itemId = this.itemIdFor(event.message);
				const outputTokens = projectAssistantOutputTokens(event.message);
				this.publish({
					type: "item/delta",
					sessionId: this.sessionId,
					itemId,
					delta: {
						type: event.assistantMessageEvent.type === "text_delta" ? "text" : "thinking",
						text: event.assistantMessageEvent.delta,
						...(outputTokens !== undefined && outputTokens > 0 ? { outputTokens } : {}),
					},
				});
			}
			return;
		}
		if (event.type === "message_end") {
			this.publishCompletedItem(event.message);
			const tasks = projectTasksFromToolResult(event.message);
			if (tasks !== undefined) {
				this.publish({ type: "session/tasksChanged", sessionId: this.sessionId, tasks });
			}
			if (
				event.message.role === "toolResult" &&
				(event.message.toolName === "deliver_file" || event.message.toolName === "image_generate") &&
				event.message.isError === false
			) {
				this.publish({
					type: "session/deliveredFilesChanged",
					sessionId: this.sessionId,
					deliveredFiles: this.deliveredFileViews(),
				});
			}
			if (event.message.role === "assistant") this.liveAssistantItemId = undefined;
			return;
		}
		if (event.type === "goal_changed") {
			this.publish({
				type: "session/goalChanged",
				sessionId: this.sessionId,
				goal: projectGoal(event.goal),
			});
			return;
		}
		if (event.type === "plan_changed") {
			const journal = this.journal();
			for (const entryId of event.entryIds) {
				const entry = journal.find(
					(candidate) =>
						typeof candidate === "object" &&
						candidate !== null &&
						(candidate as { type?: unknown }).type === "session_plan_proposal" &&
						(candidate as { id?: unknown }).id === entryId,
				) as Record<string, unknown> | undefined;
				if (!entry) continue;
				const item = this.projectJournalItem(entry);
				if (item) this.publish({ type: "item/completed", item });
			}
			return;
		}
		if (event.type === "collaboration_mode_changed") {
			this.publish({
				type: "session/collaborationModeChanged",
				sessionId: this.sessionId,
				collaborationMode: event.collaborationMode,
			});
			return;
		}
		if (event.type === "entry_appended") {
			const item = this.projectJournalItem(event.entry as unknown as Record<string, unknown>);
			if (item) this.publish({ type: "item/completed", item });
			return;
		}
		if (event.type === "agent_start" || event.type === "turn_start" || event.type === "compaction_start") {
			this.refreshLifecycleProjection();
			return;
		}
		if (event.type === "agent_end") {
			this.releasePersistedLiveMessages();
			return;
		}
		if (event.type === "agent_settled") {
			const journal = this.journal();
			const lastTurn = this.reduced().turns.at(-1);
			if (
				lastTurn?.state === "interrupted" ||
				(lastTurn?.state === "completed" && completedTurnHasVisibleAssistantText(journal, lastTurn.turnId))
			) {
				try {
					this.session.sessionManager.setSessionUnread(true);
					this.unread = true;
				} catch {
					// Unread persistence must not break agent settlement.
				}
			}
			this.refreshLifecycleProjection();
			return;
		}
		if (event.type === "session_info_changed") {
			this.refreshLifecycleProjection();
		}
		if (event.type === "compaction_end") {
			// Only a completed compaction appends a journal entry; a cancelled or
			// empty-session compaction (result === undefined) leaves the journal
			// unchanged and needs no projection refresh.
			if (event.result === undefined) return;
			// A compaction appends a new journal entry without emitting
			// `entry_appended`, so project the entry here and refresh the
			// session summary (updatedAt) through the normal lifecycle path.
			const entry = [...this.journal()]
				.reverse()
				.find(
					(candidate) =>
						typeof candidate === "object" &&
						candidate !== null &&
						(candidate as { type?: unknown }).type === "compaction",
				);
			if (entry) {
				const item = this.projectJournalItem(entry as Record<string, unknown>);
				if (item) this.publish({ type: "item/completed", item });
			}
			this.refreshLifecycleProjection();
			return;
		}
		if (event.type === "thinking_selection_changed") {
			this.publish({
				type: "session/thinkingSelectionChanged",
				sessionId: this.sessionId,
				thinkingSelection: event.selection,
				actualThinkingLevel: event.actualThinkingLevel,
				availableThinkingSelections: this.session.getAvailableThinkingSelections(),
			});
			return;
		}
		if (event.type === "sandbox_health_changed") {
			this.publishPermissionPresetChanged();
			return;
		}
		if (event.type === "permission_decision") {
			for (const item of this.projection.setPermissionDecision(opaqueId(event.actionId, "tool"), event.source, {
				...(event.ruleIds ? { ruleIds: [...event.ruleIds] } : {}),
				...(event.matchedRule ? { matchedRule: { ...event.matchedRule } } : {}),
				...(event.manualReason ? { manualReason: event.manualReason } : {}),
				...(event.source === "user"
					? { outcome: "allow" as const, ...(event.remember ? { remember: event.remember } : {}) }
					: {}),
			})) {
				this.publish({ type: item.state === "streaming" ? "item/started" : "item/completed", item });
			}
			return;
		}
		if (event.type === "permission_review_started") {
			this.publish({
				type: "session/permissionReviewStarted",
				sessionId: this.sessionId,
				actionId: opaqueId(event.actionId, "tool"),
				reviewer: event.reviewer,
				riskLevel: event.riskLevel,
			});
			return;
		}
		if (event.type === "permission_review_completed") {
			if (event.reviewer === "user" && event.outcome !== "allow") {
				for (const item of this.projection.setPermissionDecision(opaqueId(event.actionId, "tool"), "user", {
					outcome: event.outcome,
				}))
					this.publish({ type: item.state === "streaming" ? "item/started" : "item/completed", item });
			}
			this.publish({
				type: "session/permissionReviewCompleted",
				sessionId: this.sessionId,
				actionId: opaqueId(event.actionId, "tool"),
				reviewer: event.reviewer,
				outcome: event.outcome,
				riskLevel: event.riskLevel,
			});
		}
	}

	private itemIdFor(message: object): string {
		const record = message as Record<string, unknown>;
		if (record.role === "toolResult" && record.toolName === "image_generate") {
			const itemId = opaqueId(
				`image-generation:${this.sessionId}:${this.currentTurnId() ?? "none"}:${String(record.toolCallId)}`,
				"item",
			);
			this.liveItemIds.set(message, itemId);
			this.liveMessagesByItemId.set(itemId, message);
			return itemId;
		}
		if (record.role === "assistant" && this.liveAssistantItemId) {
			this.liveItemIds.set(message, this.liveAssistantItemId);
			this.liveMessagesByItemId.set(this.liveAssistantItemId, message);
			return this.liveAssistantItemId;
		}
		const existing = this.liveItemIds.get(message);
		if (existing) return existing;
		this.liveItemSequence += 1;
		const value = `${this.sessionId}:${record.role}:${String(record.timestamp)}:${this.liveItemSequence}`;
		const itemId = opaqueId(`live:${createHash("sha256").update(value).digest("hex")}`, "item");
		this.liveItemIds.set(message, itemId);
		this.liveMessagesByItemId.set(itemId, message);
		return itemId;
	}

	private releasePersistedLiveMessages(): void {
		for (const [itemId, message] of this.liveMessagesByItemId) {
			const entryId = this.session.sessionManager.getMessageEntryId(message);
			if (entryId) this.durableEntryIdsByLiveItemId.set(itemId, entryId);
			this.liveMessagesByItemId.delete(itemId);
		}
	}

	private currentTurnId(): string | undefined {
		const turnId = this.session.activeDurableTurnId;
		return turnId === undefined ? undefined : opaqueId(turnId, "turn");
	}

	private projectLiveMessage(message: object, state: ItemView["state"]): ItemView | undefined {
		const turnId = this.currentTurnId();
		return this.withQuoteSourceAliases(
			projectLiveItemMessage({
				itemId: this.itemIdFor(message),
				sessionId: this.sessionId,
				...(turnId === undefined ? {} : { turnId }),
				message,
				state,
				permissionDecisions: projectPermissionDecisions(this.journal()),
				deliveredFiles: this.deliveredFileMap(),
				fallbackTimestamp: this.ref.summary.updatedAt,
			}),
		);
	}

	/** A live projection keeps its item IDs until the runtime closes. Quotes store
	 * durable IDs, so expose a UI-only alias while those live rows still exist. */
	private withQuoteSourceAliases(item: ItemView | undefined): ItemView | undefined {
		if (!item?.conversationQuotes?.length) return item;
		const aliases = new Map<string, string>();
		for (const [liveId, entryId] of this.durableEntryIdsByLiveItemId) aliases.set(opaqueId(entryId, "item"), liveId);
		for (const [liveId, message] of this.liveMessagesByItemId) {
			const entryId = this.session.sessionManager.getMessageEntryId(message);
			if (entryId) aliases.set(opaqueId(entryId, "item"), liveId);
		}
		return {
			...item,
			conversationQuotes: item.conversationQuotes.map((quote) => {
				const liveId = aliases.get(quote.sourceItemId);
				return liveId && liveId !== quote.sourceItemId ? { ...quote, sourceLiveItemId: liveId } : quote;
			}),
		};
	}

	private publishStartedItem(message: object): string | undefined {
		const item = this.projectLiveMessage(message, "streaming");
		if (!item) return undefined;
		this.publish({ type: "item/started", item });
		return item.itemId;
	}

	private publishCompletedItem(message: object): void {
		const record = message as Record<string, unknown>;
		const interrupted =
			record.role === "assistant" && (record.stopReason === "aborted" || record.stopReason === "error");
		const item = this.projectLiveMessage(message, interrupted ? "interrupted" : "completed");
		if (!item) return;
		this.publish({ type: "item/completed", item });
	}

	private journal(): readonly unknown[] {
		return this.session.sessionManager.getJournalMetadata();
	}

	private reduced() {
		return this.session.sessionManager.getRuntimeRecovery();
	}

	private projectJournalItem(entry: Record<string, unknown>): ItemView | undefined {
		if (entry.type === "agent_mailbox_event")
			return projectAgentMailboxItem(
				entry as unknown as Extract<FileEntry, { type: "agent_mailbox_event" }>,
				this.sessionId,
				this.ref.summary.createdAt,
				this.agentInputReceipts,
			);
		if (entry.type === "session_plan_proposal") {
			const plan = this.session.sessionManager
				.getPlanState()
				.plans.find((candidate) => candidate.entryId === entry.id);
			if (!plan) return undefined;
			return projectPlanEntry({
				entry: { id: String(entry.id), timestamp: String(entry.timestamp ?? "") },
				plan,
				sessionId: this.sessionId,
				fallbackTimestamp: this.ref.summary.createdAt,
			});
		}
		const reduced = this.reduced();
		return this.withQuoteSourceAliases(
			projectSessionEntry({
				entry,
				sessionId: this.sessionId,
				turnStates: new Map(reduced.turns.map((turn) => [opaqueId(turn.turnId, "turn"), turn.state])),
				toolStates: new Map(reduced.tools.map((tool) => [opaqueId(tool.toolCallId, "tool"), tool.state])),
				permissionDecisions: projectPermissionDecisions(this.journal()),
				deliveredFiles: this.deliveredFileMap(),
				fallbackTimestamp: this.ref.summary.createdAt,
			}),
		);
	}

	private historyFromJournal(
		journal: readonly unknown[] = this.journal(),
		reduced: ReturnType<typeof reduceRuntimeJournal> = this.reduced(),
	): JournalItemHistory {
		const source = this.session.sessionManager.readDurableJournal();
		const activeBranchIds = new Set(this.session.sessionManager.getBranch().map(({ id }) => id));
		const planState = reducePlanState(journal, activeBranchIds);
		const planByEntryId = new Map(planState.plans.map((plan) => [plan.entryId, plan]));
		const turnStates = new Map(reduced.turns.map((turn) => [opaqueId(turn.turnId, "turn"), turn.state]));
		const toolStates = new Map(reduced.tools.map((tool) => [opaqueId(tool.toolCallId, "tool"), tool.state]));
		const deliveredFiles = this.deliveredFileMap();
		const permissionDecisions = projectPermissionDecisions(journal);
		return new JournalItemHistory(
			journal,
			(record) => {
				if (record.type === "agent_mailbox_event")
					return projectAgentMailboxItem(
						record as unknown as Extract<FileEntry, { type: "agent_mailbox_event" }>,
						this.sessionId,
						this.ref.summary.createdAt,
						this.agentInputReceipts,
					);
				if (record.type === "session_plan_proposal") {
					const plan = planByEntryId.get(String(record.id));
					if (!plan) return undefined;
					return projectPlanEntry({
						entry: { id: String(record.id), timestamp: String(record.timestamp ?? "") },
						plan,
						sessionId: this.sessionId,
						fallbackTimestamp: this.ref.summary.createdAt,
					});
				}
				return projectSessionEntry({
					entry: record,
					sessionId: this.sessionId,
					turnStates,
					toolStates,
					permissionDecisions,
					deliveredFiles,
					fallbackTimestamp: this.ref.summary.createdAt,
				});
			},
			this.historyCache,
			(index) => source[index] as unknown as Record<string, unknown>,
		);
	}

	private turnsFromJournal(
		journal: readonly unknown[] = this.journal(),
		reduced: ReturnType<typeof reduceRuntimeJournal> = this.reduced(),
	): TurnView[] {
		return mapRuntimeTurns(journal, reduced, this.sessionId, this.ref.summary.createdAt);
	}

	private publishCurrentTurn(
		journal: readonly unknown[] = this.journal(),
		reduced: ReturnType<typeof reduceRuntimeJournal> = this.reduced(),
	): void {
		const activeTurnId = this.currentTurnId();
		const turns = this.turnsFromJournal(journal, reduced);
		const turn =
			(activeTurnId === undefined ? undefined : turns.find((candidate) => candidate.turnId === activeTurnId)) ??
			turns.at(-1);
		if (!turn || this.projectedTurnStates.get(turn.turnId) === turn.state) return;
		this.projectedTurnStates.set(turn.turnId, turn.state);
		this.publish({
			type:
				turn.state === "running"
					? "turn/started"
					: turn.state === "interrupted"
						? "turn/interrupted"
						: "turn/completed",
			turn,
		});
	}

	private refreshLifecycleProjection(): void {
		const journal = this.journal();
		const reduced = this.reduced();
		this.publishCurrentTurn(journal, reduced);
		const next = this.summaryFromRuntime(journal, reduced);
		if (JSON.stringify(next) !== JSON.stringify(this.projection.getSummary())) {
			this.publish({ type: "session/updated", session: next });
		}
	}

	isActive(): boolean {
		return this.isRootActive() || (this.runtime.subagentManager?.hasActiveWork() ?? false);
	}

	canEvictWhenIdle(): boolean {
		return !this.hasPendingInteractions() && this.runtime.canEvictWhenIdle();
	}

	private isRootActive(): boolean {
		return this.session.isStreaming || this.session.isCompacting || this.session.activeDurableTurnId !== undefined;
	}

	hasPendingInteractions(): boolean {
		return this.interactions?.hasPending(this.sessionId) ?? false;
	}

	getSummary(): SessionSummary {
		return this.projection.getSummary();
	}

	async markRead(): Promise<SessionSummary> {
		if (!this.unread) return this.getSummary();
		try {
			this.session.sessionManager.setSessionUnread(false);
		} catch {
			throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId });
		}
		this.unread = false;
		this.refreshLifecycleProjection();
		return this.getSummary();
	}

	async renameSession(value: string): Promise<SessionSummary> {
		const next = optionalName(value);
		if (!next) throw new AppServerError("INVALID_REQUEST", { sessionId: this.sessionId });
		this.session.setSessionName(next);
		this.refreshLifecycleProjection();
		return this.getSummary();
	}

	async fork(input: { entryId: string; name: string; requestId: string; targetSessionId: string }): Promise<string> {
		// Create an independent branch file rooted at the reply (inclusive).
		// The current runtime stays on the original session; the caller opens
		// the forked session as its own runtime. We deliberately do not call
		// runtime.fork() — it swaps the active session in place, which would
		// desync this host's ref/sessionId from its bound session.
		const manager = this.session.sessionManager;
		// Live-streamed replies carry a hashed itemId (live:<sha256>) rather than
		// their durable journal entry id. Resolve only the exact message object
		// that produced that live item; stale or unknown ids must not fork from
		// a different reply.
		let entryId = input.entryId;
		if (manager.getEntry(entryId) === undefined) {
			const message = this.liveMessagesByItemId.get(entryId);
			const persistedEntryId =
				this.durableEntryIdsByLiveItemId.get(entryId) ?? (message ? manager.getMessageEntryId(message) : undefined);
			if (!persistedEntryId) throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
			entryId = persistedEntryId;
		}
		const branched = manager.createBranchedSessionManager(entryId, {
			id: input.targetSessionId,
			initialName: optionalName(input.name),
			managedWorkspaceRecoveryKey: input.requestId,
			initialCustomEntries: [
				{
					customType: "metis.app-server.session-fork.v1",
					data: {
						requestId: input.requestId,
						sourceSessionId: this.sessionId,
						entryId: input.entryId,
					},
				},
			],
		});
		try {
			const forkedSessionId = branched.getSessionId();
			this.session.deliveredArtifacts?.copyTo(branched);
			return forkedSessionId;
		} finally {
			branched.close();
		}
	}

	async listSkills(): Promise<ClientResult<"skill/list">> {
		try {
			return publicSkills((await this.session.refreshSkills()).skills);
		} catch {
			throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId });
		}
	}

	private mcpCwd(): string {
		return this.session.sessionManager.getCwd();
	}

	private assertMcpSession(input: object): asserts input is { sessionId: string } {
		if (!("sessionId" in input) || input.sessionId !== this.sessionId) {
			throw new AppServerError("INVALID_REQUEST", { sessionId: this.sessionId });
		}
	}

	private get mcpSettings(): SettingsManager {
		return this.botExtensions?.settingsManager ?? this.session.settingsManager;
	}

	private mcpRows(): ClientResult<"mcp/list"> {
		return {
			servers: publicMcpServers(this.mcpSettings, {
				statuses: this.session.mcp?.getStatus() ?? [],
				serverConfigs: this.session.mcp?.getServerConfigs() ?? [],
				credentialStatus: (scope, name, server) =>
					mcpCredentialStatus(this.authStorage, this.mcpCwd(), scope, name, server),
			}),
		};
	}

	private mcpRow(scope: "user" | "project" | "plugin", name: string) {
		const row = this.mcpRows().servers.find((server) => server.scope === scope && server.name === name);
		if (!row) throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
		return row;
	}

	private assertProjectMcpWrite(scope: "user" | "project", requestId: string): void {
		if (scope === "project" && !this.mcpSettings.isProjectTrusted()) {
			throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId });
		}
	}

	private currentMcpDefinition(
		scope: "user" | "project",
		name: string,
		expectedRevision: string,
		requestId: string,
	): McpServerSettings {
		const current = mcpDefinitionAtScope(this.mcpSettings, scope, name);
		const credentialState = current
			? mcpCredentialState(this.authStorage, this.mcpCwd(), scope, name, current)
			: undefined;
		if (!current || mcpRevision(scope, name, current, credentialState) !== expectedRevision) {
			throw new AppServerError("CONFLICT", { sessionId: this.sessionId, requestId });
		}
		return current;
	}

	private mutateMcpWhileIdle<T>(requestId: string, mutation: () => Promise<T>): Promise<T> {
		return (async () => {
			if (isRuntimeBusy(this)) throw new AppServerError("BUSY", { sessionId: this.sessionId, requestId });
			await this.session.mcp?.ensureCurrent();
			return await mutation();
		})();
	}

	private async persistMcpDefinition(
		scope: "user" | "project",
		name: string,
		next: McpServerSettings | undefined,
		expectedRevision: string | null,
		requestId: string,
		credential?: McpCredentialInput | null,
	): Promise<void> {
		try {
			await this.mcpConfiguration.mutate({
				settingsManager: this.mcpSettings,
				cwd: this.mcpCwd(),
				scope,
				changes: [
					{
						name,
						expectedRevision,
						next,
						credential:
							credential === null
								? { action: "remove" }
								: credential
									? {
											action: "replace",
											...(credential.bearerToken ? { bearerToken: credential.bearerToken } : {}),
											...(credential.environment ? { environment: credential.environment } : {}),
										}
									: { action: next ? "preserve" : "remove" },
					},
				],
			});
		} catch (error) {
			if (error instanceof McpConfigurationConflictError) {
				throw new AppServerError("CONFLICT", { sessionId: this.sessionId, requestId });
			}
			throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId });
		}
	}

	async listMcpServers(): Promise<ClientResult<"mcp/list">> {
		await this.session.mcp?.ensureCurrent();
		return this.mcpRows();
	}

	async inspectMcpImport(input: ClientParams<"mcp/import/inspect">): Promise<ClientResult<"mcp/import/inspect">> {
		this.assertMcpSession(input);
		this.assertProjectMcpWrite(input.scope, "inspect");
		await this.session.mcp?.ensureCurrent();
		const settings =
			input.scope === "user" ? this.mcpSettings.getGlobalSettings() : this.mcpSettings.getProjectSettings();
		const existing = new Map(
			Object.entries(settings.mcpServers ?? {}).map(([name, server]) => [
				name,
				mcpRevision(
					input.scope,
					name,
					server,
					mcpCredentialState(this.authStorage, this.mcpCwd(), input.scope, name, server),
				),
			]),
		);
		try {
			return inspectMcpImportSource({ scope: input.scope, cwd: this.mcpCwd(), text: input.text }, existing);
		} catch {
			throw new AppServerError("INVALID_REQUEST", { sessionId: this.sessionId });
		}
	}

	async importMcpServers(input: ClientParams<"mcp/import">): Promise<ClientResult<"mcp/import">> {
		return this.mutateMcpWhileIdle(input.requestId, async () => {
			this.assertMcpSession(input);
			this.assertProjectMcpWrite(input.scope, input.requestId);
			let resolved: ReturnType<typeof resolveMcpImport>;
			try {
				resolved = resolveMcpImport(
					{ scope: input.scope, cwd: this.mcpCwd(), text: input.text },
					input.candidates,
					input.sourceRevision,
				);
			} catch {
				throw new AppServerError("CONFLICT", { sessionId: this.sessionId, requestId: input.requestId });
			}
			await this.mcpSettings.reload();
			const changes = resolved.entries.map((entry) => {
				const current = mcpDefinitionAtScope(this.mcpSettings, input.scope, entry.name);
				return {
					name: entry.name,
					expectedRevision: entry.expectedRevision,
					next: inputMcpServer(entry.server, current, this.mcpCwd()),
					credential: entry.credential
						? {
								action: "replace" as const,
								...(entry.credential.bearerToken ? { bearerToken: entry.credential.bearerToken } : {}),
								...(entry.credential.environment ? { environment: entry.credential.environment } : {}),
							}
						: ({ action: "preserve" } as const),
				};
			});
			try {
				await this.mcpConfiguration.mutate({
					settingsManager: this.mcpSettings,
					cwd: this.mcpCwd(),
					scope: input.scope,
					changes,
				});
				return this.mcpRows();
			} catch (error) {
				if (error instanceof McpConfigurationConflictError) {
					throw new AppServerError("CONFLICT", { sessionId: this.sessionId, requestId: input.requestId });
				}
				throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId: input.requestId });
			}
		});
	}

	async getMcpServer(input: ClientParams<"mcp/get">): Promise<ClientResult<"mcp/get">> {
		this.assertMcpSession(input);
		await this.session.mcp?.ensureCurrent();
		const server = this.mcpRow(input.scope, input.name);
		return publicMcpDetail(server, server.effective ? this.session.mcp?.getCatalog(input.name) : undefined);
	}

	async getMcpCatalogItem(input: ClientParams<"mcp/catalog/get">): Promise<ClientResult<"mcp/catalog/get">> {
		this.assertMcpSession(input);
		try {
			await this.session.mcp?.ensureCurrent();
			if (!this.session.mcp) throw new Error("MCP unavailable");
			return this.session.mcp.getCatalogItem(input.server, input.kind, input.id);
		} catch {
			throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
		}
	}

	async upsertMcpServer(input: ClientParams<"mcp/upsert">): Promise<ClientResult<"mcp/upsert">> {
		return this.mutateMcpWhileIdle(input.requestId, async () => {
			this.assertMcpSession(input);
			this.assertProjectMcpWrite(input.scope, input.requestId);
			await this.mcpSettings.reload();
			const current = mcpDefinitionAtScope(this.mcpSettings, input.scope, input.name);
			let next: McpServerSettings;
			try {
				next = inputMcpServer(input.server, current, this.mcpCwd());
			} catch {
				throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId: input.requestId });
			}
			await this.persistMcpDefinition(
				input.scope,
				input.name,
				next,
				input.expectedRevision,
				input.requestId,
				input.credential,
			);
			return this.mcpRows();
		});
	}

	async removeMcpServer(input: ClientParams<"mcp/remove">): Promise<ClientResult<"mcp/remove">> {
		return this.mutateMcpWhileIdle(input.requestId, async () => {
			this.assertMcpSession(input);
			if (input.scope === "plugin") {
				throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId: input.requestId });
			}
			this.assertProjectMcpWrite(input.scope, input.requestId);
			await this.persistMcpDefinition(input.scope, input.name, undefined, input.expectedRevision, input.requestId);
			return this.mcpRows();
		});
	}

	private effectiveMcpDefinition(input: {
		scope: "user" | "project";
		name: string;
		expectedRevision: string;
		requestId: string;
	}): McpServerSettings {
		const current = this.currentMcpDefinition(input.scope, input.name, input.expectedRevision, input.requestId);
		if (!this.mcpRow(input.scope, input.name).effective) {
			throw new AppServerError("CONFLICT", { sessionId: this.sessionId, requestId: input.requestId });
		}
		return current;
	}

	async restartMcpServer(input: ClientParams<"mcp/restart">): Promise<ClientResult<"mcp/restart">> {
		return this.mutateMcpWhileIdle(input.requestId, async () => {
			this.assertMcpSession(input);
			if (input.scope === "plugin") {
				const row = this.mcpRow("plugin", input.name);
				if (row.revision !== input.expectedRevision) {
					throw new AppServerError("CONFLICT", { sessionId: this.sessionId, requestId: input.requestId });
				}
				try {
					if (!this.session.mcp) throw new Error("MCP unavailable");
					await this.session.mcp.restart(input.name);
				} catch {
					throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId: input.requestId });
				}
				return await this.getMcpServer(input);
			}
			const scope = input.scope as "user" | "project";
			this.effectiveMcpDefinition({ ...input, scope });
			try {
				if (!this.session.mcp) throw new Error("MCP unavailable");
				await this.session.mcp.restart(input.name);
			} catch {
				throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId: input.requestId });
			}
			return await this.getMcpServer(input);
		});
	}

	async setMcpCredential(input: ClientParams<"mcp/credential/set">): Promise<ClientResult<"mcp/credential/set">> {
		return this.mutateMcpWhileIdle(input.requestId, async () => {
			this.assertMcpSession(input);
			if (input.scope === "plugin") {
				const row = this.mcpRow("plugin", input.name);
				if (row.revision !== input.expectedRevision) {
					throw new AppServerError("CONFLICT", { sessionId: this.sessionId, requestId: input.requestId });
				}
				if (input.credential.bearerToken && row.transport !== "http") {
					throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId: input.requestId });
				}
				let config = this.session.mcp?.getServerConfig(input.name);
				if (!config) {
					const snapshot = readPluginSnapshot(this.agentDir);
					const comp = snapshot.mcp.find((c) => c.name === input.name);
					if (!comp)
						throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId, requestId: input.requestId });
					const instantiated = resolvePluginMcpSettings(comp, this.mcpCwd());
					config = resolveMcpServerSettings(
						comp.name,
						instantiated,
						this.mcpCwd(),
						process.env,
						{ scope: "user", name: comp.name },
						{ pluginOwner: comp.owner, originalName: comp.originalName },
					);
				}
				storePluginMcpCredential(this.authStorage, config, {
					action: "replace",
					...(input.credential.bearerToken ? { bearerToken: input.credential.bearerToken } : {}),
					...(input.credential.environment ? { environment: input.credential.environment } : {}),
				});
				await this.session.mcp?.ensureCurrent();
				return await this.getMcpServer(input);
			}
			const scope = input.scope as "user" | "project";
			const current = this.effectiveMcpDefinition({ ...input, scope });
			if (input.credential.bearerToken && typeof current.url !== "string") {
				throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId, requestId: input.requestId });
			}
			await this.persistMcpDefinition(
				scope,
				input.name,
				current,
				input.expectedRevision,
				input.requestId,
				input.credential,
			);
			return await this.getMcpServer(input);
		});
	}

	async clearMcpCredential(
		input: ClientParams<"mcp/credential/clear">,
	): Promise<ClientResult<"mcp/credential/clear">> {
		return this.mutateMcpWhileIdle(input.requestId, async () => {
			this.assertMcpSession(input);
			if (input.scope === "plugin") {
				const row = this.mcpRow("plugin", input.name);
				if (row.revision !== input.expectedRevision) {
					throw new AppServerError("CONFLICT", { sessionId: this.sessionId, requestId: input.requestId });
				}
				let config = this.session.mcp?.getServerConfig(input.name);
				if (!config) {
					const snapshot = readPluginSnapshot(this.agentDir);
					const comp = snapshot.mcp.find((c) => c.name === input.name);
					if (!comp)
						throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId, requestId: input.requestId });
					const instantiated = resolvePluginMcpSettings(comp, this.mcpCwd());
					config = resolveMcpServerSettings(
						comp.name,
						instantiated,
						this.mcpCwd(),
						process.env,
						{ scope: "user", name: comp.name },
						{ pluginOwner: comp.owner, originalName: comp.originalName },
					);
				}
				storePluginMcpCredential(this.authStorage, config, { action: "remove" });
				await this.session.mcp?.ensureCurrent();
				return await this.getMcpServer(input);
			}
			const scope = input.scope as "user" | "project";
			const current = this.effectiveMcpDefinition({ ...input, scope });
			await this.persistMcpDefinition(scope, input.name, current, input.expectedRevision, input.requestId, null);
			return await this.getMcpServer(input);
		});
	}

	private summaryFromRuntime(
		journal: readonly unknown[] = this.journal(),
		reduced: ReturnType<typeof reduceRuntimeJournal> = this.reduced(),
	): SessionSummary {
		const manager = this.session.sessionManager;
		const lastTurn = reduced.turns.at(-1);
		const lastTerminalTurn = [...reduced.turns].reverse().find((turn) => turn.state !== "active");
		let lastActivity: Record<string, unknown> | undefined;
		for (let index = journal.length - 1; index >= 0 && !lastActivity; index -= 1) {
			if (isSessionActivityEntry(journal[index])) lastActivity = journal[index] as Record<string, unknown>;
		}
		const sessionName = optionalName(manager.getSessionName());
		const {
			name: _name,
			recoveryNotice: _recoveryNotice,
			lastTurnOutcome: persistedOutcome,
			attentionRequired: _attentionRequired,
			botMessagePreview: _botMessagePreview,
			...base
		} = this.ref.summary;
		const lastTurnOutcome = lastTerminalTurn
			? lastTerminalTurn.state === "completed"
				? "completed"
				: "failed"
			: persistedOutcome;
		const recoveryNotice =
			this.runtime.recoverableDrafts.length > 0
				? "Queued work was recovered as a draft and was not replayed automatically."
				: undefined;
		const botMessagePreview = this.ref.summary.bot?.kind === "main" ? latestBotMessagePreview(journal) : undefined;
		return {
			...base,
			...(sessionName === undefined ? {} : { name: sessionName }),
			updatedAt: timestamp(lastActivity?.timestamp, this.ref.summary.updatedAt),
			state: this.isRootActive() ? "running" : lastTurn?.state === "interrupted" ? "interrupted" : "idle",
			...(lastTurnOutcome ? { lastTurnOutcome } : {}),
			attentionRequired: this.hasPendingInteractions(),
			unread: this.unread,
			useMemory: manager.getUseMemory(),
			contributeMemory: manager.getContributeMemory(),
			...(recoveryNotice === undefined ? {} : { recoveryNotice }),
			...(botMessagePreview ? { botMessagePreview } : {}),
		};
	}

	async readProcess(input: ClientParams<"session/readProcess">): Promise<ClientResult<"session/readProcess">> {
		return this.processHistory.read(
			this.session.sessionManager.getJournalMetadata(),
			input,
			(id) => this.processProjector.read(id),
			(agentId, toolCallId) => this.agentProcessHistory.read(this.ref, agentId, toolCallId),
		);
	}

	async readItems(input: ClientParams<"session/readItems">): Promise<ClientResult<"session/readItems">> {
		return this.projection.readItems(input);
	}

	async readImage(input: ClientParams<"session/readImage">): Promise<ClientResult<"session/readImage">> {
		try {
			const [image] = this.session.sessionManager.resolveDurableImageRefs([
				{
					type: "image_ref",
					hash: input.image.hash,
					mimeType: input.image.mediaType,
					size: input.image.byteLength,
				},
			]);
			if (!image) throw new Error("unavailable");
			if (Buffer.byteLength(image.data, "utf8") > MAX_READ_IMAGE_DATA_UTF8_BYTES) {
				throw new Error("too large for envelope");
			}
			return { data: image.data, mediaType: input.image.mediaType };
		} catch {
			throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
		}
	}

	private resolveDeliveredFile(id: string) {
		return (
			this.session.deliveredArtifacts?.resolve(id) ??
			(this.ref.summary.bot?.kind === "main"
				? resolveBotMessageFile(this.agentDir, this.session.sessionManager, id)
				: undefined)
		);
	}

	async openDeliveredFile(
		input: ClientParams<"session/openDeliveredFile">,
	): Promise<ClientResult<"session/openDeliveredFile">> {
		try {
			const resolved = this.resolveDeliveredFile(input.fileId);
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
			const resolved = this.resolveDeliveredFile(input.fileId);
			if (!resolved) throw new Error("Delivered file was not found");
			return await readDeliveredFileOnDisk(resolved, input.metadataOnly);
		} catch (error) {
			if (error instanceof Error && error.message === "Delivered file was not found") {
				throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
			}
			throw new AppServerError("OPERATION_FAILED", { sessionId: this.sessionId });
		}
	}

	resolveAgentDeliveredFile(agentId: string, fileId: string) {
		try {
			return this.runtime.subagentManager?.resolveDeliveredArtifact(this.sessionId, agentId, fileId);
		} catch {
			throw new AppServerError("NOT_FOUND", { sessionId: agentId });
		}
	}

	async getStatus(input: ClientParams<"session/status">): Promise<ClientResult<"session/status">> {
		const stats = this.session.getSessionStats();
		const context = stats.contextUsage;
		const contextBasis =
			context?.tokens == null
				? "unavailable"
				: context.basis === "reported_total"
					? "reported_total"
					: "estimated_total";
		let contextBreakdown: ClientResult<"session/status">["contextBreakdown"] =
			context?.tokens == null ? null : context.tokens === 0 ? [] : null;
		if (context?.tokens != null && context.breakdown) {
			const categories = context.breakdown.map((item) => item.category);
			const sum = context.breakdown.reduce((total, item) => total + item.tokens, 0);
			if (new Set(categories).size === categories.length && sum === context.tokens) {
				contextBreakdown = [...context.breakdown];
			}
		}
		return {
			sessionId: input.sessionId,
			contextTokens: context?.tokens ?? null,
			contextWindow: context?.contextWindow ?? null,
			contextBasis,
			contextBreakdown,
			remainingPercent: context?.percent == null ? null : Math.max(0, Math.min(100, 100 - context.percent)),
			cacheHitPercent: getLatestCacheHitPercent(this.session.sessionManager.getBranch(), this.session.model) ?? null,
		};
	}

	async compact(input: ClientParams<"session/compact">): Promise<ClientResult<"session/compact">> {
		if (this.isActive() || this.hasPendingInteractions() || this.session.isCompacting) {
			throw new AppServerError("BUSY", { sessionId: input.sessionId, requestId: input.requestId });
		}
		try {
			const result = await this.session.compact();
			return {
				sessionId: input.sessionId,
				tokensBefore: result.tokensBefore,
				estimatedTokensAfter: result.estimatedTokensAfter ?? null,
			};
		} catch (error) {
			// The runtime reports "nothing to do" and user cancellation as thrown
			// errors. Surface those as informational notices instead of a generic
			// failure so the desktop can show the real reason.
			const message = error instanceof Error ? error.message : String(error);
			if (
				message === "Nothing to compact (session too small)" ||
				message === "Already compacted" ||
				message === "Compaction cancelled"
			) {
				return { sessionId: input.sessionId, tokensBefore: 0, estimatedTokensAfter: null, message };
			}
			throw new AppServerError("OPERATION_FAILED", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		} finally {
			// compaction_end precedes the runtime's cleanup of isCompacting.
			// Publish the settled state after compact() has finished on every path.
			this.refreshLifecycleProjection();
		}
	}

	async getGoal(input: ClientParams<"session/goal/get">): Promise<ClientResult<"session/goal/get">> {
		return { sessionId: input.sessionId, goal: projectGoal(this.session.getGoal()) };
	}

	async setGoal(input: ClientParams<"session/goal/set">): Promise<ClientResult<"session/goal/set">> {
		try {
			const goal = this.session.setGoalFromUser({
				...(input.objective === undefined ? {} : { objective: input.objective }),
				...(input.status === undefined ? {} : { status: input.status }),
			});
			return { sessionId: input.sessionId, goal: projectGoal(goal)! };
		} catch {
			throw new AppServerError("INVALID_REQUEST", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
	}

	async clearGoal(input: ClientParams<"session/goal/clear">): Promise<ClientResult<"session/goal/clear">> {
		const cleared = this.session.clearGoal();
		return { sessionId: input.sessionId, cleared };
	}

	async listAgents(input: ClientParams<"agent/list">): Promise<ClientResult<"agent/list">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId });
		return this.agentCatalog.list(this.ref, input);
	}

	async readAgentItems(input: ClientParams<"agent/readItems">): Promise<ClientResult<"agent/readItems">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId });
		const completeJournal = await manager
			.readJournal(this.sessionId, input.agentId)
			.catch((error: unknown) => throwAgentError(error, input));
		const selected = manager.listSummaries(this.sessionId, true).find((agent) => agent.agentId === input.agentId);
		const includeLive = !input.taskId || selected?.currentTask?.taskId === input.taskId;
		return projectAgentItems(
			completeJournal,
			input,
			this.ref.summary.createdAt,
			includeLive ? this.agentLive.currentItems(input.agentId) : [],
		);
	}

	async sendAgentMessage(input: ClientParams<"agent/send">): Promise<ClientResult<"agent/send">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId });
		const journal = await manager
			.readJournal(this.sessionId, input.agentId)
			.catch((error: unknown) => throwAgentError(error, input));
		const prepared = await prepareAgentMessage(input, { agentDir: this.agentDir, cwd: this.runtime.cwd, journal });
		try {
			return await manager.submitMessage(
				{ kind: "user" },
				{
					agentId: input.agentId,
					requestId: input.requestId,
					delivery: input.delivery,
					input: prepared.input,
				},
			);
		} catch (error) {
			prepared.rollback();
			throwAgentError(error, input);
		}
	}

	async controlAgent(input: ClientParams<"agent/control">): Promise<ClientResult<"agent/control">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId });
		try {
			if (input.action === "stop" && input.agentId === this.sessionId) {
				if (input.scope === "self") throw new AppServerError("INVALID_PARAMS", input);
				return (await this.stopRoot(input.requestId, input.scope ?? "subtree")).receipt!;
			}
			const receipt = await manager.control(
				{ kind: "user" },
				{
					agentId: input.agentId,
					requestId: input.requestId,
					action: input.action,
					scope: input.scope ?? (input.action === "resume" ? "self" : "subtree"),
				},
			);
			if (input.action === "resume" && input.agentId === this.sessionId) this.runtime.resumeAgentContinuations();
			return receipt;
		} catch (error) {
			throwAgentError(error, input);
		}
	}

	async readAgentQueuedMessages(input: ClientParams<"agent/queue/read">): Promise<ClientResult<"agent/queue/read">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId });
		try {
			return {
				queuedTurns: projectAgentQueuedTurns(manager.listQueuedMessages({ kind: "user" }, input.agentId)),
			};
		} catch (error) {
			throwAgentError(error, input);
		}
	}

	async deleteAgentQueuedMessage(
		input: ClientParams<"agent/queue/delete">,
	): Promise<ClientResult<"agent/queue/delete">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId });
		try {
			const queued = manager
				.listQueuedMessages({ kind: "user" }, input.agentId)
				.find((message) => opaqueId(message.messageId, "queue") === input.queueItemId);
			if (!queued) throw new QueuedTurnNotFoundError(input.queueItemId);
			if (opaqueId(queued.revision, "entry") !== input.expectedRevision)
				throw new QueuedTurnConflictError(input.queueItemId);
			await manager.deleteQueuedMessage(
				{ kind: "user" },
				{
					agentId: input.agentId,
					requestId: input.requestId,
					messageId: queued.messageId,
					expectedRevision: queued.revision,
				},
			);
			return { queueItemId: input.queueItemId, deleted: true };
		} catch (error) {
			if (
				error instanceof QueuedTurnConflictError ||
				error instanceof QueuedTurnNotFoundError ||
				error instanceof QueuedTurnBusyError
			)
				throwQueuedTurnError(error, input);
			throwAgentError(error, input);
		}
	}

	async sendAgentQueuedMessage(input: ClientParams<"agent/queue/send">): Promise<ClientResult<"agent/queue/send">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId });
		try {
			const queued = manager
				.listQueuedMessages({ kind: "user" }, input.agentId)
				.find((message) => opaqueId(message.messageId, "queue") === input.queueItemId);
			if (!queued) throw new QueuedTurnNotFoundError(input.queueItemId);
			if (opaqueId(queued.revision, "entry") !== input.expectedRevision)
				throw new QueuedTurnConflictError(input.queueItemId);
			const receipt = await manager.sendQueuedMessage(
				{ kind: "user" },
				{
					agentId: input.agentId,
					requestId: input.requestId,
					messageId: queued.messageId,
					expectedRevision: queued.revision,
					delivery: input.delivery,
				},
			);
			return { ...receipt, messageId: opaqueId(receipt.messageId, "agent-message"), requestId: input.requestId };
		} catch (error) {
			if (
				error instanceof QueuedTurnConflictError ||
				error instanceof QueuedTurnNotFoundError ||
				error instanceof QueuedTurnBusyError
			)
				throwQueuedTurnError(error, input);
			throwAgentError(error, input);
		}
	}

	async interruptAgent(input: ClientParams<"agent/interrupt">): Promise<ClientResult<"agent/interrupt">> {
		// This legacy endpoint returns a child summary; root control has its own endpoint.
		if (input.agentId === this.sessionId) throw new AppServerError("INVALID_PARAMS", input);
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId, requestId: input.requestId });
		try {
			await manager.control(
				{ kind: "user" },
				{ agentId: input.agentId, requestId: input.requestId, action: "stop", scope: "subtree" },
			);
		} catch (error) {
			throwAgentError(error, input);
		}
		const summary = manager.listSummaries(this.sessionId, true).find((entry) => entry.agentId === input.agentId);
		if (!summary) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId, requestId: input.requestId });
		return { agent: agentSummaryView(summary) };
	}

	async archiveAgent(input: ClientParams<"agent/archive">): Promise<ClientResult<"agent/archive">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId, requestId: input.requestId });
		try {
			return { agent: agentSummaryView(await manager.setArchived(this.sessionId, input.agentId, input.archived)) };
		} catch (error) {
			throwAgentError(error, input);
		}
	}

	async deleteAgent(input: ClientParams<"agent/delete">): Promise<ClientResult<"agent/delete">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId, requestId: input.requestId });
		let deleted: Awaited<ReturnType<typeof manager.deleteAgent>>;
		try {
			deleted = await manager.deleteAgent(this.sessionId, input.agentId);
		} catch (error) {
			throwAgentError(error, input);
		}
		if (deleted.status !== "deleted") {
			throw new AppServerError("OPERATION_FAILED", { sessionId: input.sessionId, requestId: input.requestId });
		}
		return { agentId: input.agentId, status: "deleted" };
	}

	async renameAgent(input: ClientParams<"agent/rename">): Promise<ClientResult<"agent/rename">> {
		const manager = this.runtime.subagentManager;
		if (!manager) throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId, requestId: input.requestId });
		try {
			return { agent: agentSummaryView(await manager.renameAgent(this.sessionId, input.agentId, input.name)) };
		} catch (error) {
			throwAgentError(error, input);
		}
	}

	async setThinkingSelection(
		input: ClientParams<"session/setThinkingSelection">,
	): Promise<ClientResult<"session/setThinkingSelection">> {
		this.session.setThinkingSelection(input.selection);
		return {
			thinkingSelection: this.session.getThinkingSelection(),
			actualThinkingLevel: this.session.thinkingLevel,
			availableThinkingSelections: this.session.getAvailableThinkingSelections(),
		};
	}

	async setPermissionPreset(
		input: ClientParams<"session/setPermissionPreset">,
	): Promise<ClientResult<"session/setPermissionPreset">> {
		try {
			await this.session.setPermissionPreset(input.permissionPreset);
		} catch {
			this.publishPermissionPresetChanged();
			throw new AppServerError("OPERATION_FAILED", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
		return this.publishPermissionPresetChanged();
	}

	async setCollaborationMode(
		input: ClientParams<"session/setCollaborationMode">,
	): Promise<ClientResult<"session/setCollaborationMode">> {
		if (this.ref.scheduled || this.session.sessionManager.getHeader()?.agent) {
			throw new AppServerError("READ_ONLY_SESSION", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
		if (this.isActive() || this.hasPendingInteractions()) {
			throw new AppServerError("BUSY", { sessionId: input.sessionId, requestId: input.requestId });
		}
		if (input.collaborationMode === "default" && this.session.sessionManager.getPlanState().currentPlan) {
			throw new AppServerError("CONFLICT", { sessionId: input.sessionId, requestId: input.requestId });
		}
		try {
			await this.session.setCollaborationMode(input.collaborationMode);
		} catch {
			throw new AppServerError("OPERATION_FAILED", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
		return { collaborationMode: this.session.sessionManager.getCollaborationMode() };
	}

	async setMemoryFlags(
		input: ClientParams<"session/setMemoryFlags">,
	): Promise<ClientResult<"session/setMemoryFlags">> {
		if (this.ref.scheduled) {
			throw new AppServerError("READ_ONLY_SESSION", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
		try {
			const next = await this.session.setMemoryFlags({
				...(input.useMemory === undefined ? {} : { useMemory: input.useMemory }),
				...(input.contributeMemory === undefined ? {} : { contributeMemory: input.contributeMemory }),
			});
			this.refreshLifecycleProjection();
			return next;
		} catch {
			throw new AppServerError("OPERATION_FAILED", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
	}

	async startPlanExecution(input: ClientParams<"plan/startExecution">): Promise<ClientResult<"plan/startExecution">> {
		if (this.ref.scheduled || this.session.sessionManager.getHeader()?.agent) {
			throw new AppServerError("READ_ONLY_SESSION", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
		if (this.isActive() || this.hasPendingInteractions()) {
			throw new AppServerError("BUSY", { sessionId: input.sessionId, requestId: input.requestId });
		}
		const current = this.session.sessionManager.getPlanState().currentPlan;
		if (!current || opaqueId(current.planId, "plan") !== input.planId || current.revision !== input.revision) {
			throw new AppServerError("CONFLICT", { sessionId: input.sessionId, requestId: input.requestId });
		}
		return await this.runtime.submitPrompt({
			requestId: input.requestId,
			text: "Execute the accepted plan.",
			planExecution: { planId: current.planId, revision: current.revision },
		});
	}

	async cancelPlan(input: ClientParams<"plan/cancel">): Promise<ClientResult<"plan/cancel">> {
		if (this.ref.scheduled || this.session.sessionManager.getHeader()?.agent) {
			throw new AppServerError("READ_ONLY_SESSION", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
		if (this.isActive() || this.hasPendingInteractions()) {
			throw new AppServerError("BUSY", { sessionId: input.sessionId, requestId: input.requestId });
		}
		const current = this.session.sessionManager.getPlanState().currentPlan;
		if (!current || opaqueId(current.planId, "plan") !== input.planId || current.revision !== input.revision) {
			throw new AppServerError("CONFLICT", { sessionId: input.sessionId, requestId: input.requestId });
		}
		try {
			const plan = await this.session.cancelPlan({ planId: current.planId, revision: current.revision });
			return { plan: projectPlanView(plan), collaborationMode: "default" };
		} catch {
			throw new AppServerError("OPERATION_FAILED", {
				sessionId: input.sessionId,
				requestId: input.requestId,
			});
		}
	}

	async refreshWebSearchSettings(): Promise<void> {
		await this.session.refreshWebSearchSettings();
	}

	async refreshPermissionAutoSettings(): Promise<void> {
		await this.session.refreshPermissionAutoSettings();
	}

	getPermissionScopePreview() {
		const scope = this.session.getPermissionScopePreview();
		return {
			workspaceRoots: [...scope.workspaceRoots],
			skillReadRoots: [...scope.skillReadRoots],
			sessionWorkRoots: [...scope.sessionWorkRoots],
			memoryRoots: [...scope.memoryRoots],
			deliveryRoots: [...scope.deliveryRoots],
		};
	}

	async refreshMemorySettings(): Promise<void> {
		await this.session.refreshMemorySettings();
	}

	async prepareModelServiceSettingsRefresh(): Promise<void> {
		await this.session.prepareModelServiceSettingsRefresh();
	}

	async applyModelServiceSettingsRefresh(): Promise<void> {
		await this.session.applyModelServiceSettingsRefresh();
	}

	notifyPermissionRulesChanged(): void {
		this.session.notifyPermissionRulesChanged();
	}

	listSessionPermissionRules(projectPath: string): readonly SessionPermissionRule[] {
		return this.session.listSessionPermissionRules(projectPath);
	}

	deleteSessionPermissionRule(projectPath: string, ruleId: string): boolean {
		return this.session.deleteSessionPermissionRule(projectPath, ruleId);
	}

	clearSessionPermissionRules(projectPath: string): number {
		return this.session.clearSessionPermissionRules(projectPath);
	}

	async setModel(input: ClientParams<"session/setModel">): Promise<ClientResult<"session/setModel">> {
		this.session.modelRegistry.refresh();
		const model = this.session.modelRegistry.find(input.provider, input.modelId);
		if (!model || !this.session.modelRegistry.hasConfiguredAuth(model)) {
			throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId, requestId: input.requestId });
		}
		await this.session.setModel(model);
		const result = {
			model: { provider: model.provider, modelId: model.id },
			thinkingSelection: this.session.getThinkingSelection(),
			actualThinkingLevel: this.session.thinkingLevel,
			availableThinkingSelections: this.session.getAvailableThinkingSelections(),
		} satisfies ClientResult<"session/setModel">;
		this.publish({ type: "session/modelChanged", sessionId: this.sessionId, ...result });
		return result;
	}

	private permissionProtocolView(): {
		readonly permissionPreset: SessionSnapshot["permissionPreset"];
		readonly effectiveSettings: SessionSnapshot["effectiveSettings"];
		readonly constrainedByParent: boolean;
		readonly sandboxHealth: SessionSnapshot["sandboxHealth"];
	} {
		const view = this.session.permissionView;
		return {
			permissionPreset: view.permissionPreset,
			effectiveSettings: view.effectiveSettings,
			constrainedByParent: view.constrainedByParent,
			sandboxHealth: view.sandboxHealth,
		};
	}

	private publishPermissionPresetChanged(): ClientResult<"session/setPermissionPreset"> {
		const result = this.permissionProtocolView();
		this.publish({ type: "session/permissionPresetChanged", sessionId: this.sessionId, ...result });
		return result;
	}

	async snapshot(serverEpoch: string, currentCursor: () => number): Promise<SessionSnapshot> {
		await this.session.refreshSandboxHealth(true);
		this.refreshLifecycleProjection();
		const agentSummaries = this.runtime.subagentManager?.listSummaries(this.sessionId, false) ?? [];
		const agents = boundedAgentSummaryViews(agentSummaries, 100);
		return this.projection.snapshot(serverEpoch, currentCursor(), {
			collaborationMode: this.session.sessionManager.getCollaborationMode(),
			...this.permissionProtocolView(),
			...(this.session.permissionView.activeReview
				? {
						activeReview: {
							...this.session.permissionView.activeReview,
							actionId: opaqueId(this.session.permissionView.activeReview.actionId, "tool"),
						},
					}
				: {}),
			...(this.session.model
				? { model: { provider: this.session.model.provider, modelId: this.session.model.id } }
				: {}),
			availableModels: this.session.modelRegistry
				.getAvailable()
				.slice(0, 512)
				.map((model) => ({
					provider: model.provider,
					modelId: model.id,
					name: name(model.name, model.id),
				})),
			thinkingSelection: this.session.getThinkingSelection(),
			actualThinkingLevel: this.session.thinkingLevel,
			availableThinkingSelections: this.session.getAvailableThinkingSelections(),
			agents,
			nextAgentAfterId:
				agents.length < agentSummaries.length ? (agentSummaries[agents.length - 1]?.agentId ?? null) : null,
		});
	}

	getKnowledgeLinks(): ClientResult<"session/knowledge/get"> {
		return {
			libraries: readKnowledgeLinks(
				this.session.sessionManager.getBranch(),
				readKnowledgeCatalog(this.agentDir) ?? [],
			),
		};
	}

	setKnowledgeLinks(
		libraries: ClientResult<"session/knowledge/set">["libraries"],
	): ClientResult<"session/knowledge/set"> {
		this.session.sessionManager.appendCustomEntry(KNOWLEDGE_LINKS_CUSTOM_TYPE, { libraries });
		return { libraries };
	}

	private conversationQuotePrompt(input: Pick<ClientParams<"turn/start">, "text" | "conversationQuotes">): string {
		const quotes = input.conversationQuotes ?? [];
		assertSessionConversationQuotes(quotes);
		const manager = this.session.sessionManager;
		const resolved = quotes.map((quote) => {
			const liveMessage = this.liveMessagesByItemId.get(quote.sourceItemId);
			const entryId =
				this.durableEntryIdsByLiveItemId.get(quote.sourceItemId) ??
				(liveMessage ? manager.getMessageEntryId(liveMessage) : undefined) ??
				quote.sourceItemId;
			const entry = manager.getEntry(entryId);
			if (entry?.type !== "message" || entry.message.role !== quote.sourceRole)
				throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
			return { ...quote, sourceItemId: opaqueId(entry.id, "item") };
		});
		return formatSessionConversationQuotes(input.text, resolved);
	}

	private async resumeRootForHumanInput(requestId: string): Promise<void> {
		const manager = this.runtime.subagentManager;
		if (manager?.getRunControl(this.sessionId)?.state === "user_paused") {
			await manager.control(
				{ kind: "user" },
				{
					agentId: this.sessionId,
					requestId,
					action: "resume",
					scope: "self",
				},
			);
		}
	}

	private refreshBotSystemPrompt(): void {
		const binding = this.ref.summary.bot;
		if (!binding || binding.kind === "worker" || !this.bots) return;
		this.session.setHostSystemPromptIdentity(botSystemPrompt(this.bots.get(binding.botId), binding.kind === "group"));
	}

	recordBotMessage(record: BotMessageRecord): void {
		const manager = this.session.sessionManager;
		this.recordedBotMessages ??= new Set(manager.getJournalMetadata().flatMap((entry) => botMessageId(entry) ?? []));
		if (this.recordedBotMessages.has(record.botMessage.messageId)) return;
		manager.appendCustomEntry(BOT_MESSAGE_ENTRY, record);
		this.recordedBotMessages.add(record.botMessage.messageId);
		this.publish({ type: "item/completed", item: projectBotMessage(this.sessionId, record) });
	}

	async receiveBotPrompt(input: BotRuntimePrompt) {
		if (this.isRootActive()) return { busy: this.runtime.waitForIdle() };
		this.refreshBotSystemPrompt();
		if (input.settings) {
			const { permissionPreset, model, thinkingLevel } = input.settings;
			if (permissionPreset !== this.session.sessionManager.getPermissionPreset())
				await this.session.setPermissionPreset(permissionPreset);
			if (model && (model.provider !== this.session.model?.provider || model.modelId !== this.session.model?.id)) {
				const selected = this.session.modelRegistry.find(model.provider, model.modelId);
				if (!selected) throw new Error("The Bot's configured model is unavailable");
				await this.session.setModel(selected, { persistDefault: false });
			}
			const selection = this.session.getAvailableThinkingSelections().find((level) => level === thinkingLevel);
			if (selection && selection !== this.session.thinkingLevel)
				this.session.setThinkingLevel(selection, { persistDefault: false });
		}
		const { operationId } = await this.runtime.submitPrompt({
			requestId: input.requestId,
			text: input.text,
			hostEvent: { customType: input.customType },
		});
		const completion = this.runtime
			.waitForIdle()
			.then(() => (input.expectsReply ? botReplyText(this.session.sessionManager, operationId) : undefined));
		return { completion };
	}

	async startBotGreeting(input: {
		botId: string;
		requestId: string;
		text: string;
		failureMessage: string;
	}): Promise<{ completion: Promise<boolean> }> {
		const binding = this.ref.summary.bot;
		if (binding?.kind !== "main" || binding.botId !== input.botId || !this.bots) {
			throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
		}
		if (
			this.session.messages.some(
				(message) =>
					message.role === "user" ||
					(message.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted"),
			)
		) {
			return { completion: Promise.resolve(true) };
		}
		this.refreshBotSystemPrompt();
		try {
			const { operationId } = await this.runtime.submitPrompt({
				requestId: input.requestId,
				text: input.text,
				hostEvent: { customType: "bot_initialization" },
			});
			// Release the session queue after admission. The greeting result belongs to its own durable turn.
			const completion = this.runtime.waitForIdle().then(() => {
				const turn = this.reduced().turns.find((candidate) => candidate.operationIds.includes(operationId));
				const successful =
					turn?.state === "completed" && completedTurnHasVisibleAssistantText(this.journal(), turn.turnId);
				if (!successful) this.recordBotGreetingFailure(input.failureMessage);
				return successful;
			});
			return { completion };
		} catch (cause) {
			this.recordBotGreetingFailure(input.failureMessage);
			throw cause;
		}
	}

	private recordBotGreetingFailure(errorMessage: string): void {
		if (this.session.messages.some((message) => message.role === "assistant")) return;
		this.session.sessionManager.appendMessage({
			role: "assistant",
			content: [],
			api: "openai-completions",
			provider: "metis",
			model: "bot-initialization",
			stopReason: "error",
			errorMessage,
			timestamp: Date.now(),
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
		});
		this.refreshLifecycleProjection();
	}

	private async withTurnInput<T>(
		input: ClientParams<"turn/start">,
		submit: (message: Awaited<ReturnType<typeof prepareSessionMessage>>) => T | Promise<T>,
	): Promise<T> {
		const message = await prepareSessionMessage(
			{ ...input, text: this.conversationQuotePrompt(input) },
			{
				agentDir: this.agentDir,
				cwd: this.runtime.cwd,
				sessionId: this.sessionId,
				requestId: input.requestId,
				resolveDelivered: (id) => {
					const file = this.resolveDeliveredFile(id);
					return file && { name: file.artifact.name, path: file.path };
				},
			},
		);
		try {
			return await submit(message);
		} catch (error) {
			message.rollback();
			throw error;
		}
	}

	async startTurn(input: ClientParams<"turn/start">): Promise<ClientResult<"turn/start">> {
		this.refreshBotSystemPrompt();
		return this.withTurnInput(input, async (message) => {
			await this.resumeRootForHumanInput(input.requestId);
			return this.runtime.submitPrompt({ requestId: input.requestId, ...message.input });
		});
	}

	async steer(input: ClientParams<"turn/steer">): Promise<ClientResult<"turn/steer">> {
		this.refreshBotSystemPrompt();
		return this.withTurnInput(input, async (message) => {
			await this.resumeRootForHumanInput(input.requestId);
			return this.runtime.submitPrompt({
				requestId: input.requestId,
				...message.input,
				streamingBehavior: input.delivery === "follow_up" ? "followUp" : "steer",
			});
		});
	}

	async queueTurn(input: ClientParams<"turn/queue">): Promise<ClientResult<"turn/queue">> {
		this.refreshBotSystemPrompt();
		return this.withTurnInput(input, (message) => {
			try {
				const queuedTurn = this.runtime.enqueueQueuedTurn({ requestId: input.requestId, ...message.input });
				return { queuedTurn: queuedTurnView(queuedTurn) };
			} catch (error) {
				throwQueuedTurnError(error, input);
			}
		});
	}

	async updateQueuedTurn(input: ClientParams<"turn/queue/update">): Promise<ClientResult<"turn/queue/update">> {
		const current = this.runtime.queuedTurns.find((turn) => turn.queueItemId === input.queueItemId);
		const existing = current ? splitSessionAttachmentPrompt(current.input.text).attachments : [];
		const retainedIndexes = input.retainedAttachmentIndexes ?? existing.map((_, index) => index);
		if (
			retainedIndexes.some((index) => index >= existing.length) ||
			retainedIndexes.length + (input.attachments?.length ?? 0) > 16
		) {
			throw new AppServerError("INVALID_PARAMS", { sessionId: input.sessionId, requestId: input.requestId });
		}
		const retained = retainedIndexes.map((index) => existing[index]!);
		try {
			return await this.withTurnInput(input, (message) => {
				const queuedTurn = this.runtime.updateQueuedTurn({
					queueItemId: input.queueItemId,
					expectedRevision: input.expectedRevision,
					text: message.text,
					paused: input.paused,
					attachments: [...retained, ...message.attachments],
				});
				const retainedPaths = new Set(retained.map((attachment) => attachment.path));
				for (const attachment of existing) {
					if (!retainedPaths.has(attachment.path))
						removeSessionAttachment(this.agentDir, this.sessionId, attachment.path);
				}
				return { queuedTurn: queuedTurnView(queuedTurn) };
			});
		} catch (error) {
			throwQueuedTurnError(error, input);
		}
	}

	async deleteQueuedTurn(input: ClientParams<"turn/queue/delete">): Promise<ClientResult<"turn/queue/delete">> {
		const current = this.runtime.queuedTurns.find((turn) => turn.queueItemId === input.queueItemId);
		try {
			this.runtime.deleteQueuedTurn({
				queueItemId: input.queueItemId,
				expectedRevision: input.expectedRevision,
			});
		} catch (error) {
			throwQueuedTurnError(error, input);
		}
		if (current) {
			for (const attachment of splitSessionAttachmentPrompt(current.input.text).attachments) {
				removeSessionAttachment(this.agentDir, this.sessionId, attachment.path);
			}
		}
		return { queueItemId: input.queueItemId, deleted: true };
	}

	async sendQueuedTurn(input: ClientParams<"turn/queue/send">): Promise<ClientResult<"turn/queue/send">> {
		try {
			await this.resumeRootForHumanInput(input.requestId);
			return await this.runtime.sendQueuedTurn({
				queueItemId: input.queueItemId,
				expectedRevision: input.expectedRevision,
				delivery: input.delivery,
			});
		} catch (error) {
			throwQueuedTurnError(error, input);
		}
	}

	async interrupt(input: ClientParams<"turn/interrupt">): Promise<ClientResult<"turn/interrupt">> {
		return (await this.stopRoot(input.requestId, "subtree")).result;
	}

	private async stopRoot(requestId: string, scope: "self" | "subtree") {
		const control = this.runtime.subagentManager?.control(
			{ kind: "user" },
			{
				agentId: this.sessionId,
				action: "stop",
				scope,
				requestId,
			},
		);
		// Abort the root model now; rebuilding its runtime also unloads children, so
		// defer that rebuild until the concurrent child cleanup has settled.
		const [controlled, aborted] = await Promise.allSettled([
			control,
			this.session.abortAndDrainAgentEventPersistence(),
		]);
		const result = await this.runtime.interrupt({ requestId }).finally(() => this.refreshLifecycleProjection());
		if (controlled.status === "rejected") throw controlled.reason;
		if (aborted.status === "rejected") throw aborted.reason;
		return { receipt: controlled.value, result };
	}

	async prepareMutation(input: DurableSessionMutation): Promise<PreparedSessionMutation> {
		return prepareSessionMutation(this.session.sessionManager, input);
	}

	subscribe(listener: SessionEventListener): () => void {
		if (this.closed || this.closePromise) throw new AppServerError("NOT_FOUND", { sessionId: this.sessionId });
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async close(): Promise<void> {
		if (this.closed) return;
		if (!this.closePromise) {
			this.closePromise = this.runtime
				.dispose()
				.then(() => {
					this.runtime.setRebindSession(undefined);
					this.unsubscribeAgent?.();
					this.unsubscribeAgent = undefined;
					this.unsubscribeSubagents?.();
					this.unsubscribeSubagents = undefined;
					this.unsubscribeQueuedTurns?.();
					this.unsubscribeQueuedTurns = undefined;
					this.agentLive.clear();
					this.agentProcessHistory.close();
					this.pendingAgentReceiptRefreshes.clear();
					this.agentInputReceipts.clear();
					this.liveMessagesByItemId.clear();
					this.durableEntryIdsByLiveItemId.clear();
					this.listeners.clear();
					this.closed = true;
				})
				.finally(() => {
					if (!this.closed) this.closePromise = undefined;
				});
		}
		await this.closePromise;
	}
}

export class AgentSessionRuntimeHost implements SessionRuntimeHost {
	private readonly historyCache = new ProjectedItemCache();
	private readonly agentCatalog: AgentCatalog;
	private readonly agentDir: string;
	private readonly options: AgentSessionRuntimeHostOptions;
	private readonly trustStore: ProjectTrustStore;
	private readonly authStorage: AuthStorage;
	private readonly mcpConfigurationCoordinator: McpConfigurationCoordinator;
	private skillMutationTail: Promise<void> = Promise.resolve();

	constructor(options: AgentSessionRuntimeHostOptions) {
		this.options = options;
		this.agentDir = options.agentDir;
		this.agentCatalog = new AgentCatalog(options.agentDir);
		this.trustStore = new ProjectTrustStore(options.agentDir);
		this.authStorage = options.credentials?.createView() ?? AuthStorage.create(join(options.agentDir, "auth.json"));
		this.mcpConfigurationCoordinator = new McpConfigurationCoordinator({ authStorage: this.authStorage });
	}

	private async mutateSkill<T>(mutation: () => Promise<T>): Promise<T> {
		const previous = this.skillMutationTail;
		let release!: () => void;
		this.skillMutationTail = new Promise<void>((resolveMutation) => {
			release = resolveMutation;
		});
		await previous;
		try {
			return await mutation();
		} finally {
			release();
		}
	}

	private draftSettings(cwd: string | null): { cwd: string; settingsManager: SettingsManager } {
		const effectiveCwd = cwd ?? this.agentDir;
		const storedTrust = cwd === null ? null : this.trustStore.get(effectiveCwd);
		const projectTrusted =
			cwd !== null &&
			(storedTrust === true || (storedTrust === null && !hasTrustRequiringProjectResources(effectiveCwd)));
		return {
			cwd: effectiveCwd,
			settingsManager: SettingsManager.create(effectiveCwd, this.agentDir, { projectTrusted }),
		};
	}

	private async resolveProjectTrust(cwd: string, sessionId: string): Promise<boolean> {
		if (!hasTrustRequiringProjectResources(cwd)) return true;
		const stored = this.trustStore.get(cwd);
		if (stored !== null) return stored;
		const globalSettings = SettingsManager.create(cwd, this.agentDir, { projectTrusted: false });
		const defaultTrust = globalSettings.getDefaultProjectTrust();
		if (defaultTrust === "always") return true;
		if (defaultTrust === "never") return false;
		const choices = getProjectTrustOptions(cwd, { includeSessionOnly: true });
		const selected = await this.options.interactions?.requestProjectTrust(sessionId, cwd, choices);
		if (!selected) return false;
		if (selected.updates.length > 0) this.trustStore.setMany(selected.updates);
		return selected.trusted;
	}

	private async createRuntime(
		options: Parameters<CreateAgentSessionRuntimeFactory>[0],
		extensions: BotExtensions | undefined,
	): ReturnType<CreateAgentSessionRuntimeFactory> {
		if (options.childConfig && !options.permissionSettingsCeiling) {
			throw new Error("Child runtime is missing its permission ceiling");
		}
		const botBinding = options.sessionManager.getHeader()?.bot;
		const projectTrusted = extensions
			? null
			: await this.resolveProjectTrust(options.cwd, options.sessionManager.getSessionId());
		const settingsManager = SettingsManager.create(options.cwd, this.agentDir, { projectTrusted });
		const child = options.childConfig;
		const bot = botBinding && botBinding.kind !== "worker" ? this.bots.get(botBinding.botId) : undefined;
		const groupId = botBinding?.kind === "group" ? botBinding.sourceSessionId : undefined;
		const resourceLoaderOptions =
			child || extensions
				? {
						noExtensions: !!extensions || child?.writePolicy === "deny",
						noSkills: true,
						noPromptTemplates: true,
						noThemes: true,
						noContextFiles: !!extensions,
						systemPromptOverride: () => undefined,
						appendSystemPromptOverride: () => [],
						skillsOverride: extensions && !child ? () => extensions.skills(true) : undefined,
						declarativeHooksBridgeProvider: extensions
							? () => createDeclarativeHooksBridge(extensions.agentDir, { cwd: options.cwd })
							: undefined,
					}
				: undefined;
		const services = await createAgentSessionServices({
			cwd: options.cwd,
			agentDir: this.agentDir,
			isolatedChild: child?.writePolicy === "deny",
			settingsManager,
			mcpConfigurationCoordinator: extensions?.mcpCoordinator ?? this.mcpConfigurationCoordinator,
			...(this.options.credentials ? { authStorage: this.options.credentials.createView() } : {}),
			resourceLoaderOptions,
		});
		try {
			const childModel = child ? services.modelRegistry.find(child.model.provider, child.model.modelId) : undefined;
			if (child && (!childModel || !services.modelRegistry.hasConfiguredAuth(childModel)))
				throw new Error(`Child model is unavailable: ${child.model.provider}/${child.model.modelId}`);
			const scheduleEligible =
				!child &&
				!botBinding &&
				this.options.scheduleManager !== undefined &&
				isScheduleSessionEligible(options.sessionManager);
			const result = await createAgentSessionFromServices({
				services,
				sessionManager: options.sessionManager,
				sessionStartEvent: options.sessionStartEvent,
				backgroundOptionalMcpStartup: !child,
				memoryEvents: this.options.memoryEvents,
				mcpConfig: extensions,
				...(botBinding ? { includeAutoMemory: false } : {}),
				...(bot ? { identityPrompt: botSystemPrompt(bot, !!groupId) } : {}),
				...(groupId && this.options.groupHistoryTool
					? { customTools: [this.options.groupHistoryTool(groupId)] }
					: botBinding?.kind === "main" && bot
						? { customTools: createBotHostTools(bot.botId, this.bots, this.options.botMessaging) }
						: {}),
				...(child
					? {
							model: childModel!,
							thinkingLevel: child.thinkingLevel,
							tools: [...child.tools],
							additionalSystemPrompt: buildChildSystemPrompt(child, { agentDir: this.agentDir }),
							includeAutoMemory: false,
							permissionSettingsCeiling: options.permissionSettingsCeiling,
							workspaceWritePolicy: child.writePolicy,
						}
					: scheduleEligible
						? { additionalSystemPrompt: SCHEDULE_MAIN_PROMPT }
						: {}),
			});
			if (child) {
				const hostTools = createAgentHostTools({
					rootSessionId: child.rootSessionId,
					actorSessionId: child.agentId,
					agentId: child.agentId,
					taskId: () => {
						const tasks = new Map<string, string>();
						for (const entry of options.sessionManager.getJournalMetadata()) {
							if (entry.type === "agent_task") tasks.set(entry.taskId, entry.status);
						}
						return [...tasks].find(([, state]) => state === "running")?.[0];
					},
					allowedToolNames: child.tools,
					interactions: this.options.interactions,
					deliveredArtifacts: result.session.deliveredArtifacts,
					audit: createBrowserPermissionAudit({
						sessionId: child.agentId,
						sink: {
							append: async (event) => {
								await result.session.appendPermissionAuditEvent(event);
							},
						},
					}),
				});
				result.session.installHostTools(hostTools.tools, hostTools);
			}
			if (scheduleEligible) {
				installScheduleHost({
					session: result.session,
					manager: this.options.scheduleManager!,
					timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
				});
			}
			return { ...result, services, diagnostics: services.diagnostics };
		} catch (error) {
			services.resourceLoader.dispose?.();
			throw error;
		}
	}

	private async draftSkills(cwd: string | null, settingsContext = this.draftSettings(cwd)): Promise<readonly Skill[]> {
		const { cwd: effectiveCwd, settingsManager } = settingsContext;
		const loader = new DefaultResourceLoader({
			cwd: effectiveCwd,
			agentDir: this.agentDir,
			settingsManager,
			noExtensions: true,
			noPromptTemplates: true,
			noThemes: true,
			noContextFiles: true,
		});
		try {
			await loader.reload();
			return loader.getSkills().skills;
		} finally {
			loader.dispose();
		}
	}

	async listSkills(cwd: string | null): Promise<ClientResult<"skill/list">> {
		return publicSkills(await this.draftSkills(cwd));
	}

	private get bots(): BotService {
		if (!this.options.bots) throw new AppServerError("NOT_FOUND");
		return this.options.bots;
	}

	private async skillFiles(
		input: { cwd: string | null; botId?: string; source: string; requestId?: string },
		write = false,
	) {
		const extensions = input.botId ? this.bots.extensions(input.botId) : undefined;
		if (extensions) return { ...extensions.skillFileContext(), extensions };
		const settings = this.draftSettings(input.cwd);
		if (write && input.source === "project" && !settings.settingsManager.isProjectTrusted())
			throw new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
		return {
			agentDir: this.agentDir,
			cwd: input.cwd,
			skills: await this.draftSkills(input.cwd, settings),
			extensions,
		};
	}

	async getSkill(input: ClientParams<"skill/get">): Promise<ClientResult<"skill/get">> {
		const context = await this.skillFiles(input);
		const detail = await readSkillDetail(context.skills, input);
		return context.extensions
			? {
					...detail,
					enabled: !context.extensions.settingsManager.getDisabledSkills().has(input.name),
				}
			: detail;
	}

	async upsertSkill(input: ClientParams<"skill/upsert">): Promise<ClientResult<"skill/upsert">> {
		return this.mutateSkill(async () => {
			const context = await this.skillFiles(input, true);
			await writeSkill(context, input);
			if (context.extensions) context.extensions.revision++;
			return this.getSkill(input);
		});
	}

	async removeSkill(input: ClientParams<"skill/remove">): Promise<ClientResult<"skill/remove">> {
		return this.mutateSkill(async () => {
			const context = await this.skillFiles(input, true);
			await trashSkill(context, input);
			if (context.extensions) {
				context.extensions.revision++;
				return context.extensions.listSkills();
			}
			return this.listSkills(input.cwd);
		});
	}

	async listAgentTypes(): Promise<ClientResult<"agentType/list">> {
		const definitions = loadAgentTypeDefinitions(this.agentDir);
		const customs = new Map(readCustomAgentTypes(this.agentDir).map((entry) => [entry.id, entry]));
		return {
			availableTools: [
				...BUILT_IN_TOOL_NAMES.filter(
					(name) => !["set_tasks", "get_goal", "create_goal", "update_goal"].includes(name),
				),
				...(this.options.interactions ? DELEGATABLE_HOST_TOOL_NAMES : []),
			],
			types: Object.keys(definitions).map((id) => {
				const custom = customs.get(id);
				if (custom) return { ...custom, allowedTools: [...custom.allowedTools], builtIn: false };
				const profile = definitions[id]!;
				return {
					id,
					displayName: id,
					description: profile.purpose,
					allowedTools: [...(profile.allowedTools ?? [])],
					systemPrompt: profile.systemPrompt ?? "",
					writePolicy: profile.writePolicy,
					mayDelegate: profile.mayDelegate,
					builtIn: true,
				};
			}),
		};
	}

	async upsertAgentType(input: ClientParams<"agentType/upsert">): Promise<ClientResult<"agentType/upsert">> {
		try {
			upsertCustomAgentType(this.agentDir, { ...input.type });
		} catch (cause) {
			const failure = new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
			failure.cause = cause;
			throw failure;
		}
		return { type: { ...input.type, builtIn: false } };
	}

	async removeAgentType(input: ClientParams<"agentType/remove">): Promise<ClientResult<"agentType/remove">> {
		try {
			removeCustomAgentType(this.agentDir, input.id);
		} catch (cause) {
			const failure = new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
			failure.cause = cause;
			throw failure;
		}
		return { id: input.id };
	}

	async inspectSkillImport(
		input: ClientParams<"skill/import/inspect">,
	): Promise<ClientResult<"skill/import/inspect">> {
		return inspectSkillImport(await this.skillFiles(input, true), input);
	}

	async importSkills(input: ClientParams<"skill/import">): Promise<ClientResult<"skill/import">> {
		return this.mutateSkill(async () => {
			const context = await this.skillFiles(input, true);
			await importSkills(context, input);
			if (context.extensions) {
				context.extensions.revision++;
				return context.extensions.listSkills();
			}
			return this.listSkills(input.cwd);
		});
	}

	async importWorkExtension(
		input: ClientParams<"bot/extensions/import">,
	): Promise<ClientResult<"bot/extensions/import">> {
		const target = this.bots.extensions(input.botId);
		const item = input.item;
		if (item.kind === "skill") {
			await this.mutateSkill(async () => {
				await copyWorkSkill(
					target.skillFileContext(),
					await this.draftSkills(item.cwd),
					item.source,
					item.name,
					input.requestId,
				);
				target.revision++;
			});
		} else if (item.kind === "hook") {
			target.hooks.copyFrom(this.agentDir, item.id, this.bots.workingDirectory(input.botId));
		} else {
			const work = this.draftMcpReadContext(item.cwd);
			const plugin =
				item.scope === "plugin"
					? readPluginSnapshot(this.agentDir).mcp.find((entry) => entry.name === item.name)
					: undefined;
			const server =
				item.scope === "plugin"
					? plugin && resolvePluginMcpSettings(plugin, work.cwd)
					: mcpDefinitionAtScope(work.settingsManager, item.scope, item.name);
			if (!server) throw new AppServerError("NOT_FOUND", { requestId: input.requestId });
			try {
				await target.mcpCoordinator.mutate({
					settingsManager: target.settingsManager,
					cwd: this.bots.workingDirectory(input.botId),
					scope: "user",
					changes: [
						{
							name: item.name,
							expectedRevision: null,
							next: server,
							credential: copyMcpCredential(
								this.authStorage,
								work.cwd,
								item.scope === "project" ? "project" : "user",
								item.name,
								server,
							),
						},
					],
				});
			} catch (cause) {
				if (cause instanceof McpConfigurationConflictError)
					throw new AppServerError("CONFLICT", { requestId: input.requestId });
				throw cause;
			}
		}
		return {};
	}

	private draftMcpReadContext(cwd: string | null) {
		const context = this.draftSettings(cwd);
		this.authStorage.reload();
		return context;
	}

	private draftMcpRows(context: {
		readonly cwd: string;
		readonly settingsManager: SettingsManager;
	}): ClientResult<"mcp/list"> {
		const snapshot = readPluginSnapshot(this.agentDir);
		const serverConfigs = snapshot.mcp.map((comp) => {
			const instantiated = resolvePluginMcpSettings(comp, context.cwd);
			return resolveMcpServerSettings(
				comp.name,
				instantiated,
				context.cwd,
				process.env,
				{ scope: "user", name: comp.name },
				{ pluginOwner: comp.owner, originalName: comp.originalName },
			);
		});
		const pluginMcpStatuses = serverConfigs.map((config) => ({
			name: config.name,
			originalName: config.originalName,
			pluginOwner: config.pluginOwner,
			state: "connected" as const,
			transport: config.transport,
			required: config.required,
			toolCount: 0,
			resourceCount: 0,
			resourceTemplateCount: 0,
			promptCount: 0,
			capabilities: ["tools"],
		}));
		return {
			servers: publicMcpServers(context.settingsManager, {
				statuses: pluginMcpStatuses,
				serverConfigs,
				credentialStatus: (scope, name, server) =>
					mcpCredentialStatus(this.authStorage, context.cwd, scope, name, server),
			}),
		};
	}

	async listMcpServers(cwd: string | null): Promise<ClientResult<"mcp/list">> {
		return this.draftMcpRows(this.draftMcpReadContext(cwd));
	}

	async inspectMcpImport(input: ClientParams<"mcp/import/inspect">): Promise<ClientResult<"mcp/import/inspect">> {
		const context = this.draftMcpContext(input);
		const settings =
			input.scope === "user"
				? context.settingsManager.getGlobalSettings()
				: context.settingsManager.getProjectSettings();
		const existing = new Map(
			Object.entries(settings.mcpServers ?? {}).map(([name, server]) => [
				name,
				mcpRevision(
					input.scope,
					name,
					server,
					mcpCredentialState(this.authStorage, context.cwd, input.scope, name, server),
				),
			]),
		);
		try {
			return inspectMcpImportSource({ scope: input.scope, cwd: context.cwd, text: input.text }, existing);
		} catch {
			throw new AppServerError("INVALID_REQUEST");
		}
	}

	async importMcpServers(input: ClientParams<"mcp/import">): Promise<ClientResult<"mcp/import">> {
		const context = this.draftMcpContext(input);
		let resolved: ReturnType<typeof resolveMcpImport>;
		try {
			resolved = resolveMcpImport(
				{ scope: input.scope, cwd: context.cwd, text: input.text },
				input.candidates,
				input.sourceRevision,
			);
		} catch {
			throw new AppServerError("CONFLICT", { requestId: input.requestId });
		}
		const changes = resolved.entries.map((entry) => {
			const current = mcpDefinitionAtScope(context.settingsManager, input.scope, entry.name);
			return {
				name: entry.name,
				expectedRevision: entry.expectedRevision,
				next: inputMcpServer(entry.server, current, context.cwd),
				credential: mcpCredentialChange(entry.credential),
			};
		});
		try {
			await this.mcpConfigurationCoordinator.mutate({
				settingsManager: context.settingsManager,
				cwd: context.cwd,
				scope: input.scope,
				changes,
			});
			return this.draftMcpRows(context);
		} catch (error) {
			if (error instanceof McpConfigurationConflictError) {
				throw new AppServerError("CONFLICT", { requestId: input.requestId });
			}
			throw new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
		}
	}

	private draftMcpContext(input: { cwd?: string | null; scope: "user" | "project" | "plugin"; requestId?: string }): {
		settingsManager: SettingsManager;
		cwd: string;
		targetCwd: string | null;
		scope: "user" | "project";
	} {
		if (input.scope === "plugin") throw new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
		if (!("cwd" in input)) throw new AppServerError("INVALID_REQUEST", { requestId: input.requestId });
		if (input.scope === "project" && input.cwd === null) {
			throw new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
		}
		const context = this.draftMcpReadContext(input.cwd ?? null);
		if (input.scope === "project" && !context.settingsManager.isProjectTrusted()) {
			throw new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
		}
		return { ...context, targetCwd: input.cwd ?? null, scope: input.scope };
	}

	async getMcpServer(input: ClientParams<"mcp/get">): Promise<ClientResult<"mcp/get">> {
		const context = this.draftMcpContext(input);
		const server = this.draftMcpRows(context).servers.find(
			(row) => row.scope === input.scope && row.name === input.name,
		);
		if (!server) throw new AppServerError("NOT_FOUND");
		return publicMcpDetail(server);
	}

	async upsertMcpServer(input: ClientParams<"mcp/upsert">): Promise<ClientResult<"mcp/upsert">> {
		const context = this.draftMcpContext(input);
		const current = mcpDefinitionAtScope(context.settingsManager, context.scope, input.name);
		try {
			const next = inputMcpServer(input.server, current, context.cwd);
			await this.mcpConfigurationCoordinator.mutate({
				settingsManager: context.settingsManager,
				cwd: context.cwd,
				scope: context.scope,
				changes: [
					{
						name: input.name,
						expectedRevision: input.expectedRevision,
						next,
						credential: mcpCredentialChange(input.credential),
					},
				],
			});
			return this.draftMcpRows(context);
		} catch (error) {
			if (error instanceof McpConfigurationConflictError) {
				throw new AppServerError("CONFLICT", { requestId: input.requestId });
			}
			if (error instanceof AppServerError) throw error;
			throw new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
		}
	}

	async removeMcpServer(input: ClientParams<"mcp/remove">): Promise<ClientResult<"mcp/remove">> {
		const context = this.draftMcpContext(input);
		try {
			await this.mcpConfigurationCoordinator.mutate({
				settingsManager: context.settingsManager,
				cwd: context.cwd,
				scope: context.scope,
				changes: [
					{
						name: input.name,
						expectedRevision: input.expectedRevision,
						next: undefined,
						credential: { action: "remove" },
					},
				],
			});
			return this.draftMcpRows(context);
		} catch (error) {
			if (error instanceof McpConfigurationConflictError) {
				throw new AppServerError("CONFLICT", { requestId: input.requestId });
			}
			if (error instanceof AppServerError) throw error;
			throw new AppServerError("OPERATION_FAILED", { requestId: input.requestId });
		}
	}

	async open(ref: SessionRef): Promise<OpenedSessionRuntime> {
		if (ref.summary.archived) throw new AppServerError("NOT_FOUND", { sessionId: ref.summary.sessionId });
		if (ref.scheduled)
			return new ReadonlyScheduledSessionRuntime(
				ref,
				this.agentDir,
				this.historyCache,
				await this.listMcpServers(ref.summary.cwd),
			);
		let manager: SessionManager;
		try {
			manager = SessionManager.open(ref.path, undefined, undefined, { indexedHistory: true });
		} catch (error) {
			const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : undefined;
			if (code === "ENOENT") throw new AppServerError("NOT_FOUND", { sessionId: ref.summary.sessionId });
			if (error instanceof Error && error.name === "SessionLeaseError") {
				throw new AppServerError("SESSION_IN_USE", { sessionId: ref.summary.sessionId });
			}
			if (error instanceof Error && error.name === "UnsupportedSessionVersionError") {
				throw new AppServerError("SESSION_VERSION_UNSUPPORTED", { sessionId: ref.summary.sessionId });
			}
			if (error instanceof Error && /^(CorruptSessionError|SessionJournalPoisonedError)$/.test(error.name)) {
				throw new AppServerError("SESSION_CORRUPT", { sessionId: ref.summary.sessionId });
			}
			throw new AppServerError("OPERATION_FAILED", { sessionId: ref.summary.sessionId });
		}
		try {
			const binding = manager.getHeader()?.bot;
			const botExtensions = binding && binding.kind !== "worker" ? this.bots.extensions(binding.botId) : undefined;
			const initialBotRevision = botExtensions?.revision ?? 0;
			// Delegated sessions use the same factory as their owner, including after a runtime rebuild.
			const runtime = await createAgentSessionRuntime((options) => this.createRuntime(options, botExtensions), {
				cwd: manager.getCwd(),
				agentDir: this.agentDir,
				sessionManager: manager,
			});
			try {
				const opened = new OpenedAgentSessionRuntime(runtime, ref, {
					agentDir: this.agentDir,
					agentCatalog: this.agentCatalog,
					historyCache: this.historyCache,
					interactions: this.options.interactions,
					authStorage: botExtensions?.authStorage ?? this.authStorage,
					mcpConfiguration: botExtensions?.mcpCoordinator ?? this.mcpConfigurationCoordinator,
					bots: this.options.bots,
					botExtensions,
					initialBotRevision,
				});
				await opened.initialize();
				manager.releaseJournalReadCache();
				return opened;
			} catch (error) {
				await runtime.dispose().catch(() => undefined);
				throw error;
			}
		} catch (error) {
			manager.close();
			if (error instanceof AppServerError) throw error;
			throw new AppServerError("OPERATION_FAILED", { sessionId: ref.summary.sessionId });
		}
	}
}
