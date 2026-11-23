import { randomUUID } from "node:crypto";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import * as fsPromises from "node:fs/promises";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import type {
	ClientParams,
	ClientResult,
	DomainEvent,
	InteractionResponseInput,
	RpcErrorResponse,
	ServerRpcRequest,
	SessionGoalView,
	SessionSnapshot,
	SessionSummary,
} from "@metis/app-protocol";
import { PROTOCOL_VERSION, RPC_ERROR_CODES } from "@metis/app-protocol";
import {
	getDefaultSessionDir,
	getManagedWorkspaceDir,
	getSessionDisplayMetadataPath,
	ProjectPermissionRuleStore,
	ProjectTrustStore,
	SessionManager,
	SettingsManager,
} from "@metis/coding-agent/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs/promises", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:fs/promises")>()),
}));

import { AppServer } from "../src/app-server.ts";
import {
	type DurableSessionMutation,
	type PreparedSessionMutation,
	prepareSessionMutation,
} from "../src/durable-mutation.ts";
import { readDeliveredFile } from "../src/read-delivered-file.ts";
import type {
	OpenedSessionRuntime,
	SessionEventListener,
	SessionRef,
	SessionRuntimeHost,
} from "../src/session-runtime-host.ts";

const REQUEST_A = "00000000-0000-4000-8000-000000000001";
const REQUEST_B = "00000000-0000-4000-8000-000000000002";
const REQUEST_C = "00000000-0000-4000-8000-000000000003";
const REQUEST_D = "00000000-0000-4000-8000-000000000004";
const REQUEST_E = "00000000-0000-4000-8000-000000000005";
const REQUEST_F = "00000000-0000-4000-8000-000000000006";
const REQUEST_G = "00000000-0000-4000-8000-000000000007";
const REQUEST_H = "00000000-0000-4000-8000-000000000008";

class FakeRuntime implements OpenedSessionRuntime {
	readonly sessionId: string;
	private readonly ref: SessionRef;
	private readonly listeners = new Set<SessionEventListener>();
	private goal: SessionGoalView | null = null;
	active = false;
	pendingInteractions = false;
	closed = false;
	startCalls = 0;
	compactCalls = 0;
	agentInterruptCalls = 0;
	webSearchRefreshCalls = 0;
	permissionAutoRefreshCalls = 0;
	permissionRulesRefreshCalls = 0;
	memoryRefreshCalls = 0;
	sessionName: string | undefined;

	notifyPermissionRulesChanged(): void {
		this.permissionRulesRefreshCalls += 1;
	}

	constructor(ref: SessionRef) {
		this.ref = ref;
		this.sessionId = ref.summary.sessionId;
	}

	private publish(event: DomainEvent): void {
		for (const listener of this.listeners) listener(event);
	}

	isActive(): boolean {
		return this.active;
	}

	hasPendingInteractions(): boolean {
		return this.pendingInteractions;
	}

	getSummary(): SessionSummary {
		return {
			...this.ref.summary,
			...(this.sessionName ? { name: this.sessionName } : {}),
			state: this.active ? "running" : "idle",
		};
	}

	async markRead(): Promise<SessionSummary> {
		return this.getSummary();
	}

	async renameSession(name: string): Promise<SessionSummary> {
		this.sessionName = name.trim();
		return this.getSummary();
	}

	async fork(): Promise<string> {
		return `fork-${this.sessionId}`;
	}

	async listSkills(): Promise<ClientResult<"skill/list">> {
		return { skills: [{ name: "pdf", description: "Read and create PDF documents" }] };
	}

	async listMcpServers(): Promise<ClientResult<"mcp/list">> {
		return { servers: [] };
	}

	async inspectMcpImport(): Promise<ClientResult<"mcp/import/inspect">> {
		throw new Error("No MCP import in fixture");
	}

	async importMcpServers(): Promise<ClientResult<"mcp/import">> {
		return { servers: [] };
	}

	async getMcpServer(): Promise<ClientResult<"mcp/get">> {
		throw new Error("No MCP server in fixture");
	}

	async getMcpCatalogItem(): Promise<ClientResult<"mcp/catalog/get">> {
		return {
			kind: "tool",
			id: "search_docs",
			name: "Search docs",
			description: "Search product documentation",
			inputSchema: '{"type":"object"}',
		};
	}

	async upsertMcpServer(): Promise<ClientResult<"mcp/upsert">> {
		return { servers: [] };
	}

	async removeMcpServer(): Promise<ClientResult<"mcp/remove">> {
		return { servers: [] };
	}

	async restartMcpServer(): Promise<ClientResult<"mcp/restart">> {
		throw new Error("No MCP server in fixture");
	}

	async setMcpCredential(): Promise<ClientResult<"mcp/credential/set">> {
		throw new Error("No MCP server in fixture");
	}

	async clearMcpCredential(): Promise<ClientResult<"mcp/credential/clear">> {
		throw new Error("No MCP server in fixture");
	}

	async readProcess(): Promise<ClientResult<"session/readProcess">> {
		return { total: 0, index: 0, process: null };
	}

	async readItems(_input: ClientParams<"session/readItems">): Promise<ClientResult<"session/readItems">> {
		return { items: [], nextBeforeItemId: null };
	}

	async readImage(): Promise<ClientResult<"session/readImage">> {
		throw new Error("No image in fixture");
	}

	async openDeliveredFile(): Promise<ClientResult<"session/openDeliveredFile">> {
		throw new Error("No delivered file in fixture");
	}

	async readDeliveredFile(
		input: ClientParams<"session/readDeliveredFile">,
	): Promise<ClientResult<"session/readDeliveredFile">> {
		return {
			fileId: input.fileId,
			name: "sample.pdf",
			byteLength: 1024,
			data: "JVBERi0xLjQK...",
			mediaType: "application/pdf",
		};
	}

	async getStatus(input: ClientParams<"session/status">): Promise<ClientResult<"session/status">> {
		return {
			sessionId: input.sessionId,
			contextTokens: 64_000,
			contextWindow: 128_000,
			contextBasis: "reported_total",
			contextBreakdown: [{ category: "conversation", tokens: 64_000 }],
			remainingPercent: 50,
			cacheHitPercent: 25,
		};
	}

	async compact(input: ClientParams<"session/compact">): Promise<ClientResult<"session/compact">> {
		this.compactCalls += 1;
		return { sessionId: input.sessionId, tokensBefore: 64_000, estimatedTokensAfter: 8_000 };
	}

	async getGoal(input: ClientParams<"session/goal/get">): Promise<ClientResult<"session/goal/get">> {
		return { sessionId: input.sessionId, goal: this.goal };
	}

	async setGoal(input: ClientParams<"session/goal/set">): Promise<ClientResult<"session/goal/set">> {
		if (input.objective === undefined && input.status === undefined) {
			throw new Error("Goal set requires an objective and/or status");
		}
		if (input.objective === undefined && this.goal === null) {
			throw new Error("Cannot update goal status because this thread has no goal");
		}
		const now = new Date().toISOString();
		this.goal = {
			goalId: this.goal?.goalId ?? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
			objective: input.objective ?? this.goal!.objective,
			status: input.status ?? "active",
			timeUsedSeconds: this.goal?.timeUsedSeconds ?? 0,
			activeStartedAt: (input.status ?? "active") === "active" ? now : null,
		};
		this.publish({ type: "session/goalChanged", sessionId: this.sessionId, goal: this.goal });
		return { sessionId: input.sessionId, goal: this.goal };
	}

	async clearGoal(input: ClientParams<"session/goal/clear">): Promise<ClientResult<"session/goal/clear">> {
		const cleared = this.goal !== null;
		this.goal = null;
		if (cleared) this.publish({ type: "session/goalChanged", sessionId: this.sessionId, goal: null });
		return { sessionId: input.sessionId, cleared };
	}

	async listAgents(): Promise<ClientResult<"agent/list">> {
		return { agents: [], nextAfterAgentId: null };
	}

	async sendAgentMessage(): Promise<ClientResult<"agent/send">> {
		throw new Error("No child conversation in fixture");
	}

	async readAgentQueuedMessages(): Promise<ClientResult<"agent/queue/read">> {
		return { queuedTurns: [] };
	}

	async deleteAgentQueuedMessage(
		input: ClientParams<"agent/queue/delete">,
	): Promise<ClientResult<"agent/queue/delete">> {
		return { queueItemId: input.queueItemId, deleted: true };
	}

	async sendAgentQueuedMessage(): Promise<ClientResult<"agent/queue/send">> {
		throw new Error("No child conversation in fixture");
	}

	async controlAgent(): Promise<ClientResult<"agent/control">> {
		throw new Error("No child control in fixture");
	}

	async readAgentItems(_input: ClientParams<"agent/readItems">): Promise<ClientResult<"agent/readItems">> {
		return { items: [], nextBeforeItemId: null };
	}

	async interruptAgent(input: ClientParams<"agent/interrupt">): Promise<ClientResult<"agent/interrupt">> {
		this.agentInterruptCalls += 1;
		return {
			agent: {
				agentId: input.agentId,
				name: "Child",
				agentType: "worker",
				depth: 1,
				status: "stopped",
				archived: false,
				parentSessionId: this.sessionId,
				rootSessionId: this.sessionId,
				agentPath: [input.agentId],
				tasks: [
					{
						taskId: "33333333-3333-4333-8333-333333333333",
						status: "stopped",
						taskSummary: "Test child",
						createdAt: this.ref.summary.createdAt,
						updatedAt: this.ref.summary.updatedAt,
					},
				],
				latestTask: {
					taskId: "33333333-3333-4333-8333-333333333333",
					status: "stopped",
					taskSummary: "Test child",
					createdAt: this.ref.summary.createdAt,
					updatedAt: this.ref.summary.updatedAt,
				},
				createdAt: this.ref.summary.createdAt,
				updatedAt: this.ref.summary.updatedAt,
			},
		};
	}

	async archiveAgent(): Promise<ClientResult<"agent/archive">> {
		throw new Error("No agent archive in fixture");
	}

	async renameAgent(): Promise<ClientResult<"agent/rename">> {
		throw new Error("No agent rename in fixture");
	}

	async deleteAgent(input: ClientParams<"agent/delete">): Promise<ClientResult<"agent/delete">> {
		return { agentId: input.agentId, status: "deleted" };
	}

	async setThinkingSelection(
		input: ClientParams<"session/setThinkingSelection">,
	): Promise<ClientResult<"session/setThinkingSelection">> {
		return {
			thinkingSelection: input.selection,
			actualThinkingLevel: input.selection,
			availableThinkingSelections: ["off", "high", "max"],
		};
	}

	async setPermissionPreset(
		input: ClientParams<"session/setPermissionPreset">,
	): Promise<ClientResult<"session/setPermissionPreset">> {
		return {
			permissionPreset: input.permissionPreset,
			effectiveSettings:
				input.permissionPreset === "full"
					? { sandboxPolicy: "danger-full-access", approvalPolicy: "user" }
					: input.permissionPreset === "ask"
						? { sandboxPolicy: "workspace-write", approvalPolicy: "user" }
						: { sandboxPolicy: "workspace-write", approvalPolicy: "auto-review" },
			constrainedByParent: false,
			sandboxHealth: "healthy",
		};
	}

	async setMemoryFlags(
		input: ClientParams<"session/setMemoryFlags">,
	): Promise<ClientResult<"session/setMemoryFlags">> {
		return {
			useMemory: input.useMemory ?? true,
			contributeMemory: input.contributeMemory ?? true,
		};
	}

	async setCollaborationMode(
		input: ClientParams<"session/setCollaborationMode">,
	): Promise<ClientResult<"session/setCollaborationMode">> {
		return { collaborationMode: input.collaborationMode };
	}

	async startPlanExecution(input: ClientParams<"plan/startExecution">): Promise<ClientResult<"plan/startExecution">> {
		return { operationId: input.requestId, status: "accepted" };
	}

	async cancelPlan(input: ClientParams<"plan/cancel">): Promise<ClientResult<"plan/cancel">> {
		return {
			plan: {
				planId: input.planId,
				revision: input.revision,
				title: "Plan",
				markdown: "# Plan",
				status: "cancelled",
				createdAt: this.ref.summary.createdAt,
			},
			collaborationMode: "default",
		};
	}

	async setModel(input: ClientParams<"session/setModel">): Promise<ClientResult<"session/setModel">> {
		return {
			model: { provider: input.provider, modelId: input.modelId },
			thinkingSelection: "high",
			actualThinkingLevel: "high",
			availableThinkingSelections: ["off", "high", "max"],
		};
	}

	async snapshot(serverEpoch: string, currentCursor: () => number): Promise<SessionSnapshot> {
		return {
			session: this.getSummary(),
			collaborationMode: "default",
			permissionPreset: "ask",
			effectiveSettings: { sandboxPolicy: "workspace-write", approvalPolicy: "user" },
			constrainedByParent: false,
			sandboxHealth: "healthy",
			turns: [],
			recentItems: [],
			nextBeforeItemId: null,
			activeTurnId: null,
			pendingInteractions: [],
			queuedTurns: [],
			tasks: [],
			deliveredFiles: [],
			goal: this.goal,
			thinkingSelection: "high",
			actualThinkingLevel: "high",
			availableThinkingSelections: ["off", "high", "max"],
			agents: [],
			serverEpoch,
			cursor: currentCursor(),
		};
	}

	async startTurn(input: ClientParams<"turn/start">): Promise<ClientResult<"turn/start">> {
		this.startCalls += 1;
		return { operationId: input.requestId, status: "accepted" };
	}

	async steer(input: ClientParams<"turn/steer">): Promise<ClientResult<"turn/steer">> {
		return { operationId: input.requestId, status: "accepted" };
	}

	async queueTurn(input: ClientParams<"turn/queue">): Promise<ClientResult<"turn/queue">> {
		return {
			queuedTurn: {
				queueItemId: `queue_${input.requestId}`,
				revision: `entry_${input.requestId}`,
				state: this.active ? "queued" : "paused",
				text: input.text,
				attachments: [],
			},
		};
	}

	async updateQueuedTurn(input: ClientParams<"turn/queue/update">): Promise<ClientResult<"turn/queue/update">> {
		return {
			queuedTurn: {
				queueItemId: input.queueItemId,
				revision: `entry_${input.requestId}`,
				state: "queued",
				text: input.text,
				attachments: [],
			},
		};
	}

	async deleteQueuedTurn(input: ClientParams<"turn/queue/delete">): Promise<ClientResult<"turn/queue/delete">> {
		return { queueItemId: input.queueItemId, deleted: true };
	}

	async sendQueuedTurn(input: ClientParams<"turn/queue/send">): Promise<ClientResult<"turn/queue/send">> {
		return { operationId: input.requestId, queueItemId: input.queueItemId, status: "accepted" };
	}

	async interrupt(input: ClientParams<"turn/interrupt">): Promise<ClientResult<"turn/interrupt">> {
		this.active = false;
		return { operationId: input.requestId, status: "accepted" };
	}

	async refreshWebSearchSettings(): Promise<void> {
		this.webSearchRefreshCalls += 1;
	}

	async refreshPermissionAutoSettings(): Promise<void> {
		this.permissionAutoRefreshCalls += 1;
	}

	async refreshMemorySettings(): Promise<void> {
		this.memoryRefreshCalls += 1;
	}

