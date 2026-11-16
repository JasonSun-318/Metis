import type { BotReaction } from "./types.ts";

export function selectBotReaction<T extends BotReaction>(id: string, candidates: readonly T[], previous?: T): T {
	let hash = 0;
	for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
	const selected = hash % candidates.length;
	return candidates[candidates[selected] === previous ? (selected + 1) % candidates.length : selected]!;
}
