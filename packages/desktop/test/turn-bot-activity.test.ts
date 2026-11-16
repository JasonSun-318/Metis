import type { ItemView } from "@metis/app-protocol";
import { describe, expect, it } from "vitest";
import {
	activeTurnTools,
	botActivityFor,
	botReactions,
	botSuccessReaction,
	botTurnState,
} from "../src/renderer/components/turn-bot-activity.ts";

function assistant(content: ItemView["content"]): ItemView {
	return {
		itemId: "assistant-1",
		sessionId: "session-1",
		turnId: "turn-1",
		role: "assistant",
		state: "streaming",
		content,
		createdAt: "2026-08-08T00:00:00.000Z",
	};
}

describe("turn bot activity", () => {
	it.each([
		["web_search", "searching"],
		["browser_observe", "searching"],
		["read", "working"],
		["edit", "working"],
		["bash", "working"],
		["deliver_file", "working"],
	] as const)("maps %s to %s", (name, expected) => {
		const items = [assistant([{ type: "tool_call", toolCallId: "tool-1", name, state: "running" }])];
		expect(botActivityFor(activeTurnTools(items))).toBe(expected);
	});

	it("starts with thinking between listening and working", () => {
		expect(botActivityFor([], { waitingForAnswer: true })).toBe("listening");
		expect(botActivityFor([])).toBe("thinking");
		expect(botActivityFor([], { compaction: true })).toBe("working");
	});

	it("exposes stable result reactions and retry identities", () => {
		const items = [
			assistant([
				{ type: "tool_result", toolCallId: "search-1", name: "web_search", isError: false, output: "done" },
				{ type: "tool_result", toolCallId: "write-1", name: "write", isError: true, output: "failed" },
			]),
		];
		expect(botReactions(items, { attempt: 2, maxAttempts: 4, delayMs: 1000 })).toEqual([
			{ id: "search-1", kind: "success" },
			{ id: "write-1", kind: "failure" },
			{ id: "retry:2", kind: "failure" },
		]);
	});

	it("selects varied completion reactions from stable task characteristics", () => {
		const search = assistant([{ type: "tool_call", toolCallId: "search-1", name: "web_search", state: "completed" }]);
		const multiStep = assistant([
			{ type: "tool_call", toolCallId: "read-1", name: "read", state: "completed" },
			{ type: "tool_call", toolCallId: "read-2", name: "read", state: "completed" },
			{ type: "tool_call", toolCallId: "write-1", name: "write", state: "completed" },
		]);
		expect(["excited", "happy", "celebrate"]).toContain(botSuccessReaction([search]));
		expect(["proud", "celebrate", "excited"]).toContain(botSuccessReaction([multiStep]));
		expect(["happy", "excited", "playful"]).toContain(botSuccessReaction([]));
		expect(botSuccessReaction([search])).toBe(botSuccessReaction([search]));
		const varied = new Set(
			Array.from({ length: 12 }, (_, index) => botSuccessReaction([{ ...search, turnId: `turn-${index}` }])),
		);
		expect(varied.size).toBeGreaterThan(1);
	});

	it("distinguishes completion, failure, and user cancellation", () => {
		const base = {
			turnId: "turn-1",
			sessionId: "session-1",
			operationIds: ["operation-1"],
			startedAt: "2026-08-08T00:00:00.000Z",
		};
		expect(botTurnState({ ...base, state: "completed" }, "excited")).toEqual({
			id: "turn-1",
			outcome: "completed",
			successReaction: "excited",
		});
		expect(botTurnState({ ...base, state: "interrupted", error: { name: "MODEL_FAILED", retryable: true } })).toEqual(
			{
				id: "turn-1",
				outcome: "failed",
			},
		);
		expect(botTurnState({ ...base, state: "interrupted" })).toEqual({ id: "turn-1", outcome: "cancelled" });
	});
});
