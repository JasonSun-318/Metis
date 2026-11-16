import type { ItemView, RetryStatusView, TurnView } from "@metis/app-protocol";
import {
	type BotActivity,
	type BotCompletionReaction,
	type BotToolReaction,
	type BotTurnState,
	selectBotReaction,
} from "@metis/bot";
import type { ToolCallBlock } from "./transcript-turn-model.ts";

export function activeTurnTools(items: readonly ItemView[]): ToolCallBlock[] {
	const completedTools = new Set(
		items.flatMap((item) =>
			item.content.flatMap((block) => (block.type === "tool_result" ? [block.toolCallId] : [])),
		),
	);
	return items.flatMap((item) =>
		item.content.filter(
			(block): block is ToolCallBlock =>
				block.type === "tool_call" &&
				(block.state === "running" || block.state === "pending") &&
				!completedTools.has(block.toolCallId),
		),
	);
}

export function botActivityFor(
	tools: readonly ToolCallBlock[],
	options: {
		readonly waitingForAnswer?: boolean;
		readonly compaction?: boolean;
	} = {},
): BotActivity {
	if (options.waitingForAnswer) return "listening";
	if (options.compaction) return "working";
	if (tools.length > 0) {
		const name = tools.at(-1)!.name.toLowerCase();
		return /^(?:web_search|web_fetch|grep|find|memory_search|browser_observe|browser_navigate)$/u.test(name)
			? "searching"
			: "working";
	}
	return "thinking";
}

export function botReactions(items: readonly ItemView[], retry?: RetryStatusView): BotToolReaction[] {
	const reactions = items.flatMap((item) =>
		item.content.flatMap((block) =>
			block.type === "tool_result"
				? [{ id: block.toolCallId, kind: block.isError ? ("failure" as const) : ("success" as const) }]
				: [],
		),
	);
	if (retry) reactions.push({ id: `retry:${retry.attempt}`, kind: "failure" });
	return reactions;
}

export function botSuccessReaction(items: readonly ItemView[]): BotCompletionReaction {
	const calls = items.flatMap((item) => item.content.filter((block) => block.type === "tool_call"));
	const id = [...items].reverse().find((item) => item.turnId)?.turnId ?? items.at(-1)?.itemId ?? "completion";
	if (items.some((item) => item.content.some((block) => block.type === "tool_result" && block.codeChanges))) {
		return selectBotReaction(id, ["proud", "celebrate"]);
	}
	if (calls.length >= 3) return selectBotReaction(id, ["proud", "celebrate", "excited"]);
	if (
		calls.some((block) =>
			/^(?:web_search|web_fetch|grep|find|memory_search|browser_observe|browser_navigate)$/u.test(block.name),
		)
	) {
		return selectBotReaction(id, ["excited", "happy", "celebrate"]);
	}
	if (calls.some((block) => /^(?:image_generate|write|edit)$/u.test(block.name))) {
		return selectBotReaction(id, ["playful", "proud", "excited"]);
	}
	return selectBotReaction(id, ["happy", "excited", "playful"]);
}

export function botTurnState(
	turn: TurnView | undefined,
	successReaction?: BotCompletionReaction,
): BotTurnState | undefined {
	if (!turn) return undefined;
	return {
		id: turn.turnId,
		...(successReaction ? { successReaction } : {}),
		...(turn.state === "completed"
			? { outcome: "completed" as const }
			: turn.state === "interrupted"
				? { outcome: turn.error ? ("failed" as const) : ("cancelled" as const) }
				: {}),
	};
}
