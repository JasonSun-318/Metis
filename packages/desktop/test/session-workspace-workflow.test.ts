// @vitest-environment jsdom

import {
	type AgentSummaryView,
	type ItemView,
	RPC_ERROR_CODES,
	type SessionSnapshot,
	type SessionSummary,
} from "@metis/app-protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionWorkspaceWorkflow } from "../src/renderer/session-workspace-workflow.ts";
import { acquireAgentCatalog } from "../src/renderer/store/agent-catalog-store.ts";
import { AppStore } from "../src/renderer/store/app-store.ts";
import type { DesktopApiEvent, MetisDesktopApi } from "../src/shared/desktop-api.ts";

const EPOCH = "11111111-1111-4111-8111-111111111111";

function summary(sessionId: string, userSelectedCwd = false, unread = false): SessionSummary {
	return {
		sessionId,
		cwdOrigin: userSelectedCwd ? "user-selected" : "managed",
		cwd: userSelectedCwd ? `/work/${sessionId}` : `/managed/${sessionId}`,
		createdAt: "2026-08-30T00:00:00.000Z",
		updatedAt: "2026-08-30T00:00:00.000Z",
		state: "idle",
		archived: false,
		unread,
		useMemory: true,
		contributeMemory: true,
	};
}

function botSummary(sessionId: string): SessionSummary {
	return {
		...summary(sessionId),
		bot: { botId: `bot-${sessionId}`, kind: "main" },
		useMemory: false,
		contributeMemory: false,
	};
}

function item(itemId: string, sessionId: string, text: string): ItemView {
	return {
		itemId,
		sessionId,
		role: "assistant",
		state: "completed",
		content: [{ type: "text", text }],
		createdAt: "2026-08-30T00:00:00.000Z",
	};
}

function snapshot(sessionId: string, userSelectedCwd = false, unread = false): SessionSnapshot {
	return {
		session: summary(sessionId, userSelectedCwd, unread),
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
		goal: null,
		thinkingSelection: "off",
		actualThinkingLevel: "off",
		availableThinkingSelections: ["off"],
		agents: [],
		serverEpoch: EPOCH,
		cursor: 0,
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (cause: unknown) => void;
	const promise = new Promise<T>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, reject, resolve };
}

function rpcFailure(code: number, message: string): Error & { code: number } {
	return Object.assign(new Error(message), { code });
}

function harness(sessions: readonly SessionSummary[] = [], onDesktopEvent?: (event: DesktopApiEvent) => void) {
	let listener: ((event: DesktopApiEvent) => void) | undefined;
	const api = {
		getServerState: vi.fn().mockResolvedValue({
			state: "ready",
			serverEpoch: EPOCH,
			restartAttempt: 0,
			failure: null,
		}),
		listSessions: vi.fn().mockResolvedValue({ sessions, nextAfterSessionId: null }),
		openSession: vi.fn(),
		focusSession: vi.fn().mockResolvedValue(undefined),
		subscribeSession: vi.fn(),
		markSessionRead: vi.fn(async ({ sessionId }: { sessionId: string }) => ({
			session: {
				...(sessions.find((candidate) => candidate.sessionId === sessionId) ?? summary(sessionId)),
				unread: false,
			},
		})),
		createSession: vi.fn(),
		renameSession: vi.fn(),
		forkSession: vi.fn(),
		deleteSession: vi.fn(),
		closeSession: vi.fn().mockResolvedValue({ closed: true }),
		archiveSession: vi.fn(),
		unarchiveSession: vi.fn(),
		listAgents: vi.fn().mockResolvedValue({ agents: [], nextAfterAgentId: null }),
		archiveAgent: vi.fn(),
		previewProjectDelete: vi.fn(),
		deleteProject: vi.fn(),
		startTurn: vi.fn().mockResolvedValue({}),
		selectProjectFolder: vi.fn().mockResolvedValue(null),
		subscribe: vi.fn((next: (event: DesktopApiEvent) => void) => {
			listener = next;
			return () => {
				if (listener === next) listener = undefined;
			};
		}),
	} as unknown as MetisDesktopApi;
	const store = new AppStore();
	const workflow = new SessionWorkspaceWorkflow({ api, store, storage: localStorage, onDesktopEvent });
	return { api, emit: (event: DesktopApiEvent) => listener?.(event), store, workflow };
}