	async prepareMutation(_input: DurableSessionMutation): Promise<PreparedSessionMutation> {
		const manager = SessionManager.open(this.ref.path);
		try {
			return prepareSessionMutation(manager, _input);
		} finally {
			manager.close();
		}
	}

	subscribe(listener: SessionEventListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	async close(): Promise<void> {
		this.closed = true;
	}
}

class FakeHost implements SessionRuntimeHost {
	readonly runtimes = new Map<string, FakeRuntime>();
	readonly listSkills = vi.fn(
		async (): Promise<ClientResult<"skill/list">> => ({
			skills: [{ name: "global", description: "A global Skill" }],
		}),
	);
	readonly inspectSkillImport = vi.fn(
		async (): Promise<ClientResult<"skill/import/inspect">> => ({
			revision: "c".repeat(64),
			candidates: [{ id: "demo", name: "demo", description: "Demo Skill", fileCount: 1 }],
		}),
	);
	readonly importSkills = vi.fn(
		async (): Promise<ClientResult<"skill/import">> => ({
			skills: [{ name: "demo", description: "Demo Skill", source: "user" }],
		}),
	);
	readonly open = vi.fn(async (ref: SessionRef): Promise<FakeRuntime> => {
		const runtime = new FakeRuntime(ref);
		this.runtimes.set(runtime.sessionId, runtime);
		return runtime;
	});
}

function initialize(id = "initialize") {
	return {
		jsonrpc: "2.0" as const,
		id,
		method: "initialize" as const,
		params: { protocolVersion: PROTOCOL_VERSION, client: { name: "test", version: "1" }, capabilities: [] },
	};
}

function writeSession(root: string, sessionId: string, cwd: string, tail = ""): string {
	const directory = join(root, "project");
	mkdirSync(directory, { recursive: true });
	const path = join(directory, `${sessionId}.jsonl`);
	writeFileSync(
		path,
		`${JSON.stringify({
			type: "session",
			version: 5,
			id: sessionId,
			timestamp: "2026-01-01T00:00:00.000Z",
			cwd,
		})}\n${tail}`,
	);
	return path;
}

function writeProjectSession(
	agentDir: string,
	sessionsRoot: string,
	sessionId: string,
	cwd: string,
	options: {
		archived?: boolean;
		cwdOrigin?: "managed" | "user-selected";
		scheduled?: { taskId: string; runId: string };
	} = {},
): string {
	const storageKey = basename(getDefaultSessionDir(cwd, agentDir));
	const directory = options.archived ? join(sessionsRoot, ".archive", storageKey) : join(sessionsRoot, storageKey);
	mkdirSync(directory, { recursive: true });
	const path = join(directory, `${sessionId}.jsonl`);
	writeFileSync(
		path,
		`${JSON.stringify({
			type: "session",
			version: 10,
			id: sessionId,
			timestamp: "2026-01-01T00:00:00.000Z",
			cwd,
			cwdOrigin: options.cwdOrigin ?? "user-selected",
			...(options.scheduled ? { scheduled: options.scheduled } : {}),
		})}\n`,
	);
	return path;
}

function expectError(response: unknown, code: number): RpcErrorResponse {
	expect(response).toMatchObject({ jsonrpc: "2.0", error: { code } });
	return response as RpcErrorResponse;
}

describe("AppServer", () => {
	let tempDir: string;
	let agentDir: string;
	let sessionsRoot: string;
	let projectDir: string;
	const servers = new Set<AppServer>();

	async function createTestServer(...args: Parameters<typeof AppServer.create>): Promise<AppServer> {
		const server = await AppServer.create(...args);
		servers.add(server);
		return server;
	}

	beforeEach(() => {
		tempDir = mkdtempSync(join(tmpdir(), "app-server-test-"));
		agentDir = join(tempDir, "agent");
		sessionsRoot = join(agentDir, "sessions");
		projectDir = join(tempDir, "project");
		mkdirSync(projectDir, { recursive: true });
	});

	afterEach(async () => {
		for (const server of servers) server.beginShutdown();
		try {
			await Promise.all([...servers].map((server) => server.waitForShutdown()));
		} finally {
			servers.clear();
			vi.restoreAllMocks();
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	it("retries a failed bot rename with the original request id", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const created = await connection.handle({
			jsonrpc: "2.0",
			id: "create",
			method: "bot/create",
			params: { requestId: REQUEST_A, name: "Original", greeting: "Hello" },
		});
		const { bot } = (created as { result: ClientResult<"bot/create"> }).result;
		const update = {
			jsonrpc: "2.0",
			id: "rename",
			method: "bot/update",
			params: {
				requestId: REQUEST_B,
				botId: bot.botId,
				changes: { name: { expected: bot.name, value: "Renamed" } },
			},
		} as const;
		vi.spyOn(server.catalog, "renameClosedSession").mockRejectedValueOnce(new Error("simulated rename failure"));
		expect(await connection.handle(update)).toHaveProperty("error");
		expectError(
			await connection.handle({
				...update,
				params: { ...update.params, changes: { name: { expected: bot.name, value: "Different request" } } },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
		expect(await connection.handle(update)).toMatchObject({
			result: { bot: { name: "Renamed" }, session: { name: "Renamed" } },
		});
	});

	it("creates, opens, and restores a bot through real RPC without exposing memory controls", async () => {
		const firstHost = new FakeHost();
		const firstServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: firstHost });
		const connection = firstServer.connect();
		await connection.handle(initialize());
		const create = {
			jsonrpc: "2.0" as const,
			id: "bot-create",
			method: "bot/create" as const,
			params: {
				requestId: REQUEST_A,
				cwd: projectDir,
				name: "RPC Bot",
				description: "Bot created through RPC",
				systemPrompt: "Use the bot runtime.",
			},
		};
		const createdResponse = await connection.handle(create);
		const created = (createdResponse as { result: ClientResult<"bot/create"> }).result;
		expect(created.session.bot).toEqual({ botId: REQUEST_A, kind: "main" });
		expect(await connection.handle({ ...create, id: "bot-create-replay" })).toMatchObject({
			result: (createdResponse as { result: unknown }).result,
		});
		expect(await connection.handle({ jsonrpc: "2.0", id: "bot-list", method: "bot/list", params: {} })).toMatchObject(
			{ result: { bots: [{ botId: REQUEST_A, mainSessionId: created.bot.mainSessionId }] } },
		);
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "bot-update",
				method: "bot/update",
				params: {
					requestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
					botId: created.bot.botId,
					changes: {
						name: { expected: created.bot.name, value: "Renamed RPC Bot" },
						description: { expected: created.bot.description, value: "Updated through RPC" },
					},
				},
			}),
		).toMatchObject({
			result: {
				bot: { botId: REQUEST_A, name: "Renamed RPC Bot" },
				session: { sessionId: created.bot.mainSessionId, name: "Renamed RPC Bot" },
			},
		});
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "bot-open",
				method: "session/open",
				params: { sessionId: created.bot.mainSessionId },
			}),
		).toMatchObject({ result: { session: { sessionId: created.bot.mainSessionId } } });
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "bot-turn",
				method: "turn/start",
				params: {
					sessionId: created.bot.mainSessionId,
					requestId: REQUEST_B,
					text: "Hello bot",
					attachments: [],
				},
			}),
		).toMatchObject({ result: { status: "accepted" } });
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "bot-memory",
				method: "session/setMemoryFlags",
				params: { sessionId: created.bot.mainSessionId, requestId: REQUEST_C, useMemory: true },
			}),
			RPC_ERROR_CODES.READ_ONLY_SESSION,
		);

		firstServer.beginShutdown();
		await firstServer.waitForShutdown();
		servers.delete(firstServer);
		const secondServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const restored = secondServer.connect();
		await restored.handle(initialize("initialize-restored"));
		expect(
			await restored.handle({ jsonrpc: "2.0", id: "bot-list-restored", method: "bot/list", params: {} }),
		).toMatchObject({
			result: { bots: [{ botId: REQUEST_A, mainSessionId: created.bot.mainSessionId, name: "Renamed RPC Bot" }] },
		});
	});

	it("fails startup visibly when interrupted project Trash recovery is ambiguous", async () => {
		const recovery = vi.spyOn(SessionManager, "recoverInterruptedProjectTrash").mockImplementation(() => {
			throw new Error("ambiguous project Trash manifest");
		});

		await expect(createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() })).rejects.toThrow(
			"ambiguous project Trash manifest",
		);
		expect(recovery).toHaveBeenCalledWith(agentDir);
	});

	it("reports migration failures at initialization while keeping valid sessions available", async () => {
		writeSession(sessionsRoot, "valid-session", projectDir);
		const broken = join(sessionsRoot, "broken.jsonl");
		writeFileSync(broken, "{invalid json\n");
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const response = await server.connect().handle(initialize());
		expect(response).toMatchObject({
			result: { startupWarnings: expect.arrayContaining([expect.stringContaining(broken)]) },
		});
		expect(server.catalog.list({}).sessions).toEqual(
			expect.arrayContaining([expect.objectContaining({ sessionId: "valid-session" })]),
		);
		expect(readFileSync(broken, "utf8")).toBe("{invalid json\n");
	});

	it("prunes stale document work directories on startup", async () => {
		const stale = join(agentDir, "tmp", "document-work", "stale");
		mkdirSync(stale, { recursive: true });
		const expired = new Date(Date.now() - 25 * 60 * 60 * 1000);
		utimesSync(stale, expired, expired);

		await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });

		expect(existsSync(stale)).toBe(false);
	});

	it("restores persisted session names and caches unchanged journal metadata", async () => {
		const path = writeSession(sessionsRoot, "named-session", projectDir);
		const manager = SessionManager.open(path);
		manager.appendSessionInfo("Persisted name");
		manager.appendMessage({ role: "user", content: "x".repeat(70 * 1024), timestamp: Date.now() });
		manager.close();

		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		expect(server.catalog.list({}).sessions).toMatchObject([{ sessionId: "named-session", name: "Persisted name" }]);
		expect(server.catalog.updateSummary("named-session", { cwd: projectDir }).cwd).toBe(realpathSync(projectDir));
		const cache = (server.catalog as unknown as { sessionNames: Map<string, unknown> }).sessionNames;
		const cached = cache.get(path);
		expect(cached).toBeDefined();
		const probe = await open(path);
		const read = vi.spyOn(Object.getPrototypeOf(probe) as { read: typeof probe.read }, "read");
		await probe.close();
		await server.catalog.refresh();
		expect(server.catalog.list({}).sessions).toMatchObject([{ sessionId: "named-session", name: "Persisted name" }]);
		expect(cache.get(path)).toBe(cached);
		expect(read.mock.calls.every((call) => (call as unknown[])[3] === 0)).toBe(true);
	});

	it("keeps copied sessions on their last journal event date instead of the file modification date", async () => {
		const eventAt = "2026-07-31T12:34:56.000Z";
		const path = writeSession(
			sessionsRoot,
			"copied-old-session",
			projectDir,
			`${JSON.stringify({ type: "message", id: "event", parentId: null, timestamp: eventAt, message: { role: "user", content: "old", timestamp: Date.parse(eventAt) } })}\n`,
		);
		const copiedAt = new Date("2026-08-10T08:00:00.000Z");
		utimesSync(path, copiedAt, copiedAt);

		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });

		expect(server.catalog.get("copied-old-session").summary.updatedAt).toBe(eventAt);
	});

	it("reads the timestamp from a large final journal record", async () => {
		const path = writeSession(sessionsRoot, "large-final-record", projectDir);
		const manager = SessionManager.open(path);
		manager.appendMessage({
			role: "user",
			content: "x".repeat(70 * 1024),
			timestamp: Date.now(),
		});
		manager.close();
		const eventAt = JSON.parse(readFileSync(path, "utf8").trim().split("\n").at(-1)!).timestamp as string;

		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });

		expect(server.catalog.get("large-final-record").summary.updatedAt).toBe(eventAt);
	});

	it("projects the latest completed or failed turn from closed journals", async () => {
		writeSession(
			sessionsRoot,
			"completed-session",
			projectDir,
			`${JSON.stringify({ type: "runtime_turn", id: "turn-1", timestamp: "2026-08-12T01:00:00.000Z", state: "completed" })}\n`,
		);
		writeSession(
			sessionsRoot,
			"failed-session",
			projectDir,
			`${JSON.stringify({ type: "runtime_turn", id: "turn-2", timestamp: "2026-08-12T02:00:00.000Z", state: "interrupted" })}\n`,
		);

		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });

		expect(server.catalog.get("completed-session").summary.lastTurnOutcome).toBe("completed");
		expect(server.catalog.get("failed-session").summary.lastTurnOutcome).toBe("failed");
	});

	it("publishes pending user attention through the session summary", async () => {
		writeSession(sessionsRoot, "attention-session", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		let finish!: () => void;
		server.interactions.assign("attention-session", {
			request: (request: ServerRpcRequest) => {
				const interactionRequest = request as ServerRpcRequest<"interaction/request">;
				return new Promise<InteractionResponseInput>((resolve) => {
					finish = () =>
						resolve({
							interactionId: interactionRequest.params.interaction.interactionId,
							kind: "ask_user",
							cancelled: true,
							answers: [],
						});
				});
			},
		});

		const waiting = server.interactions.requestUserInput("attention-session", {
			questions: [{ question: "Continue?", multiple: false, options: [{ label: "Yes" }, { label: "No" }] }],
		});
		await vi.waitFor(() =>
			expect(server.catalog.get("attention-session").summary).toMatchObject({
				attentionRequired: true,
				unread: true,
			}),
		);
		finish();
		await waiting;

		expect(server.catalog.get("attention-session").summary).toMatchObject({ attentionRequired: false, unread: true });
	});

	it("lists persisted unread state and marks a closed session read for every connection", async () => {
		const path = writeSession(sessionsRoot, "session-unread", projectDir);
		const manager = SessionManager.open(path);
		manager.setSessionUnread(true);
		manager.close();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = server.connect();
		const second = server.connect();
		const messages: unknown[] = [];
		first.onMessage((message) => {
			messages.push(message);
		});
		second.onMessage((message) => {
			messages.push(message);
		});
		await Promise.all([first.handle(initialize("first")), second.handle(initialize("second"))]);

		expect(server.catalog.get("session-unread").summary.unread).toBe(true);
		expect(
			await first.handle({
				jsonrpc: "2.0",
				id: "mark-read",
				method: "session/markRead",
				params: { sessionId: "session-unread" },
			}),
		).toMatchObject({ result: { session: { sessionId: "session-unread", unread: false } } });
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(messages.filter((message) => JSON.stringify(message).includes('"type":"session/updated"'))).toHaveLength(
			2,
		);
		const reopened = SessionManager.open(path);
		expect(reopened.getSessionUnread()).toBe(false);
		reopened.close();
	});

	it("migrates a legacy session name once into bounded display metadata", async () => {
		const path = writeSession(sessionsRoot, "legacy-named-session", projectDir);
		appendFileSync(
			path,
			`${JSON.stringify({
				type: "session_info",
				id: "legacy-name-entry",
				parentId: null,
				timestamp: new Date().toISOString(),
				name: "Legacy name",
			})}\n`,
		);
		const metadataPath = getSessionDisplayMetadataPath(path);
		expect(existsSync(metadataPath)).toBe(false);

		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		expect(server.catalog.list({}).sessions).toMatchObject([
			{ sessionId: "legacy-named-session", name: "Legacy name" },
		]);
		expect(existsSync(metadataPath)).toBe(true);

		const cold = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		expect(cold.catalog.list({}).sessions).toMatchObject([
			{ sessionId: "legacy-named-session", name: "Legacy name" },
		]);
	});

	it("drops a cached name when the same journal inode is truncated", async () => {
		const path = writeSession(sessionsRoot, "truncated-name", projectDir);
		const manager = SessionManager.open(path);
		manager.appendSessionInfo("Old name");
		manager.close();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		expect(server.catalog.get("truncated-name").summary.name).toBe("Old name");

		const [header] = readFileSync(path, "utf8").split("\n");
		writeFileSync(path, `${header}\n`);
		await server.catalog.refresh();

		expect(server.catalog.get("truncated-name").summary.name).toBeUndefined();
	});

	it("keeps a growing journal idle when optional name discovery races an append", async () => {
		const path = writeSession(
			sessionsRoot,
			"growing-session",
			projectDir,
			`${`${"x".repeat(8 * 1024)}\n`.repeat(1024)}`,
		);
		let writing = true;
		const writer = (async () => {
			while (writing) {
				appendFileSync(path, '{"type":"message"}\n');
				await new Promise<void>((resolve) => setImmediate(resolve));
			}
		})();

		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		writing = false;
		await writer;

		expect(server.catalog.list({}).sessions).toMatchObject([{ sessionId: "growing-session", state: "idle" }]);
	});

	it("enforces initialization and protocol version per connection", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();

		expectError(
			await connection.handle({ jsonrpc: "2.0", id: "list", method: "session/list", params: {} }),
			RPC_ERROR_CODES.NOT_INITIALIZED,
		);
		expectError(
			await connection.handle({
				...initialize("wrong-version"),
				params: { ...initialize().params, protocolVersion: 1 },
			}),
			RPC_ERROR_CODES.PROTOCOL_MISMATCH,
		);
		const initialized = await connection.handle(initialize());
		expect(initialized).toMatchObject({
			result: {
				protocolVersion: PROTOCOL_VERSION,
				server: { name: "metis-app-server" },
				serverEpoch: server.serverEpoch,
			},
		});
		expectError(await connection.handle(initialize("again")), RPC_ERROR_CODES.INVALID_REQUEST);
	});

	it("does not invoke an invalid envelope id getter while correlating the error", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		let reads = 0;
		const request = { jsonrpc: "invalid", method: "session/list", params: {} } as Record<string, unknown>;
		Object.defineProperty(request, "id", {
			enumerable: true,
			get() {
				reads += 1;
				throw new Error("getter must not be retried");
			},
		});

		const response = await connection.handle(request);
		expect(response).toMatchObject({ id: null, error: { code: RPC_ERROR_CODES.INVALID_REQUEST } });
		expect(reads).toBe(0);
	});

	it("hosts two sessions lazily in one server and closes only the requested runtime", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		writeSession(sessionsRoot, "session-b", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());

		const listed = await connection.handle({ jsonrpc: "2.0", id: "list", method: "session/list", params: {} });
		expect(listed).toMatchObject({ result: { sessions: [{}, {}] } });
		expect(
			(listed as { result: { sessions: SessionSummary[] } }).result.sessions
				.map((session) => session.sessionId)
				.sort(),
		).toEqual(["session-a", "session-b"]);
		expect(host.open).not.toHaveBeenCalled();
		await Promise.all([
			connection.handle({
				jsonrpc: "2.0",
				id: "open-a",
				method: "session/open",
				params: { sessionId: "session-a" },
			}),
			connection.handle({
				jsonrpc: "2.0",
				id: "open-b",
				method: "session/open",
				params: { sessionId: "session-b" },
			}),
		]);
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "catalog-item",
				method: "mcp/catalog/get",
				params: { sessionId: "session-a", server: "docs", kind: "tool", id: "search_docs" },
			}),
		).toMatchObject({ result: { kind: "tool", id: "search_docs", inputSchema: '{"type":"object"}' } });
		expect(host.open).toHaveBeenCalledTimes(2);

		await connection.handle({
			jsonrpc: "2.0",
			id: "close-a",
			method: "session/close",
			params: { sessionId: "session-a", requestId: REQUEST_A },
		});
		expect(host.runtimes.get("session-a")?.closed).toBe(true);
		expect(host.runtimes.get("session-b")?.closed).toBe(false);
	});

	it("keeps the connection usable after an oversized delivered-file read", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open-large",
			method: "session/open",
			params: { sessionId: "session-a" },
		});
		vi.spyOn(host.runtimes.get("session-a")!, "readDeliveredFile").mockImplementation(() =>
			readDeliveredFile({
				path: join(projectDir, "large.pdf"),
				artifact: {
					fileId: "aaaaaaaaaaaaaaaa",
					name: "large.pdf",
					byteLength: 7 * 1024 * 1024,
					availability: "available",
					deliveredAt: "2026-08-30T00:00:00.000Z",
				},
			}),
		);
		const response = await connection.handle({
			jsonrpc: "2.0",
			id: "large",
			method: "session/readDeliveredFile",
			params: { sessionId: "session-a", fileId: "aaaaaaaaaaaaaaaa" },
		});
		expect(response).toHaveProperty("error");
		expect(JSON.stringify(response).length).toBeLessThan(1024);
		expect(
			await connection.handle({ jsonrpc: "2.0", id: "after-large", method: "session/list", params: {} }),
		).toMatchObject({ result: { sessions: [expect.objectContaining({ sessionId: "session-a" })] } });
	});

	it("publishes one canonical cwd for aliased project journals", async () => {
		const alias = join(tempDir, "project-alias");
		symlinkSync(projectDir, alias, "dir");
		writeProjectSession(agentDir, sessionsRoot, "aliased-project", alias);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());

		const listed = await connection.handle({ jsonrpc: "2.0", id: "list-alias", method: "session/list", params: {} });
		expect(listed).toMatchObject({
			result: { sessions: [{ sessionId: "aliased-project", cwd: realpathSync(projectDir) }] },
		});
	});

	it("ignores the retired mode header in legacy session journals", async () => {
		const path = writeProjectSession(agentDir, sessionsRoot, "legacy-mode", projectDir);
		const [header] = readFileSync(path, "utf8").split("\n");
		writeFileSync(path, `${JSON.stringify({ ...JSON.parse(header!), mode: "chat" })}\n`);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());

		const listed = await connection.handle({ jsonrpc: "2.0", id: "list-legacy", method: "session/list", params: {} });
		expect(listed).toMatchObject({
			result: {
				sessions: [
					expect.objectContaining({
						sessionId: "legacy-mode",
						cwd: realpathSync(projectDir),
						cwdOrigin: "user-selected",
					}),
				],
			},
		});
		expect(JSON.stringify(listed)).not.toContain('"mode"');
	});

	it("creates new sessions in an aliased project's existing storage directory", async () => {
		const alias = join(tempDir, "project-alias");
		symlinkSync(projectDir, alias, "dir");
		const existingPath = writeProjectSession(agentDir, sessionsRoot, "aliased-project", alias);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "create-in-alias",
				method: "session/create",
				params: { requestId: REQUEST_A, cwd: realpathSync(projectDir) },
			}),
		).toMatchObject({ result: { session: { sessionId: REQUEST_A, cwd: realpathSync(projectDir) } } });
		expect(dirname(server.catalog.get(REQUEST_A).path)).toBe(dirname(existingPath));

		const preview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-alias",
			method: "project/deletePreview",
			params: { cwd: realpathSync(projectDir) },
		});
		const revision = (preview as { result: ClientResult<"project/deletePreview"> }).result.revision;
		vi.spyOn(SessionManager, "trashProjectData").mockImplementation(async (input) => {
			for (const session of input.sessions) unlinkSync(session.path);
			return { ok: true, method: "trash", deletedSessionCount: input.sessions.length };
		});
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "delete-alias",
				method: "project/delete",
				params: { requestId: REQUEST_B, cwd: realpathSync(projectDir), expectedRevision: revision },
			}),
		).toMatchObject({ result: { deletedSessionCount: 2 } });
	});

	it("routes replay-protected model selection through the opened runtime", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open",
			method: "session/open",
			params: { sessionId: "session-a" },
		});

		const response = await connection.handle({
			jsonrpc: "2.0",
			id: "set-model",
			method: "session/setModel",
			params: {
				sessionId: "session-a",
				requestId: REQUEST_A,
				provider: "xiaomi",
				modelId: "mimo-v2.5-pro",
			},
		});

		expect(response).toMatchObject({
			result: {
				model: { provider: "xiaomi", modelId: "mimo-v2.5-pro" },
				availableThinkingSelections: ["off", "high", "max"],
			},
		});
	});

	it("returns session status and replays manual compaction once", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open-status",
			method: "session/open",
			params: { sessionId: "session-a" },
		});

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "session-status",
				method: "session/status",
				params: { sessionId: "session-a" },
			}),
		).toMatchObject({
			result: {
				sessionId: "session-a",
				contextTokens: 64_000,
				contextWindow: 128_000,
				remainingPercent: 50,
				cacheHitPercent: 25,
			},
		});

		const compact = {
			jsonrpc: "2.0" as const,
			id: "session-compact",
			method: "session/compact" as const,
			params: { sessionId: "session-a", requestId: REQUEST_A },
		};
		const result = await connection.handle(compact);
		expect(result).toMatchObject({
			result: { sessionId: "session-a", tokensBefore: 64_000, estimatedTokensAfter: 8_000 },
		});
		expect(await connection.handle({ ...compact, id: "session-compact-replay" })).toEqual({
			...(result as object),
			id: "session-compact-replay",
		});
		expect(host.runtimes.get("session-a")?.compactCalls).toBe(1);
	});

	it("routes session goal get/set/clear and publishes goalChanged", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		const messages: unknown[] = [];
		connection.onMessage((message) => {
			messages.push(message);
		});
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open",
			method: "session/open",
			params: { sessionId: "session-a" },
		});
		const subscribed = await connection.handle({
			jsonrpc: "2.0",
			id: "subscribe",
			method: "session/subscribe",
			params: { sessionId: "session-a" },
		});
		expect((subscribed as { result: { snapshot: SessionSnapshot } }).result.snapshot.goal).toBeNull();

		const set = {
			jsonrpc: "2.0" as const,
			id: "goal-set",
			method: "session/goal/set" as const,
			params: { sessionId: "session-a", requestId: REQUEST_A, objective: "keep tests green" },
		};
		const setResult = await connection.handle(set);
		expect(setResult).toMatchObject({
			result: {
				sessionId: "session-a",
				goal: {
					objective: "keep tests green",
					status: "active",
				},
			},
		});
		expect(await connection.handle({ ...set, id: "goal-set-replay" })).toEqual({
			...(setResult as object),
			id: "goal-set-replay",
		});

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "goal-get",
				method: "session/goal/get",
				params: { sessionId: "session-a" },
			}),
		).toMatchObject({
			result: {
				sessionId: "session-a",
				goal: { objective: "keep tests green", status: "active" },
			},
		});

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "goal-pause",
				method: "session/goal/set",
				params: { sessionId: "session-a", requestId: REQUEST_B, status: "paused" },
			}),
		).toMatchObject({
			result: { goal: { status: "paused", objective: "keep tests green" } },
		});
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "goal-resume",
				method: "session/goal/set",
				params: { sessionId: "session-a", requestId: REQUEST_C, status: "active" },
			}),
		).toMatchObject({
			result: { goal: { status: "active", objective: "keep tests green" } },
		});

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "goal-clear",
				method: "session/goal/clear",
				params: { sessionId: "session-a", requestId: REQUEST_D },
			}),
		).toMatchObject({ result: { sessionId: "session-a", cleared: true } });
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "goal-get-cleared",
				method: "session/goal/get",
				params: { sessionId: "session-a" },
			}),
		).toMatchObject({ result: { goal: null } });

		const events = messages.flatMap((message) => {
			if (typeof message !== "object" || message === null || !("method" in message)) return [];
			if ((message as { method?: unknown }).method !== "connection/events") return [];
			const params = (message as { params?: { events?: DomainEvent[] } }).params;
			return params?.events ?? [];
		});
		expect(events.some((event) => event.type === "session/goalChanged")).toBe(true);
	});

	it("routes replay-protected permission selection through the opened runtime", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open",
			method: "session/open",
			params: { sessionId: "session-a" },
		});

		const request = {
			jsonrpc: "2.0" as const,
			id: "set-permissions",
			method: "session/setPermissionPreset" as const,
			params: { sessionId: "session-a", requestId: REQUEST_A, permissionPreset: "full" as const },
		};
		expect(await connection.handle(request)).toMatchObject({ result: { permissionPreset: "full" } });
		expect(await connection.handle({ ...request, id: "set-permissions-replay" })).toMatchObject({
			result: { permissionPreset: "full" },
		});
		expectError(
			await connection.handle({
				...request,
				id: "set-permissions-conflict",
				params: { ...request.params, permissionPreset: "ask" },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("renames ordinary sessions and rejects scheduled session actions", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		writeSession(sessionsRoot, "session-archived", projectDir);
		writeProjectSession(agentDir, sessionsRoot, "scheduled-session", projectDir, {
			scheduled: { taskId: REQUEST_A, runId: REQUEST_B },
		});
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open-session-a",
			method: "session/open",
			params: { sessionId: "session-a" },
		});
		await connection.handle({
			jsonrpc: "2.0",
			id: "archive-session",
			method: "session/archive",
			params: { sessionId: "session-archived", requestId: REQUEST_C },
		});

		const rename = {
			jsonrpc: "2.0" as const,
			id: "rename",
			method: "session/rename" as const,
			params: { sessionId: "session-a", requestId: REQUEST_A, name: "Renamed session" },
		};
		expect(await connection.handle(rename)).toMatchObject({
			result: { session: { sessionId: "session-a", name: "Renamed session" } },
		});
		expect(await connection.handle({ ...rename, id: "rename-replay" })).toMatchObject({
			result: { session: { name: "Renamed session" } },
		});
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "rename-archived",
				method: "session/rename",
				params: { sessionId: "session-archived", requestId: REQUEST_B, name: "Renamed archived" },
			}),
		).toMatchObject({ result: { session: { archived: true, name: "Renamed archived" } } });
		const archivedPath = server.catalog.get("session-archived").path;
		const deleteSession = vi.spyOn(SessionManager, "deleteSession").mockImplementation(async (path) => {
			unlinkSync(path);
			return { ok: true, method: "trash" };
		});
		try {
			expect(
				await connection.handle({
					jsonrpc: "2.0",
					id: "delete-archived",
					method: "session/delete",
					params: { sessionId: "session-archived", requestId: REQUEST_D },
				}),
			).toMatchObject({ result: { sessionId: "session-archived", deleted: true } });
			expect(existsSync(archivedPath)).toBe(false);
		} finally {
			deleteSession.mockRestore();
		}

		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "scheduled-session/rename",
				method: "session/rename",
				params: { sessionId: "scheduled-session", requestId: REQUEST_C, name: "Nope" },
			}),
			RPC_ERROR_CODES.READ_ONLY_SESSION,
		);
		for (const [method, params] of [
			["turn/queue", { sessionId: "scheduled-session", requestId: REQUEST_E, text: "Nope" }],
			[
				"turn/queue/update",
				{
					sessionId: "scheduled-session",
					requestId: REQUEST_F,
					queueItemId: "queue-scheduled",
					expectedRevision: "entry-scheduled",
					text: "Nope",
				},
			],
			[
				"turn/queue/delete",
				{
					sessionId: "scheduled-session",
					requestId: REQUEST_G,
					queueItemId: "queue-scheduled",
					expectedRevision: "entry-scheduled",
				},
			],
			[
				"turn/queue/send",
				{
					sessionId: "scheduled-session",
					requestId: REQUEST_H,
					queueItemId: "queue-scheduled",
					expectedRevision: "entry-scheduled",
					delivery: "start",
				},
			],
		] as const) {
			expectError(
				await connection.handle({ jsonrpc: "2.0", id: `scheduled-${method}`, method, params }),
				RPC_ERROR_CODES.READ_ONLY_SESSION,
			);
		}
		const scheduledPath = server.catalog.get("scheduled-session").path;
		const deleteRetainedSession = vi.spyOn(SessionManager, "deleteSession").mockImplementation(async (path) => {
			unlinkSync(path);
			return { ok: true, method: "trash" };
		});
		try {
			expect(
				await connection.handle({
					jsonrpc: "2.0",
					id: "scheduled-session/delete",
					method: "session/delete",
					params: { sessionId: "scheduled-session", requestId: REQUEST_A },
				}),
			).toMatchObject({ result: { sessionId: "scheduled-session", deleted: true } });
			expect(deleteRetainedSession).toHaveBeenCalledWith(
				scheduledPath,
				expect.objectContaining({ allowRetainedScheduled: true }),
			);
			expect(existsSync(scheduledPath)).toBe(false);
		} finally {
			deleteRetainedSession.mockRestore();
		}
	});

	it("closes and deletes an idle opened session but rejects active work", async () => {
		const idlePath = writeSession(sessionsRoot, "session-idle", projectDir);
		const activePath = writeSession(sessionsRoot, "session-active", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		for (const sessionId of ["session-idle", "session-active"]) {
			await connection.handle({
				jsonrpc: "2.0",
				id: `open-${sessionId}`,
				method: "session/open",
				params: { sessionId },
			});
		}
		host.runtimes.get("session-active")!.active = true;
		const deleteSession = vi.spyOn(SessionManager, "deleteSession").mockImplementation(async (path) => {
			unlinkSync(path);
			return { ok: true, method: "trash" };
		});
		try {
			const request = {
				jsonrpc: "2.0" as const,
				id: "delete-idle",
				method: "session/delete" as const,
				params: { sessionId: "session-idle", requestId: REQUEST_A },
			};
			expect(await connection.handle(request)).toMatchObject({
				result: { sessionId: "session-idle", deleted: true, method: "trash" },
			});
			expect(await connection.handle({ ...request, id: "delete-idle-replay" })).toMatchObject({
				result: { sessionId: "session-idle", deleted: true },
			});
			expect(host.runtimes.get("session-idle")?.closed).toBe(true);
			expect(existsSync(idlePath)).toBe(false);
			expectError(
				await connection.handle({
					jsonrpc: "2.0",
					id: "delete-active",
					method: "session/delete",
					params: { sessionId: "session-active", requestId: REQUEST_B },
				}),
				RPC_ERROR_CODES.SESSION_IN_USE,
			);
			expect(existsSync(activePath)).toBe(true);
		} finally {
			deleteSession.mockRestore();
		}
	});

	it("notifies every subscribed client when a session is deleted", async () => {
		const path = writeSession(sessionsRoot, "session-shared", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = server.connect();
		const second = server.connect();
		const firstMessages: unknown[] = [];
		const secondMessages: unknown[] = [];
		first.onMessage((message) => {
			firstMessages.push(message);
		});
		second.onMessage((message) => {
			secondMessages.push(message);
		});
		await Promise.all([first.handle(initialize("first")), second.handle(initialize("second"))]);
		await first.handle({
			jsonrpc: "2.0",
			id: "first-subscribe",
			method: "session/subscribe",
			params: { sessionId: "session-shared" },
		});
		const deleteSession = vi.spyOn(SessionManager, "deleteSession").mockImplementation(async () => {
			unlinkSync(path);
			return { ok: true, method: "trash" };
		});

		try {
			await first.handle({
				jsonrpc: "2.0",
				id: "delete-shared",
				method: "session/delete",
				params: { sessionId: "session-shared", requestId: REQUEST_A },
			});
			await new Promise<void>((resolve) => setImmediate(resolve));
			for (const messages of [firstMessages, secondMessages]) {
				expect(JSON.stringify(messages)).toContain('"type":"session/invalidated"');
				expect(JSON.stringify(messages)).toContain('"reason":"deleted"');
			}
		} finally {
			deleteSession.mockRestore();
		}
	});

	it("lists draft and opened-session skills through their owning runtime boundary", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());

		expect(
			await connection.handle({ jsonrpc: "2.0", id: "skills-draft", method: "skill/list", params: { cwd: null } }),
		).toMatchObject({ result: { skills: [{ name: "global" }] } });
		expect(host.open).not.toHaveBeenCalled();
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "skills-session",
				method: "skill/list",
				params: { sessionId: "session-a" },
			}),
		).toMatchObject({ result: { skills: [{ name: "pdf" }] } });
		expect(host.open).toHaveBeenCalledOnce();
	});

	it("inspects Skill imports read-only and replays identical imports once", async () => {
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		const input = { kind: "archive" as const, path: "/tmp/demo.skill" };
		await expect(
			connection.handle({
				jsonrpc: "2.0",
				id: "skill-import-inspect",
				method: "skill/import/inspect",
				params: { cwd: null, source: "user", input },
			}),
		).resolves.toMatchObject({ result: { candidates: [{ name: "demo" }] } });
		expect(host.inspectSkillImport).toHaveBeenCalledOnce();

		const request = {
			jsonrpc: "2.0" as const,
			id: "skill-import",
			method: "skill/import" as const,
			params: {
				requestId: REQUEST_A,
				cwd: null,
				source: "user" as const,
				input,
				sourceRevision: "c".repeat(64),
				candidateIds: ["demo"],
			},
		};
		const imported = await connection.handle(request);
		expect(await connection.handle({ ...request, id: "skill-import-replay" })).toEqual({
			...(imported as object),
			id: "skill-import-replay",
		});
		expect(host.importSkills).toHaveBeenCalledOnce();
		expectError(
			await connection.handle({
				...request,
				id: "skill-import-reused",
				params: { ...request.params, candidateIds: ["other"] },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("serves the local profile from durable journals without opening a runtime", async () => {
		const path = writeSession(sessionsRoot, "profile-session", projectDir);
		const manager = SessionManager.open(path);
		manager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
		manager.appendCustomEntry("metis.skill_usage.v1", { name: "pdf", trigger: "read" });
		manager.close();
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());

		expect(
			await connection.handle({ jsonrpc: "2.0", id: "profile", method: "profile/get", params: {} }),
		).toMatchObject({
			result: {
				sessionCount: 1,
				usedSkillCount: 1,
				skillUseCount: 1,
				topSkills: [{ name: "pdf", count: 1 }],
			},
		});
		expect(host.open).not.toHaveBeenCalled();
	});

	it("refreshes already-open runtimes after web search settings change", async () => {
		writeSession(sessionsRoot, "web-search-session", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "web-search-subscribe",
			method: "session/subscribe",
			params: { sessionId: "web-search-session" },
		});

		expect(host.runtimes.get("web-search-session")?.webSearchRefreshCalls).toBe(0);
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "web-search-update",
				method: "webSearch/update",
				params: { enabled: true, provider: "tavily", credential: { action: "keep" } },
			}),
		).toMatchObject({ result: { enabled: true, provider: "tavily" } });
		expect(host.runtimes.get("web-search-session")?.webSearchRefreshCalls).toBe(1);
	});

	it("refreshes already-open runtimes after Auto command rules change", async () => {
		writeSession(sessionsRoot, "auto-rules-session", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "auto-rules-subscribe",
			method: "session/subscribe",
			params: { sessionId: "auto-rules-session" },
		});
		const requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
		expect(host.runtimes.get("auto-rules-session")?.permissionAutoRefreshCalls).toBe(0);
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "auto-rules-update",
				method: "permission/auto/update",
				params: { requestId, rules: [{ command: "ls", allowNetwork: false }] },
			}),
		).toMatchObject({ result: { rules: [{ command: "ls", allowNetwork: false }] } });
		expect(host.runtimes.get("auto-rules-session")?.permissionAutoRefreshCalls).toBe(1);
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "auto-rules-replay",
				method: "permission/auto/update",
				params: { requestId, rules: [{ command: "ls", allowNetwork: false }] },
			}),
		).toMatchObject({ result: { rules: [{ command: "ls", allowNetwork: false }] } });
		expect(host.runtimes.get("auto-rules-session")?.permissionAutoRefreshCalls).toBe(1);
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "auto-rules-invalid",
				method: "permission/auto/update",
				params: {
					requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
					rules: [{ command: "ls && pwd", allowNetwork: false }],
				},
			}),
			RPC_ERROR_CODES.INVALID_REQUEST,
		);
		expect(host.runtimes.get("auto-rules-session")?.permissionAutoRefreshCalls).toBe(1);
	});

	it("manages global remembered grants without opening chats and refreshes open runtimes on replay-safe revocation", async () => {
		writeSession(sessionsRoot, "remembered-session", projectDir);
		const store = new ProjectPermissionRuleStore(agentDir);
		const rule = store.rememberAllow({
			projectPath: projectDir,
			actionDigest: "a".repeat(64),
			grantDigest: "b".repeat(64),
			toolName: "bash",
			toolIdentity: "builtin:bash",
			riskLevel: "low",
			summary: [{ label: "Command", value: "pwd" }],
		});
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		expect(
			await connection.handle({ jsonrpc: "2.0", id: "all-grants", method: "permission/rules/catalog", params: {} }),
		).toMatchObject({
			result: { groups: [{ projectPath: realpathSync(projectDir), scope: "project", rules: [{ id: rule.id }] }] },
		});
		expect(host.open).not.toHaveBeenCalled();
		await connection.handle({
			jsonrpc: "2.0",
			id: "subscribe-grants",
			method: "session/subscribe",
			params: { sessionId: "remembered-session" },
		});
		const request = {
			jsonrpc: "2.0",
			id: "revoke-grant",
			method: "permission/rules/revoke",
			params: { requestId: REQUEST_A, scope: "project", projectPath: projectDir, ruleId: rule.id },
		};
		expect(await connection.handle(request)).toMatchObject({ result: { deleted: true } });
		expect(await connection.handle({ ...request, id: "revoke-grant-replay" })).toMatchObject({
			result: { deleted: true },
		});
		expect(host.runtimes.get("remembered-session")?.permissionRulesRefreshCalls).toBe(1);
		expect(store.list(projectDir)).toEqual([]);
	});

	it("refreshes open runtimes after memory settings change", async () => {
		writeSession(sessionsRoot, "memory-session", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "memory-subscribe",
			method: "session/subscribe",
			params: { sessionId: "memory-session" },
		});
		expect(host.runtimes.get("memory-session")?.memoryRefreshCalls).toBe(0);
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "memory-update",
				method: "memory/update",
				params: { enabled: false },
			}),
		).toMatchObject({ result: { enabled: false } });
		expect(host.runtimes.get("memory-session")?.memoryRefreshCalls).toBe(1);
	});

	it("waits for a runtime settings refresh gate before persisting Auto command rules", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot });
		const connection = server.connect();
		await connection.handle(initialize());
		const release = await server.registry.beginModelServiceSettingsRefresh();
		let settled = false;
		const update = connection
			.handle({
				jsonrpc: "2.0",
				id: "auto-rules-gated-update",
				method: "permission/auto/update",
				params: {
					requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
					rules: [{ command: "ls", allowNetwork: false }],
				},
			})
			.finally(() => {
				settled = true;
			});
		try {
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(settled).toBe(false);
			expect(
				await connection.handle({
					jsonrpc: "2.0",
					id: "auto-rules-before-gate",
					method: "permission/auto/get",
					params: {},
				}),
			).toMatchObject({ result: { rules: [] } });
		} finally {
			release();
		}
		expect(await update).toMatchObject({ result: { rules: [{ command: "ls", allowNetwork: false }] } });
	});

	it("lists draft skills without creating a session or trusting project resources", async () => {
		const writeSkill = (root: string, name: string, description: string) => {
			const directory = join(root, name);
			mkdirSync(directory, { recursive: true });
			writeFileSync(join(directory, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n`);
		};
		writeSkill(join(agentDir, "skills"), "global-skill", "Available to every session");
		writeSkill(join(projectDir, ".metis", "skills"), "project-skill", "Available only after trust");
		const server = await createTestServer({ agentDir, sessionsRoot });
		const connection = server.connect();
		await connection.handle(initialize());

		const untrusted = await connection.handle({
			jsonrpc: "2.0",
			id: "skills-untrusted",
			method: "skill/list",
			params: { cwd: projectDir },
		});
		const untrustedNames = (untrusted as { result: ClientResult<"skill/list"> }).result.skills.map(
			(skill) => skill.name,
		);
		expect(untrustedNames).toContain("global-skill");
		expect(untrustedNames).not.toContain("project-skill");
		expect(server.catalog.list({}).sessions).toEqual([]);

		new ProjectTrustStore(agentDir).set(projectDir, true);
		const trusted = await connection.handle({
			jsonrpc: "2.0",
			id: "skills-trusted",
			method: "skill/list",
			params: { cwd: projectDir },
		});
		const trustedSkills = (trusted as { result: ClientResult<"skill/list"> }).result.skills;
		const trustedNames = trustedSkills.map((skill) => skill.name);
		expect(trustedNames).toEqual(expect.arrayContaining(["global-skill", "project-skill"]));
		expect(trustedSkills.find((skill) => skill.name === "global-skill")?.source).toBe("user");
		expect(trustedSkills.find((skill) => skill.name === "project-skill")?.source).toBe("project");
		expect(trustedSkills.find((skill) => skill.name === "pdf")).toBeUndefined();
	});

	it("gets, updates, replays, and recoverably removes a user Skill", async () => {
		const skillDir = join(agentDir, "skills", "writing-plans");
		mkdirSync(skillDir, { recursive: true });
		const original = "---\nname: writing-plans\ndescription: Write plans\n---\n\n# Instructions\nWrite a plan.";
		writeFileSync(join(skillDir, "SKILL.md"), original);
		const server = await createTestServer({ agentDir, sessionsRoot });
		const connection = server.connect();
		await connection.handle(initialize());

		const detailResponse = await connection.handle({
			jsonrpc: "2.0",
			id: "skill-get",
			method: "skill/get",
			params: { cwd: null, source: "user", name: "writing-plans" },
		});
		const detail = (detailResponse as { result: ClientResult<"skill/get"> }).result;
		expect(detail).toMatchObject({ name: "writing-plans", source: "user", editable: true });

		const edited =
			"---\nname: writing-plans\ndescription: Write clear plans\n---\n\n# Instructions\nWrite a clear plan.";
		const update = {
			jsonrpc: "2.0" as const,
			id: "skill-upsert",
			method: "skill/upsert" as const,
			params: {
				requestId: REQUEST_A,
				cwd: null,
				source: "user" as const,
				name: "writing-plans",
				expectedRevision: detail.revision,
				content: edited,
			},
		};
		const updated = await connection.handle(update);
		expect(updated).toMatchObject({ result: { description: "Write clear plans" } });
		expect(await connection.handle({ ...update, id: "skill-upsert-replay" })).toEqual({
			...(updated as object),
			id: "skill-upsert-replay",
		});
		expectError(
			await connection.handle({
				...update,
				id: "skill-upsert-reused",
				params: { ...update.params, content: `${edited}\nChanged` },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);

		const current = (updated as { result: ClientResult<"skill/get"> }).result;
		const removed = await connection.handle({
			jsonrpc: "2.0",
			id: "skill-remove",
			method: "skill/remove",
			params: {
				requestId: REQUEST_B,
				cwd: null,
				source: "user",
				name: "writing-plans",
				expectedRevision: current.revision,
			},
		});
		expect((removed as { result: ClientResult<"skill/remove"> }).result.skills).not.toEqual(
			expect.arrayContaining([expect.objectContaining({ name: "writing-plans" })]),
		);
		expect(readdirSync(join(agentDir, "skills", ".trash")).some((name) => name.includes("writing-plans"))).toBe(true);
	});

	it("rejects project Skill mutation when the project is explicitly untrusted", async () => {
		new ProjectTrustStore(agentDir).set(projectDir, false);
		const server = await createTestServer({ agentDir, sessionsRoot });
		const connection = server.connect();
		await connection.handle(initialize());
		const response = await connection.handle({
			jsonrpc: "2.0",
			id: "skill-project-upsert",
			method: "skill/upsert",
			params: {
				requestId: REQUEST_A,
				cwd: projectDir,
				source: "project",
				name: "project-skill",
				expectedRevision: null,
				content: "---\nname: project-skill\ndescription: Project helper\n---\n\nUse project rules.",
			},
		});
		expectError(response, RPC_ERROR_CODES.OPERATION_FAILED);
		expect(existsSync(join(projectDir, ".metis", "skills", "project-skill"))).toBe(false);
		for (const [method, params] of [
			[
				"skill/import/inspect",
				{ cwd: projectDir, source: "project", input: { kind: "archive", path: "/tmp/demo.skill" } },
			],
			[
				"skill/import",
				{
					requestId: REQUEST_B,
					cwd: projectDir,
					source: "project",
					input: { kind: "archive", path: "/tmp/demo.skill" },
					sourceRevision: "c".repeat(64),
					candidateIds: ["demo"],
				},
			],
		] as const) {
			expectError(
				await connection.handle({ jsonrpc: "2.0", id: method, method, params }),
				RPC_ERROR_CODES.OPERATION_FAILED,
			);
		}
	});

	it("replays an identical mutation and rejects changed parameters", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		const request = {
			jsonrpc: "2.0" as const,
			id: "turn-1",
			method: "turn/start" as const,
			params: { sessionId: "session-a", requestId: REQUEST_A, text: "hello" },
		};

		const first = await connection.handle(request);
		const second = await connection.handle({ ...request, id: "turn-1-replay" });
		expect(second).toMatchObject({ result: (first as { result: unknown }).result });
		expect(host.runtimes.get("session-a")?.startCalls).toBe(1);
		expectError(
			await connection.handle({ ...request, id: "turn-1-reused", params: { ...request.params, text: "changed" } }),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("generates an unnamed session title in the background and publishes it", async () => {
		writeSession(sessionsRoot, "session-title", projectDir);
		const host = new FakeHost();
		const generate = vi.fn(async () => "Session date grouping");
		const server = await createTestServer({
			agentDir,
			sessionsRoot,
			runtimeHost: host,
			titleGenerator: { generate },
		});
		const connection = server.connect();
		const messages: unknown[] = [];
		connection.onMessage((message) => {
			messages.push(message);
		});
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open-title",
			method: "session/open",
			params: { sessionId: "session-title" },
		});
		await connection.handle({
			jsonrpc: "2.0",
			id: "subscribe-title",
			method: "session/subscribe",
			params: { sessionId: "session-title" },
		});

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "start-title",
				method: "turn/start",
				params: {
					sessionId: "session-title",
					requestId: REQUEST_A,
					text: "Why are old sessions grouped under today?",
					attachments: [{ path: join(projectDir, "report.pdf"), name: "report.pdf" }],
				},
			}),
		).toMatchObject({ result: { status: "accepted" } });
		await vi.waitFor(() => expect(server.catalog.get("session-title").summary.name).toBe("Session date grouping"));
		expect(generate).toHaveBeenCalledOnce();
		expect(generate).toHaveBeenCalledWith("Why are old sessions grouped under today?\nAttachment: report.pdf");
		expect(JSON.stringify(messages)).toContain('"type":"session/updated"');
		expect(JSON.stringify(messages)).toContain('"name":"Session date grouping"');
	});

	it("returns the turn before title generation settles and preserves a manual rename", async () => {
		writeSession(sessionsRoot, "session-manual-title", projectDir);
		const host = new FakeHost();
		let resolveTitle!: (title: string) => void;
		const generate = vi.fn(
			() =>
				new Promise<string>((resolve) => {
					resolveTitle = resolve;
				}),
		);
		const server = await createTestServer({
			agentDir,
			sessionsRoot,
			runtimeHost: host,
			titleGenerator: { generate },
		});
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open-manual-title",
			method: "session/open",
			params: { sessionId: "session-manual-title" },
		});

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "start-manual-title",
				method: "turn/start",
				params: { sessionId: "session-manual-title", requestId: REQUEST_A, text: "Generate later" },
			}),
		).toMatchObject({ result: { status: "accepted" } });
		expect(generate).toHaveBeenCalledOnce();
		await connection.handle({
			jsonrpc: "2.0",
			id: "rename-before-title",
			method: "session/rename",
			params: { sessionId: "session-manual-title", requestId: REQUEST_B, name: "My manual title" },
		});
		resolveTitle("Generated title");
		await vi.waitFor(() => expect(host.runtimes.get("session-manual-title")?.sessionName).toBe("My manual title"));
	});

	it("interrupts a child idempotently", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		const request = {
			jsonrpc: "2.0" as const,
			id: "interrupt-child",
			method: "agent/interrupt" as const,
			params: { sessionId: "session-a", agentId: "child-a", requestId: REQUEST_A },
		};

		expect(await connection.handle(request)).toMatchObject({
			result: { agent: { agentId: "child-a", status: "stopped" } },
		});
		expect(await connection.handle({ ...request, id: "interrupt-child-replay" })).toMatchObject({
			result: { agent: { agentId: "child-a" } },
		});
		expect(host.runtimes.get("session-a")?.agentInterruptCalls).toBe(1);
	});

	it("applies replayed close cleanup to the calling connection and rejects unknown sessions", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = server.connect();
		const second = server.connect();
		await Promise.all([first.handle(initialize("first")), second.handle(initialize("second"))]);
		const request = {
			jsonrpc: "2.0" as const,
			id: "close-first",
			method: "session/close" as const,
			params: { sessionId: "session-a", requestId: REQUEST_A },
		};
		await first.handle({
			jsonrpc: "2.0",
			id: "subscribe-first",
			method: "session/subscribe",
			params: { sessionId: "session-a" },
		});
		expect(first.state.subscriptions.has("session-a")).toBe(true);
		await first.handle(request);
		expect(first.state.subscriptions.has("session-a")).toBe(false);

		await second.handle({
			jsonrpc: "2.0",
			id: "subscribe-second",
			method: "session/subscribe",
			params: { sessionId: "session-a" },
		});
		expect(second.state.subscriptions.has("session-a")).toBe(true);
		await second.handle({ ...request, id: "close-replay" });
		expect(second.state.subscriptions.has("session-a")).toBe(false);
		expectError(
			await second.handle({
				...request,
				id: "close-missing",
				params: { sessionId: "missing", requestId: REQUEST_B },
			}),
			RPC_ERROR_CODES.NOT_FOUND,
		);
	});

	it("normalizes create names and refuses a request id already claimed by duplicate journals", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const create = {
			jsonrpc: "2.0" as const,
			id: "create",
			method: "session/create" as const,
			params: { requestId: REQUEST_A, cwd: projectDir, name: "  hello\nworld  " },
		};
		const created = await connection.handle(create);
		expect(created).toMatchObject({ result: { session: { sessionId: REQUEST_A, name: "hello world" } } });
		expect(await connection.handle({ ...create, id: "create-replay" })).toMatchObject({
			result: { session: { sessionId: REQUEST_A, name: "hello world" } },
		});

		writeSession(sessionsRoot, REQUEST_B, projectDir);
		writeSession(join(sessionsRoot, "duplicate-root"), REQUEST_B, projectDir);
		await server.catalog.refresh();
		expectError(
			await connection.handle({
				...create,
				id: "create-duplicate",
				params: { requestId: REQUEST_B, cwd: projectDir },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("creates a session with its initial permission atomically and rejects conflicting replay", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const create = {
			jsonrpc: "2.0" as const,
			id: "create-full",
			method: "session/create" as const,
			params: { requestId: REQUEST_A, cwd: projectDir, permissionPreset: "full" as const },
		};

		expect(await connection.handle(create)).toMatchObject({ result: { session: { sessionId: REQUEST_A } } });
		const manager = SessionManager.open(server.catalog.get(REQUEST_A).path);
		try {
			expect(manager.getPermissionPreset()).toBe("full");
			expect(manager.getPermissionSettings()).toEqual({
				sandboxPolicy: "danger-full-access",
				approvalPolicy: "never",
			});
		} finally {
			manager.close();
		}
		expect(await connection.handle({ ...create, id: "create-full-replay" })).toMatchObject({
			result: { session: { sessionId: REQUEST_A } },
		});
		expectError(
			await connection.handle({
				...create,
				id: "create-full-conflict",
				params: { ...create.params, permissionPreset: "ask" },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("rejects the removed session mode field on create", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());

		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "create-legacy-mode",
				method: "session/create",
				params: { requestId: REQUEST_A, cwd: projectDir, mode: "chat" },
			}),
			RPC_ERROR_CODES.INVALID_PARAMS,
		);
		expect(() => server.catalog.get(REQUEST_A)).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
	});

	it("rejects a scheduled session id before mutable create replay", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const scheduled = SessionManager.create(projectDir, join(sessionsRoot, "scheduled"), {
			id: REQUEST_C,
			cwdOrigin: "user-selected",
			scheduled: { taskId: REQUEST_A, runId: REQUEST_B },
		});
		scheduled.close();
		await server.catalog.refresh();
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "create-scheduled-collision",
				method: "session/create",
				params: { requestId: REQUEST_C, cwd: projectDir },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("bounds catalog refresh concurrency", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		for (let index = 0; index < 64; index += 1) {
			writeSession(sessionsRoot, `catalog-session-${index}`, projectDir);
		}
		const originalOpen = fsPromises.open;
		let active = 0;
		let maximum = 0;
		vi.spyOn(fsPromises, "open").mockImplementation(async (...args) => {
			const handle = await originalOpen(...args);
			active += 1;
			maximum = Math.max(maximum, active);
			const close = handle.close.bind(handle);
			vi.spyOn(handle, "close").mockImplementation(async () => {
				try {
					return await close();
				} finally {
					active -= 1;
				}
			});
			await new Promise((resolvePromise) => setImmediate(resolvePromise));
			return handle;
		});

		await server.catalog.refresh();
		expect(active).toBe(0);
		expect(maximum).toBeGreaterThan(1);
		expect(maximum).toBeLessThanOrEqual(32);
	});

	it("builds complete project snapshots and refreshes only the targeted storage", async () => {
		const paths: string[] = [];
		for (let index = 0; index < 205; index += 1) {
			paths.push(
				writeProjectSession(agentDir, sessionsRoot, `bulk-${String(index).padStart(3, "0")}`, projectDir, {
					archived: index % 2 === 0,
				}),
			);
		}
		writeProjectSession(agentDir, sessionsRoot, "same-cwd-peer", projectDir);
		const child = join(projectDir, "child");
		mkdirSync(child);
		writeProjectSession(agentDir, sessionsRoot, "child-session", child);
		writeProjectSession(agentDir, sessionsRoot, "managed-session", projectDir, { cwdOrigin: "managed" });
		writeProjectSession(agentDir, sessionsRoot, "scheduled-session", projectDir, {
			scheduled: { taskId: REQUEST_A, runId: REQUEST_B },
		});
		const otherProject = join(tempDir, "other-project");
		mkdirSync(otherProject);
		const other = writeProjectSession(agentDir, sessionsRoot, "other-session", otherProject);
		writeFileSync(join(dirname(other), "broken.jsonl"), "not-json\n");

		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const snapshot = server.catalog.projectSnapshot(projectDir);
		expect(snapshot.refs).toHaveLength(206);
		expect(snapshot.refs.map((ref) => ref.summary.sessionId)).toEqual(
			[...snapshot.refs.map((ref) => ref.summary.sessionId)].sort(),
		);
		expect(server.catalog.list({ includeArchived: true, limit: 200 }).sessions).toHaveLength(200);

		writeProjectSession(agentDir, sessionsRoot, "created-after-startup", projectDir);
		const originalOpen = fsPromises.open;
		const scannedPaths: string[] = [];
		vi.spyOn(fsPromises, "open").mockImplementation(async (...args) => {
			scannedPaths.push(String(args[0]));
			return originalOpen(...args);
		});
		await server.catalog.refreshProjectStorage(projectDir);
		expect(server.catalog.projectSnapshot(projectDir).refs).toHaveLength(207);
		const projectStorageKey = basename(getDefaultSessionDir(projectDir, agentDir));
		expect(scannedPaths.length).toBeGreaterThan(0);
		expect(scannedPaths.every((path) => path.includes(`${projectStorageKey}${sep}`))).toBe(true);

		writeFileSync(join(dirname(paths[0]!), "broken.jsonl"), "not-json\n");
		await server.catalog.refreshProjectStorage(projectDir);
		expect(() => server.catalog.projectSnapshot(projectDir)).toThrowError(
			expect.objectContaining({ code: "SESSION_CORRUPT" }),
		);
	}, 30_000);

	it("deletes one project snapshot, closes subscriptions, and replays the result", async () => {
		const activePath = writeProjectSession(agentDir, sessionsRoot, "project-active", projectDir);
		const archivedPath = writeProjectSession(agentDir, sessionsRoot, "project-archived", projectDir, {
			archived: true,
		});
		writeProjectSession(agentDir, sessionsRoot, "same-project-peer", projectDir);
		const child = join(projectDir, "child");
		mkdirSync(child);
		writeProjectSession(agentDir, sessionsRoot, "child-session", child);
		writeProjectSession(agentDir, sessionsRoot, "scheduled-preserved", projectDir, {
			scheduled: { taskId: REQUEST_A, runId: REQUEST_B },
		});
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		const messages: unknown[] = [];
		connection.onMessage((message) => {
			messages.push(message);
		});
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "subscribe-before-delete",
			method: "session/subscribe",
			params: { sessionId: "project-active" },
		});
		const preview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-chat",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		expect(preview).toMatchObject({ result: { sessionCount: 3, blockingScheduleCount: 0 } });
		const previewResult = (preview as { result: ClientResult<"project/deletePreview"> }).result;
		const trash = vi.spyOn(SessionManager, "trashProjectData").mockImplementation(async (input) => {
			expect(input.sessions.map(({ sessionId }) => sessionId).sort()).toEqual([
				"project-active",
				"project-archived",
				"same-project-peer",
			]);
			for (const target of input.sessions) unlinkSync(target.path);
			return { ok: true, method: "trash", deletedSessionCount: input.sessions.length };
		});
		const request = {
			jsonrpc: "2.0" as const,
			id: "delete-chat",
			method: "project/delete" as const,
			params: {
				requestId: REQUEST_C,
				cwd: projectDir,
				expectedRevision: previewResult.revision,
			},
		};

		const deleted = await connection.handle(request);
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(deleted).toMatchObject({ result: { deletedSessionCount: 3 } });
		expect(JSON.stringify(messages)).toContain('"type":"project/invalidated"');
		expect(JSON.stringify(messages)).toContain('"reason":"deleted"');
		expect(connection.state.subscriptions.has("project-active")).toBe(false);
		expect(host.runtimes.get("project-active")?.closed).toBe(true);
		expect(existsSync(activePath)).toBe(false);
		expect(existsSync(archivedPath)).toBe(false);
		expect(() => server.catalog.get("project-active")).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
		expect(() => server.catalog.get("same-project-peer")).toThrowError(
			expect.objectContaining({ code: "NOT_FOUND" }),
		);
		expect(server.catalog.get("child-session").summary.cwd).toBe(realpathSync(child));
		expect(server.catalog.get("scheduled-preserved").scheduled).toEqual({ taskId: REQUEST_A, runId: REQUEST_B });

		expect(await connection.handle({ ...request, id: "delete-chat-replay" })).toEqual({
			...deleted,
			id: "delete-chat-replay",
		});
		expect(trash).toHaveBeenCalledOnce();
		expectError(
			await connection.handle({
				...request,
				id: "delete-chat-reused",
				params: { ...request.params, expectedRevision: "b".repeat(64) },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("blocks project mutations while allowing unrelated projects", async () => {
		writeProjectSession(agentDir, sessionsRoot, "project-selected", projectDir);
		const otherProject = join(tempDir, "other-project");
		mkdirSync(otherProject);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = server.connect();
		const second = server.connect();
		await Promise.all([first.handle(initialize("first")), second.handle(initialize("second"))]);
		const preview = await first.handle({
			jsonrpc: "2.0",
			id: "preview",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		const revision = (preview as { result: ClientResult<"project/deletePreview"> }).result.revision;
		let trashEntered!: () => void;
		let releaseTrash!: () => void;
		const entered = new Promise<void>((resolve) => {
			trashEntered = resolve;
		});
		const gate = new Promise<void>((resolve) => {
			releaseTrash = resolve;
		});
		vi.spyOn(SessionManager, "trashProjectData").mockImplementation(async (input) => {
			trashEntered();
			await gate;
			return { ok: true, method: "trash", deletedSessionCount: input.sessions.length };
		});
		const deletion = first.handle({
			jsonrpc: "2.0",
			id: "delete-held",
			method: "project/delete",
			params: { requestId: REQUEST_A, cwd: projectDir, expectedRevision: revision },
		});
		await entered;
		await expect(
			server.scheduleManager.create({
				id: "fixed-create-during-project-delete",
				name: "Fixed blocker",
				instruction: "must retry",
				model: { provider: "openai", modelId: "gpt-test" },
				schedule: { kind: "daily", time: "09:00" },
				timezone: "Asia/Shanghai",
				target: { kind: "general", workspace: "fixed", cwd: projectDir },
			}),
		).rejects.toMatchObject({ code: "TASK_BUSY" });
		await expect(
			server.scheduleManager.create({
				id: "task-create-during-project-delete",
				name: "Task-owned schedule",
				instruction: "independent",
				model: { provider: "openai", modelId: "gpt-test" },
				schedule: { kind: "daily", time: "09:00" },
				timezone: "Asia/Shanghai",
				target: { kind: "general", workspace: "task" },
			}),
		).resolves.toMatchObject({ target: { workspace: "task" } });

		expectError(
			await second.handle({
				jsonrpc: "2.0",
				id: "create-same-project",
				method: "session/create",
				params: { requestId: REQUEST_B, cwd: projectDir },
			}),
			RPC_ERROR_CODES.BUSY,
		);
		expectError(
			await second.handle({
				jsonrpc: "2.0",
				id: "archive-same-project",
				method: "session/archive",
				params: { requestId: REQUEST_C, sessionId: "project-selected" },
			}),
			RPC_ERROR_CODES.BUSY,
		);
		await expect(
			second.handle({
				jsonrpc: "2.0",
				id: "create-other-project",
				method: "session/create",
				params: {
					requestId: "00000000-0000-4000-8000-000000000005",
					cwd: otherProject,
				},
			}),
		).resolves.toMatchObject({ result: { session: { cwd: realpathSync(otherProject) } } });
		expectError(
			await second.handle({
				jsonrpc: "2.0",
				id: "delete-second",
				method: "project/delete",
				params: {
					requestId: "00000000-0000-4000-8000-000000000006",
					cwd: projectDir,
					expectedRevision: revision,
				},
			}),
			RPC_ERROR_CODES.BUSY,
		);
		releaseTrash();
		await expect(deletion).resolves.toMatchObject({ result: { deletedSessionCount: 1 } });
		expect(server.catalog.get("00000000-0000-4000-8000-000000000005").summary.cwd).toBe(realpathSync(otherProject));
	});

	it("admits only one same-tick project delete or session rename", async () => {
		writeProjectSession(agentDir, sessionsRoot, "project-race", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = server.connect();
		const second = server.connect();
		await Promise.all([first.handle(initialize("race-first")), second.handle(initialize("race-second"))]);
		const preview = await first.handle({
			jsonrpc: "2.0",
			id: "race-preview",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		const revision = (preview as { result: ClientResult<"project/deletePreview"> }).result.revision;
		let trashEntered!: () => void;
		let releaseTrash!: () => void;
		const entered = new Promise<void>((resolve) => {
			trashEntered = resolve;
		});
		const gate = new Promise<void>((resolve) => {
			releaseTrash = resolve;
		});
		vi.spyOn(SessionManager, "trashProjectData").mockImplementation(async (input) => {
			trashEntered();
			await gate;
			return { ok: true, method: "trash", deletedSessionCount: input.sessions.length };
		});

		const deletion = first.handle({
			jsonrpc: "2.0",
			id: "race-delete",
			method: "project/delete",
			params: { requestId: REQUEST_A, cwd: projectDir, expectedRevision: revision },
		});
		const rename = second.handle({
			jsonrpc: "2.0",
			id: "race-rename",
			method: "session/rename",
			params: { requestId: REQUEST_B, sessionId: "project-race", name: "Must not race" },
		});
		await entered;
		expectError(await rename, RPC_ERROR_CODES.BUSY);
		releaseTrash();
		await expect(deletion).resolves.toMatchObject({ result: { deletedSessionCount: 1 } });
	});

	it("moves nothing for stale, active, pending-interaction, and Trash failures", async () => {
		const sessionPath = writeProjectSession(agentDir, sessionsRoot, "failing-session", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({
			jsonrpc: "2.0",
			id: "open-failure",
			method: "session/open",
			params: { sessionId: "failing-session" },
		});
		await connection.handle({
			jsonrpc: "2.0",
			id: "subscribe-failure",
			method: "session/subscribe",
			params: { sessionId: "failing-session" },
		});
		expect(connection.state.subscriptions.has("failing-session")).toBe(true);
		const preview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-failure",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		const revision = (preview as { result: ClientResult<"project/deletePreview"> }).result.revision;
		const trash = vi.spyOn(SessionManager, "trashProjectData");
		const request = (requestId: string, expectedRevision = revision) => ({
			jsonrpc: "2.0" as const,
			id: requestId,
			method: "project/delete" as const,
			params: { requestId, cwd: projectDir, expectedRevision },
		});

		expectError(await connection.handle(request(REQUEST_A, "b".repeat(64))), RPC_ERROR_CODES.BUSY);
		expect(trash).not.toHaveBeenCalled();
		const runtime = host.runtimes.get("failing-session")!;
		runtime.active = true;
		expectError(await connection.handle(request(REQUEST_B)), RPC_ERROR_CODES.SESSION_IN_USE);
		runtime.active = false;
		runtime.pendingInteractions = true;
		expectError(await connection.handle(request(REQUEST_C)), RPC_ERROR_CODES.SESSION_IN_USE);
		runtime.pendingInteractions = false;
		const close = runtime.close.bind(runtime);
		runtime.close = vi.fn(async () => {
			throw new Error("close failed");
		});
		expectError(
			await connection.handle(request("00000000-0000-4000-8000-000000000004")),
			RPC_ERROR_CODES.OPERATION_FAILED,
		);
		expect(trash).not.toHaveBeenCalled();
		expect(connection.state.subscriptions.has("failing-session")).toBe(true);
		runtime.close = close;
		trash.mockResolvedValue({
			ok: false,
			method: "trash",
			code: "OPERATION_FAILED",
			error: "Trash failed",
		});
		expectError(
			await connection.handle(request("00000000-0000-4000-8000-000000000005")),
			RPC_ERROR_CODES.OPERATION_FAILED,
		);
		expect(connection.state.subscriptions.has("failing-session")).toBe(false);
		expect(existsSync(sessionPath)).toBe(true);
		const retryPreview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-after-failure",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		expect(retryPreview).toMatchObject({ result: { sessionCount: 1 } });
		trash.mockRestore();
		appendFileSync(sessionPath, `${JSON.stringify({ type: "message", id: "after-preview" })}\n`);
		const changedAt = new Date(Date.now() + 2_000);
		utimesSync(sessionPath, changedAt, changedAt);
		const retryRevision = (retryPreview as { result: ClientResult<"project/deletePreview"> }).result.revision;
		expectError(
			await connection.handle(request("00000000-0000-4000-8000-000000000006", retryRevision)),
			RPC_ERROR_CODES.BUSY,
		);
		expect(existsSync(sessionPath)).toBe(true);
		const changedPreview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-after-journal-change",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		expect((changedPreview as { result: ClientResult<"project/deletePreview"> }).result.revision).not.toBe(
			retryRevision,
		);
	});

	it("applies fixed-schedule blockers to cwd-wide project deletion", async () => {
		writeProjectSession(agentDir, sessionsRoot, "blocked-project-a", projectDir);
		writeProjectSession(agentDir, sessionsRoot, "blocked-project-b", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const fixed = await server.scheduleManager.create({
			id: "fixed-project-blocker",
			name: "Fixed blocker",
			instruction: "fixed",
			model: { provider: "openai", modelId: "gpt-test" },
			schedule: { kind: "daily", time: "09:00" },
			timezone: "Asia/Shanghai",
			target: { kind: "general", workspace: "fixed", cwd: projectDir },
		});
		await server.scheduleManager.create({
			id: "task-owned-non-blocker",
			name: "Task-owned schedule",
			instruction: "task",
			model: { provider: "openai", modelId: "gpt-test" },
			schedule: { kind: "daily", time: "09:00" },
			timezone: "Asia/Shanghai",
			target: { kind: "general", workspace: "task" },
		});
		const blockedPreview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-blocked",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		expect(blockedPreview).toMatchObject({ result: { blockingScheduleCount: 1, sessionCount: 2 } });
		const trash = vi.spyOn(SessionManager, "trashProjectData").mockImplementation(async (input) => ({
			ok: true,
			method: "trash",
			deletedSessionCount: input.sessions.length,
		}));
		const blockedResult = (blockedPreview as { result: ClientResult<"project/deletePreview"> }).result;
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "delete-blocked",
				method: "project/delete",
				params: { requestId: REQUEST_A, cwd: projectDir, expectedRevision: blockedResult.revision },
			}),
			RPC_ERROR_CODES.BUSY,
		);
		expect(trash).not.toHaveBeenCalled();
		await server.scheduleManager.stop();
		await server.scheduleManager.delete(fixed.id, { deleteSessions: false });
		const retry = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-retry",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		expect(retry).toMatchObject({ result: { blockingScheduleCount: 0, sessionCount: 2 } });
		const retryResult = (retry as { result: ClientResult<"project/deletePreview"> }).result;
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "delete-retry",
				method: "project/delete",
				params: { requestId: REQUEST_C, cwd: projectDir, expectedRevision: retryResult.revision },
			}),
		).toMatchObject({ result: { deletedSessionCount: 2 } });
		expect(trash).toHaveBeenCalledOnce();
	});

	it("reports a corrupt schedule store for cwd-wide project deletion previews", async () => {
		writeProjectSession(agentDir, sessionsRoot, "corrupt-schedules", projectDir);
		mkdirSync(agentDir, { recursive: true });
		writeFileSync(join(agentDir, "schedules.json"), "{broken");
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());

		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "preview-corrupt-schedules",
				method: "project/deletePreview",
				params: { cwd: projectDir },
			}),
			RPC_ERROR_CODES.SCHEDULE_STORE_CORRUPT,
		);
	});

	it("previews and deletes residual sessions after the source folder is removed", async () => {
		writeProjectSession(agentDir, sessionsRoot, "missing-source", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		rmSync(projectDir, { recursive: true, force: true });
		const preview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-missing-source",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		expect(preview).toMatchObject({
			result: { cwd: join(realpathSync(tempDir), basename(projectDir)), sessionCount: 1 },
		});
		const result = (preview as { result: ClientResult<"project/deletePreview"> }).result;
		vi.spyOn(SessionManager, "trashProjectData").mockImplementation(async (input) => ({
			ok: true,
			method: "trash",
			deletedSessionCount: input.sessions.length,
		}));

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "delete-missing-source",
				method: "project/delete",
				params: {
					requestId: REQUEST_A,
					cwd: projectDir,
					expectedRevision: result.revision,
				},
			}),
		).toMatchObject({ result: { deletedSessionCount: 1 } });
	});

	it("returns BUSY when another process creates a matching journal after preview", async () => {
		writeProjectSession(agentDir, sessionsRoot, "before-preview", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const preview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-before-external-create",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		const previewResult = (preview as { result: ClientResult<"project/deletePreview"> }).result;
		const external = SessionManager.create(projectDir, getDefaultSessionDir(projectDir, agentDir), {
			id: "chat-created-externally",
			cwdOrigin: "user-selected",
		});
		external.close();

		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "delete-after-external-create",
				method: "project/delete",
				params: {
					requestId: REQUEST_A,
					cwd: projectDir,
					expectedRevision: previewResult.revision,
				},
			}),
			RPC_ERROR_CODES.BUSY,
		);
		const refreshed = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-after-external-create",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		expect(refreshed).toMatchObject({ result: { sessionCount: 2 } });
	});

	it("rejects a live journal lease before moving project data", async () => {
		const path = writeProjectSession(agentDir, sessionsRoot, "live-lease", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const preview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-live-lease",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		const revision = (preview as { result: ClientResult<"project/deletePreview"> }).result.revision;
		const owner = SessionManager.open(path);
		try {
			expectError(
				await connection.handle({
					jsonrpc: "2.0",
					id: "delete-live-lease",
					method: "project/delete",
					params: { requestId: REQUEST_A, cwd: projectDir, expectedRevision: revision },
				}),
				RPC_ERROR_CODES.SESSION_IN_USE,
			);
			expect(existsSync(path)).toBe(true);
		} finally {
			owner.close();
		}
	});

	it("deletes more than one protocol page from one project snapshot", async () => {
		for (let index = 0; index < 201; index += 1) {
			writeProjectSession(agentDir, sessionsRoot, `delete-bulk-${String(index).padStart(3, "0")}`, projectDir);
		}
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const preview = await connection.handle({
			jsonrpc: "2.0",
			id: "preview-bulk",
			method: "project/deletePreview",
			params: { cwd: projectDir },
		});
		expect(preview).toMatchObject({ result: { sessionCount: 201 } });
		const previewResult = (preview as { result: ClientResult<"project/deletePreview"> }).result;
		const trash = vi.spyOn(SessionManager, "trashProjectData").mockImplementation(async (input) => ({
			ok: true,
			method: "trash",
			deletedSessionCount: input.sessions.length,
		}));
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "delete-bulk",
				method: "project/delete",
				params: {
					requestId: REQUEST_A,
					cwd: projectDir,
					expectedRevision: previewResult.revision,
				},
			}),
		).toMatchObject({ result: { deletedSessionCount: 201 } });
		expect(trash.mock.calls[0]![0].sessions).toHaveLength(201);
		expect(server.catalog.projectSnapshot(projectDir).refs).toHaveLength(0);
	}, 30_000);

	it("replays a completed create after its working directory is removed", async () => {
		const firstServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = firstServer.connect();
		await first.handle(initialize("first"));
		const create = {
			jsonrpc: "2.0" as const,
			id: "create",
			method: "session/create" as const,
			params: { requestId: REQUEST_A, cwd: projectDir, name: "durable replay" },
		};
		const created = await first.handle(create);
		firstServer.beginShutdown();
		await firstServer.waitForShutdown();
		rmSync(projectDir, { recursive: true, force: true });
		const secondServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const second = secondServer.connect();
		await second.handle(initialize("second"));

		expect(await second.handle({ ...create, id: "create-replay" })).toEqual({
			...created,
			id: "create-replay",
		});
	});

	it("creates managed and folder-backed sessions with durable workspace metadata", async () => {
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());
		const managedCreate = {
			jsonrpc: "2.0" as const,
			id: "create-managed-session",
			method: "session/create" as const,
			params: { requestId: REQUEST_A, name: "Managed session" },
		};

		const managed = await connection.handle(managedCreate);
		const managedCwd = realpathSync(getManagedWorkspaceDir(REQUEST_A, agentDir));
		expect(managed).toMatchObject({
			result: {
				session: {
					sessionId: REQUEST_A,
					cwdOrigin: "managed",
					cwd: managedCwd,
				},
			},
		});
		expect(existsSync(managedCwd)).toBe(true);
		expect(await connection.handle({ ...managedCreate, id: "create-managed-session-replay" })).toMatchObject({
			result: { session: { sessionId: REQUEST_A, cwd: managedCwd } },
		});

		const manager = SessionManager.open(server.catalog.get(REQUEST_A).path);
		try {
			expect(manager.getCwdOrigin()).toBe("managed");
		} finally {
			manager.close();
		}

		const selected = await connection.handle({
			jsonrpc: "2.0",
			id: "create-folder-chat",
			method: "session/create",
			params: { requestId: REQUEST_B, cwd: projectDir },
		});
		expect(selected).toMatchObject({
			result: {
				session: {
					sessionId: REQUEST_B,
					cwdOrigin: "user-selected",
					cwd: realpathSync(projectDir),
				},
			},
		});

		expectError(
			await connection.handle({
				...managedCreate,
				id: "reuse-managed-session-id",
				params: { requestId: REQUEST_A, cwd: projectDir },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("replays create durably and rejects reusing its id for a turn after restart", async () => {
		const firstServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = firstServer.connect();
		await first.handle(initialize("first"));
		const create = {
			jsonrpc: "2.0" as const,
			id: "create",
			method: "session/create" as const,
			params: { requestId: REQUEST_A, cwd: projectDir, name: "desktop session" },
		};
		await first.handle(create);
		firstServer.beginShutdown();
		await firstServer.waitForShutdown();

		const secondServer = await createTestServer({ agentDir, sessionsRoot });
		const second = secondServer.connect();
		await second.handle(initialize("second"));
		expect(await second.handle({ ...create, id: "create-replay" })).toMatchObject({
			result: { session: { sessionId: REQUEST_A, name: "desktop session" } },
		});
		await second.handle({
			jsonrpc: "2.0",
			id: "open",
			method: "session/open",
			params: { sessionId: REQUEST_A },
		});
		expectError(
			await second.handle({
				jsonrpc: "2.0",
				id: "turn-with-create-id",
				method: "turn/start",
				params: { sessionId: REQUEST_A, requestId: REQUEST_A, text: "must not run" },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
		secondServer.beginShutdown();
		await secondServer.waitForShutdown();
	});

	it.runIf(process.platform !== "win32")("does not follow symlinked catalog directories", async () => {
		const outside = join(tempDir, "outside");
		writeSession(outside, "outside-session", projectDir);
		mkdirSync(sessionsRoot, { recursive: true });
		symlinkSync(outside, join(sessionsRoot, "linked"), "dir");
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());

		const response = await connection.handle({ jsonrpc: "2.0", id: "list", method: "session/list", params: {} });
		expect(response).toMatchObject({ result: { sessions: [] } });
	});

	it("lists corrupt journals without parsing valid transcript tails", async () => {
		writeSession(sessionsRoot, "header-only", projectDir, `${"x".repeat(128 * 1024)}\n`);
		mkdirSync(sessionsRoot, { recursive: true });
		writeFileSync(join(sessionsRoot, "broken.jsonl"), "not-json\n");
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());

		const response = await connection.handle({ jsonrpc: "2.0", id: "list", method: "session/list", params: {} });
		const sessions = (response as { result: { sessions: SessionSummary[] } }).result.sessions;
		expect(sessions.find((session) => session.sessionId === "header-only")?.state).toBe("idle");
		const corrupt = sessions.find((session) => session.state === "corrupt");
		expect(corrupt?.sessionId).toMatch(/^corrupt-/);
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "open-corrupt",
				method: "session/open",
				params: { sessionId: corrupt!.sessionId },
			}),
			RPC_ERROR_CODES.SESSION_CORRUPT,
		);
		expect(host.open).not.toHaveBeenCalled();
	});

	it("lists future-version journals with preserved metadata and refuses to open them", async () => {
		const futureId = REQUEST_F;
		const directory = getDefaultSessionDir(projectDir, agentDir);
		mkdirSync(directory, { recursive: true });
		const path = join(directory, `${futureId}.jsonl`);
		writeFileSync(
			path,
			`${JSON.stringify({
				type: "session",
				version: 17,
				id: futureId,
				timestamp: "2026-01-05T00:00:00.000Z",
				cwd: projectDir,
				cwdOrigin: "user-selected",
			})}\nnot-json future record\n{unfinished`,
		);
		writeFileSync(
			getSessionDisplayMetadataPath(path),
			`${JSON.stringify({ version: 1, sessionId: futureId, name: "Future session" })}\n`,
		);

		const scheduledId = REQUEST_A;
		const scheduledFile = join(directory, `${scheduledId}.jsonl`);
		writeFileSync(
			scheduledFile,
			`${JSON.stringify({ type: "session", version: 17, id: scheduledId, timestamp: "2026-01-05T00:00:00.000Z", cwd: projectDir, cwdOrigin: "user-selected", scheduled: { taskId: REQUEST_B, runId: REQUEST_C } })}\nfuture body`,
		);
		const before = readFileSync(path);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());

		const response = await connection.handle({ jsonrpc: "2.0", id: "list", method: "session/list", params: {} });
		const sessions = (response as { result: { sessions: SessionSummary[] } }).result.sessions;
		const future = sessions.find((session) => session.sessionId === futureId);
		expect(future).toMatchObject({
			state: "unsupported",
			cwdOrigin: "user-selected",
			cwd: realpathSync(projectDir),
			createdAt: "2026-01-05T00:00:00.000Z",
			name: "Future session",
		});
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "open-future",
				method: "session/open",
				params: { sessionId: futureId },
			}),
			RPC_ERROR_CODES.SESSION_VERSION_UNSUPPORTED,
		);
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "agents-future",
				method: "agent/list",
				params: { sessionId: futureId },
			}),
			RPC_ERROR_CODES.SESSION_VERSION_UNSUPPORTED,
		);
		for (const method of [
			"session/rename",
			"session/fork",
			"session/delete",
			"session/archive",
			"session/unarchive",
			"session/close",
		] as const) {
			const params = {
				sessionId: futureId,
				requestId: randomUUID(),
				...(method === "session/rename" ? { name: "Must not rename" } : {}),
				...(method === "session/fork" ? { entryId: "unused-fork-point" } : {}),
			};
			expectError(
				await connection.handle({ jsonrpc: "2.0", id: method, method, params }),
				RPC_ERROR_CODES.SESSION_VERSION_UNSUPPORTED,
			);
		}
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "create-replay-future",
				method: "session/create",
				params: { requestId: futureId, cwd: projectDir },
			}),
			RPC_ERROR_CODES.SESSION_VERSION_UNSUPPORTED,
		);
		await server.catalog.refreshProjectStorage(projectDir);
		expect(server.catalog.get(futureId).summary.state).toBe("unsupported");
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "preview-future-project",
				method: "project/deletePreview",
				params: { cwd: projectDir },
			}),
			RPC_ERROR_CODES.SESSION_VERSION_UNSUPPORTED,
		);
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "mark-future-scheduled-read",
				method: "session/markRead",
				params: { sessionId: scheduledId },
			}),
			RPC_ERROR_CODES.SESSION_VERSION_UNSUPPORTED,
		);
		const futureRun: Parameters<typeof server.catalog.registerScheduledRun>[0] = {
			sessionId: scheduledId,
			sessionFile: scheduledFile,
			taskId: REQUEST_B,
			id: REQUEST_C,
			sequence: 1,
			trigger: "scheduled",
			status: "succeeded",
			unread: true,
			scheduledFor: "2026-01-05T00:00:00.000Z",
			createdAt: "2026-01-05T00:00:00.000Z",
			snapshot: {
				name: "Future run",
				instruction: "Read the project",
				model: { provider: "fixture", modelId: "fixture" },
				schedule: { kind: "once", date: "2026-01-05", time: "00:00" },
				timezone: "UTC",
				target: { kind: "general", cwd: projectDir, workspace: "fixed" },
			},
		};
		await expect(server.catalog.registerScheduledRun(futureRun)).rejects.toMatchObject({
			code: "SESSION_VERSION_UNSUPPORTED",
		});
		expect(host.open).not.toHaveBeenCalled();
		expect(readFileSync(path).equals(before)).toBe(true);
	});

	it("keeps known metadata for duplicate-id journals instead of masking them as anonymous tasks", async () => {
		const duplicateId = REQUEST_G;
		const first = writeSession(sessionsRoot, duplicateId, projectDir);
		const otherRoot = join(sessionsRoot, "other-project");
		const second = join(otherRoot, `${duplicateId}.jsonl`);
		mkdirSync(otherRoot, { recursive: true });
		writeFileSync(second, readFileSync(first));
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());

		const response = await connection.handle({ jsonrpc: "2.0", id: "list", method: "session/list", params: {} });
		const sessions = (response as { result: { sessions: SessionSummary[] } }).result.sessions;
		const duplicates = sessions.filter((session) => session.sessionId.startsWith("corrupt-"));
		expect(duplicates).toHaveLength(2);
		for (const duplicate of duplicates) {
			expect(duplicate).toMatchObject({
				state: "corrupt",
				cwdOrigin: "user-selected",
				cwd: realpathSync(projectDir),
				createdAt: "2026-01-01T00:00:00.000Z",
			});
		}
		expectError(
			await connection.handle({
				jsonrpc: "2.0",
				id: "open-duplicate",
				method: "session/open",
				params: { sessionId: duplicates[0]!.sessionId },
			}),
			RPC_ERROR_CODES.SESSION_CORRUPT,
		);
	});

	it("archives and restores a closed journal without deleting it", async () => {
		const source = writeSession(sessionsRoot, "session-a", projectDir);
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const connection = server.connect();
		await connection.handle(initialize());

		const archived = await connection.handle({
			jsonrpc: "2.0",
			id: "archive",
			method: "session/archive",
			params: { sessionId: "session-a", requestId: REQUEST_B },
		});
		expect(archived).toMatchObject({ result: { session: { sessionId: "session-a", archived: true } } });
		expect(() => readFileSync(source)).toThrow();

		const restored = await connection.handle({
			jsonrpc: "2.0",
			id: "unarchive",
			method: "session/unarchive",
			params: { sessionId: "session-a", requestId: REQUEST_C },
		});
		expect(restored).toMatchObject({ result: { session: { sessionId: "session-a", archived: false } } });
		expect(readFileSync(source, "utf8")).toContain('"id":"session-a"');
	});

	it("replays completed session mutations from the journal after process restarts", async () => {
		const source = writeSession(sessionsRoot, "session-a", projectDir);
		const firstServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = firstServer.connect();
		await first.handle(initialize("first"));
		const archive = {
			jsonrpc: "2.0" as const,
			id: "archive",
			method: "session/archive" as const,
			params: { sessionId: "session-a", requestId: REQUEST_B },
		};
		await first.handle(archive);
		await first.handle({
			jsonrpc: "2.0",
			id: "unarchive",
			method: "session/unarchive",
			params: { sessionId: "session-a", requestId: REQUEST_C },
		});
		firstServer.beginShutdown();
		await firstServer.waitForShutdown();

		const secondServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const second = secondServer.connect();
		await second.handle(initialize("second"));
		const replayed = await second.handle({ ...archive, id: "archive-replay" });
		expect(replayed).toMatchObject({ result: { session: { sessionId: "session-a", archived: true } } });
		expect(readFileSync(source, "utf8")).toContain('"id":"session-a"');
		secondServer.beginShutdown();
		await secondServer.waitForShutdown();

		const thirdServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const third = thirdServer.connect();
		await third.handle(initialize("third"));
		expectError(
			await third.handle({
				jsonrpc: "2.0",
				id: "reused-as-unarchive",
				method: "session/unarchive",
				params: { sessionId: "session-a", requestId: REQUEST_B },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("scopes durable request ids to one session across process restarts", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		writeSession(sessionsRoot, "session-b", projectDir);
		const archive = (sessionId: string, id: string) => ({
			jsonrpc: "2.0" as const,
			id,
			method: "session/archive" as const,
			params: { sessionId, requestId: REQUEST_A },
		});
		const firstServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const first = firstServer.connect();
		await first.handle(initialize("first"));
		expect(await first.handle(archive("session-a", "archive-a"))).toMatchObject({
			result: { session: { sessionId: "session-a", archived: true } },
		});
		expect(await first.handle(archive("session-b", "archive-b"))).toMatchObject({
			result: { session: { sessionId: "session-b", archived: true } },
		});
		firstServer.beginShutdown();
		await firstServer.waitForShutdown();

		const secondServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: new FakeHost() });
		const second = secondServer.connect();
		await second.handle(initialize("second"));
		expect(await second.handle(archive("session-a", "archive-a-replay"))).toMatchObject({
			result: { session: { sessionId: "session-a", archived: true } },
		});
		expect(await second.handle(archive("session-b", "archive-b-replay"))).toMatchObject({
			result: { session: { sessionId: "session-b", archived: true } },
		});
		expectError(
			await second.handle({
				jsonrpc: "2.0",
				id: "reuse-in-session-a",
				method: "session/unarchive",
				params: { sessionId: "session-a", requestId: REQUEST_A },
			}),
			RPC_ERROR_CODES.REQUEST_ID_REUSED,
		);
	});

	it("does not repeat a journal-completed close against a later reopened runtime", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		const firstHost = new FakeHost();
		const firstServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: firstHost });
		const first = firstServer.connect();
		await first.handle(initialize("first"));
		await first.handle({ jsonrpc: "2.0", id: "open", method: "session/open", params: { sessionId: "session-a" } });
		const close = {
			jsonrpc: "2.0" as const,
			id: "close",
			method: "session/close" as const,
			params: { sessionId: "session-a", requestId: REQUEST_A },
		};
		await first.handle(close);
		expect(firstHost.runtimes.get("session-a")?.closed).toBe(true);
		firstServer.beginShutdown();
		await firstServer.waitForShutdown();

		const secondHost = new FakeHost();
		const secondServer = await createTestServer({ agentDir, sessionsRoot, runtimeHost: secondHost });
		const second = secondServer.connect();
		await second.handle(initialize("second"));
		await second.handle({ jsonrpc: "2.0", id: "reopen", method: "session/open", params: { sessionId: "session-a" } });
		const replayed = await second.handle({ ...close, id: "close-replay" });
		expect(replayed).toMatchObject({ result: { sessionId: "session-a", closed: true } });
		expect(secondHost.runtimes.get("session-a")?.closed).toBe(false);
	});

	it("gracefully closes all runtimes after host shutdown", async () => {
		writeSession(sessionsRoot, "session-a", projectDir);
		writeSession(sessionsRoot, "session-b", projectDir);
		const host = new FakeHost();
		const server = await createTestServer({ agentDir, sessionsRoot, runtimeHost: host });
		const connection = server.connect();
		await connection.handle(initialize());
		await Promise.all(
			["session-a", "session-b"].map((sessionId) =>
				connection.handle({
					jsonrpc: "2.0",
					id: `open-${sessionId}`,
					method: "session/open",
					params: { sessionId },
				}),
			),
		);

		const response = await server.handleHost({
			jsonrpc: "2.0",
			id: "shutdown",
			method: "server/shutdown",
			params: { requestId: REQUEST_A },
		});
		expect(response).toMatchObject({ result: { accepted: true } });
		await server.waitForShutdown();
		expect([...host.runtimes.values()].every((runtime) => runtime.closed)).toBe(true);
	});

	it("opens the production runtime offline without loading untrusted project resources", async () => {
		const projectConfig = join(projectDir, ".metis");
		mkdirSync(join(projectConfig, "extensions"), { recursive: true });
		writeFileSync(
			join(projectConfig, "extensions", "must-not-load.ts"),
			"throw new Error('untrusted resource loaded');\n",
		);
		const manager = SessionManager.create(projectDir, join(sessionsRoot, "project"));
		const sessionId = manager.getSessionId();
		const internalPath = "/private/attachments/token-report.pdf";
		manager.appendMessage({
			role: "user",
			content: `<attachment>${JSON.stringify({ name: "report.pdf", path: internalPath, size: 12 })}</attachment> ${"x".repeat(2 * 1024 * 1024)}`,
			timestamp: Date.now(),
		});
		manager.appendMessage({
			role: "toolResult",
			toolCallId: "set-tasks-success",
			toolName: "set_tasks",
			content: [{ type: "text", text: "<task_list><task /></task_list>" }],
			details: {
				tasks: [
					{ task: "Inspect implementation", completed: true },
					{ task: "Build task panel", completed: false },
				],
			},
			isError: false,
			timestamp: Date.now() + 1,
		});
		manager.appendMessage({
			role: "toolResult",
			toolCallId: "set-tasks-error",
			toolName: "set_tasks",
			content: [{ type: "text", text: "invalid" }],
			details: { tasks: [{ task: "Must not replace snapshot", completed: false }] },
			isError: true,
			timestamp: Date.now() + 2,
		});
		manager.close();
		const server = await createTestServer({ agentDir, sessionsRoot });
		const connection = server.connect();
		await connection.handle(initialize());

		const opened = await connection.handle({
			jsonrpc: "2.0",
			id: "open-production",
			method: "session/open",
			params: { sessionId },
		});
		expect(opened).toMatchObject({ result: { session: { sessionId, cwd: realpathSync(projectDir) } } });
		const subscribed = await connection.handle({
			jsonrpc: "2.0",
			id: "subscribe-production",
			method: "session/subscribe",
			params: { sessionId },
		});
		expect(subscribed).toMatchObject({
			result: {
				snapshot: {
					session: { sessionId },
					pendingInteractions: [],
					tasks: [
						{ task: "Inspect implementation", completed: true },
						{ task: "Build task panel", completed: false },
					],
				},
			},
		});
		const recentItems = (subscribed as { result: { snapshot: SessionSnapshot } }).result.snapshot.recentItems;
		expect(recentItems).toHaveLength(3);
		const userItem = recentItems.find((item) => item.role === "user");
		expect(Buffer.byteLength(JSON.stringify(userItem), "utf8")).toBeLessThan(20 * 1024);
		expect(userItem?.attachments).toEqual([{ name: "report.pdf", byteLength: 12 }]);
		expect(JSON.stringify(userItem)).not.toContain(internalPath);

		await connection.handle({
			jsonrpc: "2.0",
			id: "close-production",
			method: "session/close",
			params: { sessionId, requestId: REQUEST_C },
		});
		server.beginShutdown();
		await server.waitForShutdown();
		expect(() => server.connect()).toThrow(expect.objectContaining({ code: "BUSY" }));
	});

	it("manages a disabled MCP server through the production session runtime without exposing its credential", async () => {
		const settings = SettingsManager.create(projectDir, agentDir, { projectTrusted: true });
		settings.setMcpServer("global", "docs", {
			url: "https://mcp.example.test/one",
			enabled: false,
		});
		await settings.flush();
		const manager = SessionManager.create(projectDir, join(sessionsRoot, "project"));
		const sessionId = manager.getSessionId();
		manager.close();
		const server = await createTestServer({ agentDir, sessionsRoot });
		const connection = server.connect();
		await connection.handle(initialize());
		await connection.handle({ jsonrpc: "2.0", id: "open-mcp", method: "session/open", params: { sessionId } });

		const listed = await connection.handle({
			jsonrpc: "2.0",
			id: "list-mcp",
			method: "mcp/list",
			params: { sessionId },
		});
		const initial = (listed as { result: ClientResult<"mcp/list"> }).result.servers[0]!;
		expect(initial).toMatchObject({ name: "docs", scope: "user", state: "disabled", credentialConfigured: false });

		const upsert = {
			jsonrpc: "2.0" as const,
			id: "upsert-mcp",
			method: "mcp/upsert" as const,
			params: {
				sessionId,
				scope: "user" as const,
				name: "docs",
				requestId: REQUEST_A,
				expectedRevision: initial.revision,
				server: { transport: "http" as const, url: "https://mcp.example.test/two", enabled: false },
			},
		};
		const updated = await connection.handle(upsert);
		expect(await connection.handle({ ...upsert, id: "upsert-mcp-replay" })).toEqual({
			...(updated as object),
			id: "upsert-mcp-replay",
		});
		const current = (updated as { result: ClientResult<"mcp/upsert"> }).result.servers[0]!;
		expect(current.url).toBe("https://mcp.example.test/two");

		expectError(
			await connection.handle({
				...upsert,
				id: "stale-mcp",
				params: { ...upsert.params, requestId: REQUEST_B, expectedRevision: initial.revision },
			}),
			RPC_ERROR_CODES.CONFLICT,
		);

		const credential = await connection.handle({
			jsonrpc: "2.0",
			id: "set-mcp-credential",
			method: "mcp/credential/set",
			params: {
				sessionId,
				scope: "user",
				name: "docs",
				requestId: REQUEST_C,
				expectedRevision: current.revision,
				credential: { bearerToken: "stored-secret" },
			},
		});
		expect(credential).toMatchObject({ result: { server: { credentialConfigured: true } } });
		expect(JSON.stringify(credential)).not.toContain("stored-secret");
		const credentialRevision = (credential as { result: ClientResult<"mcp/credential/set"> }).result.server.revision;

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "restart-mcp",
				method: "mcp/restart",
				params: {
					sessionId,
					scope: "user",
					name: "docs",
					requestId: REQUEST_D,
					expectedRevision: credentialRevision,
				},
			}),
		).toMatchObject({ result: { server: { state: "disabled" } } });

		const cleared = await connection.handle({
			jsonrpc: "2.0",
			id: "clear-mcp-credential",
			method: "mcp/credential/clear",
			params: {
				sessionId,
				scope: "user",
				name: "docs",
				requestId: "00000000-0000-4000-8000-000000000005",
				expectedRevision: credentialRevision,
			},
		});
		expect(cleared).toMatchObject({ result: { server: { credentialConfigured: false } } });
		const clearedRevision = (cleared as { result: ClientResult<"mcp/credential/clear"> }).result.server.revision;

		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "remove-mcp",
				method: "mcp/remove",
				params: {
					sessionId,
					scope: "user",
					name: "docs",
					requestId: "00000000-0000-4000-8000-000000000006",
					expectedRevision: clearedRevision,
				},
			}),
		).toMatchObject({ result: { servers: [] } });

		const externalSettings = SettingsManager.create(projectDir, agentDir, { projectTrusted: true });
		externalSettings.setMcpServer("global", "z-external", {
			url: "https://mcp.example.test/external",
			enabled: false,
		});
		await externalSettings.flush();
		const externalImportText = JSON.stringify({
			mcpServers: {
				"z-external": {
					type: "streamable-http",
					url: "https://mcp.example.test/external-updated",
					enabled: false,
				},
			},
		});
		const externalInspection = await connection.handle({
			jsonrpc: "2.0",
			id: "inspect-external-mcp-import",
			method: "mcp/import/inspect",
			params: { sessionId, scope: "user", text: externalImportText },
		});
		const externalInspectionResult = (externalInspection as { result: ClientResult<"mcp/import/inspect"> }).result;
		const externalRevision = externalInspectionResult.candidates[0]?.existingRevision;
		expect(externalRevision).toEqual(expect.any(String));
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "apply-external-mcp-import",
				method: "mcp/import",
				params: {
					sessionId,
					scope: "user",
					text: externalImportText,
					sourceRevision: externalInspectionResult.sourceRevision,
					candidates: [{ id: "z-external", expectedRevision: externalRevision! }],
					requestId: "00000000-0000-4000-8000-000000000009",
				},
			}),
		).toMatchObject({ result: { servers: [expect.objectContaining({ name: "z-external" })] } });

		const importText = `{
			// JSONC import stays inspection-only until explicitly applied.
			"mcpServers": {
				"github": {
					"type": "streamable-http",
					"url": "https://mcp.example.test/imported",
					"enabled": false,
					"headers": { "Authorization": "Bearer imported-secret" },
				},
			},
		}`;
		const inspection = await connection.handle({
			jsonrpc: "2.0",
			id: "inspect-mcp-import",
			method: "mcp/import/inspect",
			params: { sessionId, scope: "user", text: importText },
		});
		const inspectionResult = (inspection as { result: ClientResult<"mcp/import/inspect"> }).result;
		expect(inspectionResult.candidates).toEqual([
			expect.objectContaining({ name: "github", transport: "http", bearerTokenConfigured: true }),
		]);
		expect(JSON.stringify(inspection)).not.toContain("imported-secret");
		const imported = await connection.handle({
			jsonrpc: "2.0",
			id: "apply-mcp-import",
			method: "mcp/import",
			params: {
				sessionId,
				scope: "user",
				text: importText,
				sourceRevision: inspectionResult.sourceRevision,
				candidates: [{ id: "github", expectedRevision: null }],
				requestId: "00000000-0000-4000-8000-000000000008",
			},
		});
		expect(imported).toMatchObject({
			result: {
				servers: expect.arrayContaining([
					expect.objectContaining({ name: "github", state: "disabled", credentialConfigured: true }),
				]),
			},
		});
		expect(JSON.stringify(imported)).not.toContain("imported-secret");

		await connection.handle({
			jsonrpc: "2.0",
			id: "close-mcp-session",
			method: "session/close",
			params: { sessionId, requestId: "00000000-0000-4000-8000-000000000007" },
		});
		server.beginShutdown();
		await server.waitForShutdown();
	});

	it("resolves parent and session-only trust before binding project extension UI", { timeout: 20_000 }, async () => {
		const parentProject = join(tempDir, "parent-scope", "project");
		const sessionProject = join(tempDir, "session-scope", "project");
		for (const cwd of [parentProject, sessionProject]) {
			const extensionDir = join(cwd, ".metis", "extensions");
			mkdirSync(extensionDir, { recursive: true });
			writeFileSync(
				join(extensionDir, "interaction.ts"),
				`export default function (metis) {
					metis.on("session_start", async (_event, ctx) => {
						await ctx.ui.confirm("Extension loaded", "The trusted project extension is active.");
					});
				}
`,
			);
		}

		const server = await createTestServer({ agentDir, sessionsRoot });
		const connection = server.connect();
		const interactions: ServerRpcRequest<"interaction/request">[] = [];
		connection.onMessage((envelope) => {
			if (!("method" in envelope) || envelope.method !== "interaction/request") return;
			const interactionRequest = envelope as ServerRpcRequest<"interaction/request">;
			interactions.push(interactionRequest);
			const interaction = interactionRequest.params.interaction;
			if (interaction.kind === "project_trust") {
				const label =
					interaction.projectPath === realpathSync(parentProject)
						? "Trust parent folder"
						: "Trust (this session only)";
				const choice = interaction.choices.find((candidate) => candidate.label.startsWith(label));
				if (!choice) throw new Error(`Missing project trust choice: ${label}`);
				connection.handleServerResponse({
					jsonrpc: "2.0",
					id: envelope.id,
					result: { interactionId: interaction.interactionId, kind: "project_trust", choiceId: choice.id },
				});
				return;
			}
			connection.handleServerResponse({
				jsonrpc: "2.0",
				id: envelope.id,
				result: { interactionId: interaction.interactionId, kind: "confirm", confirmed: true },
			});
		});
		await connection.handle(initialize());

		for (const [requestId, cwd] of [
			[REQUEST_A, parentProject],
			[REQUEST_B, sessionProject],
		] as const) {
			await connection.handle({
				jsonrpc: "2.0",
				id: `create-${requestId}`,
				method: "session/create",
				params: { requestId, cwd },
			});
			const opened = await connection.handle({
				jsonrpc: "2.0",
				id: `open-${requestId}`,
				method: "session/open",
				params: { sessionId: requestId },
			});
			expect(opened).toMatchObject({ result: { session: { sessionId: requestId, cwd: realpathSync(cwd) } } });
		}

		expect(interactions.map((request) => request.params.interaction.kind)).toEqual([
			"project_trust",
			"confirm",
			"project_trust",
			"confirm",
		]);
		const trustStore = new ProjectTrustStore(agentDir);
		expect(trustStore.getEntry(parentProject)).toEqual({
			path: realpathSync(dirname(parentProject)),
			decision: true,
		});
		expect(trustStore.getEntry(sessionProject)).toBeNull();

		server.beginShutdown();
		await server.waitForShutdown();
	});
});
