import { assertAgentMailboxCapacity } from "../agent-mailbox.ts";
import type { AgentSession } from "../agent-session.ts";
import type { AgentInputEntry, AgentRunControlEntry } from "../session-control.ts";
import type { FileEntry, SessionManager } from "../session-manager.ts";
import type { AgentDiskRecord, AgentStoreApi } from "./store.ts";
import { utf8Prefix } from "./trace.ts";
import type { AgentMailboxEvent, AgentMailboxTerminalEvent, AgentManagerEvent, AgentTaskSummary } from "./types.ts";

interface SubagentMailboxOptions {
	readonly rootSessionId: string;
	readonly store: Pick<AgentStoreApi, "listTree" | "reload">;
	readonly getSession: (sessionId: string) => AgentSession | undefined;
	readonly readJournal: (agentId: string, record?: AgentDiskRecord) => readonly FileEntry[];
	readonly withWriter: <T>(agentId: string, action: (manager: SessionManager) => T) => T;
	readonly onEvent: (event: AgentManagerEvent) => void;
	/** Runs after notification_ready; waiter notification and scheduling stay with the manager. */
	readonly onAccepted: (event: AgentMailboxEvent, wake: boolean) => void;
}

export function isTerminalTaskStatus(status: AgentTaskSummary["status"]): boolean {
	return status === "done" || status === "failed" || status === "stopped";
}

export function getTaskInput(record: AgentDiskRecord, taskId: string): AgentInputEntry | undefined {
	return record.inputs.find((input) => input.taskId === taskId && input.delivery !== "steer");
}

/** A continuation inherits the original task's audience. Older tasks without input records still report. */
export function parentReportRoute(record: AgentDiskRecord, taskId: string): { parentTaskId?: string } | undefined {
	const input = getTaskInput(record, taskId);
	const source =
		input?.origin.kind === "system" && input.sourceTaskId
			? (getTaskInput(record, input.sourceTaskId) ?? input)
			: input;
	if (source && source.origin.kind !== "agent") return undefined;
	return source?.sourceTaskId ? { parentTaskId: source.sourceTaskId } : {};
}

function terminalMailboxEvent(record: AgentDiskRecord, task: AgentTaskSummary): AgentMailboxTerminalEvent | undefined {
	const route = parentReportRoute(record, task.taskId);
	if (!route) return undefined;
	return {
		eventId: `agent:${record.agentId}:${task.taskId}:terminal`,
		taskId: task.taskId,
		agentId: record.agentId,
		parentSessionId: record.config.parentSessionId,
		...route,
		name: record.name,
		type: "terminal",
		instructionRevision: task.instructionRevision ?? 0,
		consumedInstructionRevision: task.consumedInstructionRevision ?? 0,
		status: task.status as "done" | "failed" | "stopped",
		...(task.finalMessage ? { finalMessage: utf8Prefix(task.finalMessage, 4 * 1024) } : {}),
		...(task.error ? { error: utf8Prefix(task.error, 4 * 1024) } : {}),
		completedAt: task.updatedAt,
	};
}

export function pendingMailboxEvents(journal: readonly FileEntry[]): ReadonlyMap<string, AgentMailboxEvent> {
	const pending = new Map<string, AgentMailboxEvent>();
	const started = new Set<string>();
	for (const entry of journal) {
		if (entry.type === "agent_mailbox_event") {
			pending.set(entry.event.eventId, entry.event);
			continue;
		}
		if (entry.type !== "agent_mailbox_delivery") continue;
		const key = `${entry.deliveryId}\n${JSON.stringify(entry.eventIds)}`;
		if (entry.state === "started") started.add(key);
		else if (started.has(key)) for (const eventId of entry.eventIds) pending.delete(eventId);
	}
	return pending;
}

export class SubagentMailbox {
	private readonly options: SubagentMailboxOptions;
	private readonly mailboxRetries = new Map<string, { event: AgentMailboxEvent; wake: boolean }>();
	private mailboxRetryTimer?: ReturnType<typeof setTimeout>;
	private unloaded = false;

	constructor(options: SubagentMailboxOptions) {
		this.options = options;
	}

	hasPendingRetries(): boolean {
		return this.mailboxRetries.size > 0;
	}

	forgetAgent(agentId: string): void {
		for (const [id, retry] of this.mailboxRetries)
			if (retry.event.agentId === agentId || retry.event.parentSessionId === agentId) this.mailboxRetries.delete(id);
	}

	dispose(): void {
		this.unloaded = true;
		if (this.mailboxRetryTimer) clearTimeout(this.mailboxRetryTimer);
		this.mailboxRetries.clear();
	}

	publishTerminal(record: AgentDiskRecord, task: AgentTaskSummary, wake: boolean): void {
		const event = terminalMailboxEvent(record, task);
		if (event) this.publishMailbox(event, wake);
	}

