import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ThinkingLevel } from "@metis/agent-core";
import { getModel, type Model } from "@metis/ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentSession, AgentSessionEvent } from "../src/core/agent-session.ts";
import type { AgentSessionRuntime } from "../src/core/agent-session-runtime.ts";
import type { PermissionApprovalRequest } from "../src/core/permissions/approval.ts";
import type { PermissionPreset } from "../src/core/permissions/settings.ts";
import {
	intersectPermissionSettings,
	PERMISSION_PRESETS,
	settingsForPreset,
} from "../src/core/permissions/settings.ts";
import { writeSessionDeliveredFile } from "../src/core/session-attachments.ts";
import { SessionDeliveredArtifacts } from "../src/core/session-delivered-artifacts.ts";
import { SessionManager } from "../src/core/session-manager.ts";
import { type ChildRuntimeFactoryInput, SubagentManager } from "../src/core/subagents/manager.ts";
import { effectiveAgentToolNames } from "../src/core/subagents/profiles.ts";
import { SubagentScheduler } from "../src/core/subagents/scheduler.ts";
import { AgentStore } from "../src/core/subagents/store.ts";
import {
	type AgentMailboxTerminalEvent,
	type AgentManagerEvent,
	MAX_AGENT_INPUT_UTF8_BYTES,
	MAX_AGENT_QUEUED_TASKS,
	MAX_AGENT_TASKS,
} from "../src/core/subagents/types.ts";
import { assistantMsg, userMsg } from "./utilities.ts";

const ROOT_ID = "parent-session-1";

const cleanups: Array<() => void> = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.useRealTimers();
});