describe("SessionWorkspaceWorkflow", () => {
	beforeEach(() => localStorage.clear());

	it("switches presentation without changing the active session or pending draft creation", async () => {
		const { api, store, workflow } = harness([summary("old", true)]);
		vi.mocked(api.openSession).mockResolvedValue(snapshot("old", true));
		await workflow.openVisibleSession("old");
		await workflow.selectMode("code");
		expect(store.getSnapshot().activeSessionId).toBe("old");
		expect(api.openSession).toHaveBeenCalledTimes(1);
		workflow.startNewTask();
		workflow.setDraftFolder("/chosen");
		workflow.setDraftPermission("full");
		const pending = deferred<{ session: SessionSummary }>();
		vi.mocked(api.createSession).mockReturnValue(pending.promise);
		vi.mocked(api.openSession).mockResolvedValue(snapshot("new"));
		const submission = workflow.submitNewTask({ text: "keep me", attachments: [] });
		await workflow.selectMode("chat");
		expect(workflow.getSnapshot().draft).toMatchObject({ folder: "/chosen", permissionPreset: "full", mode: "chat" });
		pending.resolve({ session: summary("new") });
		await submission;
		expect(api.createSession).toHaveBeenCalledOnce();
		expect(api.createSession).toHaveBeenCalledWith(
			expect.objectContaining({ cwd: "/chosen", permissionPreset: "full" }),
		);
		expect(api.startTurn).toHaveBeenCalledOnce();
		expect(store.getSnapshot().activeSessionId).toBe("new");
		expect(workflow.getSnapshot().mode).toBe("chat");
	});

	it("opens the remembered active conversation for the current UI work mode", async () => {
		const remembered = summary("11111111-1111-4111-8111-111111111111", true);
		localStorage.setItem("metis.work-mode.v1", "code");
		localStorage.setItem("metis.active-conversation.v1", remembered.sessionId);
		const { api, workflow } = harness([remembered, summary("other")]);
		vi.mocked(api.openSession).mockImplementation(async ({ sessionId }) =>
			snapshot(sessionId, sessionId === remembered.sessionId),
		);
		await workflow.start();
		expect(workflow.getSnapshot().mode).toBe("code");
		expect(api.openSession).toHaveBeenCalledWith(expect.objectContaining({ sessionId: remembered.sessionId }));
		workflow.dispose();
	});

	it("restores independent sessions for Work and Bot without changing presentation", async () => {
		const work = summary("work-session", true);
		const bot = botSummary("bot-session");
		const sessions = [work, bot];
		const { api, store, workflow } = harness(sessions);
		store.setSessions({ sessions, nextAfterSessionId: null });
		vi.mocked(api.openSession).mockImplementation(async ({ sessionId }) => ({
			...snapshot(sessionId),
			session: sessions.find((session) => session.sessionId === sessionId)!,
		}));

		await workflow.openVisibleSession(work.sessionId);
		await workflow.selectMode("code");
		await workflow.selectSpace("bot");
		expect(workflow.getSnapshot()).toMatchObject({ space: "bot", mode: "code" });
		expect(store.getSnapshot().activeSessionId).toBe(bot.sessionId);
		await workflow.selectSpace("work");
		expect(workflow.getSnapshot()).toMatchObject({ space: "work", mode: "code" });
		expect(store.getSnapshot().activeSessionId).toBe(work.sessionId);
		expect(localStorage.getItem("metis.activeSessionId.work")).toBe(work.sessionId);
		expect(localStorage.getItem("metis.activeSessionId.bot")).toBe(bot.sessionId);
		workflow.dispose();
	});

	it("bootstraps the remembered Bot instead of a visible Work session", async () => {
		const work = summary("work-session", true);
		const bot = botSummary("bot-session");
		localStorage.setItem("metis.workspace-space.v1", "bot");
		localStorage.setItem("metis.active-conversation.v1", work.sessionId);
		const { api, store, workflow } = harness([work, bot]);
		vi.mocked(api.openSession).mockResolvedValue({ ...snapshot(bot.sessionId), session: bot });

		await workflow.start();

		expect(workflow.getSnapshot()).toMatchObject({ space: "bot", bootstrapped: true });
		expect(store.getSnapshot().activeSessionId).toBe(bot.sessionId);
		expect(api.openSession).toHaveBeenCalledWith({ sessionId: bot.sessionId });
		workflow.dispose();
	});

	it("applies the welcome model and thinking selection before the first Code turn", async () => {
		const { api, workflow } = harness();
		Object.assign(api, {
			setModel: vi.fn().mockResolvedValue({}),
			setThinkingSelection: vi.fn().mockResolvedValue({}),
		});
		vi.mocked(api.createSession).mockResolvedValue({ session: summary("new-code", true) });
		vi.mocked(api.openSession).mockResolvedValue(snapshot("new-code", true));
		workflow.startNewTask("code");
		workflow.setDraftFolder("/project");
		await workflow.submitNewTask({ text: "Build it", attachments: [] }, undefined, {
			model: { provider: "example", modelId: "code-model" },
			thinkingSelection: "high",
		});
		expect(api.setModel).toHaveBeenCalledWith(
			expect.objectContaining({ sessionId: "new-code", provider: "example", modelId: "code-model" }),
		);
		expect(api.setThinkingSelection).toHaveBeenCalledWith(
			expect.objectContaining({ sessionId: "new-code", selection: "high" }),
		);
		expect(vi.mocked(api.setThinkingSelection).mock.invocationCallOrder[0]).toBeLessThan(
			vi.mocked(api.startTurn).mock.invocationCallOrder[0]!,
		);
		expect(workflow.getSnapshot().draft).toBeNull();
	});

	it("keeps the newest open result when older work finishes later", async () => {
		const { api, store, workflow } = harness();
		const first = deferred<SessionSnapshot>();
		const second = deferred<SessionSnapshot>();
		vi.mocked(api.openSession).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

		const stale = workflow.openSession("session-a");
		const current = workflow.openSession("session-b");
		second.resolve(snapshot("session-b"));
		await current;
		first.resolve(snapshot("session-a"));
		await stale;

		expect(store.getSnapshot().activeSessionId).toBe("session-b");
	});

	it("does not let a stale visible open clear a newer draft", async () => {
		const { api, store, workflow } = harness();
		const pending = deferred<SessionSnapshot>();
		vi.mocked(api.openSession).mockReturnValue(pending.promise);

		const opening = workflow.openVisibleSession("old-session");
		workflow.startNewTask("code");
		pending.resolve(snapshot("old-session"));
		await opening;

		expect(workflow.getSnapshot().draft?.mode).toBe("code");
		expect(store.getSnapshot().activeSessionId).toBeNull();
	});

	it("does not let a supervisor resnapshot supersede a visible session open", async () => {
		const active = summary("active-session");
		const { api, emit, store, workflow } = harness([active, summary("visible-session")]);
		await workflow.start();
		store.applySnapshot(snapshot(active.sessionId));
		const visible = deferred<SessionSnapshot>();
		vi.mocked(api.openSession).mockReturnValue(visible.promise);

		const opening = workflow.openVisibleSession("visible-session");
		emit({
			type: "supervisor",
			view: {
				state: "ready",
				serverEpoch: "22222222-2222-4222-8222-222222222222",
				restartAttempt: 0,
				failure: null,
			},
		});

		expect(api.openSession).toHaveBeenCalledOnce();
		expect(api.openSession).toHaveBeenCalledWith({ sessionId: "visible-session" });
		visible.resolve(snapshot("visible-session"));
		await opening;
		expect(store.getSnapshot().activeSessionId).toBe("visible-session");
	});

	it("does not let an older rename overwrite the latest session name", async () => {
		const target = summary("rename-target");
		const { api, store, workflow } = harness([target]);
		store.setSessions({ sessions: [target], nextAfterSessionId: null });
		const first = deferred<{ session: SessionSummary }>();
		const second = deferred<{ session: SessionSummary }>();
		vi.mocked(api.renameSession).mockImplementation(({ name }) =>
			name === "Older" ? first.promise : second.promise,
		);
		const latest = { ...target, name: "Latest" };
		vi.mocked(api.listSessions).mockResolvedValueOnce({ sessions: [latest], nextAfterSessionId: null });

		const olderRename = workflow.renameSession(target, "Older");
		const latestRename = workflow.renameSession(target, "Latest");
		second.resolve({ session: latest });
		await latestRename;
		vi.mocked(api.listSessions).mockRejectedValue(new Error("refresh offline"));
		first.resolve({ session: { ...target, name: "Older" } });
		await olderRename;

		expect(store.getSnapshot().sessionsById.get(target.sessionId)?.name).toBe("Latest");
		expect(workflow.getSnapshot().failure).toBeNull();
		expect(api.listSessions).toHaveBeenCalledOnce();
	});

	it("uses a new rename request ID after a definitive server failure", async () => {
		const target = summary("rename-retry");
		const renamed = { ...target, name: "Recovered" };
		const { api, workflow } = harness([target]);
		vi.mocked(api.renameSession)
			.mockRejectedValueOnce(rpcFailure(RPC_ERROR_CODES.OPERATION_FAILED, "rename rejected"))
			.mockResolvedValue({ session: renamed });
		vi.mocked(api.listSessions).mockResolvedValue({ sessions: [renamed], nextAfterSessionId: null });

		await expect(workflow.renameSession(target, renamed.name)).rejects.toThrow("could not be renamed");
		const rejectedRequestId = vi.mocked(api.renameSession).mock.calls[0]![0].requestId;
		await workflow.renameSession(target, renamed.name);

		expect(vi.mocked(api.renameSession).mock.calls[1]![0].requestId).not.toBe(rejectedRequestId);
	});

	it("does not let an older rename refresh overwrite a newer completed rename", async () => {
		const target = summary("rename-refresh-target");
		const { api, store, workflow } = harness([target]);
		store.setSessions({ sessions: [target], nextAfterSessionId: null });
		const older = { ...target, name: "Older" };
		const latest = { ...target, name: "Latest" };
		vi.mocked(api.renameSession).mockResolvedValueOnce({ session: older }).mockResolvedValueOnce({ session: latest });
		const olderRefresh = deferred<{ sessions: SessionSummary[]; nextAfterSessionId: null }>();
		vi.mocked(api.listSessions)
			.mockReturnValueOnce(olderRefresh.promise)
			.mockResolvedValueOnce({ sessions: [latest], nextAfterSessionId: null });

		const olderRename = workflow.renameSession(target, "Older");
		await vi.waitFor(() => expect(api.listSessions).toHaveBeenCalledOnce());
		await workflow.renameSession(target, "Latest");
		olderRefresh.resolve({ sessions: [older], nextAfterSessionId: null });
		await olderRename;

		expect(store.getSnapshot().sessionsById.get(target.sessionId)?.name).toBe("Latest");
		expect(api.listSessions).toHaveBeenCalledTimes(2);
	});

	it("does not let one session's stale refresh overwrite another session's rename", async () => {
		const first = summary("rename-a");
		const second = summary("rename-b");
		const { api, store, workflow } = harness([first, second]);
		store.setSessions({ sessions: [first, second], nextAfterSessionId: null });
		const renamedFirst = { ...first, name: "First renamed" };
		const renamedSecond = { ...second, name: "Second renamed" };
		vi.mocked(api.renameSession)
			.mockResolvedValueOnce({ session: renamedFirst })
			.mockResolvedValueOnce({ session: renamedSecond });
		const staleRefresh = deferred<{ sessions: SessionSummary[]; nextAfterSessionId: null }>();
		vi.mocked(api.listSessions)
			.mockReturnValueOnce(staleRefresh.promise)
			.mockResolvedValueOnce({ sessions: [renamedFirst, renamedSecond], nextAfterSessionId: null });

		const firstRename = workflow.renameSession(first, renamedFirst.name);
		await vi.waitFor(() => expect(api.listSessions).toHaveBeenCalledOnce());
		await workflow.renameSession(second, renamedSecond.name);
		staleRefresh.resolve({ sessions: [renamedFirst, second], nextAfterSessionId: null });
		await firstRename;

		expect(store.getSnapshot().sessionsById.get(first.sessionId)?.name).toBe(renamedFirst.name);
		expect(store.getSnapshot().sessionsById.get(second.sessionId)?.name).toBe(renamedSecond.name);
		expect(api.listSessions).toHaveBeenCalledTimes(2);
	});

	it("retries the bootstrap catalog when an event invalidates its pending list", async () => {
		const first = summary("bootstrap-a");
		const second = summary("bootstrap-b");
		const updatedSecond = { ...second, name: "Updated during bootstrap" };
		const { api, emit, store, workflow } = harness([first, second]);
		const staleBootstrap = deferred<{ sessions: SessionSummary[]; nextAfterSessionId: null }>();
		vi.mocked(api.listSessions)
			.mockReturnValueOnce(staleBootstrap.promise)
			.mockResolvedValueOnce({ sessions: [first, updatedSecond], nextAfterSessionId: null });

		const starting = workflow.start();
		await vi.waitFor(() => expect(api.listSessions).toHaveBeenCalledOnce());
		emit({
			type: "app-server",
			envelope: {
				jsonrpc: "2.0",
				method: "connection/events",
				params: {
					serverEpoch: EPOCH,
					fromCursor: 1,
					toCursor: 1,
					events: [{ type: "session/updated", session: updatedSecond }],
				},
			},
		});
		staleBootstrap.resolve({ sessions: [first, second], nextAfterSessionId: null });
		await starting;

		expect(api.listSessions).toHaveBeenCalledTimes(2);
		expect([...store.getSnapshot().sessionsById.keys()]).toEqual([first.sessionId, second.sessionId]);
		expect(store.getSnapshot().sessionsById.get(second.sessionId)?.name).toBe(updatedSecond.name);
	});

	it("does not restart bootstrap catalog loading for non-catalog events", async () => {
		const target = summary("bootstrap-stable");
		const { api, emit, workflow } = harness([target]);
		const pendingBootstrap = deferred<{ sessions: SessionSummary[]; nextAfterSessionId: null }>();
		vi.mocked(api.listSessions).mockReturnValue(pendingBootstrap.promise);

		const starting = workflow.start();
		await vi.waitFor(() => expect(api.listSessions).toHaveBeenCalledOnce());
		emit({
			type: "app-server",
			envelope: {
				jsonrpc: "2.0",
				method: "connection/events",
				params: {
					serverEpoch: EPOCH,
					fromCursor: 1,
					toCursor: 1,
					events: [
						{
							type: "session/permissionPresetChanged",
							sessionId: target.sessionId,
							permissionPreset: "ask",
							effectiveSettings: { sandboxPolicy: "workspace-write", approvalPolicy: "user" },
							constrainedByParent: false,
							sandboxHealth: "healthy",
						},
					],
				},
			},
		});
		pendingBootstrap.resolve({ sessions: [target], nextAfterSessionId: null });
		await starting;

		expect(api.listSessions).toHaveBeenCalledOnce();
		expect(workflow.getSnapshot().bootstrapped).toBe(true);
	});

	it("does not let a mutation refresh overwrite a session snapshot that completed later", async () => {
		const first = summary("open-race-a");
		const second = summary("open-race-b");
		const renamedFirst = { ...first, name: "Renamed" };
		const openedSecond = { ...snapshot(second.sessionId), session: { ...second, name: "Opened latest" } };
		const { api, store, workflow } = harness([first, second]);
		store.setSessions({ sessions: [first, second], nextAfterSessionId: null });
		const pendingOpen = deferred<SessionSnapshot>();
		const staleRefresh = deferred<{ sessions: SessionSummary[]; nextAfterSessionId: null }>();
		vi.mocked(api.openSession).mockReturnValue(pendingOpen.promise);
		vi.mocked(api.renameSession).mockResolvedValue({ session: renamedFirst });
		vi.mocked(api.listSessions).mockReturnValue(staleRefresh.promise);

		const opening = workflow.openSession(second.sessionId);
		const renaming = workflow.renameSession(first, renamedFirst.name);
		await vi.waitFor(() => expect(api.listSessions).toHaveBeenCalledOnce());
		pendingOpen.resolve(openedSecond);
		await opening;
		staleRefresh.resolve({ sessions: [renamedFirst, second], nextAfterSessionId: null });
		await renaming;

		expect(store.getSnapshot().sessionsById.get(first.sessionId)?.name).toBe(renamedFirst.name);
		expect(store.getSnapshot().sessionsById.get(second.sessionId)?.name).toBe(openedSecond.session.name);
	});

	it("restores the previous projection after the current open fails", async () => {
		const { api, store, workflow } = harness();
		store.applySnapshot(snapshot("existing"));
		vi.mocked(api.openSession).mockRejectedValueOnce(new Error("open failed"));

		await expect(workflow.openSession("missing")).rejects.toThrow("open failed");

		expect(store.getSnapshot().activeSessionId).toBe("existing");
		expect(store.getSnapshot().syncStatus).toBe("ready");
	});

	it("restores the remembered Chat session during bootstrap", async () => {
		const remembered = summary("remembered");
		const { api, store, workflow } = harness([remembered]);
		localStorage.setItem("metis.activeSessionId.chat", remembered.sessionId);
		vi.mocked(api.openSession).mockResolvedValue(snapshot(remembered.sessionId));

		await workflow.start();

		expect(store.getSnapshot().activeSessionId).toBe(remembered.sessionId);
		expect(workflow.getSnapshot().draft).toBeNull();
		expect(workflow.getSnapshot().bootstrapped).toBe(true);
	});

	it("deduplicates mark-read while a request is pending", async () => {
		const unread = summary("unread", false, true);
		const { api, workflow } = harness([unread]);
		const pending = deferred<{ session: SessionSummary }>();
		vi.mocked(api.openSession).mockResolvedValue(snapshot(unread.sessionId, false, true));
		vi.mocked(api.markSessionRead).mockReturnValue(pending.promise);

		const opening = workflow.openSession(unread.sessionId);
		await Promise.resolve();
		const visible = workflow.openVisibleSession(unread.sessionId);
		pending.resolve({ session: { ...unread, unread: false } });
		await Promise.all([opening, visible]);

		expect(api.markSessionRead).toHaveBeenCalledTimes(1);
	});

	it("resnapshots the active session when a ready supervisor has a new epoch", async () => {
		const { api, emit, store, workflow } = harness();
		store.applySnapshot(snapshot("active"));
		await workflow.start();
		vi.mocked(api.openSession).mockResolvedValue({
			...snapshot("active"),
			serverEpoch: "22222222-2222-4222-8222-222222222222",
		});

		emit({
			type: "supervisor",
			view: {
				state: "ready",
				serverEpoch: "22222222-2222-4222-8222-222222222222",
				restartAttempt: 0,
				failure: null,
			},
		});
		await Promise.resolve();
		await Promise.resolve();

		expect(api.openSession).toHaveBeenCalledWith({ sessionId: "active" });
	});

	it("notifies desktop observers after applying the latest supervisor state", async () => {
		let store: AppStore;
		let observedEpoch: string | null | undefined;
		const next = harness([], (event) => {
			if (event.type === "supervisor") observedEpoch = store.getSnapshot().supervisor.serverEpoch;
		});
		store = next.store;
		await next.workflow.start();

		next.emit({
			type: "supervisor",
			view: {
				state: "ready",
				serverEpoch: "22222222-2222-4222-8222-222222222222",
				restartAttempt: 0,
				failure: null,
			},
		});

		expect(observedEpoch).toBe("22222222-2222-4222-8222-222222222222");
	});

	it("turns an active remote deletion into a fresh draft and cleanup request", async () => {
		const current = summary("deleted");
		const { emit, store, workflow } = harness([current]);
		store.setSessions({ sessions: [current], nextAfterSessionId: null });
		store.applySnapshot(snapshot(current.sessionId));
		await workflow.start();

		emit({
			type: "app-server",
			envelope: {
				jsonrpc: "2.0",
				method: "connection/events",
				params: {
					serverEpoch: EPOCH,
					fromCursor: 1,
					toCursor: 1,
					events: [{ type: "session/invalidated", sessionId: current.sessionId, reason: "deleted" }],
				},
			},
		});

		expect(workflow.getSnapshot().draft?.mode).toBe("chat");
		expect(workflow.getSnapshot().cleanupSessionIds).toEqual([current.sessionId]);
	});

	it("ignores late results after disposal", async () => {
		const { api, store, workflow } = harness();
		const pending = deferred<SessionSnapshot>();
		vi.mocked(api.openSession).mockReturnValue(pending.promise);
		const opening = workflow.openSession("late");

		workflow.dispose();
		pending.resolve(snapshot("late"));
		await opening;

		expect(store.getSnapshot().activeSessionId).toBeNull();
	});

	it("does not continue a new-task pipeline after disposal", async () => {
		const { api, workflow } = harness();
		const pending = deferred<{ session: SessionSummary }>();
		vi.mocked(api.createSession).mockReturnValue(pending.promise);
		workflow.startNewTask("chat");
		const submission = workflow.submitNewTask({ text: "late", attachments: [] });

		workflow.dispose();
		pending.resolve({ session: summary("late-created") });
		await submission;

		expect(api.openSession).not.toHaveBeenCalled();
		expect(api.startTurn).not.toHaveBeenCalled();
	});

	it("does not let an old project create failure pollute a restarted workflow", async () => {
		const { api, workflow } = harness();
		const pending = deferred<{ session: SessionSummary }>();
		vi.mocked(api.createSession).mockReturnValue(pending.promise);
		const creating = workflow.createSessionInProject("/work/old-lifecycle");
		await vi.waitFor(() => expect(api.createSession).toHaveBeenCalledOnce());

		workflow.dispose();
		await workflow.start();
		pending.reject(new Error("old lifecycle failed"));
		await expect(creating).rejects.toThrow("old lifecycle failed");

		expect(workflow.getSnapshot().failure).toBeNull();
		expect(workflow.getSnapshot().busyProjectKeys.size).toBe(0);
	});

	it("does not start a stale new-task turn after the draft is cancelled", async () => {
		const { api, store, workflow } = harness();
		const created = summary("cancelled-created");
		const opening = deferred<SessionSnapshot>();
		vi.mocked(api.createSession).mockResolvedValue({ session: created });
		vi.mocked(api.openSession).mockReturnValue(opening.promise);
		workflow.startNewTask("chat");

		const submission = workflow.submitNewTask({ text: "do not send", attachments: [] });
		await vi.waitFor(() => expect(api.openSession).toHaveBeenCalledOnce());
		workflow.cancelNewTask();
		opening.resolve(snapshot(created.sessionId));
		await submission;

		expect(api.startTurn).not.toHaveBeenCalled();
		expect(workflow.getSnapshot().draft).toBeNull();
		expect(store.getSnapshot().activeSessionId).toBeNull();
	});

	it("reuses create and turn request IDs until each operation succeeds", async () => {
		const { api, workflow } = harness();
		const created = summary("created");
		vi.mocked(api.createSession)
			.mockRejectedValueOnce(new Error("create response lost"))
			.mockResolvedValue({ session: created });
		vi.mocked(api.openSession).mockResolvedValue(snapshot(created.sessionId));
		workflow.startNewTask("chat");

		await expect(workflow.submitNewTask({ text: "hello", attachments: [] })).rejects.toThrow("create response lost");
		const firstCreateId = vi.mocked(api.createSession).mock.calls[0]![0].requestId;
		vi.mocked(api.startTurn).mockRejectedValueOnce(new Error("turn response lost"));
		await expect(workflow.submitNewTask({ text: "hello", attachments: [] })).rejects.toThrow("turn response lost");
		expect(vi.mocked(api.createSession).mock.calls[1]![0].requestId).toBe(firstCreateId);
		const firstTurnId = vi.mocked(api.startTurn).mock.calls[0]![0].requestId;

		await workflow.submitNewTask({ text: "hello", attachments: [] });

		expect(api.createSession).toHaveBeenCalledTimes(2);
		expect(vi.mocked(api.startTurn).mock.calls[1]![0].requestId).toBe(firstTurnId);
		expect(workflow.getSnapshot().draft).toBeNull();
	});

	it("uses a new turn request ID after a definitive server failure", async () => {
		const { api, workflow } = harness();
		const created = summary("turn-retry");
		vi.mocked(api.createSession).mockResolvedValue({ session: created });
		vi.mocked(api.openSession).mockResolvedValue(snapshot(created.sessionId));
		vi.mocked(api.startTurn)
			.mockRejectedValueOnce(rpcFailure(RPC_ERROR_CODES.OPERATION_FAILED, "turn rejected"))
			.mockResolvedValue({ operationId: "turn-retry-operation", status: "accepted" });
		workflow.startNewTask("chat");

		await expect(workflow.submitNewTask({ text: "retry me", attachments: [] })).rejects.toThrow("turn rejected");
		const rejectedRequestId = vi.mocked(api.startTurn).mock.calls[0]![0].requestId;
		await workflow.submitNewTask({ text: "retry me", attachments: [] });

		expect(vi.mocked(api.startTurn).mock.calls[1]![0].requestId).not.toBe(rejectedRequestId);
	});

	it("allows a managed Code draft and locks its directory after creation", async () => {
		const { api, workflow } = harness();
		const created = summary("code-created", true);
		const opening = deferred<SessionSnapshot>();
		vi.mocked(api.createSession).mockResolvedValue({ session: created });
		vi.mocked(api.openSession).mockReturnValue(opening.promise);
		workflow.startNewTask("code");

		const submission = workflow.submitNewTask({ text: "build", attachments: [] });
		await Promise.resolve();
		expect(workflow.getSnapshot().draft?.sessionId).toBe(created.sessionId);
		workflow.setDraftFolder("/work/other");
		expect(workflow.getSnapshot().draft?.folder).toBeNull();
		opening.resolve(snapshot(created.sessionId, true));
		await submission;
	});

	it("prepares an empty draft for knowledge linking and reuses it for the first user turn", async () => {
		const { api, workflow } = harness();
		const created = summary("knowledge-draft");
		vi.mocked(api.createSession).mockResolvedValue({ session: created });
		vi.mocked(api.openSession).mockResolvedValue(snapshot(created.sessionId));
		workflow.startNewTask("chat");
		expect(await workflow.prepareNewTask()).toBe(created.sessionId);
		expect(workflow.getSnapshot().draft?.sessionId).toBe(created.sessionId);
		expect(api.startTurn).not.toHaveBeenCalled();
		await workflow.submitNewTask({ text: "Store this in my linked library", attachments: [] });
		expect(api.createSession).toHaveBeenCalledOnce();
		expect(api.startTurn).toHaveBeenCalledWith(expect.objectContaining({ sessionId: created.sessionId }));
		expect(workflow.getSnapshot().draft).toBeNull();
	});
	it("does not open a prepared draft if the user navigates away during creation", async () => {
		const { api, workflow } = harness();
		const pending = deferred<{ session: SessionSummary }>();
		vi.mocked(api.createSession).mockReturnValue(pending.promise);
		workflow.startNewTask("chat");
		const preparation = workflow.prepareNewTask();
		workflow.cancelNewTask();
		pending.resolve({ session: summary("late-knowledge-draft") });
		expect(await preparation).toBeNull();
		expect(api.openSession).not.toHaveBeenCalled();
		expect(api.startTurn).not.toHaveBeenCalled();
	});
	it("applies editor settings to the prepared knowledge session without creating another conversation", async () => {
		const { api, workflow } = harness();
		Object.assign(api, {
			setModel: vi.fn().mockResolvedValue({}),
			setThinkingSelection: vi.fn().mockResolvedValue({}),
		});
		const created = summary("editor-knowledge", true);
		vi.mocked(api.createSession).mockResolvedValue({ session: created });
		vi.mocked(api.openSession).mockResolvedValue(snapshot(created.sessionId, true));
		workflow.startNewTask("code");
		workflow.setDraftFolder("/project");
		expect(await workflow.prepareNewTask()).toBe(created.sessionId);
		expect(api.startTurn).not.toHaveBeenCalled();
		await workflow.submitNewTask({ text: "Use the linked knowledge", attachments: [] }, undefined, {
			model: { provider: "example", modelId: "editor-model" },
			thinkingSelection: "high",
		});
		expect(api.createSession).toHaveBeenCalledOnce();
		expect(api.setModel).toHaveBeenCalledWith(expect.objectContaining({ sessionId: created.sessionId }));
		expect(api.setThinkingSelection).toHaveBeenCalledWith(
			expect.objectContaining({ sessionId: created.sessionId, selection: "high" }),
		);
		expect(api.startTurn).toHaveBeenCalledWith(expect.objectContaining({ sessionId: created.sessionId }));
	});
	it("deduplicates an in-flight empty project session create", async () => {
		const { api, workflow } = harness();
		const created = summary("project-created", true);
		const pending = deferred<{ session: SessionSummary }>();
		vi.mocked(api.createSession).mockReturnValue(pending.promise);
		vi.mocked(api.openSession).mockResolvedValue(snapshot(created.sessionId, true));

		const first = workflow.createSessionInProject("/work/project");
		const second = workflow.createSessionInProject("/work/project");
		pending.resolve({ session: created });
		await Promise.all([first, second]);

		expect(api.createSession).toHaveBeenCalledTimes(1);
	});

	it("uses a new project create request ID after a definitive server failure", async () => {
		const { api, workflow } = harness();
		const created = summary("project-retry", true);
		vi.mocked(api.createSession)
			.mockRejectedValueOnce(rpcFailure(RPC_ERROR_CODES.OPERATION_FAILED, "create rejected"))
			.mockResolvedValue({ session: created });
		vi.mocked(api.openSession).mockResolvedValue(snapshot(created.sessionId, true));

		await expect(workflow.createSessionInProject("/work/retry")).rejects.toThrow("create rejected");
		const rejectedRequestId = vi.mocked(api.createSession).mock.calls[0]![0].requestId;
		await workflow.createSessionInProject("/work/retry");

		expect(vi.mocked(api.createSession).mock.calls[1]![0].requestId).not.toBe(rejectedRequestId);
	});

	it("reuses a completed project create request when opening the session fails", async () => {
		const { api, workflow } = harness();
		const created = summary("project-open-retry", true);
		vi.mocked(api.createSession).mockResolvedValue({ session: created });
		vi.mocked(api.openSession)
			.mockRejectedValueOnce(rpcFailure(RPC_ERROR_CODES.OPERATION_FAILED, "open rejected"))
			.mockResolvedValue(snapshot(created.sessionId, true));

		await expect(workflow.createSessionInProject("/work/open-retry")).rejects.toThrow("open rejected");
		const completedCreateRequestId = vi.mocked(api.createSession).mock.calls[0]![0].requestId;
		await workflow.createSessionInProject("/work/open-retry");

		expect(vi.mocked(api.createSession).mock.calls[1]![0].requestId).toBe(completedCreateRequestId);
	});

	it("restores an archived conversation without changing the active conversation", async () => {
		const active = summary("active");
		const archived = { ...summary("archived", true), archived: true, name: "Old conversation" };
		{
			const { api, workflow, store } = harness([active]);
			store.upsertSession(active);
			vi.mocked(api.openSession).mockResolvedValue(snapshot(active.sessionId));
			await workflow.openVisibleSession(active.sessionId);
			const before = workflow.getSnapshot();
			vi.mocked(api.unarchiveSession).mockResolvedValue({ session: { ...archived, archived: false } });
			await workflow.restoreArchivedConversation(archived);
			expect(api.unarchiveSession).toHaveBeenCalledWith({
				sessionId: archived.sessionId,
				requestId: expect.any(String),
			});
			expect(store.getSnapshot().sessionsById.get(archived.sessionId)).toEqual({ ...archived, archived: false });
			expect(store.getSnapshot().activeSessionId).toBe(active.sessionId);
			expect(workflow.getSnapshot().mode).toBe(before.mode);
			expect(api.openSession).toHaveBeenCalledTimes(1);
			expect(api.archiveAgent).not.toHaveBeenCalled();
			expect(api.listAgents).not.toHaveBeenCalled();
		}
	});
	it("restores only the necessary child ancestry across bounded catalog pages", async () => {
		const archived = { ...summary("archived", true), archived: true };
		const { api, workflow, store } = harness([]);
		vi.mocked(api.unarchiveSession).mockResolvedValue({ session: { ...archived, archived: false } });
		const parent = { agentId: "parent", agentPath: ["parent"], archived: true } as AgentSummaryView;
		const child = { agentId: "child", agentPath: ["parent", "child"], archived: true } as AgentSummaryView;
		const sibling = { agentId: "sibling", agentPath: ["sibling"], archived: true } as AgentSummaryView;
		vi.mocked(api.listAgents)
			.mockResolvedValueOnce({ agents: [parent, sibling], nextAfterAgentId: "parent" })
			.mockResolvedValueOnce({ agents: [child], nextAfterAgentId: null });
		vi.mocked(api.archiveAgent).mockImplementation(async (input) => ({
			agent: { ...(input.agentId === "parent" ? parent : child), archived: false },
		}));
		await workflow.restoreArchivedConversation(archived, "child");
		expect(api.listAgents).toHaveBeenNthCalledWith(1, {
			sessionId: archived.sessionId,
			includeArchived: true,
			limit: 100,
		});
		expect(api.listAgents).toHaveBeenNthCalledWith(2, {
			sessionId: archived.sessionId,
			includeArchived: true,
			limit: 100,
			afterAgentId: "parent",
		});
		expect(vi.mocked(api.archiveAgent).mock.calls.map(([input]) => [input.agentId, input.archived])).toEqual([
			["parent", false],
			["child", false],
		]);
		expect(store.getSnapshot().sessionsById.get(archived.sessionId)?.archived).toBe(false);
		expect(api.openSession).not.toHaveBeenCalled();
	});
	it("reveals an inherited archived child without mutating already active ancestors", async () => {
		const root = summary("live");
		const { api, workflow, store } = harness([root]);
		vi.mocked(api.listAgents).mockResolvedValue({
			agents: [
				{ agentId: "parent", agentPath: ["parent"], archived: true },
				{ agentId: "child", agentPath: ["parent", "child"], archived: false },
			] as AgentSummaryView[],
			nextAfterAgentId: null,
		});
		await workflow.restoreArchivedConversation(root, "child");
		expect(store.getSnapshot().sessionsById.get(root.sessionId)).toEqual(root);
		expect(api.unarchiveSession).not.toHaveBeenCalled();
		expect(api.archiveAgent).toHaveBeenCalledExactlyOnceWith({
			sessionId: root.sessionId,
			agentId: "parent",
			archived: false,
			requestId: expect.any(String),
		});
	});
	it("preserves retry request identity after a lost restore response and leaves failures actionable", async () => {
		const root = { ...summary("restore-retry"), archived: true };
		const { api, workflow, store } = harness([]);
		vi.mocked(api.unarchiveSession)
			.mockRejectedValueOnce(new Error("restore response lost"))
			.mockResolvedValue({ session: { ...root, archived: false } });
		await expect(workflow.restoreArchivedConversation(root)).rejects.toThrow("restore response lost");
		expect(store.getSnapshot().sessionsById.has(root.sessionId)).toBe(false);
		const requestId = vi.mocked(api.unarchiveSession).mock.calls[0]![0].requestId;
		await workflow.restoreArchivedConversation(root);
		expect(vi.mocked(api.unarchiveSession).mock.calls[1]![0].requestId).toBe(requestId);
		expect(store.getSnapshot().sessionsById.get(root.sessionId)?.archived).toBe(false);
	});

	it("refreshes an already mounted sidebar catalog so inherited descendants reappear after restoration", async () => {
		const root = summary("catalog-root");
		const { api, workflow } = harness([root]);
		let parent: AgentSummaryView = {
			agentId: "parent",
			name: "Parent",
			parentSessionId: root.sessionId,
			rootSessionId: root.sessionId,
			agentPath: ["parent"],
			depth: 1,
			agentType: "worker",
			status: "done",
			archived: true,
			tasks: [],
			createdAt: root.createdAt,
			updatedAt: root.updatedAt,
		};
		const child: AgentSummaryView = {
			...parent,
			agentId: "child",
			name: "Child",
			parentSessionId: "parent",
			agentPath: ["parent", "child"],
			depth: 2,
			archived: false,
		};
		vi.mocked(api.listAgents).mockImplementation(async (input) => ({
			agents: input.includeArchived || !parent.archived ? [parent, child] : [],
			nextAfterAgentId: null,
		}));
		vi.mocked(api.archiveAgent).mockImplementation(async () => {
			parent = { ...parent, archived: false };
			return { agent: parent };
		});
		const catalog = acquireAgentCatalog(api, root.sessionId);
		catalog.retain();
		const unsubscribe = catalog.store.subscribe(() => undefined);
		try {
			await vi.waitFor(() => expect(catalog.store.getSnapshot().loading).toBe(false));
			expect(catalog.store.getSnapshot().agents).toEqual([]);
			await workflow.restoreArchivedConversation(root, parent.agentId);
			await vi.waitFor(() =>
				expect(catalog.store.getSnapshot().agents.map((agent) => agent.agentId)).toEqual(["child", "parent"]),
			);
		} finally {
			unsubscribe();
			catalog.release();
		}
	});

	it("coalesces repeated restore clicks into the same pending operation", async () => {
		const archived = { ...summary("pending-restore"), archived: true };
		const { api, workflow } = harness([]);
		const pending = deferred<Awaited<ReturnType<MetisDesktopApi["unarchiveSession"]>>>();
		vi.mocked(api.unarchiveSession).mockReturnValue(pending.promise);
		const first = workflow.restoreArchivedConversation(archived);
		const second = workflow.restoreArchivedConversation(archived);
		expect(first).toBe(second);
		expect(api.unarchiveSession).toHaveBeenCalledOnce();
		pending.resolve({ session: { ...archived, archived: false } });
		await first;
	});

	it("closes before archiving, hides the active session and clears its pin and workspace tabs", async () => {
		const target = summary("archive-active");
		const { api, workflow, store } = harness([target]);
		vi.mocked(api.openSession).mockResolvedValue(snapshot(target.sessionId));
		await workflow.openVisibleSession(target.sessionId);
		workflow.pinSession(target, true);
		vi.mocked(api.archiveSession).mockImplementation(async () => {
			expect(api.closeSession).toHaveBeenCalledOnce();
			return { session: { ...target, archived: true } };
		});
		vi.mocked(api.listSessions).mockResolvedValue({ sessions: [], nextAfterSessionId: null });
		await workflow.archiveSession(target);
		expect(api.deleteSession).not.toHaveBeenCalled();
		expect(workflow.getSnapshot().pinnedSessionIds.has(target.sessionId)).toBe(false);
		expect(workflow.getSnapshot().cleanupSessionIds).toEqual([target.sessionId]);
		expect(workflow.getSnapshot().draft?.mode).toBe("chat");
		expect(store.getSnapshot().sessionsById.has(target.sessionId)).toBe(false);
	});

	it("preserves dirty/running sessions without closing or archiving them", async () => {
		const target = summary("archive-blocked");
		const { api, workflow } = harness([target]);
		workflow.reportDirtySessionIds([target.sessionId]);
		await expect(workflow.archiveSession(target)).rejects.toThrow("unsaved files");
		workflow.reportDirtySessionIds([]);
		await expect(workflow.archiveSession({ ...target, state: "running" })).rejects.toThrow(
			"Stop the current response",
		);
		expect(api.closeSession).not.toHaveBeenCalled();
		expect(api.archiveSession).not.toHaveBeenCalled();
	});

	it("keeps a failed archive visible and reuses its request ID after a lost response", async () => {
		const target = summary("archive-retry");
		const { api, workflow, store } = harness([target]);
		store.upsertSession(target);
		vi.mocked(api.archiveSession)
			.mockRejectedValueOnce(new Error("archive response lost"))
			.mockResolvedValue({ session: { ...target, archived: true } });
		await expect(workflow.archiveSession(target)).rejects.toThrow("archive response lost");
		expect(store.getSnapshot().sessionsById.has(target.sessionId)).toBe(true);
		expect(workflow.getSnapshot().cleanupSessionIds).toEqual([]);
		const requestId = vi.mocked(api.archiveSession).mock.calls[0]![0].requestId;
		vi.mocked(api.listSessions).mockResolvedValue({ sessions: [], nextAfterSessionId: null });
		await workflow.archiveSession(target);
		expect(vi.mocked(api.archiveSession).mock.calls[1]![0].requestId).toBe(requestId);
		expect(vi.mocked(api.closeSession).mock.calls[1]![0].requestId).not.toBe(
			vi.mocked(api.closeSession).mock.calls[0]![0].requestId,
		);
	});

	it("blocks deleting dirty sessions and queues cleanup after a successful delete", async () => {
		const target = summary("target");
		const { api, workflow } = harness([target]);
		vi.mocked(api.deleteSession).mockResolvedValue({
			sessionId: target.sessionId,
			deleted: true,
			method: "trash",
		});
		workflow.reportDirtySessionIds([target.sessionId]);

		await expect(workflow.deleteSession(target)).rejects.toThrow("Save or close unsaved files");
		expect(api.deleteSession).not.toHaveBeenCalled();
		workflow.reportDirtySessionIds([]);
		await workflow.deleteSession(target);

		expect(workflow.getSnapshot().cleanupSessionIds).toEqual([target.sessionId]);
		workflow.acknowledgeCleanup([target.sessionId]);
		expect(workflow.getSnapshot().cleanupSessionIds).toEqual([]);
	});

	it("reuses a session delete request ID after a lost response and opens a draft for the active session", async () => {
		const target = summary("active-delete");
		const { api, workflow } = harness([target]);
		vi.mocked(api.openSession).mockResolvedValue(snapshot(target.sessionId));
		await workflow.openVisibleSession(target.sessionId);
		expect(workflow.getSnapshot().draft).toBeNull();
		vi.mocked(api.deleteSession)
			.mockRejectedValueOnce(new Error("delete response lost"))
			.mockResolvedValue({ sessionId: target.sessionId, deleted: true, method: "trash" });

		await expect(workflow.deleteSession(target)).rejects.toThrow("delete response lost");
		const requestId = vi.mocked(api.deleteSession).mock.calls[0]![0].requestId;
		await workflow.deleteSession(target);

		expect(vi.mocked(api.deleteSession).mock.calls[1]![0].requestId).toBe(requestId);
		expect(workflow.getSnapshot().draft?.mode).toBe("chat");
	});

	it("keeps a cleanup warning when deleting the active session opens a fresh draft", async () => {
		const target = summary("active-delete-warning");
		const { api, workflow } = harness([target]);
		vi.mocked(api.openSession).mockResolvedValue(snapshot(target.sessionId));
		await workflow.openVisibleSession(target.sessionId);
		vi.mocked(api.deleteSession).mockResolvedValue({
			sessionId: target.sessionId,
			deleted: true,
			method: "trash",
			warning: "The session was deleted, but one attachment could not be moved to Trash.",
		});

		await workflow.deleteSession(target);

		expect(workflow.getSnapshot().draft?.mode).toBe("chat");
		expect(workflow.getSnapshot().failure).toMatchObject({
			operation: "delete-session-warning",
			reason: "The session was deleted, but one attachment could not be moved to Trash.",
			retryable: false,
		});
	});

	it("uses a new session delete request ID after a definitive server failure", async () => {
		const target = summary("delete-retry");
		const { api, workflow } = harness([target]);
		vi.mocked(api.deleteSession)
			.mockRejectedValueOnce(rpcFailure(RPC_ERROR_CODES.SESSION_IN_USE, "session in use"))
			.mockResolvedValue({ sessionId: target.sessionId, deleted: true, method: "trash" });

		await expect(workflow.deleteSession(target)).rejects.toThrow("still running");
		const rejectedRequestId = vi.mocked(api.deleteSession).mock.calls[0]![0].requestId;
		await workflow.deleteSession(target);

		expect(vi.mocked(api.deleteSession).mock.calls[1]![0].requestId).not.toBe(rejectedRequestId);
	});

	it("does not let a late active-session delete replace a newer selection with a draft", async () => {
		const target = summary("delete-target");
		const selected = summary("selected");
		const { api, store, workflow } = harness([target, selected]);
		const deletion = deferred<{ sessionId: string; deleted: true; method: "trash" }>();
		store.setSessions({ sessions: [target, selected], nextAfterSessionId: null });
		store.applySnapshot(snapshot(target.sessionId));
		vi.mocked(api.deleteSession).mockReturnValue(deletion.promise);
		vi.mocked(api.openSession).mockResolvedValue(snapshot(selected.sessionId));

		const deleting = workflow.deleteSession(target);
		await vi.waitFor(() => expect(api.deleteSession).toHaveBeenCalledOnce());
		await workflow.openVisibleSession(selected.sessionId);
		deletion.resolve({ sessionId: target.sessionId, deleted: true, method: "trash" });
		await deleting;

		expect(store.getSnapshot().activeSessionId).toBe(selected.sessionId);
		expect(workflow.getSnapshot().draft).toBeNull();
	});

	it("does not let failed delete recovery supersede a visible session open", async () => {
		const target = summary("failed-delete-target");
		const selected = summary("failed-delete-selection");
		const { api, store, workflow } = harness([target, selected]);
		store.setSessions({ sessions: [target, selected], nextAfterSessionId: null });
		store.applySnapshot(snapshot(target.sessionId));
		const deletion = deferred<{ sessionId: string; deleted: true; method: "trash" }>();
		const opening = deferred<SessionSnapshot>();
		vi.mocked(api.deleteSession).mockReturnValue(deletion.promise);
		vi.mocked(api.openSession).mockReturnValue(opening.promise);

		const deleting = workflow.deleteSession(target);
		const selecting = workflow.openVisibleSession(selected.sessionId);
		deletion.reject({ code: RPC_ERROR_CODES.OPERATION_FAILED });
		await expect(deleting).rejects.toThrow("could not be moved to Trash");
		expect(api.openSession).toHaveBeenCalledOnce();
		expect(api.openSession).toHaveBeenCalledWith({ sessionId: selected.sessionId });
		opening.resolve(snapshot(selected.sessionId));
		await selecting;
		expect(store.getSnapshot().activeSessionId).toBe(selected.sessionId);
	});

	it("opens a fresh draft when the deleted session becomes active before completion", async () => {
		const first = summary("delete-background-first");
		const target = summary("delete-background-target");
		const { api, workflow } = harness([first, target]);
		const deletion = deferred<{ sessionId: string; deleted: true; method: "trash" }>();
		vi.mocked(api.openSession).mockImplementation(async ({ sessionId }) => snapshot(sessionId));
		vi.mocked(api.deleteSession).mockReturnValue(deletion.promise);
		await workflow.openVisibleSession(first.sessionId);

		const deleting = workflow.deleteSession(target);
		await vi.waitFor(() => expect(api.deleteSession).toHaveBeenCalledOnce());
		await workflow.openVisibleSession(target.sessionId);
		deletion.resolve({ sessionId: target.sessionId, deleted: true, method: "trash" });
		await deleting;

		expect(workflow.getSnapshot().draft?.mode).toBe("chat");
	});

	it("opens a fresh draft when a pending deletion target becomes active again", async () => {
		const target = summary("delete-return-target");
		const other = summary("delete-return-other");
		const { api, workflow } = harness([target, other]);
		const deletion = deferred<{ sessionId: string; deleted: true; method: "trash" }>();
		vi.mocked(api.openSession).mockImplementation(async ({ sessionId }) => snapshot(sessionId));
		vi.mocked(api.deleteSession).mockReturnValue(deletion.promise);
		await workflow.openVisibleSession(target.sessionId);

		const deleting = workflow.deleteSession(target);
		await vi.waitFor(() => expect(api.deleteSession).toHaveBeenCalledOnce());
		await workflow.openVisibleSession(other.sessionId);
		await workflow.openVisibleSession(target.sessionId);
		deletion.resolve({ sessionId: target.sessionId, deleted: true, method: "trash" });
		await deleting;

		expect(workflow.getSnapshot().draft?.mode).toBe("chat");
	});

	it("does not let a late fork open over a newer selection", async () => {
		const source = summary("fork-source");
		const selected = summary("fork-selected");
		const forked = summary("fork-result");
		const { api, store, workflow } = harness([source, selected]);
		const fork = deferred<{ session: SessionSummary; entryId: string }>();
		store.setSessions({ sessions: [source, selected], nextAfterSessionId: null });
		store.applySnapshot(snapshot(source.sessionId));
		vi.mocked(api.forkSession).mockReturnValue(fork.promise);
		vi.mocked(api.openSession).mockResolvedValue(snapshot(selected.sessionId));

		const forking = workflow.forkSession("entry-1");
		await vi.waitFor(() => expect(api.forkSession).toHaveBeenCalledOnce());
		await workflow.openVisibleSession(selected.sessionId);
		fork.resolve({ session: forked, entryId: "entry-1" });
		await expect(forking).resolves.toEqual(forked);

		expect(store.getSnapshot().activeSessionId).toBe(selected.sessionId);
		expect(api.openSession).toHaveBeenCalledTimes(1);
	});

	it("reuses a fork request ID after a lost response", async () => {
		const source = summary("fork-retry-source");
		const forked = summary("fork-retry-result");
		const { api, store, workflow } = harness([source]);
		store.setSessions({ sessions: [source], nextAfterSessionId: null });
		store.applySnapshot(snapshot(source.sessionId));
		vi.mocked(api.forkSession)
			.mockRejectedValueOnce(new Error("fork response lost"))
			.mockResolvedValue({ session: forked, entryId: "entry-retry" });
		vi.mocked(api.openSession).mockResolvedValue(snapshot(forked.sessionId));

		await expect(workflow.forkSession("entry-retry")).rejects.toThrow("fork response lost");
		const requestId = vi.mocked(api.forkSession).mock.calls[0]![0].requestId;
		await workflow.forkSession("entry-retry");

		expect(vi.mocked(api.forkSession).mock.calls[1]![0].requestId).toBe(requestId);
	});

	it("reuses a project delete request ID for the same preview revision", async () => {
		const target = summary("project", true);
		const { api, workflow } = harness([target]);
		const preview = {
			cwd: target.cwd!,
			sessionCount: 1,
			blockingScheduleCount: 0,
			revision: "a".repeat(64),
		};
		vi.mocked(api.deleteProject)
			.mockRejectedValueOnce(new Error("response lost"))
			.mockResolvedValue({
				ok: true,
				result: { cwd: target.cwd!, deletedSessionCount: 1 },
			});

		await expect(workflow.deleteProject({ cwd: target.cwd! }, preview)).rejects.toThrow("response lost");
		const requestId = vi.mocked(api.deleteProject).mock.calls[0]![0].requestId;
		await workflow.deleteProject({ cwd: target.cwd! }, preview);

		expect(vi.mocked(api.deleteProject).mock.calls[1]![0].requestId).toBe(requestId);
	});

	it("retains shared project preferences through a failed delete and clears them on retry", async () => {
		const chat = { ...summary("chat-project"), cwd: "/work/shared", cwdOrigin: "user-selected" as const };
		const code = { ...summary("code-project", true), cwd: chat.cwd };
		const { api, store, workflow } = harness([chat, code]);
		store.setSessions({ sessions: [chat, code], nextAfterSessionId: null });
		workflow.renameProject({ cwd: chat.cwd }, "Shared project");
		workflow.pinProject({ cwd: chat.cwd }, true);
		const preview = {
			cwd: chat.cwd,
			sessionCount: 2,
			blockingScheduleCount: 0,
			revision: "a".repeat(64),
		};
		vi.mocked(api.listSessions).mockResolvedValue({ sessions: [], nextAfterSessionId: null });
		vi.mocked(api.deleteProject)
			.mockRejectedValueOnce(rpcFailure(RPC_ERROR_CODES.SESSION_IN_USE, "project in use"))
			.mockResolvedValue({ ok: true, result: { cwd: chat.cwd, deletedSessionCount: 2 } });

		await expect(workflow.deleteProject({ cwd: chat.cwd }, preview)).rejects.toThrow("still in use");
		expect(store.getSnapshot().sessionsById.size).toBe(2);
		expect([...workflow.getSnapshot().projectPreferences.values()]).toEqual([
			{ cwd: chat.cwd, alias: "Shared project", pinned: true },
		]);

		await workflow.deleteProject({ cwd: chat.cwd }, preview);
		expect(store.getSnapshot().sessionsById.size).toBe(0);
		expect(workflow.getSnapshot().projectPreferences.size).toBe(0);
	});

	it("keeps project preview failures local to the dialog that owns the request", async () => {
		const { api, workflow } = harness();
		const stale = deferred<Awaited<ReturnType<MetisDesktopApi["previewProjectDelete"]>>>();
		vi.mocked(api.previewProjectDelete)
			.mockReturnValueOnce(stale.promise)
			.mockResolvedValue({
				ok: true,
				result: {
					cwd: "/work/b",
					sessionCount: 1,
					blockingScheduleCount: 0,
					revision: "b".repeat(64),
				},
			});

		const first = workflow.previewProjectDelete({ cwd: "/work/a" });
		await workflow.previewProjectDelete({ cwd: "/work/b" });
		stale.resolve({
			ok: false,
			error: rpcFailure(RPC_ERROR_CODES.OPERATION_FAILED, "stale A preview failed"),
		});

		await expect(first).rejects.toThrow("could not be moved to Trash");
		expect(workflow.getSnapshot().failure).toBeNull();
	});

	it("uses a new project delete request ID after a definitive server failure", async () => {
		const target = summary("project-delete-retry", true);
		const { api, workflow } = harness([target]);
		const preview = {
			cwd: target.cwd!,
			sessionCount: 1,
			blockingScheduleCount: 0,
			revision: "b".repeat(64),
		};
		vi.mocked(api.deleteProject)
			.mockRejectedValueOnce(rpcFailure(RPC_ERROR_CODES.SESSION_IN_USE, "project in use"))
			.mockResolvedValue({
				ok: true,
				result: { cwd: target.cwd!, deletedSessionCount: 1 },
			});

		await expect(workflow.deleteProject({ cwd: target.cwd! }, preview)).rejects.toThrow("still in use");
		const rejectedRequestId = vi.mocked(api.deleteProject).mock.calls[0]![0].requestId;
		await workflow.deleteProject({ cwd: target.cwd! }, preview);

		expect(vi.mocked(api.deleteProject).mock.calls[1]![0].requestId).not.toBe(rejectedRequestId);
	});

	it("persists project and session pins through the workflow snapshot", () => {
		const target = summary("pinned", true);
		const { workflow } = harness([target]);

		workflow.renameProject({ cwd: target.cwd! }, "Workbench");
		workflow.pinProject({ cwd: target.cwd! }, true);
		workflow.pinSession(target, true);

		expect([...workflow.getSnapshot().projectPreferences.values()]).toEqual([
			{ cwd: target.cwd, alias: "Workbench", pinned: true },
		]);
		expect(workflow.getSnapshot().pinnedSessionIds.has(target.sessionId)).toBe(true);
		expect(localStorage.getItem("metis.sessionPins.v1")).toContain(target.sessionId);
	});

	it("subscribes a live background session without taking focus and routes its events", async () => {
		const active = summary("live-active");
		const background = summary("live-background");
		const { api, emit, store, workflow } = harness([active, background]);
		await workflow.start();
		store.applySnapshot(snapshot(active.sessionId));
		vi.mocked(api.subscribeSession).mockResolvedValue(snapshot(background.sessionId));

		workflow.setLiveSessions([active.sessionId, background.sessionId]);
		expect(api.subscribeSession).toHaveBeenCalledTimes(1);
		expect(api.subscribeSession).toHaveBeenCalledWith({ sessionId: background.sessionId });
		await vi.waitFor(() => expect(store.getSnapshot().sessions.get(background.sessionId)?.syncStatus).toBe("ready"));
		expect(store.getSnapshot().activeSessionId).toBe(active.sessionId);

		emit({
			type: "app-server",
			envelope: {
				jsonrpc: "2.0",
				method: "connection/events",
				params: {
					serverEpoch: EPOCH,
					fromCursor: 1,
					toCursor: 1,
					events: [
						{
							type: "session/permissionPresetChanged",
							sessionId: background.sessionId,
							permissionPreset: "full",
							effectiveSettings: { sandboxPolicy: "workspace-write", approvalPolicy: "user" },
							constrainedByParent: false,
							sandboxHealth: "healthy",
						},
					],
				},
			},
		});

		expect(store.getSnapshot().sessions.get(background.sessionId)?.permissionPreset).toBe("full");
		expect(store.getSnapshot().permissionPreset).toBe("ask");
	});

	it("drops the projection of a session that leaves the live set", async () => {
		const active = summary("live-stay");
		const leaving = summary("live-leaving");
		const { api, store, workflow } = harness([active, leaving]);
		await workflow.start();
		store.applySnapshot(snapshot(active.sessionId));
		vi.mocked(api.subscribeSession).mockResolvedValue(snapshot(leaving.sessionId));
		workflow.setLiveSessions([active.sessionId, leaving.sessionId]);
		await vi.waitFor(() => expect(store.getSnapshot().sessions.get(leaving.sessionId)?.syncStatus).toBe("ready"));

		workflow.setLiveSessions([active.sessionId]);

		expect(store.getSnapshot().sessions.has(leaving.sessionId)).toBe(false);
		expect(store.getSnapshot().activeSessionId).toBe(active.sessionId);
	});

	it("retires a hidden projection and repaints its stale content while resubscribing", async () => {
		const active = summary("live-stay");
		const returning = summary("live-returning");
		const { api, store, workflow } = harness([active, returning]);
		await workflow.start();
		store.applySnapshot(snapshot(active.sessionId));
		vi.mocked(api.subscribeSession).mockResolvedValue({
			...snapshot(returning.sessionId),
			recentItems: [item("old-item", returning.sessionId, "stale paint")],
		});
		workflow.setLiveSessions([active.sessionId, returning.sessionId]);
		await vi.waitFor(() => expect(store.getSnapshot().sessions.get(returning.sessionId)?.syncStatus).toBe("ready"));

		workflow.setLiveSessions([active.sessionId]);
		expect(store.getSnapshot().sessions.has(returning.sessionId)).toBe(false);
		expect(store.getSnapshot().retiredSessions.get(returning.sessionId)?.itemOrder).toEqual(["old-item"]);

		const pending = deferred<SessionSnapshot>();
		vi.mocked(api.subscribeSession).mockReturnValue(pending.promise);
		workflow.setLiveSessions([active.sessionId, returning.sessionId]);

		const adopted = store.getSnapshot().sessions.get(returning.sessionId);
		expect(store.getSnapshot().retiredSessions.has(returning.sessionId)).toBe(false);
		expect(adopted?.syncStatus).toBe("subscribing");
		expect(adopted?.itemOrder).toEqual(["old-item"]);
		expect(adopted?.itemsById.get("old-item")?.content).toEqual([{ type: "text", text: "stale paint" }]);

		pending.resolve({
			...snapshot(returning.sessionId),
			recentItems: [item("fresh-item", returning.sessionId, "fresh paint")],
		});
		await vi.waitFor(() => expect(store.getSnapshot().sessions.get(returning.sessionId)?.syncStatus).toBe("ready"));
		expect(store.getSnapshot().sessions.get(returning.sessionId)?.itemOrder).toEqual(["fresh-item"]);
	});

	it("resubscribes a live background session when its projection goes stale", async () => {
		const active = summary("live-front");
		const stale = summary("live-stale");
		const { api, emit, store, workflow } = harness([active, stale]);
		await workflow.start();
		store.applySnapshot(snapshot(active.sessionId));
		vi.mocked(api.subscribeSession).mockResolvedValue(snapshot(stale.sessionId));
		workflow.setLiveSessions([active.sessionId, stale.sessionId]);
		await vi.waitFor(() => expect(store.getSnapshot().sessions.get(stale.sessionId)?.syncStatus).toBe("ready"));
		expect(api.subscribeSession).toHaveBeenCalledTimes(1);

		emit({
			type: "app-server",
			envelope: {
				jsonrpc: "2.0",
				method: "connection/events",
				params: {
					serverEpoch: EPOCH,
					fromCursor: 1,
					toCursor: 1,
					events: [{ type: "session/invalidated", sessionId: stale.sessionId, reason: "reload_required" }],
				},
			},
		});

		expect(api.subscribeSession).toHaveBeenCalledTimes(2);
		await vi.waitFor(() => expect(store.getSnapshot().sessions.get(stale.sessionId)?.syncStatus).toBe("ready"));
	});

	it("does not duplicate background subscriptions while one is in flight", async () => {
		const active = summary("live-open");
		const background = summary("live-pending");
		const { api, store, workflow } = harness([active, background]);
		await workflow.start();
		store.applySnapshot(snapshot(active.sessionId));
		vi.mocked(api.subscribeSession).mockResolvedValue(snapshot(background.sessionId));

		workflow.setLiveSessions([active.sessionId, background.sessionId]);
		workflow.setLiveSessions([active.sessionId, background.sessionId]);

		expect(api.subscribeSession).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => expect(store.getSnapshot().sessions.get(background.sessionId)?.syncStatus).toBe("ready"));
		workflow.setLiveSessions([active.sessionId, background.sessionId]);
		expect(api.subscribeSession).toHaveBeenCalledTimes(1);
	});

	it("focuses an already-live session without rebuilding its bucket", async () => {
		const active = summary("open-front");
		const live = summary("open-live");
		const { api, emit, store, workflow } = harness([active, live]);
		await workflow.start();
		store.applySnapshot(snapshot(active.sessionId));
		vi.mocked(api.subscribeSession).mockResolvedValue(snapshot(live.sessionId));
		workflow.setLiveSessions([active.sessionId, live.sessionId]);
		await vi.waitFor(() => expect(store.getSnapshot().sessions.get(live.sessionId)?.syncStatus).toBe("ready"));

		// Seed the live bucket with an item the open snapshot does not contain.
		emit({
			type: "app-server",
			envelope: {
				jsonrpc: "2.0",
				method: "connection/events",
				params: {
					serverEpoch: EPOCH,
					fromCursor: 1,
					toCursor: 1,
					events: [
						{
							type: "item/started",
							item: {
								itemId: "live-item",
								sessionId: live.sessionId,
								role: "assistant",
								state: "completed",
								content: [{ type: "text", text: "still here" }],
								createdAt: "2026-08-30T00:00:00.000Z",
							},
						},
					],
				},
			},
		});
		expect(store.getSnapshot().sessions.get(live.sessionId)?.itemsById.has("live-item")).toBe(true);

		vi.mocked(api.openSession).mockResolvedValue(snapshot(live.sessionId));
		await workflow.openVisibleSession(live.sessionId);

		// Focus moves without rebuilding a snapshot on either side.
		expect(api.focusSession).toHaveBeenCalledWith({ sessionId: live.sessionId });
		expect(api.openSession).not.toHaveBeenCalledWith({ sessionId: live.sessionId });
		expect(api.subscribeSession).toHaveBeenCalledTimes(1);
		expect(store.getSnapshot().activeSessionId).toBe(live.sessionId);
		expect(store.getSnapshot().syncStatus).toBe("ready");
		// The fast path keeps the bucket instead of replacing it with the open
		// snapshot, so the live event survives the focus switch.
		expect(store.getSnapshot().itemsById.get("live-item")).toBeDefined();
	});
});