	recoverMailboxEvents(session: AgentSession): void {
		const parentId = session.sessionManager.getSessionId();
		for (const record of this.options.store.listTree().agents) {
			if (record.config.parentSessionId === parentId)
				for (const task of record.tasks) {
					if (!isTerminalTaskStatus(task.status)) continue;
					const event = terminalMailboxEvent(record, task);
					if (event && !session.hasAgentMailboxEvent(event.eventId)) this.publishMailbox(event, false);
				}
			if (record.config.parentSessionId === parentId || parentId === this.options.rootSessionId) {
				for (const input of record.inputs)
					if (!session.hasAgentMailboxEvent(`agent:${record.agentId}:${input.messageId}:intervention:${parentId}`))
						this.publishIntervention(record, input, false, parentId);
				for (const entry of this.options.readJournal(record.agentId, record))
					if (
						entry.type === "agent_run_control" &&
						entry.agentId === record.agentId &&
						entry.origin.kind === "user" &&
						!session.hasAgentMailboxEvent(`agent:${record.agentId}:${entry.requestId}:control:${parentId}`)
					)
						this.publishControl(record, entry, false, parentId);
			}
		}
	}

	publishIntervention(record: AgentDiskRecord, input: AgentInputEntry, wake = true, onlyParent?: string): void {
		if (input.origin.kind !== "user" || !parentReportRoute(this.options.store.reload(record), input.taskId)) return;
		for (const parentSessionId of new Set([record.config.parentSessionId, this.options.rootSessionId])) {
			if (onlyParent && parentSessionId !== onlyParent) continue;
			this.publishMailbox(
				{
					type: "intervention",
					eventId: `agent:${record.agentId}:${input.messageId}:intervention:${parentSessionId}`,
					taskId: input.taskId,
					agentId: record.agentId,
					parentSessionId,
					name: record.name,
					completedAt: input.timestamp,
					messageId: input.messageId,
					instructionRevision: input.instructionRevision,
					delivery: input.delivery,
					state: input.state,
					text: utf8Prefix(input.input.text || "Image input", 4096),
					...(input.input.images?.length ? { imageCount: input.input.images.length } : {}),
				},
				wake,
			);
		}
	}

	publishControl(record: AgentDiskRecord, input: AgentRunControlEntry, wake = true, onlyParent?: string): void {
		for (const parentSessionId of new Set([record.config.parentSessionId, this.options.rootSessionId])) {
			if (onlyParent && parentSessionId !== onlyParent) continue;
			this.publishMailbox(
				{
					type: "run_control",
					eventId: `agent:${record.agentId}:${input.requestId}:control:${parentSessionId}`,
					taskId: record.tasks.at(-1)?.taskId ?? record.agentId,
					agentId: record.agentId,
					parentSessionId,
					name: record.name,
					completedAt: input.timestamp,
					action: input.action,
					state: input.state,
					scope: input.scope,
				},
				wake,
			);
		}
	}

	private publishMailbox(event: AgentMailboxEvent, wake: boolean): void {
		if (this.unloaded) return;
		const parentId = event.parentSessionId;
		const requestedWake = wake || this.mailboxRetries.get(event.eventId)?.wake === true;
		const prioritized = requestedWake && event.type === "terminal";
		try {
			const parent = this.options.getSession(parentId);
			let accepted = parent?.enqueueAgentMailboxEvent(event, prioritized) ?? false;
			if (!parent)
				this.options.withWriter(parentId, (manager) => {
					const journal = manager.getJournalMetadata();
					if (
						journal.some((entry) => entry.type === "agent_mailbox_event" && entry.event.eventId === event.eventId)
					)
						return;
					assertAgentMailboxCapacity(pendingMailboxEvents(journal).size, prioritized);
					manager.appendAgentControl({ type: "agent_mailbox_event", event });
					accepted = true;
				});
			this.mailboxRetries.delete(event.eventId);
			if (accepted) {
				this.options.onEvent({ type: "notification_ready", event, wake: requestedWake });
				this.options.onAccepted(event, requestedWake);
			}
		} catch (error) {
			const firstFailure = !this.mailboxRetries.has(event.eventId);
			this.mailboxRetries.set(event.eventId, {
				event,
				wake: requestedWake,
			});
			this.scheduleMailboxRetry();
			if (firstFailure)
				this.options.onEvent({
					type: "notification_failed",
					event,
					error: error instanceof Error ? error.message : String(error),
				});
		}
	}

	private scheduleMailboxRetry(): void {
		if (this.unloaded || this.mailboxRetryTimer || this.mailboxRetries.size === 0) return;
		this.mailboxRetryTimer = setTimeout(() => {
			this.mailboxRetryTimer = undefined;
			for (const { event, wake } of [...this.mailboxRetries.values()]) this.publishMailbox(event, wake);
		}, 1000);
		this.mailboxRetryTimer.unref?.();
	}
}