function deferred(): { promise: Promise<void>; resolve(): void } {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

class FakeChildSession {
	readonly setAgentMailboxTask = vi.fn();
	deliveredArtifacts?: SessionDeliveredArtifacts;
	readonly messages: unknown[] = [];
	readonly model = getModel("anthropic", "claude-sonnet-4-5")!;
	readonly sessionManager: SessionManager;
	readonly mode = "code";
	readonly thinkingLevel = "high";
	activeDurableTurnId: string | undefined;
	private taskSettled = false;
	private readonly activeTools: readonly string[];
	private readonly listeners = new Set<(event: AgentSessionEvent) => void>();
	private readonly knownMailbox = new Set<string>();
	private readonly pendingMailbox = new Set<string>();

	private readonly permissionSettingsCeiling?: () => ReturnType<typeof settingsForPreset>;

	constructor(
		sessionManager: SessionManager,
		activeTools: readonly string[],
		permissionSettingsCeiling?: () => ReturnType<typeof settingsForPreset>,
	) {
		this.sessionManager = sessionManager;
		this.activeTools = activeTools;
		this.permissionSettingsCeiling = permissionSettingsCeiling;
	}

	get permissionView() {
		const permissionPreset = this.sessionManager.getPermissionPreset();
		const requested = settingsForPreset(permissionPreset);
		const ceiling = this.permissionSettingsCeiling?.() ?? requested;
		const effectiveSettings = intersectPermissionSettings(requested, ceiling);
		return {
			permissionPreset,
			effectiveSettings,
			constrainedByParent:
				effectiveSettings.sandboxPolicy !== requested.sandboxPolicy ||
				effectiveSettings.approvalPolicy !== requested.approvalPolicy,
			sandboxHealth: "healthy" as const,
		};
	}

	getActiveToolNames(): string[] {
		return [...this.activeTools];
	}

	getDelegatableToolNames(): string[] {
		return [...this.activeTools];
	}

	enqueueAgentMailboxEvent(event: AgentMailboxTerminalEvent): boolean {
		if (this.knownMailbox.has(event.eventId)) return this.pendingMailbox.has(event.eventId);
		this.sessionManager.appendAgentControl({ type: "agent_mailbox_event", event });
		this.knownMailbox.add(event.eventId);
		this.pendingMailbox.add(event.eventId);
		return true;
	}

	hasAgentMailboxEvent(eventId: string): boolean {
		return this.knownMailbox.has(eventId);
	}

	getPendingAgentMailboxEventIds(): readonly string[] {
		return [...this.pendingMailbox];
	}

	subscribe(listener: (event: AgentSessionEvent) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	emit(event: AgentSessionEvent): void {
		for (const listener of this.listeners) listener(event);
	}

	appendUser(text: string): void {
		const message = userMsg(text);
		this.messages.push(message);
		this.sessionManager.appendMessage(message);
	}

	settle(text = "handoff", stopReason: "stop" | "error" | "aborted" = "stop"): void {
		const message = {
			...assistantMsg(text),
			stopReason,
			...(stopReason === "error" ? { errorMessage: "provider failed" } : {}),
		};
		this.messages.push(message);
		this.sessionManager.appendMessage(message);
		this.taskSettled = true;
		this.emit({ type: "agent_settled" });
	}

	getSessionStats() {
		const prior = this.sessionManager.getDurableJournalSnapshot().reduce(
			(total, entry) => {
				if (entry.type !== "agent_task" || !entry.usage) return total;
				return {
					input: total.input + entry.usage.input,
					output: total.output + entry.usage.output,
					cacheRead: total.cacheRead + entry.usage.cacheRead,
					cacheWrite: total.cacheWrite + entry.usage.cacheWrite,
					cost: total.cost + (entry.usage.cost ?? 0),
					toolCalls: total.toolCalls + (entry.usage.toolCalls ?? 0),
				};
			},
			{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, toolCalls: 0 },
		);
		const task = this.taskSettled
			? { input: 3, output: 5, cacheRead: 1, cacheWrite: 2, cost: 0.25, toolCalls: 4 }
			: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, toolCalls: 0 };
		return {
			tokens: {
				input: prior.input + task.input,
				output: prior.output + task.output,
				cacheRead: prior.cacheRead + task.cacheRead,
				cacheWrite: prior.cacheWrite + task.cacheWrite,
			},
			cost: prior.cost + task.cost,
			toolCalls: prior.toolCalls + task.toolCalls,
		};
	}
}

class FakeChildRuntime {
	readonly session: FakeChildSession;
	readonly prompts: string[] = [];
	disposed = false;
	disposeStarted = false;
	disposeGate: Promise<void> = Promise.resolve();

	constructor(
		manager: SessionManager,
		activeTools: readonly string[],
		ceiling?: () => ReturnType<typeof settingsForPreset>,
	) {
		this.session = new FakeChildSession(manager, activeTools, ceiling);
	}

	async submitPrompt(input: { text: string }): Promise<never> {
		this.prompts.push(input.text);
		this.session.appendUser(input.text);
		return {} as never;
	}

	async interrupt(): Promise<never> {
		this.session.settle("interrupted", "aborted");
		return {} as never;
	}

	async dispose(): Promise<void> {
		this.disposeStarted = true;
		await this.disposeGate;
		this.session.sessionManager.close();
		this.disposed = true;
	}
}

interface Harness {
	readonly root: string;
	readonly parentManager: SessionManager;
	readonly parent: AgentSession;
	readonly manager: SubagentManager;
	readonly runtimes: FakeChildRuntime[];
	readonly factoryInputs: ChildRuntimeFactoryInput[];
	readonly pendingMailbox: Set<string>;
}

interface SetupOptions {
	readonly parentPermissionPreset?: PermissionPreset;
	readonly parentThinkingLevel?: ThinkingLevel;
	readonly onPermissionRequest?: (
		request: PermissionApprovalRequest,
	) => Promise<{ decision: "allow" | "deny"; reason?: string }>;
	readonly factoryGate?: Promise<void>;
	readonly scheduler?: SubagentScheduler;
	readonly childRuntimeTools?: readonly string[];
	readonly childModel?: Model<any>;
}

function setup(options: SetupOptions = {}): Harness {
	const root = mkdtempSync(join(tmpdir(), "metis-subagent-manager-"));
	const cwd = join(root, "project");
	const agentDir = join(root, "agent");
	mkdirSync(cwd);
	const parentManager = SessionManager.create(cwd, join(root, "sessions"), {
		id: ROOT_ID,
		permissionPreset: options.parentPermissionPreset ?? "full",
	});
	const model = getModel("anthropic", "claude-sonnet-4-5")!;
	const knownMailbox = new Set<string>();
	const pendingMailbox = new Set<string>();
	const parent = {
		sessionManager: parentManager,
		messages: [],
		thinkingLevel: options.parentThinkingLevel ?? "high",
		model,
		modelRegistry: {
			find: (provider: string, modelId: string) =>
				provider === model.provider && modelId === model.id
					? model
					: options.childModel?.provider === provider && options.childModel.id === modelId
						? options.childModel
						: undefined,
			hasConfiguredAuth: () => true,
		},
		getActiveToolNames: () => ["read", "bash", "grep", "find", "ls", "edit", "write", "web_fetch", "web_search"],
		getDelegatableToolNames: () => ["read", "bash", "grep", "find", "ls", "edit", "write", "web_fetch", "web_search"],
		enqueueAgentMailboxEvent: vi.fn((event: AgentMailboxTerminalEvent) => {
			if (!knownMailbox.has(event.eventId)) {
				parentManager.appendAgentControl({ type: "agent_mailbox_event", event });
				knownMailbox.add(event.eventId);
				pendingMailbox.add(event.eventId);
			}
			return true;
		}),
		hasAgentMailboxEvent: (eventId: string) => knownMailbox.has(eventId),
		getPendingAgentMailboxEventIds: () => [...pendingMailbox],
	} as unknown as AgentSession;
	const runtimes: FakeChildRuntime[] = [];
	const factoryInputs: ChildRuntimeFactoryInput[] = [];
	let sequence = 0;
	const manager = new SubagentManager({
		parentSessionManager: parentManager,
		agentDir,
		getWorkspaceRoots: () => parentManager.getWorkspaceRoots(),
		scheduler: options.scheduler ?? new SubagentScheduler(4, 4),
		createId: () => `child-session-${++sequence}`,
		onPermissionRequest: options.onPermissionRequest,
		createChildRuntime: async (input) => {
			factoryInputs.push(input);
			await options.factoryGate;
			const runtime = new FakeChildRuntime(
				input.sessionManager,
				options.childRuntimeTools ?? effectiveAgentToolNames(input.config),
				input.permissionSettingsCeiling,
			);
			runtimes.push(runtime);
			return runtime as unknown as AgentSessionRuntime;
		},
	});
	manager.attachActor(parent);
	cleanups.push(() => {
		for (const runtime of runtimes) {
			try {
				runtime.session.sessionManager.close();
			} catch {
				// The lifecycle under test may already own disposal.
			}
		}
		try {
			parentManager.close();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	return { root, parentManager, parent, manager, runtimes, factoryInputs, pendingMailbox };
}

async function finishTask(harness: Harness, agentId: string, taskId: string, text = "done"): Promise<void> {
	const runtime = harness.runtimes.at(-1);
	if (!runtime) throw new Error("No child runtime available");
	await vi.waitFor(() =>
		expect(harness.manager.listTasks(agentId).find((task) => task.taskId === taskId)?.status).toBe("running"),
	);
	runtime.session.settle(text);
	await vi.waitFor(() =>
		expect(harness.manager.listTasks(agentId).find((task) => task.taskId === taskId)?.status).toBe("done"),
	);
}

async function reopenHarness(harness: Harness): Promise<Harness> {
	await harness.manager.unload("parent_unloaded");
	const path = harness.parentManager.getSessionFile()!;
	harness.parentManager.close();
	const parentManager = SessionManager.open(path);
	const parent = new FakeChildSession(parentManager, harness.parent.getActiveToolNames()) as unknown as AgentSession;
	const runtimes: FakeChildRuntime[] = [];
	const factoryInputs: ChildRuntimeFactoryInput[] = [];
	const manager = new SubagentManager({
		parentSessionManager: parentManager,
		agentDir: join(harness.root, "agent"),
		getWorkspaceRoots: () => parentManager.getWorkspaceRoots(),
		scheduler: new SubagentScheduler(4, 4),
		createChildRuntime: async (input) => {
			factoryInputs.push(input);
			const runtime = new FakeChildRuntime(
				input.sessionManager,
				effectiveAgentToolNames(input.config),
				input.permissionSettingsCeiling,
			);
			runtimes.push(runtime);
			return runtime as unknown as AgentSessionRuntime;
		},
	});
	manager.attachActor(parent);
	cleanups.unshift(() => parentManager.close());
	return { ...harness, parentManager, parent, manager, runtimes, factoryInputs };
}

describe("SubagentManager", () => {
	it("keeps human-started turns local, including mailbox recovery", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, { name: "Worker", task: "Delegated work" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, child.agentId, child.taskId, "Delegated result");
		const human = await harness.manager.submitMessage(
			{ kind: "user" },
			{
				agentId: child.agentId,
				requestId: "direct-user",
				input: { text: "Hi privately" },
			},
		);
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		expect(() => harness.manager.requestParentWake(child.agentId)).toThrow("This task has no parent handoff");
		await finishTask(harness, child.agentId, human.taskId, "Hello user");
		const recovered = await reopenHarness(harness);
		const events = recovered.parentManager
			.getJournalMetadata()
			.filter((entry) => entry.type === "agent_mailbox_event");
		expect(
			events.some(
				(entry) =>
					entry.type === "agent_mailbox_event" &&
					entry.event.taskId === child.taskId &&
					entry.event.type === "terminal",
			),
		).toBe(true);
		expect(events.some((entry) => entry.type === "agent_mailbox_event" && entry.event.taskId === human.taskId)).toBe(
			false,
		);
	});
	it("exports complete task output and defaults to conversation history without starting a runtime", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, { name: "Reporter", task: "Write report" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const report = "Report line\n".repeat(6000);
		await finishTask(harness, child.agentId, child.taskId, report);
		const before = harness.manager.listTasks(child.agentId);
		const inspected = await harness.manager.inspect(ROOT_ID, { agentId: child.agentId });
		expect(inspected.kind).toBe("conversation");
		if (inspected.kind !== "conversation") throw new Error("Expected conversation");
		const answer = inspected.records.find((record) => record.role === "assistant")!;
		expect(answer.truncated).toBe(true);
		expect(readFileSync(answer.fullOutputPath!, "utf8")).toBe(report);
		const exported = await harness.manager.inspect(ROOT_ID, {
			agentId: child.agentId,
			taskId: child.taskId,
			output: "file",
		});
		if (exported.kind !== "conversation") throw new Error("Expected conversation export");
		expect(readFileSync(exported.fullOutputPath!, "utf8")).toContain(report);
		expect(exported.fullOutputPath!.startsWith(harness.parentManager.getToolOutputDir()!)).toBe(true);
		await expect(harness.manager.inspect("unauthorized", { agentId: child.agentId })).rejects.toThrow();
		expect(harness.manager.listTasks(child.agentId)).toEqual(before);
		expect(harness.runtimes).toHaveLength(1);
	});

	it("keeps a queued human task local while reporting the delegated task it follows", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, { name: "Worker", task: "Delegated work" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const human = await harness.manager.submitMessage(
			{ kind: "user" },
			{
				agentId: child.agentId,
				requestId: "queued-human",
				delivery: "queue",
				input: { text: "Separate question" },
			},
		);
		expect(human.taskId).not.toBe(child.taskId);
		await finishTask(harness, child.agentId, child.taskId);
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		await finishTask(harness, child.agentId, human.taskId);
		const events = harness.parentManager.getJournalMetadata().filter((entry) => entry.type === "agent_mailbox_event");
		expect(events.some((entry) => entry.type === "agent_mailbox_event" && entry.event.taskId === human.taskId)).toBe(
			false,
		);
		expect(
			events.some(
				(entry) =>
					entry.type === "agent_mailbox_event" &&
					entry.event.taskId === child.taskId &&
					entry.event.type === "terminal",
			),
		).toBe(true);
	});

	it("resolves pending child images only for an authorized ancestor without starting cold runtimes", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "Image worker",
			task: "Generate image",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const runtime = harness.runtimes[0]!;
		const agentDir = join(harness.root, "agent");
		const artifacts = new SessionDeliveredArtifacts(agentDir, runtime.session.sessionManager);
		runtime.session.deliveredArtifacts = artifacts;
		const image = {
			fileId: "0123456789abcdef",
			name: "generated.png",
			byteLength: 3,
			deliveredAt: new Date().toISOString(),
			mediaType: "image/png" as const,
		};
		writeSessionDeliveredFile(agentDir, child.agentId, image.fileId, image.name, new Uint8Array([1, 2, 3]));
		artifacts.stageGeneratedImage("generation", image);
		expect(harness.manager.resolveDeliveredArtifact(ROOT_ID, child.agentId, image.fileId)?.artifact.fileId).toBe(
			image.fileId,
		);
		expect(harness.manager.resolveDeliveredArtifact(ROOT_ID, child.agentId, "ffffffffffffffff")).toBeUndefined();
		expect(() => harness.manager.resolveDeliveredArtifact("unrelated-root", child.agentId, image.fileId)).toThrow();
		expect(() => harness.manager.resolveDeliveredArtifact(ROOT_ID, "unknown-child", image.fileId)).toThrow();
		await finishTask(harness, child.agentId, child.taskId);
		expect(harness.manager.resolveDeliveredArtifact(ROOT_ID, child.agentId, image.fileId)).toBeUndefined();
		expect(harness.runtimes).toHaveLength(1);
	});

	it("waits for a settled child's disposal without interrupting its closing runtime", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "Settled worker",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const runtime = harness.runtimes[0]!;
		const disposal = deferred();
		runtime.disposeGate = disposal.promise;
		runtime.session.settle("done");
		await vi.waitFor(() => expect(runtime.disposeStarted).toBe(true));
		const interrupt = vi.spyOn(runtime, "interrupt").mockRejectedValue(new Error("Runtime is disposing"));
		try {
			const unloaded = harness.manager.unload("parent_unloaded");
			disposal.resolve();
			await expect(unloaded).resolves.toBeUndefined();
			expect(interrupt).not.toHaveBeenCalled();
			expect(runtime.disposed).toBe(true);
			expect(
				new AgentStore(harness.parentManager, join(harness.root, "agent")).listTasks(child.agentId)[0]?.status,
			).toBe("done");
		} finally {
			interrupt.mockRestore();
			disposal.resolve();
		}
	});

	it("recovers and unloads cold agents without rescanning the tree for each journal", async () => {
		const harness = setup();
		for (let index = 0; index < 4; index++) {
			const child = await harness.manager.spawn(ROOT_ID, {
				name: `Cold worker ${index}`,
				task: "Inspect",
				agentType: "worker",
			});
			await vi.waitFor(() => expect(harness.runtimes).toHaveLength(index + 1));
			await finishTask(harness, child.agentId, child.taskId);
		}
		await harness.manager.unload("parent_unloaded");
		const scans = vi.spyOn(AgentStore.prototype, "listTree");
		const recovered = new SubagentManager({
			parentSessionManager: harness.parentManager,
			agentDir: join(harness.root, "agent"),
			getWorkspaceRoots: () => harness.parentManager.getWorkspaceRoots(),
			createChildRuntime: async () => {
				throw new Error("Cold completed agents must not start a model");
			},
		});
		try {
			recovered.attachActor(harness.parent);
			// Construction, permission inheritance, and mailbox recovery scan the tree.
			expect(scans).toHaveBeenCalled();
			scans.mockClear();
			await recovered.unload("parent_unloaded");
			expect(scans).toHaveBeenCalled();
		} finally {
			scans.mockRestore();
			await recovered.unload("parent_unloaded");
		}
	});

	it.each(["New assignment", "Repeat assignment"])(
		"creates fresh follow-ups after cold restarts: %s",
		async (text) => {
			let harness = setup();
			const child = await harness.manager.spawn(ROOT_ID, {
				name: "Persistent worker",
				task: "Initial",
				agentType: "worker",
			});
			await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
			await finishTask(harness, child.agentId, child.taskId);
			harness = await reopenHarness(harness);
			const first = await harness.manager.followUpTask(ROOT_ID, {
				agentId: child.agentId,
				task: "Repeat assignment",
			});
			await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
			await finishTask(harness, child.agentId, first.taskId);
			harness = await reopenHarness(harness);
			try {
				const next = await harness.manager.followUpTask(ROOT_ID, { agentId: child.agentId, task: text });
				expect(next.taskId).not.toBe(first.taskId);
				await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
				expect(harness.runtimes[0]!.prompts).toEqual([text]);
				expect(harness.manager.listTasks(child.agentId)).toHaveLength(3);
				await finishTask(harness, child.agentId, next.taskId);
			} finally {
				await harness.manager.unload("parent_unloaded");
			}
		},
	);

	it.each(["sendMessage", "followUpTask"] as const)(
		"deduplicates %s replay across restart and rejects changed input",
		async (method) => {
			let harness = setup();
			const child = await harness.manager.spawn(ROOT_ID, {
				name: "Replay worker",
				task: "Initial",
				agentType: "worker",
			});
			await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
			const input = {
				agentId: child.agentId,
				message: "Replay instructions",
				task: "Replay instructions",
				requestId: "stable-tool-operation",
			};
			const first = await harness.manager[method](ROOT_ID, input);
			await finishTask(harness, child.agentId, child.taskId);
			if (method === "followUpTask") {
				await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
				await finishTask(harness, child.agentId, first.taskId);
			}
			harness = await reopenHarness(harness);
			try {
				const replayed = await harness.manager[method](ROOT_ID, input);
				expect(replayed.taskId).toBe(first.taskId);
				expect(harness.runtimes).toHaveLength(0);
				expect(harness.manager.listTasks(child.agentId)).toHaveLength(method === "followUpTask" ? 2 : 1);
				await expect(
					harness.manager[method](ROOT_ID, { ...input, task: "Changed", message: "Changed" }),
				).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
			} finally {
				await harness.manager.unload("parent_unloaded");
			}
		},
	);

	it("admits human steering idempotently and notifies its parent exactly once", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "Image layout",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const submission = {
			agentId: child.agentId,
			requestId: "human-steer-1",
			input: { text: "Check dimensions first" },
		};
		const first = await harness.manager.submitMessage({ kind: "user" }, submission);
		const second = await harness.manager.submitMessage({ kind: "user" }, submission);
		expect(second).toEqual(first);
		expect(first).toMatchObject({
			taskId: child.taskId,
			delivery: "steer",
			state: "accepted",
			instructionRevision: 2,
		});
		expect(harness.runtimes[0].prompts.filter((text) => text === "Check dimensions first")).toHaveLength(1);
		const events = harness.parentManager
			.getDurableJournalSnapshot()
			.filter((entry) => entry.type === "agent_mailbox_event" && entry.event.type === "intervention");
		expect(events).toHaveLength(1);
		await expect(
			harness.manager.submitMessage({ kind: "user" }, { ...submission, input: { text: "Different" } }),
		).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
		await finishTask(harness, child.agentId, child.taskId);
	});

	it("retains a report before a human stop acknowledgment and inspects it without resuming work", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "Inventory worker",
			task: "Inspect the project",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const runtime = harness.runtimes[0]!;
		await vi.waitFor(() => expect(harness.manager.listTasks(child.agentId)[0]?.status).toBe("running"));
		const report = "Inventory report: dependencies and build artifacts account for most disk usage.";
		runtime.session.sessionManager.appendMessage({
			...assistantMsg(report),
			content: [
				{ type: "thinking", thinking: "Private reasoning must not appear in activity." },
				{ type: "text", text: report },
			],
		});
		await harness.manager.submitMessage(
			{ kind: "user" },
			{ agentId: child.agentId, requestId: "stop-via-message", input: { text: "不用看了" } },
		);
		const acknowledgment = "明白，就到这里，不再继续查看或执行命令。";
		await finishTask(harness, child.agentId, child.taskId, acknowledgment);
		const terminal = harness.parentManager
			.getDurableJournalSnapshot()
			.find((entry) => entry.type === "agent_mailbox_event" && entry.event.type === "terminal");
		expect(terminal).toMatchObject({ event: { finalMessage: acknowledgment, status: "done" } });

		await harness.manager.control(
			{ kind: "user" },
			{ agentId: child.agentId, action: "stop", scope: "self", requestId: "persist-human-pause" },
		);
		const journalBefore = await harness.manager.readJournal(ROOT_ID, child.agentId);
		const latest = await harness.manager.inspect(ROOT_ID, {
			agentId: child.agentId,
			taskId: child.taskId,
			view: "activity",
			limit: 1,
		});
		if (latest.kind !== "trace") throw new Error("Expected task activity");
		expect(latest.events).toMatchObject([{ kind: "final", text: acknowledgment }]);
		expect(latest.nextBeforeEventId).toBeDefined();
		const earlier = await harness.manager.inspect(ROOT_ID, {
			agentId: child.agentId,
			taskId: child.taskId,
			beforeEventId: latest.nextBeforeEventId,
			limit: 1,
		});
		if (earlier.kind !== "trace") throw new Error("Expected earlier task activity");
		expect(earlier.events).toMatchObject([{ kind: "llm", text: report }]);
		expect(JSON.stringify(earlier)).not.toContain("Private reasoning");
		expect(await harness.manager.readJournal(ROOT_ID, child.agentId)).toEqual(journalBefore);
		expect(harness.manager.getRunControl(child.agentId)?.state).toBe("user_paused");
		expect(harness.manager.isRunAllowed(child.agentId)).toBe(false);
		expect(harness.runtimes).toHaveLength(1);
		expect(runtime.prompts).toEqual(["Inspect the project", "不用看了"]);
		expect(harness.manager.listTasks(child.agentId)).toHaveLength(1);
	});

	it("persists a user stop, denies agent restart, and accepts a human task in the same child", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "Research task",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await harness.manager.control(
			{ kind: "user" },
			{ agentId: child.agentId, action: "stop", scope: "subtree", requestId: "stop-1" },
		);
		expect(harness.manager.isRunAllowed(child.agentId)).toBe(false);
		await expect(
			harness.manager.followUpTask(ROOT_ID, { agentId: child.agentId, task: "Restart" }),
		).rejects.toMatchObject({ code: "USER_PAUSED" });
		const receipt = await harness.manager.submitMessage(
			{ kind: "user" },
			{ agentId: child.agentId, requestId: "resume-input", input: { text: "Continue with dimensions" } },
		);
		expect(receipt.agentId).toBe(child.agentId);
		expect(receipt.taskId).not.toBe(child.taskId);
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		await finishTask(harness, child.agentId, receipt.taskId);
	});

	it("does not let a human child message bypass a paused root", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "Research task",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await harness.manager.control(
			{ kind: "user" },
			{ agentId: ROOT_ID, action: "stop", scope: "subtree", requestId: "root-stop" },
		);
		await expect(
			harness.manager.submitMessage(
				{ kind: "user" },
				{ agentId: child.agentId, requestId: "child-send", input: { text: "Resume" } },
			),
		).rejects.toMatchObject({ code: "USER_PAUSED" });
		expect(harness.runtimes).toHaveLength(1);
	});

	it("resumes only the target conversation and never bypasses a paused root", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "Research task",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await harness.manager.control(
			{ kind: "user" },
			{ agentId: child.agentId, action: "stop", scope: "subtree", requestId: "stop-child" },
		);
		await expect(
			harness.manager.control(
				{ kind: "user" },
				{ agentId: child.agentId, action: "resume", scope: "subtree", requestId: "resume-subtree" },
			),
		).rejects.toMatchObject({ code: "INVALID_INPUT" });
		await harness.manager.control(
			{ kind: "user" },
			{ agentId: child.agentId, action: "resume", scope: "self", requestId: "resume-self" },
		);
		expect(harness.manager.getRunControl(child.agentId)?.state).toBe("enabled");
		await harness.manager.control(
			{ kind: "user" },
			{ agentId: ROOT_ID, action: "stop", scope: "subtree", requestId: "root-stop" },
		);
		await expect(
			harness.manager.control(
				{ kind: "user" },
				{ agentId: child.agentId, action: "resume", scope: "self", requestId: "resume-under-root" },
			),
		).rejects.toMatchObject({ code: "USER_PAUSED" });
	});

	it("keeps a paused agent paused when send validation fails", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "paused validation",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await harness.manager.control(
			{ kind: "user" },
			{ agentId: child.agentId, action: "stop", scope: "self", requestId: "pause-before-failed-send" },
		);
		expect(harness.manager.getRunControl(child.agentId)?.state).toBe("user_paused");
		await harness.manager.setArchived(ROOT_ID, child.agentId, true);
		await expect(
			harness.manager.submitMessage(
				{ kind: "user" },
				{ agentId: child.agentId, requestId: "failed-archived-send", input: { text: "Continue" } },
			),
		).rejects.toMatchObject({ code: "INVALID_STATE" });
		expect(harness.manager.getRunControl(child.agentId)?.state).toBe("user_paused");
	});

	it("retries control subtree cleanup for the same request id", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "retry stop",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const runtime = harness.runtimes[0]!;
		let attempts = 0;
		runtime.interrupt = async () => {
			attempts += 1;
			if (attempts === 1) throw new Error("interrupt failed");
			runtime.session.settle("interrupted", "aborted");
			return {} as never;
		};
		const stop = {
			agentId: ROOT_ID,
			action: "stop" as const,
			scope: "subtree" as const,
			requestId: "retry-subtree-stop",
		};
		await expect(harness.manager.control({ kind: "user" }, stop)).rejects.toThrow("interrupt failed");
		await expect(harness.manager.control({ kind: "user" }, stop)).resolves.toMatchObject({
			agentId: ROOT_ID,
			state: "user_paused",
		});
		expect(harness.manager.getRunControl(child.agentId)?.state).toBe("user_paused");
		await vi.waitFor(() =>
			expect(harness.manager.listTasks(child.agentId).find((task) => task.taskId === child.taskId)?.status).toBe(
				"stopped",
			),
		);
	});

	it("does not replay an old stop over a newer human resume", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, { name: "stop retry", task: "Inspect", agentType: "worker" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const stop = { agentId: child.agentId, action: "stop" as const, scope: "self" as const, requestId: "old-stop" };
		await harness.manager.control({ kind: "user" }, stop);
		await harness.manager.control({ kind: "user" }, { ...stop, action: "resume", requestId: "new-resume" });
		const message = await harness.manager.submitMessage(
			{ kind: "user" },
			{ agentId: child.agentId, requestId: "new-work", input: { text: "Continue" } },
		);
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		await harness.manager.control({ kind: "user" }, stop);
		expect(harness.manager.getRunControl(child.agentId)?.state).toBe("enabled");
		expect(harness.manager.listTasks(child.agentId).find((task) => task.taskId === message.taskId)?.status).toBe(
			"running",
		);
	});

	it.each(["retry", "reattach"] as const)(
		"recovers a failed terminal-child control notification through %s",
		async (recovery) => {
			const harness = setup();
			const child = await harness.manager.spawn(ROOT_ID, {
				name: "control notification recovery",
				task: "Finish before the human stop",
				agentType: "worker",
			});
			await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
			await finishTask(harness, child.agentId, child.taskId);
			const runtimeCount = harness.runtimes.length;
			const stop = {
				agentId: child.agentId,
				action: "stop" as const,
				scope: "self" as const,
				requestId: "recover-control-notification",
			};
			const eventId = `agent:${child.agentId}:${stop.requestId}:control:${ROOT_ID}`;
			const originalAppend = harness.parentManager.appendAgentControl.bind(harness.parentManager);
			const append = vi.spyOn(harness.parentManager, "appendAgentControl").mockImplementationOnce((payload) => {
				if (payload.type === "agent_mailbox_event" && payload.event.eventId === eventId)
					throw new Error("transient root mailbox write failure");
				return originalAppend(payload);
			});
			let restored: SubagentManager | undefined;
			try {
				await harness.manager.control({ kind: "user" }, stop);
				const copies = () =>
					harness.parentManager
						.getDurableJournalSnapshot()
						.filter((entry) => entry.type === "agent_mailbox_event" && entry.event.eventId === eventId);
				expect(copies()).toHaveLength(0);
				append.mockRestore();
				if (recovery === "retry") {
					await harness.manager.control({ kind: "user" }, stop);
				} else {
					await harness.manager.unload("parent_unloaded");
					restored = new SubagentManager({
						parentSessionManager: harness.parentManager,
						agentDir: join(harness.root, "agent"),
						getWorkspaceRoots: () => harness.parentManager.getWorkspaceRoots(),
						createChildRuntime: async () => {
							throw new Error("History recovery must not start a model");
						},
					});
					const notifications: AgentManagerEvent[] = [];
					restored.subscribe((event) => notifications.push(event));
					restored.attachActor(harness.parent);
					expect(
						notifications.filter(
							(event) => event.type === "notification_ready" && event.event.eventId === eventId,
						),
					).toEqual([expect.objectContaining({ type: "notification_ready", wake: false })]);
				}
				expect(copies()).toHaveLength(1);
				expect(harness.runtimes).toHaveLength(runtimeCount);
				expect((restored ?? harness.manager).listTasks(child.agentId)).toHaveLength(1);
			} finally {
				append.mockRestore();
				await restored?.unload("parent_unloaded");
				await harness.manager.unload("parent_unloaded");
			}
		},
	);

	it("repairs an accepted input whose task append failed on retry", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "repair input",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await harness.manager.control(
			{ kind: "user" },
			{
				agentId: child.agentId,
				action: "stop",
				scope: "self",
				requestId: "pause-before-write-failure",
			},
		);
		const internals = harness.manager as unknown as {
			appendControl: (agentId: string, payload: { type: string; taskId?: string }, record?: unknown) => void;
		};
		const original = internals.appendControl.bind(harness.manager);
		let failed = false;
		internals.appendControl = (agentId, payload, record) => {
			if (!failed && payload.type === "agent_task") {
				failed = true;
				throw new Error("task append failed");
			}
			return original(agentId, payload, record);
		};
		const request = {
			agentId: child.agentId,
			requestId: "repair-task-append",
			delivery: "queue" as const,
			input: { text: "Continue after repair" },
		};
		await expect(harness.manager.submitMessage({ kind: "user" }, request)).rejects.toThrow("task append failed");
		expect(harness.manager.getRunControl(child.agentId)?.state).toBe("user_paused");
		internals.appendControl = original;
		const receipt = await harness.manager.submitMessage({ kind: "user" }, request);
		expect(harness.manager.listTasks(child.agentId).some((task) => task.taskId === receipt.taskId)).toBe(true);
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		expect(harness.manager.getRunControl(child.agentId)?.state).toBe("enabled");
	});

	it("accepts provider-qualified model ids that contain slashes", async () => {
		const base = getModel("anthropic", "claude-sonnet-4-5")!;
		const childModel = { ...base, provider: "fixture", id: "family/model" } as unknown as Model<any>;
		const harness = setup({ childModel });
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "slash model worker",
			task: "Check model routing",
			agentType: "worker",
			model: "fixture/family/model",
		});
		await vi.waitFor(() => expect(harness.factoryInputs).toHaveLength(1));
		expect(harness.factoryInputs[0]!.config.model).toEqual({ provider: "fixture", modelId: "family/model" });
		await finishTask(harness, created.agentId, created.taskId);
	});

	it("forces Plan-spawned workers into the write-denied capability set", async () => {
		const harness = setup();
		harness.parentManager.setCollaborationMode("plan");
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "plan worker",
			task: "Inspect without writes",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.factoryInputs).toHaveLength(1));
		expect(harness.factoryInputs[0]!.config.writePolicy).toBe("deny");
		expect(harness.factoryInputs[0]!.config.tools).toEqual(expect.arrayContaining(["read", "grep", "bash"]));
		await finishTask(harness, created.agentId, created.taskId);
	});

	it("blocks Plan entry and follow-up while a writable agent could escape it", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "writable worker",
			task: "Implement",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		expect(() => harness.manager.assertCanEnterPlan(ROOT_ID)).toThrow(/Stop writable agent/);
		await finishTask(harness, created.agentId, created.taskId);
		expect(() => harness.manager.assertCanEnterPlan(ROOT_ID)).not.toThrow();
		harness.parentManager.setCollaborationMode("plan");
		await expect(
			harness.manager.followUpTask(ROOT_ID, { agentId: created.agentId, task: "Write from Plan" }),
		).rejects.toMatchObject({ code: "INVALID_STATE" });
	});

	it("builds a multi-agent summary with one tree scan", async () => {
		const harness = setup();
		for (const name of ["one", "two", "three"]) {
			await harness.manager.spawn(ROOT_ID, { name, task: `Inspect ${name}`, agentType: "worker" });
		}
		const listTree = vi.spyOn(AgentStore.prototype, "listTree");
		listTree.mockClear();
		expect(harness.manager.listSummaries(ROOT_ID)).toHaveLength(3);
		expect(listTree).toHaveBeenCalledTimes(1);
	});

	it("falls back to the highest child thinking level not above the parent", async () => {
		const childModel = getModel("openai", "gpt-4.1")!;
		const harness = setup({ childModel });
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "non reasoning worker",
			task: "Check compatibility",
			agentType: "worker",
			model: `${childModel.provider}/${childModel.id}`,
		});
		await vi.waitFor(() => expect(harness.factoryInputs).toHaveLength(1));
		expect(harness.factoryInputs[0]!.config.thinkingLevel).toBe("off");
		await finishTask(harness, created.agentId, created.taskId);
	});

	it("rejects a child model when every supported thinking level exceeds the parent", async () => {
		const base = getModel("anthropic", "claude-sonnet-4-5")!;
		const childModel = {
			...base,
			provider: "fixture",
			id: "high-only",
			thinkingLevelMap: { off: null, minimal: null, low: null, medium: null },
		} as unknown as Model<any>;
		const harness = setup({ childModel, parentThinkingLevel: "off" });

		await expect(
			harness.manager.spawn(ROOT_ID, {
				name: "incompatible thinker",
				task: "Check compatibility",
				agentType: "worker",
				model: `${childModel.provider}/${childModel.id}`,
			}),
		).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE" });
		expect(harness.factoryInputs).toEqual([]);
	});

	it("keeps one agent id while every follow-up receives a new task id", async () => {
		const harness = setup();
		const first = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "first",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, first.agentId, first.taskId, "first result");
		const second = await harness.manager.followUpTask(ROOT_ID, { agentId: first.agentId, task: "second" });
		expect(second.agentId).toBe(first.agentId);
		expect(second.taskId).not.toBe(first.taskId);
		expect(harness.manager.listTasks(first.agentId).map((task) => task.taskId)).toEqual([
			first.taskId,
			second.taskId,
		]);
	});

	it("aggregates usage across every task, not only the latest task", async () => {
		const harness = setup();
		const first = await harness.manager.spawn(ROOT_ID, {
			name: "usage worker",
			task: "first",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, first.agentId, first.taskId);
		const second = await harness.manager.followUpTask(ROOT_ID, { agentId: first.agentId, task: "second" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		await finishTask(harness, first.agentId, second.taskId);
		await expect(harness.manager.inspect(ROOT_ID, {})).resolves.toMatchObject({
			kind: "list",
			usage: { input: 6, output: 10, cacheRead: 2, cacheWrite: 4, cost: 0.5 },
		});
	});

	it("queues follow-up tasks FIFO without merging them into the running task", async () => {
		const harness = setup();
		const first = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "first",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const second = await harness.manager.followUpTask(ROOT_ID, { agentId: first.agentId, task: "second" });
		const third = await harness.manager.followUpTask(ROOT_ID, { agentId: first.agentId, task: "third" });
		expect([second.status, third.status]).toEqual(["queued", "queued"]);
		await finishTask(harness, first.agentId, first.taskId, "one");
		await vi.waitFor(() =>
			expect(harness.manager.listTasks(first.agentId).find((task) => task.taskId === second.taskId)?.status).toBe(
				"running",
			),
		);
		expect(harness.runtimes.at(-1)!.prompts).toEqual(["second"]);
	});

	it("runs cold-to-hot-to-cold and resumes the same agent with a new task", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "researcher",
			task: "Inspect the implementation",
			agentType: "explorer",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		expect(harness.factoryInputs[0]!.permissionSettingsCeiling()).toEqual(PERMISSION_PRESETS.full);
		harness.runtimes[0]!.session.settle("verified handoff");
		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("done"));
		expect(harness.runtimes[0]!.disposed).toBe(true);

		const follow = await harness.manager.followUpTask(ROOT_ID, {
			agentId: created.agentId,
			task: "Check the edge case",
		});
		expect(follow.status).toMatch(/queued|running/);
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		expect(harness.runtimes[1]!.prompts).toEqual(["Check the edge case"]);
		harness.runtimes[1]!.session.settle("edge case checked");
		await vi.waitFor(() =>
			expect(harness.manager.listSummaries(ROOT_ID)[0]?.latestTask?.finalMessage).toBe("edge case checked"),
		);
		expect(harness.manager.listSummaries(ROOT_ID)[0]?.agentId).toBe(created.agentId);
	});

	it("never borrows a prior task final when a follow-up is interrupted", async () => {
		const harness = setup();
		const first = await harness.manager.spawn(ROOT_ID, {
			name: "scoped final",
			task: "finish once",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, first.agentId, first.taskId, "first final");
		const second = await harness.manager.followUpTask(ROOT_ID, {
			agentId: first.agentId,
			task: "stop before completion",
		});
		await vi.waitFor(() =>
			expect(harness.manager.listTasks(first.agentId).find((task) => task.taskId === second.taskId)?.status).toBe(
				"running",
			),
		);

		await expect(harness.manager.interrupt(ROOT_ID, first.agentId)).resolves.toMatchObject({ status: "stopped" });

		const tasks = harness.manager.listTasks(first.agentId);
		expect(tasks.find((task) => task.taskId === first.taskId)?.finalMessage).toBe("first final");
		expect(tasks.find((task) => task.taskId === second.taskId)?.finalMessage).toBeUndefined();
	});

	it("keeps aborted assistant text as activity instead of a final reply", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "aborted output",
			task: "start a response",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		harness.runtimes[0]!.session.settle("partial only", "aborted");
		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("stopped"));
		expect(harness.manager.listTasks(created.agentId)[0]?.finalMessage).toBeUndefined();
	});

	it("does not promote a tool-calling assistant message to final", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "tool handoff",
			task: "call a tool",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const runtime = harness.runtimes[0]!;
		const message = {
			...assistantMsg("I will inspect this."),
			stopReason: "toolUse" as const,
			content: [
				{ type: "text" as const, text: "I will inspect this." },
				{ type: "toolCall" as const, id: "call-1", name: "read", arguments: { path: "README.md" } },
			],
		};
		runtime.session.messages.push(message);
		runtime.session.sessionManager.appendMessage(message);
		runtime.session.emit({ type: "agent_settled" });
		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("done"));
		expect(harness.manager.listTasks(created.agentId)[0]?.finalMessage).toBeUndefined();
	});

	it("returns spawn receipts immediately without awaiting terminal results", async () => {
		const harness = setup();
		const pending = harness.manager.spawn(ROOT_ID, {
			name: "async",
			task: "Inspect now",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await expect(pending).resolves.toMatchObject({
			status: expect.stringMatching(/queued|running/),
			agentType: "worker",
		});
		harness.runtimes[0]!.session.settle("async handoff");
		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("done"));
	});

	it("relays visible child message activity with its agent and task identity", async () => {
		const harness = setup();
		const events: AgentManagerEvent[] = [];
		harness.manager.subscribe((event) => events.push(event));
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "streaming",
			task: "Report progress",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const message = assistantMsg("Reading the project");

		harness.runtimes[0]!.session.emit({ type: "message_start", message });

		expect(events).toContainEqual({
			type: "activity",
			agentId: created.agentId,
			taskId: created.taskId,
			event: { type: "message_start", message },
		});
		harness.runtimes[0]!.session.settle();
	});

	it("steers a running task without creating a new task", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "runner",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const before = harness.manager.listTasks(created.agentId);
		await expect(
			harness.manager.sendMessage(ROOT_ID, { agentId: created.agentId, message: "focus here" }),
		).resolves.toMatchObject({ agentId: created.agentId, taskId: created.taskId, delivery: "accepted" });
		expect(harness.runtimes[0]!.prompts).toContain("focus here");
		expect(harness.manager.listTasks(created.agentId)).toHaveLength(before.length);
		harness.runtimes[0]!.session.settle();
	});

	it("records a failed receipt when steering admission fails", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "reject steering",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		vi.spyOn(harness.runtimes[0]!, "submitPrompt").mockRejectedValueOnce(new Error("runtime is disposing"));
		await expect(
			harness.manager.sendMessage(ROOT_ID, { agentId: created.agentId, message: "too late" }),
		).rejects.toThrow("runtime is disposing");
		const messages = harness.runtimes[0]!.session.sessionManager.getDurableJournalSnapshot().filter(
			(entry) => entry.type === "agent_input" && entry.delivery === "steer",
		);
		expect(messages.map((entry) => (entry.type === "agent_input" ? entry.state : undefined))).toEqual([
			"accepted",
			"failed",
		]);
		expect(new Set(messages.map((entry) => (entry.type === "agent_input" ? entry.messageId : undefined))).size).toBe(
			1,
		);
		harness.runtimes[0]!.session.settle();
	});

	it("rejects send_message for cold agents", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "cold",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, created.agentId, created.taskId);
		await expect(
			harness.manager.sendMessage(ROOT_ID, { agentId: created.agentId, message: "wake up" }),
		).rejects.toMatchObject({ code: "INVALID_STATE" });
	});

	it("inherits the parent preset and intersects a requested Full child independently", async () => {
		const harness = setup({ parentPermissionPreset: "auto" });
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "narrow",
			task: "work",
			agentType: "worker",
			permissionPreset: "full",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		expect(child.status).toMatch(/queued|running/);
		expect(harness.runtimes[0]!.session.sessionManager.getPermissionPreset()).toBe("full");
		expect(harness.runtimes[0]!.session.permissionView.effectiveSettings).toEqual({
			sandboxPolicy: "workspace-write",
			approvalPolicy: "auto-review",
		});
		harness.runtimes[0]!.session.settle();
	});

	it("narrows a running Full child through Auto and Ask without rewriting the saved preset", async () => {
		const harness = setup({ parentPermissionPreset: "full" });
		const _created = await harness.manager.spawn(ROOT_ID, {
			name: "permissions",
			task: "Inspect permissions",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const childId = harness.factoryInputs[0]!.config.agentId;
		expect(harness.runtimes[0]!.session.sessionManager.getPermissionPreset()).toBe("full");
		expect(harness.runtimes[0]!.session.permissionView.effectiveSettings).toEqual(PERMISSION_PRESETS.full);

		harness.parentManager.setPermissionPreset("auto");
		const parentAutoCeiling = intersectPermissionSettings(PERMISSION_PRESETS.full, PERMISSION_PRESETS.auto);
		expect(harness.factoryInputs[0]!.permissionSettingsCeiling()).toEqual(parentAutoCeiling);
		expect(harness.runtimes[0]!.session.sessionManager.getPermissionPreset()).toBe("full");
		expect(harness.runtimes[0]!.session.permissionView.effectiveSettings).toEqual({
			sandboxPolicy: "workspace-write",
			approvalPolicy: "auto-review",
		});
		expect(harness.manager.listSummaries(ROOT_ID)[0]).toMatchObject({ agentId: childId, status: "running" });

		harness.parentManager.setPermissionPreset("full");
		expect(harness.factoryInputs[0]!.permissionSettingsCeiling()).toEqual(parentAutoCeiling);
		expect(harness.runtimes[0]!.session.sessionManager.getPermissionPreset()).toBe("full");
		harness.parentManager.setPermissionPreset("ask");
		expect(harness.factoryInputs[0]!.permissionSettingsCeiling()).toEqual(PERMISSION_PRESETS.ask);
		expect(harness.runtimes[0]!.session.permissionView.effectiveSettings).toEqual(PERMISSION_PRESETS.ask);
		harness.runtimes[0]!.session.settle("foreground complete");
		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("done"));
	});

	it.each(["user control", "model interrupt"] as const)(
		"stops a starting child through %s without prompting",
		async (path) => {
			const gate = deferred();
			const harness = setup({ factoryGate: gate.promise });
			const child = await harness.manager.spawn(ROOT_ID, {
				name: "starting stop",
				task: "Start later",
				agentType: "worker",
			});
			await vi.waitFor(() => expect(harness.factoryInputs).toHaveLength(1));
			const stopping =
				path === "user control"
					? harness.manager.control(
							{ kind: "user" },
							{ agentId: child.agentId, action: "stop", scope: "self", requestId: "stop-while-starting" },
						)
					: harness.manager.interrupt(ROOT_ID, child.agentId);
			await new Promise((resolve) => setTimeout(resolve, 0));
			gate.resolve();
			try {
				await stopping;
				expect
					.soft(harness.manager.getRunControl(child.agentId)?.state)
					.toBe(path === "user control" ? "user_paused" : "interrupted");
				expect
					.soft(
						new AgentStore(harness.parentManager, join(harness.root, "agent")).load(child.agentId).runControl
							?.state,
					)
					.toBe(path === "user control" ? "user_paused" : "interrupted");
				expect.soft(harness.runtimes.flatMap((runtime) => runtime.prompts)).toEqual([]);
				expect(harness.manager.listTasks(child.agentId).find((task) => task.taskId === child.taskId)?.status).toBe(
					"stopped",
				);
			} finally {
				await harness.manager.unload("parent_unloaded");
			}
		},
	);

	it("applies a parent downgrade before a starting child's first prompt", async () => {
		const gate = deferred();
		const harness = setup({ parentPermissionPreset: "full", factoryGate: gate.promise });
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "starting",
			task: "start later",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.factoryInputs).toHaveLength(1));
		harness.parentManager.setPermissionPreset("ask");
		expect(harness.factoryInputs[0]!.permissionSettingsCeiling()).toEqual(PERMISSION_PRESETS.ask);

		gate.resolve();
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		expect(harness.runtimes[0]!.session.sessionManager.getPermissionPreset()).toBe("full");
		expect(harness.runtimes[0]!.session.permissionView.effectiveSettings).toEqual(PERMISSION_PRESETS.ask);
		expect(harness.runtimes[0]!.prompts).toEqual(["start later"]);
		expect(harness.manager.listSummaries(ROOT_ID)[0]).toMatchObject({ agentId: child.agentId, status: "running" });
		harness.runtimes[0]!.session.settle();
	});

	it("keeps the queued child's saved preset when the parent ceiling narrows", async () => {
		const harness = setup({
			parentPermissionPreset: "full",
			scheduler: new SubagentScheduler(1, 1),
		});
		await harness.manager.spawn(ROOT_ID, { name: "blocker", task: "block", agentType: "worker" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const queued = await harness.manager.spawn(ROOT_ID, {
			name: "queued",
			task: "queued task",
			agentType: "worker",
		});
		expect(queued.status).toBe("queued");

		harness.parentManager.setPermissionPreset("ask");
		expect(await harness.manager.readJournal(ROOT_ID, queued.agentId)).toEqual(
			expect.not.arrayContaining([expect.objectContaining({ type: "session_permission_preset" })]),
		);

		harness.runtimes[0]!.session.settle();
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		expect(harness.runtimes[1]!.session.sessionManager.getPermissionPreset()).toBe("full");
		expect(harness.runtimes[1]!.session.permissionView.effectiveSettings).toEqual(PERMISSION_PRESETS.ask);
		harness.runtimes[1]!.session.settle();
	});

	it("does not rewrite descendant journals when a cold parent ceiling reapplies", async () => {
		const harness = setup({ parentPermissionPreset: "full" });
		const parent = await harness.manager.spawn(ROOT_ID, {
			name: "permission parent",
			task: "Coordinate",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const parentSession = harness.runtimes[0]!.session;
		const detach = harness.manager.attachActor(parentSession as unknown as AgentSession);
		const child = await harness.manager.spawn(parent.agentId, {
			name: "permission child",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		detach();
		parentSession.sessionManager.setPermissionPreset("ask");
		expect(harness.runtimes[1]!.session.sessionManager.getPermissionPreset()).toBe("full");
		await harness.manager.unload("parent_unloaded");
		const store = new AgentStore(harness.parentManager, join(harness.root, "agent"));
		const parentPath = store.load(parent.agentId).path;
		const childPath = store.load(child.agentId).path;
		const coldParentManager = SessionManager.open(parentPath);
		const coldParent = {
			sessionManager: coldParentManager,
			enqueueAgentMailboxEvent: parentSession.enqueueAgentMailboxEvent.bind(parentSession),
			hasAgentMailboxEvent: parentSession.hasAgentMailboxEvent.bind(parentSession),
			getPendingAgentMailboxEventIds: parentSession.getPendingAgentMailboxEventIds.bind(parentSession),
		} as unknown as AgentSession;

		const recoveredManager = new SubagentManager({
			parentSessionManager: harness.parentManager,
			agentDir: join(harness.root, "agent"),
			getWorkspaceRoots: () => harness.parentManager.getWorkspaceRoots(),
			createChildRuntime: async () => {
				throw new Error("recovery should not start children");
			},
		});
		recoveredManager.attachActor(coldParent);
		const recoveredChild = SessionManager.open(childPath);
		try {
			expect(recoveredChild.getPermissionPreset()).toBe("full");
		} finally {
			recoveredChild.close();
		}
		coldParentManager.setPermissionPreset("full");
		const stillSaved = SessionManager.open(childPath);
		try {
			expect(stillSaved.getPermissionPreset()).toBe("full");
		} finally {
			stillSaved.close();
			coldParentManager.close();
		}
	});

	it("keeps a cold grandchild under the intermediate parent ceiling", async () => {
		const harness = setup({ parentPermissionPreset: "full" });
		const parent = await harness.manager.spawn(ROOT_ID, {
			name: "ceiling parent",
			task: "Coordinate",
			agentType: "worker",
			permissionPreset: "ask",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const parentSession = harness.runtimes[0]!.session;
		await finishTask(harness, parent.agentId, parent.taskId);
		const detach = harness.manager.attachActor(parentSession as unknown as AgentSession);
		const child = await harness.manager.spawn(parent.agentId, {
			name: "ceiling child",
			task: "Inspect",
			agentType: "worker",
			permissionPreset: "full",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		await finishTask(harness, child.agentId, child.taskId);
		detach();
		await harness.manager.unload("parent_unloaded");

		const recoveredInputs: ChildRuntimeFactoryInput[] = [];
		const recovered = new SubagentManager({
			parentSessionManager: harness.parentManager,
			agentDir: join(harness.root, "agent"),
			getWorkspaceRoots: () => harness.parentManager.getWorkspaceRoots(),
			createChildRuntime: async (input) => {
				recoveredInputs.push(input);
				return new FakeChildRuntime(
					input.sessionManager,
					effectiveAgentToolNames(input.config),
					input.permissionSettingsCeiling,
				) as unknown as AgentSessionRuntime;
			},
		});
		recovered.attachActor(harness.parent);
		try {
			await recovered.followUpTask(ROOT_ID, { agentId: child.agentId, task: "Continue" });
			await vi.waitFor(() => expect(recoveredInputs).toHaveLength(1));
			expect(recoveredInputs[0]!.config.permissionPreset).toBe("full");
			expect(recoveredInputs[0]!.permissionSettingsCeiling?.()).toEqual(PERMISSION_PRESETS.ask);
		} finally {
			await recovered.unload("parent_unloaded");
		}
	});

	it("persists a historical parent narrowing across a cold restart", async () => {
		const harness = setup({ parentPermissionPreset: "full" });
		const parent = await harness.manager.spawn(ROOT_ID, {
			name: "historical parent",
			task: "Coordinate",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const parentSession = harness.runtimes[0]!.session;
		const detach = harness.manager.attachActor(parentSession as unknown as AgentSession);
		const child = await harness.manager.spawn(parent.agentId, {
			name: "historical child",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		await finishTask(harness, child.agentId, child.taskId);
		parentSession.sessionManager.setPermissionPreset("ask");
		parentSession.sessionManager.setPermissionPreset("full");
		detach();
		await harness.manager.unload("parent_unloaded");

		const recoveredInputs: ChildRuntimeFactoryInput[] = [];
		const recovered = new SubagentManager({
			parentSessionManager: harness.parentManager,
			agentDir: join(harness.root, "agent"),
			getWorkspaceRoots: () => harness.parentManager.getWorkspaceRoots(),
			createChildRuntime: async (input) => {
				recoveredInputs.push(input);
				return new FakeChildRuntime(
					input.sessionManager,
					effectiveAgentToolNames(input.config),
					input.permissionSettingsCeiling,
				) as unknown as AgentSessionRuntime;
			},
		});
		recovered.attachActor(harness.parent);
		try {
			await recovered.followUpTask(ROOT_ID, { agentId: child.agentId, task: "Continue" });
			await vi.waitFor(() => expect(recoveredInputs).toHaveLength(1));
			expect(recoveredInputs[0]!.permissionSettingsCeiling?.()).toEqual(PERMISSION_PRESETS.ask);
		} finally {
			await recovered.unload("parent_unloaded");
		}
	});

	it("maps provider errors to failed tasks", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "failure",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		harness.runtimes[0]!.session.settle("partial result", "error");
		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("failed"));
		expect(harness.manager.listSummaries(ROOT_ID)[0]?.latestTask).toMatchObject({
			status: "failed",
			error: "provider failed",
		});
		expect(harness.manager.listSummaries(ROOT_ID)[0]?.latestTask?.finalMessage).toBeUndefined();

		await harness.manager.followUpTask(ROOT_ID, { agentId: created.agentId, task: "Recover explicitly" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		expect(harness.manager.listSummaries(ROOT_ID)[0]).toMatchObject({ status: "running" });
		harness.runtimes[1]!.session.settle("recovered result");
		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("done"));
		expect(harness.manager.listSummaries(ROOT_ID)[0]?.latestTask).toMatchObject({
			finalMessage: "recovered result",
		});
	});

	it("fails visibly when a cold runtime cannot recreate the exact configured tool set", async () => {
		const harness = setup({ scheduler: new SubagentScheduler(4, 4), childRuntimeTools: [] });
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "missing-tool",
			task: "Use the delegated reader",
			agentType: "worker",
		});

		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("failed"));
		expect(harness.manager.listSummaries(ROOT_ID)[0]?.latestTask).toMatchObject({
			status: "failed",
			error: expect.stringContaining("Child runtime tool snapshot mismatch (missing: read"),
		});
		expect(harness.runtimes[0]?.disposed).toBe(true);
		expect(created.agentId).toBeTruthy();
	});

	it("persists a failed terminal state after disposal closes the hot session", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "dispose failure",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const runtime = harness.runtimes[0]!;
		runtime.dispose = async () => {
			runtime.session.sessionManager.close();
			throw new Error("dispose exploded");
		};
		runtime.session.settle("finished");
		await vi.waitFor(
			() =>
				expect(harness.manager.listTasks(child.agentId).find((task) => task.taskId === child.taskId)?.status).toBe(
					"failed",
				),
			{ timeout: 5_000 },
		);
		expect(harness.manager.listTasks(child.agentId).find((task) => task.taskId === child.taskId)?.error).toContain(
			"dispose exploded",
		);
	});

	it("does not finish interrupt until disposal and terminal persistence complete", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "interrupt",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const gate = deferred();
		harness.runtimes[0]!.disposeGate = gate.promise;
		let resolved = false;
		const interrupting = harness.manager.interrupt(ROOT_ID, created.agentId).then((value) => {
			resolved = true;
			return value;
		});
		await vi.waitFor(() => expect(harness.runtimes[0]!.disposeStarted).toBe(true));
		expect(resolved).toBe(false);
		gate.resolve();
		await expect(interrupting).resolves.toMatchObject({ status: "stopped" });
		expect(harness.runtimes[0]!.disposed).toBe(true);
	});

	it("stops queued follow-up tasks during interrupt", async () => {
		const harness = setup();
		const first = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "first",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const second = await harness.manager.followUpTask(ROOT_ID, { agentId: first.agentId, task: "second" });
		const third = await harness.manager.followUpTask(ROOT_ID, { agentId: first.agentId, task: "third" });
		const result = await harness.manager.interrupt(ROOT_ID, first.agentId);
		expect(result.cancelledTaskIds).toEqual([second.taskId, third.taskId]);
		expect(harness.manager.listTasks(first.agentId).every((task) => task.status === "stopped")).toBe(true);
		expect(harness.pendingMailbox).toEqual(
			new Set([
				`agent:${first.agentId}:${second.taskId}:terminal`,
				`agent:${first.agentId}:${third.taskId}:terminal`,
				`agent:${first.agentId}:${first.taskId}:terminal`,
			]),
		);
	});

	it("sorts summaries by the last task state change rather than the newest-created task", async () => {
		const harness = setup();
		const first = await harness.manager.spawn(ROOT_ID, {
			name: "ordering worker",
			task: "First",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const second = await harness.manager.followUpTask(ROOT_ID, { agentId: first.agentId, task: "Second" });
		await new Promise((resolve) => setTimeout(resolve, 5));
		harness.runtimes[0]!.session.sessionManager.appendAgentControl({
			type: "agent_task",
			agentId: first.agentId,
			taskId: second.taskId,
			text: "Second",
			taskSummary: "Second",
			status: "stopped",
			reason: "interrupted",
		});
		await new Promise((resolve) => setTimeout(resolve, 5));
		harness.runtimes[0]!.session.settle("first done");
		await vi.waitFor(() => expect(harness.manager.listTasks(first.agentId)[0]?.status).toBe("done"));
		const summary = harness.manager.listSummaries(ROOT_ID)[0]!;
		expect(summary.latestTask?.taskId).toBe(first.taskId);
		expect(summary.updatedAt).toBe(summary.tasks.find((task) => task.taskId === first.taskId)?.updatedAt);
	});

	it("keeps the done status and latest reply after a guided queue placeholder is stopped", async () => {
		const harness = setup();
		const child = await harness.manager.spawn(ROOT_ID, {
			name: "guided worker",
			task: "Inspect the fixture",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await harness.manager.submitMessage(
			{ kind: "user" },
			{
				agentId: child.agentId,
				requestId: "guide-regression-queue",
				delivery: "queue",
				input: { text: "Guide correction" },
			},
		);
		const [pending] = harness.manager.listQueuedMessages({ kind: "user" }, child.agentId);
		await harness.manager.sendQueuedMessage(
			{ kind: "user" },
			{
				agentId: child.agentId,
				requestId: "guide-regression-delivery",
				messageId: pending!.messageId,
				expectedRevision: pending!.revision,
				delivery: "steer",
			},
		);
		await vi.waitFor(() => expect(harness.manager.listTasks(child.agentId).at(-1)?.status).toBe("stopped"));
		// The interrupted task keeps running and completes after the placeholder was stopped.
		harness.runtimes[0]!.session.settle("original done");
		await vi.waitFor(() => expect(harness.manager.listTasks(child.agentId)[0]?.status).toBe("done"));
		const summary = harness.manager.listSummaries(ROOT_ID)[0]!;
		expect(summary.status).toBe("done");
		expect(summary.latestTask).toMatchObject({ taskId: child.taskId, status: "done", finalMessage: "original done" });
		expect(summary.tasks.map((task) => task.status)).toEqual(["done", "stopped"]);
	});

	it("publishes queued spawn, follow-up, and interrupt state immediately", async () => {
		const harness = setup({ scheduler: new SubagentScheduler(1, 1) });
		await harness.manager.spawn(ROOT_ID, { name: "blocker", task: "block", agentType: "worker" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const events: AgentManagerEvent[] = [];
		harness.manager.subscribe((event) => events.push(event));
		const queued = await harness.manager.spawn(ROOT_ID, { name: "queued", task: "queued", agentType: "worker" });
		expect(queued.status).toBe("queued");
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "updated",
				summary: expect.objectContaining({ agentId: queued.agentId, status: "queued" }),
			}),
		);
		const follow = await harness.manager.followUpTask(ROOT_ID, { agentId: queued.agentId, task: "queued follow-up" });
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "updated",
				summary: expect.objectContaining({
					agentId: queued.agentId,
					latestTask: expect.objectContaining({ taskId: follow.taskId, status: "queued" }),
				}),
			}),
		);
		await harness.manager.interrupt(ROOT_ID, queued.agentId);
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "updated",
				summary: expect.objectContaining({ agentId: queued.agentId, status: "stopped" }),
			}),
		);
	});

	it("keeps parent-unloaded children stopped when cleanup reports an error", async () => {
		const harness = setup();
		const _created = await harness.manager.spawn(ROOT_ID, {
			name: "unload",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const childPath = harness.runtimes[0]!.session.sessionManager.getSessionFile()!;
		const enqueueMailbox = vi.spyOn(harness.parent, "enqueueAgentMailboxEvent");
		vi.spyOn(harness.runtimes[0]!, "dispose").mockRejectedValueOnce(new Error("dispose failed during parent unload"));

		await expect(harness.manager.unload("parent_unloaded")).rejects.toThrow("dispose failed during parent unload");

		const state = SessionManager.openReadOnly(childPath)
			.getDurableJournalSnapshot()
			.filter((entry) => entry.type === "agent_task")
			.at(-1);
		expect(state).toMatchObject({
			status: "stopped",
			reason: "parent_unloaded",
		});
		expect(enqueueMailbox).not.toHaveBeenCalled();
	});

	it("stops queued follow-ups on unload without rescheduling them", async () => {
		const harness = setup();
		const first = await harness.manager.spawn(ROOT_ID, {
			name: "unload queue",
			task: "First task",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const childPath = harness.runtimes[0]!.session.sessionManager.getSessionFile()!;
		const second = await harness.manager.followUpTask(ROOT_ID, { agentId: first.agentId, task: "Second task" });

		await harness.manager.unload("parent_unloaded");
		await new Promise((resolve) => setTimeout(resolve, 0));

		const readOnly = SessionManager.openReadOnly(childPath);
		const tasks = readOnly
			.getDurableJournalSnapshot()
			.filter((entry) => entry.type === "agent_task")
			.reduce((latest, entry) => latest.set(entry.taskId, entry), new Map());
		expect([...tasks.values()]).toEqual([
			expect.objectContaining({ taskId: first.taskId, status: "stopped", reason: "parent_unloaded" }),
			expect.objectContaining({ taskId: second.taskId, status: "stopped", reason: "parent_unloaded" }),
		]);
		expect(harness.runtimes).toHaveLength(1);
	});

	it("keeps terminal state and emits notification_failed when mailbox persistence fails", async () => {
		const harness = setup();
		const events: AgentManagerEvent[] = [];
		harness.manager.subscribe((event) => events.push(event));
		vi.mocked(harness.parent.enqueueAgentMailboxEvent).mockImplementation(() => {
			throw new Error("mailbox disk full");
		});
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "mailbox",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const waiting = harness.manager.waitAgents(ROOT_ID, { agentIds: [created.agentId], timeoutMs: 1_000 });
		harness.runtimes[0]!.session.settle("completed result");

		await vi.waitFor(() => expect(events.some((event) => event.type === "notification_failed")).toBe(true));
		expect(harness.manager.listSummaries(ROOT_ID)[0]).toMatchObject({
			agentId: created.agentId,
			status: "done",
			latestTask: { finalMessage: "completed result" },
		});
		expect(events.some((event) => event.type === "notification_ready")).toBe(false);
		await expect(waiting).resolves.toMatchObject({
			timedOut: false,
			agents: [{ agentId: created.agentId, status: "done" }],
			mailboxEventIds: [],
		});
	});

	it("forwards approvals to the user without notifying the parent model", async () => {
		const approvals = vi.fn(async (_request: PermissionApprovalRequest) => ({ decision: "allow" as const }));
		const harness = setup({ onPermissionRequest: approvals });
		const events: AgentManagerEvent[] = [];
		harness.manager.subscribe((event) => events.push(event));
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "researcher",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const callback = harness.factoryInputs[0]!.onPermissionRequest!;
		await expect(
			callback({
				action: {
					actionId: "action-1",
					toolName: "bash",
					provenance: "builtin",
					risks: ["network"],
					paths: [],
					networkTargets: [],
				},
				args: { command: "curl example.test" },
				reason: "network requires confirmation",
				scopeComplete: true,
			}),
		).resolves.toEqual({ decision: "allow" });
		expect(approvals.mock.calls[0]?.[0].actor).toEqual({
			type: "agent",
			id: created.agentId,
			name: "researcher",
			taskId: created.taskId,
		});
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "approval_required",
				summary: expect.objectContaining({
					status: "running",
					currentTask: expect.objectContaining({ status: "running" }),
				}),
			}),
		);
		expect(events.some((event) => event.type === "notification_ready")).toBe(false);
		expect(harness.pendingMailbox.size).toBe(0);
		await finishTask(harness, created.agentId, created.taskId);
		expect(events.some((event) => event.type === "notification_ready")).toBe(true);
	});

	it("records an explicit failure reason when a child times out", async () => {
		vi.useFakeTimers();
		const harness = setup();
		const events: AgentManagerEvent[] = [];
		harness.manager.subscribe((event) => events.push(event));
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "timeout worker",
			task: "Never settle",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		harness.manager.requestParentWake(created.agentId);
		await vi.advanceTimersByTimeAsync(1_800_000);
		await vi.waitFor(() => expect(harness.manager.listSummaries(ROOT_ID)[0]?.status).toBe("failed"));
		expect(harness.manager.listTasks(created.agentId)[0]).toMatchObject({
			status: "failed",
			error: "Agent task timed out after 1800 seconds",
		});
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "notification_ready",
				wake: false,
				event: expect.objectContaining({ taskId: created.taskId, status: "failed" }),
			}),
		);
	});

	it("returns an async receipt and publishes ready only after mailbox persistence", async () => {
		const harness = setup();
		const order: string[] = [];
		vi.mocked(harness.parent.enqueueAgentMailboxEvent).mockImplementation((event) => {
			order.push(`persist:${event.eventId}`);
			return true;
		});
		harness.manager.subscribe((event) => {
			if (event.type === "notification_ready") order.push(`ready:${event.wake}:${event.event.eventId}`);
		});

		await expect(
			harness.manager.spawn(ROOT_ID, {
				name: "background",
				task: "Inspect in parallel",
				agentType: "worker",
			}),
		).resolves.toMatchObject({ status: expect.stringMatching(/queued|running/) });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		harness.runtimes[0]!.session.settle("background handoff");
		await vi.waitFor(() => expect(order).toHaveLength(2));
		expect(order[0]).toMatch(/^persist:/);
		expect(order[1]).toMatch(/^ready:false:/);
	});

	it("runs the original task before follow-ups queued while the agent is busy", async () => {
		const harness = setup({ scheduler: new SubagentScheduler(1, 1) });
		await harness.manager.spawn(ROOT_ID, { name: "blocker", task: "block", agentType: "worker" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const queued = await harness.manager.spawn(ROOT_ID, {
			name: "queued-child",
			task: "Original queued task",
			agentType: "worker",
		});
		expect(queued.status).toBe("queued");
		const follow = await harness.manager.followUpTask(ROOT_ID, {
			agentId: queued.agentId,
			task: "Then check the edge case",
		});
		expect(follow.status).toBe("queued");

		harness.runtimes[0]!.session.settle("blocker done");
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		expect(harness.runtimes[1]!.prompts).toEqual(["Original queued task"]);
		await finishTask(harness, queued.agentId, queued.taskId, "original done");
		await vi.waitFor(() =>
			expect(harness.manager.listTasks(queued.agentId).find((task) => task.taskId === follow.taskId)?.status).toBe(
				"running",
			),
		);
		expect(harness.runtimes.at(-1)!.prompts).toEqual(["Then check the edge case"]);
	});

	it("renames hot and cold agents without restarting their runtime or changing tasks", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "rename worker",
			task: "Keep working",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await vi.waitFor(() => expect(harness.manager.listTasks(created.agentId)[0]?.status).toBe("running"));
		const before = harness.manager.listTasks(created.agentId);
		const updates: AgentManagerEvent[] = [];
		const unsubscribe = harness.manager.subscribe((event) => updates.push(event));
		const renamed = await harness.manager.renameAgent(ROOT_ID, created.agentId, "Renamed while running");
		expect(renamed).toMatchObject({ agentId: created.agentId, name: "Renamed while running", status: "running" });
		expect(harness.manager.listTasks(created.agentId)).toEqual(before);
		expect(harness.runtimes).toHaveLength(1);
		expect(harness.runtimes[0]!.session.sessionManager.getSessionName()).toBe("Renamed while running");
		expect(updates).toContainEqual(
			expect.objectContaining({
				type: "updated",
				summary: expect.objectContaining({ name: "Renamed while running" }),
			}),
		);
		unsubscribe();
		await finishTask(harness, created.agentId, created.taskId);
		const reopened = await reopenHarness(harness);
		try {
			const tasks = reopened.manager.listTasks(created.agentId);
			expect((await reopened.manager.renameAgent(ROOT_ID, created.agentId, "Renamed after restart")).name).toBe(
				"Renamed after restart",
			);
			expect(reopened.manager.listTasks(created.agentId)).toEqual(tasks);
			expect(reopened.factoryInputs).toHaveLength(0);
			expect(() => reopened.manager.renameAgent(created.agentId, created.agentId, "self")).toThrow(
				"cannot target itself",
			);
		} finally {
			await reopened.manager.unload("parent_unloaded");
		}
	});

	it("deletes an agent after draining its runtime", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "delete-me",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await vi.waitFor(() => expect(harness.runtimes[0]!.prompts).toEqual(["Inspect"]));
		const childPath = harness.factoryInputs[0]!.sessionManager.getSessionFile()!;
		const gate = deferred();
		harness.runtimes[0]!.disposeGate = gate.promise;
		let resolved = false;
		const deleting = harness.manager.deleteAgent(ROOT_ID, created.agentId).then((value) => {
			resolved = true;
			return value;
		});
		await vi.waitFor(() => expect(harness.runtimes[0]!.disposeStarted).toBe(true));
		expect(resolved).toBe(false);
		gate.resolve();
		await expect(deleting).resolves.toEqual({ agentId: created.agentId, status: "deleted" });
		expect(existsSync(childPath)).toBe(false);
	});

	it("rejects overlapping ancestor deletion while a descendant deletion is active", async () => {
		const harness = setup();
		const parent = await harness.manager.spawn(ROOT_ID, {
			name: "delete parent",
			task: "Coordinate",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		harness.manager.attachActor(harness.runtimes[0]!.session as unknown as AgentSession);
		const child = await harness.manager.spawn(parent.agentId, {
			name: "delete child",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		const gate = deferred();
		harness.runtimes[1]!.disposeGate = gate.promise;
		const deletingChild = harness.manager.deleteAgent(ROOT_ID, child.agentId);
		await vi.waitFor(() => expect(harness.runtimes[1]!.disposeStarted).toBe(true));
		await expect(harness.manager.deleteAgent(ROOT_ID, parent.agentId)).rejects.toMatchObject({
			code: "INVALID_STATE",
		});
		gate.resolve();
		await expect(deletingChild).resolves.toMatchObject({ status: "deleted" });
	});

	it("returns a safe projected trace for inspect_agents", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "Inspect me",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, created.agentId, created.taskId, "done handoff");
		const inspected = await harness.manager.inspect(ROOT_ID, { agentId: created.agentId, view: "activity" });
		expect(inspected.kind).toBe("trace");
		if (inspected.kind !== "trace") return;
		expect(inspected.events.length).toBeGreaterThan(0);
		expect(inspected.events[0]?.timestamp >= inspected.events.at(-1)!.timestamp).toBe(true);
		expect(inspected.events.some((event) => event.kind === "final" && event.text === "done handoff")).toBe(true);
	});

	it("rejects task trace parameters when inspect_agents has no agent id", async () => {
		const harness = setup();
		await expect(harness.manager.inspect(ROOT_ID, { taskId: "task-1" })).rejects.toMatchObject({
			code: "INVALID_INPUT",
		});
		await expect(harness.manager.inspect(ROOT_ID, { beforeEventId: "event-1" })).rejects.toMatchObject({
			code: "INVALID_INPUT",
		});
	});

	it("marks depth-2 workers as non-delegating", async () => {
		const harness = setup();
		const first = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "first",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		harness.manager.attachActor(harness.runtimes[0]!.session as unknown as AgentSession);
		const second = await harness.manager.spawn(first.agentId, {
			name: "nested",
			task: "nested",
			agentType: "worker",
		});
		expect(second.agentId).not.toBe(first.agentId);
		expect(harness.factoryInputs.at(-1)!.config.mayDelegate).toBe(false);
		expect(harness.factoryInputs.at(-1)!.config.agentPath).toHaveLength(2);
	});

	it("does not resume a cold mailbox beneath an archived ancestor", async () => {
		const harness = setup();
		try {
			const parent = await harness.manager.spawn(ROOT_ID, {
				name: "archived mailbox parent",
				task: "Coordinate",
				agentType: "worker",
			});
			await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
			harness.manager.attachActor(harness.runtimes[0]!.session as unknown as AgentSession);
			const child = await harness.manager.spawn(parent.agentId, {
				name: "archived mailbox child",
				task: "Finish",
				agentType: "worker",
			});
			await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
			await harness.manager.control(
				{ kind: "user" },
				{
					agentId: parent.agentId,
					action: "stop",
					scope: "self",
					requestId: "pause-mailbox-parent",
				},
			);
			await finishTask(harness, child.agentId, child.taskId);
			await vi.waitFor(() => expect(harness.runtimes[1]!.disposed).toBe(true));
			const store = new AgentStore(harness.parentManager, join(harness.root, "agent"));
			const writer = SessionManager.open(store.load(child.agentId).path);
			try {
				writer.appendAgentControl({
					type: "agent_mailbox_event",
					event: {
						type: "terminal",
						eventId: "late-cold-mailbox-result",
						parentSessionId: child.agentId,
						agentId: "finished-grandchild",
						taskId: "finished-grandchild-task",
						name: "finished grandchild",
						status: "done",
						finalMessage: "Late result",
						completedAt: new Date().toISOString(),
					},
				});
			} finally {
				writer.close();
			}
			await harness.manager.setArchived(ROOT_ID, parent.agentId, true);
			const runtimeCount = harness.runtimes.length;
			const taskCount = harness.manager.listTasks(child.agentId).length;
			await harness.manager
				.control(
					{ kind: "user" },
					{
						agentId: child.agentId,
						action: "resume",
						scope: "self",
						requestId: "resume-under-archive",
					},
				)
				.catch((error) => expect(error).toMatchObject({ code: "INVALID_STATE" }));
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect.soft(harness.runtimes).toHaveLength(runtimeCount);
			expect(harness.manager.listTasks(child.agentId)).toHaveLength(taskCount);
			expect(store.load(parent.agentId).archived).toBe(true);
		} finally {
			await harness.manager.unload("parent_unloaded");
		}
	});

	it("schedules a nested continuation only while a requested result remains pending", async () => {
		const harness = setup();
		const parent = await harness.manager.spawn(ROOT_ID, { name: "Coordinator", task: "Coordinate" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const parentRuntime = harness.runtimes[0]!;
		const detach = harness.manager.attachActor(parentRuntime.session as unknown as AgentSession);
		const silent = await harness.manager.spawn(parent.agentId, { name: "Silent", task: "Save result" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		await finishTask(harness, silent.agentId, silent.taskId);
		const requested = await harness.manager.spawn(parent.agentId, { name: "Requested", task: "Wake the parent" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(3));
		harness.manager.requestParentWake(requested.agentId);
		await finishTask(harness, requested.agentId, requested.taskId);
		expect(harness.runtimes).toHaveLength(3);

		detach();
		parentRuntime.session.settle("Initial coordination done");
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(4));
		const continuation = harness.runtimes[3]!;
		const eventId = `agent:${requested.agentId}:${requested.taskId}:terminal`;
		await vi.waitFor(() =>
			expect(continuation.session.setAgentMailboxTask).toHaveBeenCalledWith(parent.taskId, eventId),
		);
		harness.manager.requestParentWake(parent.agentId);
		for (const state of ["started", "completed"] as const) {
			continuation.session.sessionManager.appendAgentControl({
				type: "agent_mailbox_delivery",
				deliveryId: "requested-delivery",
				eventIds: [eventId],
				state,
			});
		}
		continuation.session.settle("Requested result processed");
		await vi.waitFor(() => expect(continuation.disposed).toBe(true));
		expect(harness.manager.listTasks(parent.agentId)).toHaveLength(2);
		expect(harness.manager.listTasks(parent.agentId).at(-1)?.status).toBe("done");
		const continuationTaskId = harness.manager.listTasks(parent.agentId).at(-1)!.taskId;
		expect(harness.pendingMailbox).toContain(`agent:${parent.agentId}:${continuationTaskId}:terminal`);
	});

	it("keeps the continuation of a nested human-started task out of the root mailbox", async () => {
		const harness = setup();
		const parent = await harness.manager.spawn(ROOT_ID, { name: "Coordinator", task: "Delegated work" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, parent.agentId, parent.taskId);
		const local = await harness.manager.submitMessage(
			{ kind: "user" },
			{
				agentId: parent.agentId,
				requestId: "local-nested",
				input: { text: "Help me with a separate task" },
			},
		);
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		const localRuntime = harness.runtimes[1]!;
		const detach = harness.manager.attachActor(localRuntime.session as unknown as AgentSession);
		const leaf = await harness.manager.spawn(parent.agentId, { name: "Leaf", task: "Help the local task" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(3));
		detach();
		localRuntime.session.settle("Local work continues when the leaf reports");
		await vi.waitFor(() =>
			expect(harness.manager.listTasks(parent.agentId).find((task) => task.taskId === local.taskId)?.status).toBe(
				"done",
			),
		);
		harness.manager.requestParentWake(leaf.agentId);
		await finishTask(harness, leaf.agentId, leaf.taskId);
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(4));
		const continuation = harness.runtimes[3]!;
		const eventId = `agent:${leaf.agentId}:${leaf.taskId}:terminal`;
		await vi.waitFor(() =>
			expect(continuation.session.setAgentMailboxTask).toHaveBeenCalledWith(local.taskId, eventId),
		);
		expect.soft(() => harness.manager.requestParentWake(parent.agentId)).toThrow("This task has no parent handoff");
		for (const state of ["started", "completed"] as const) {
			continuation.session.sessionManager.appendAgentControl({
				type: "agent_mailbox_delivery",
				deliveryId: "local-delivery",
				eventIds: [eventId],
				state,
			});
		}
		const continuationTaskId = harness.manager.listTasks(parent.agentId).at(-1)!.taskId;
		await finishTask(harness, parent.agentId, continuationTaskId, "Local result");
		expect(harness.pendingMailbox).toEqual(new Set([`agent:${parent.agentId}:${parent.taskId}:terminal`]));
		const reopened = await reopenHarness(harness);
		const reports = reopened.parentManager
			.getJournalMetadata()
			.flatMap((entry) => (entry.type === "agent_mailbox_event" ? [entry.event] : []));
		expect(new Set(reports.map((event) => event.taskId))).toEqual(new Set([parent.taskId]));
	});

	it("treats an archived ancestor as an archive overlay for its terminal subtree", async () => {
		const harness = setup();
		const parent = await harness.manager.spawn(ROOT_ID, {
			name: "archive parent",
			task: "Coordinate",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		harness.manager.attachActor(harness.runtimes[0]!.session as unknown as AgentSession);
		const child = await harness.manager.spawn(parent.agentId, {
			name: "archive child",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		harness.runtimes[1]!.session.settle("child done");
		await vi.waitFor(() => expect(harness.manager.listTasks(child.agentId)[0]?.status).toBe("done"));
		harness.runtimes[0]!.session.settle("parent done");
		await vi.waitFor(() => expect(harness.manager.listTasks(parent.agentId)[0]?.status).toBe("done"));

		await vi.waitFor(() => expect(harness.runtimes[0]!.disposed).toBe(true));
		await harness.manager.setArchived(ROOT_ID, parent.agentId, true);
		expect(harness.runtimes).toHaveLength(2);
		expect(harness.manager.listSummaries(ROOT_ID)).toEqual([]);
		expect(
			harness.manager
				.listSummaries(ROOT_ID, true)
				.map((agent) => agent.agentId)
				.sort(),
		).toEqual([parent.agentId, child.agentId].sort());
		await expect(
			harness.manager.followUpTask(ROOT_ID, { agentId: child.agentId, task: "Hidden follow-up" }),
		).rejects.toMatchObject({ code: "INVALID_STATE" });

		await harness.manager.setArchived(ROOT_ID, parent.agentId, false);
		expect(
			harness.manager
				.listSummaries(ROOT_ID)
				.map((agent) => agent.agentId)
				.sort(),
		).toEqual([parent.agentId, child.agentId].sort());
	});

	it("recovers terminal mailbox events whenever a nested parent actor attaches", async () => {
		const harness = setup();
		const parent = await harness.manager.spawn(ROOT_ID, {
			name: "parent worker",
			task: "coordinate",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const parentSession = harness.runtimes[0]!.session;
		const detach = harness.manager.attachActor(parentSession as unknown as AgentSession);
		const nested = await harness.manager.spawn(parent.agentId, {
			name: "nested worker",
			task: "nested",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		const nestedManager = harness.runtimes[1]!.session.sessionManager;
		nestedManager.appendAgentControl({
			type: "agent_task",
			agentId: nested.agentId,
			taskId: nested.taskId,
			text: "nested",
			taskSummary: "nested",
			status: "stopped",
			reason: "interrupted",
		});
		const eventId = `agent:${nested.agentId}:${nested.taskId}:terminal`;
		expect(parentSession.hasAgentMailboxEvent(eventId)).toBe(false);
		detach();
		harness.manager.attachActor(parentSession as unknown as AgentSession);
		expect(parentSession.hasAgentMailboxEvent(eventId)).toBe(true);
	});

	it("wakes a root waiter when a grandchild becomes terminal", async () => {
		const harness = setup();
		const parent = await harness.manager.spawn(ROOT_ID, {
			name: "coordinator",
			task: "coordinate",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		harness.manager.attachActor(harness.runtimes[0]!.session as unknown as AgentSession);
		const nested = await harness.manager.spawn(parent.agentId, {
			name: "leaf",
			task: "review",
			agentType: "reviewer",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		const waiting = harness.manager.waitAgents(ROOT_ID, { agentIds: [nested.agentId], timeoutMs: 1_000 });
		await finishTask(harness, nested.agentId, nested.taskId, "leaf done");
		await expect(waiting).resolves.toMatchObject({
			timedOut: false,
			agents: [{ agentId: nested.agentId, status: "done" }],
			mailboxEventIds: [],
		});
	});

	// Hundreds of durable writes take ~6s alone and well over 15s when the whole suite runs in parallel.
	it("rejects follow-up once the durable task history reaches its protocol bound", { timeout: 45_000 }, async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "long-lived worker",
			task: "initial",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const manager = harness.runtimes[0]!.session.sessionManager;
		for (let index = 1; index < MAX_AGENT_TASKS; index++) {
			manager.appendAgentControl({
				type: "agent_task",
				agentId: created.agentId,
				taskId: `history-${index}`,
				text: `history ${index}`,
				taskSummary: `history ${index}`,
				status: "done",
			});
		}
		await expect(
			harness.manager.followUpTask(ROOT_ID, { agentId: created.agentId, task: "one too many" }),
		).rejects.toMatchObject({ code: "QUEUE_FULL" });
		expect(harness.manager.listTasks(created.agentId)).toHaveLength(MAX_AGENT_TASKS);
	});

	it("bounds queued work across the whole agent tree", { timeout: 45_000 }, async () => {
		const harness = setup({ scheduler: new SubagentScheduler(1, 1) });
		await harness.manager.spawn(ROOT_ID, { name: "queue blocker", task: "Block", agentType: "worker" });
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const queued = await harness.manager.spawn(ROOT_ID, {
			name: "queue owner",
			task: "First queued task",
			agentType: "worker",
		});
		for (let index = 1; index < MAX_AGENT_QUEUED_TASKS; index++) {
			await harness.manager.followUpTask(ROOT_ID, {
				agentId: queued.agentId,
				task: `Queued task ${index + 1}`,
			});
		}
		expect(
			harness.manager.listSummaries(ROOT_ID, true).find((agent) => agent.agentId === queued.agentId),
		).toMatchObject({
			status: "queued",
			currentTask: { taskId: queued.taskId, taskSummary: "First queued task" },
		});
		await expect(
			harness.manager.spawn(ROOT_ID, { name: "queue overflow", task: "Overflow", agentType: "worker" }),
		).rejects.toMatchObject({ code: "QUEUE_FULL" });
		expect(harness.manager.listSummaries(ROOT_ID, true).some((agent) => agent.name === "queue overflow")).toBe(false);
	});

	it("reports active work without scanning the agent tree", async () => {
		const harness = setup({ scheduler: new SubagentScheduler(1, 1) });
		const blocker = await harness.manager.spawn(ROOT_ID, {
			name: "active blocker",
			task: "Block",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const queued = await harness.manager.spawn(ROOT_ID, {
			name: "active queue",
			task: "Wait",
			agentType: "worker",
		});
		expect(queued.status).toBe("queued");
		const listTree = vi.spyOn(AgentStore.prototype, "listTree");
		const expectActive = (expected: boolean) => {
			const scans = listTree.mock.calls.length;
			expect(harness.manager.hasActiveWork()).toBe(expected);
			expect(listTree.mock.calls.length).toBe(scans);
		};
		expectActive(true);
		expectActive(true);
		await finishTask(harness, blocker.agentId, blocker.taskId, "blocker done");
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(2));
		expectActive(true);
		await finishTask(harness, queued.agentId, queued.taskId, "queued done");
		await vi.waitFor(() => expectActive(false));
	});

	it("rejects invalid ingress before creating a child journal", async () => {
		const harness = setup();
		await expect(
			harness.manager.spawn(ROOT_ID, { name: "bad\nname", task: "task", agentType: "worker" }),
		).rejects.toMatchObject({ code: "INVALID_INPUT" });
		await expect(
			harness.manager.spawn(ROOT_ID, { name: "   ", task: "task", agentType: "worker" }),
		).rejects.toMatchObject({ code: "INVALID_INPUT" });
		await expect(
			harness.manager.spawn(ROOT_ID, { name: "worker ", task: "task", agentType: "worker" }),
		).rejects.toMatchObject({ code: "INVALID_INPUT" });
		await expect(
			harness.manager.spawn(ROOT_ID, { name: "blank", task: "   ", agentType: "worker" }),
		).rejects.toMatchObject({ code: "INVALID_INPUT" });
		await expect(
			harness.manager.spawn(ROOT_ID, { name: "fork-zero", task: "task", agentType: "worker", forkTurns: 0 }),
		).rejects.toMatchObject({ code: "INVALID_INPUT" });
		await expect(
			harness.manager.spawn(ROOT_ID, {
				name: "oversized",
				task: "界".repeat(Math.floor(MAX_AGENT_INPUT_UTF8_BYTES / 3) + 1),
				agentType: "worker",
			}),
		).rejects.toMatchObject({ code: "INVALID_INPUT" });
		expect(harness.manager.listSummaries(ROOT_ID)).toEqual([]);
	});

	it("returns pending mailbox updates immediately from wait_agents", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, created.agentId, created.taskId);
		await expect(harness.manager.waitAgents(ROOT_ID, { agentIds: [created.agentId] })).resolves.toMatchObject({
			timedOut: false,
			agents: [{ agentId: created.agentId, status: "done" }],
			mailboxEventIds: [`agent:${created.agentId}:${created.taskId}:terminal`],
		});
	});

	it("waits event-driven for a terminal mailbox update", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const waitPromise = harness.manager.waitAgents(ROOT_ID, { agentIds: [created.agentId] });
		await finishTask(harness, created.agentId, created.taskId);
		await expect(waitPromise).resolves.toMatchObject({
			timedOut: false,
			agents: [{ agentId: created.agentId, status: "done" }],
			mailboxEventIds: [`agent:${created.agentId}:${created.taskId}:terminal`],
		});
	});

	it("returns approval_required while a child waits for parent permission", async () => {
		const approvals = vi.fn((_request: PermissionApprovalRequest) => new Promise<{ decision: "allow" }>(() => {}));
		const harness = setup({ onPermissionRequest: approvals });
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "researcher",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		const waitPromise = harness.manager.waitAgents(ROOT_ID, { agentIds: [created.agentId] });
		const callback = harness.factoryInputs[0]!.onPermissionRequest!;
		void callback({
			action: {
				actionId: "action-1",
				toolName: "bash",
				provenance: "builtin",
				risks: ["network"],
				paths: [],
				networkTargets: [],
			},
			args: { command: "curl example.test" },
			reason: "network requires confirmation",
			scopeComplete: true,
		});
		await expect(waitPromise).resolves.toMatchObject({
			timedOut: false,
			agents: [{ agentId: created.agentId, status: "running" }],
			mailboxEventIds: [],
			attention: {
				agentId: created.agentId,
				taskId: created.taskId,
				kind: "approval_required",
				toolName: "bash",
			},
		});
	});

	it("returns no_live_agents when selected children are already terminal with no pending mailbox", async () => {
		const harness = setup();
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, created.agentId, created.taskId);
		harness.pendingMailbox.clear();
		await expect(harness.manager.waitAgents(ROOT_ID, { agentIds: [created.agentId] })).resolves.toMatchObject({
			timedOut: false,
			agents: [{ agentId: created.agentId, status: "done" }],
			mailboxEventIds: [],
		});
	});

	it("does not republish durable terminal mailbox events on recover", async () => {
		const harness = setup();
		let readyCount = 0;
		harness.manager.subscribe((event) => {
			if (event.type === "notification_ready") readyCount += 1;
		});
		const created = await harness.manager.spawn(ROOT_ID, {
			name: "worker",
			task: "Inspect",
			agentType: "worker",
		});
		await vi.waitFor(() => expect(harness.runtimes).toHaveLength(1));
		await finishTask(harness, created.agentId, created.taskId);
		expect(readyCount).toBe(1);
		const eventId = `agent:${created.agentId}:${created.taskId}:terminal`;
		harness.pendingMailbox.delete(eventId);

		const recoveredManager = new SubagentManager({
			parentSessionManager: harness.parentManager,
			agentDir: join(harness.root, "agent"),
			getWorkspaceRoots: () => harness.parentManager.getWorkspaceRoots(),
			createChildRuntime: async () => {
				throw new Error("recover should not start children");
			},
		});
		let recoveredReadyCount = 0;
		recoveredManager.subscribe((event) => {
			if (event.type === "notification_ready") recoveredReadyCount += 1;
		});
		recoveredManager.attachActor(harness.parent);
		expect(recoveredReadyCount).toBe(0);
	});
});
