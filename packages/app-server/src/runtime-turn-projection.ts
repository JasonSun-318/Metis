import type { TurnView } from "@metis/app-protocol";
import type { reduceRuntimeJournal } from "@metis/coding-agent/host";
import { opaqueId, timestamp } from "./item-projection.ts";

const MAX_TURNS = 200;

export function completedTurnHasVisibleAssistantText(journal: readonly unknown[], turnId: string): boolean {
	for (const candidate of journal) {
		if (typeof candidate !== "object" || candidate === null) continue;
		const entry = candidate as Record<string, unknown>;
		if (entry.type !== "message" || entry.turnId !== turnId || typeof entry.message !== "object" || !entry.message) {
			continue;
		}
		const message = entry.message as Record<string, unknown>;
		if (message.role !== "assistant") continue;
		if (typeof message.content === "string" && message.content.trim()) return true;
		if (
			Array.isArray(message.content) &&
			message.content.some(
				(block) =>
					typeof block === "object" &&
					block !== null &&
					(block as { type?: unknown }).type === "text" &&
					typeof (block as { text?: unknown }).text === "string" &&
					(block as { text: string }).text.trim().length > 0,
			)
		) {
			return true;
		}
	}
	return false;
}

export function mapRuntimeTurns(
	journal: readonly unknown[],
	reduced: ReturnType<typeof reduceRuntimeJournal>,
	sessionId: string,
	fallbackTimestamp: string,
): TurnView[] {
	const times = new Map<string, { startedAt: string; completedAt?: string }>();
	const operations = new Map(reduced.operations.map((operation) => [operation.operationId, operation]));
	for (const entry of journal) {
		if (typeof entry !== "object" || entry === null) continue;
		const record = entry as Record<string, unknown>;
		if (record.type !== "runtime_turn" || typeof record.turnId !== "string") continue;
		const at = timestamp(record.timestamp, fallbackTimestamp);
		const current = times.get(record.turnId) ?? { startedAt: at };
		if (record.state === "completed" || record.state === "interrupted") current.completedAt = at;
		times.set(record.turnId, current);
	}
	return reduced.turns.slice(-MAX_TURNS).map((turn) => {
		const at = times.get(turn.turnId) ?? { startedAt: fallbackTimestamp };
		const operationError = turn.operationIds
			.map((operationId) => operations.get(operationId)?.error)
			.find((error) => error !== undefined);
		const errorName =
			operationError && /^[A-Z][A-Z0-9_]{0,63}$/u.test(operationError.code)
				? operationError.code
				: operationError
					? "RUNTIME_INTERRUPTED"
					: undefined;
		return {
			turnId: opaqueId(turn.turnId, "turn"),
			sessionId,
			operationIds: [...new Set(turn.operationIds.map((id) => opaqueId(id, "operation")))].slice(-256),
			state: turn.state === "active" ? "running" : turn.state,
			startedAt: at.startedAt,
			...(at.completedAt === undefined ? {} : { completedAt: at.completedAt }),
			...(errorName === undefined
				? {}
				: {
						error: {
							name: errorName,
							retryable: ![
								"MODEL_ENDPOINT_NOT_FOUND",
								"MODEL_AUTHENTICATION_FAILED",
								"MODEL_ACCESS_DENIED",
							].includes(errorName),
						},
					}),
		};
	});
}
