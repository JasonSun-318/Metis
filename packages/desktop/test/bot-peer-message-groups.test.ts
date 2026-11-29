import type { ItemView } from "@metis/app-protocol";
import { describe, expect, it } from "vitest";
import { type BotPeerMessageRow, groupBotPeerMessageRows } from "../src/renderer/components/bot-peer-message-groups.ts";

const bot = { botId: "main", name: "Main" };
const peer = { botId: "peer", name: "Peer" };
const other = { botId: "other", name: "Other" };
const date = "2026-11-25T02:00:00.000Z";

function mail(
	id: string,
	kind: NonNullable<ItemView["botMessage"]>["kind"],
	sender = bot,
	recipient = peer,
	options: { createdAt?: string; replyTo?: string; files?: NonNullable<ItemView["botMessage"]>["files"] } = {},
): ItemView {
	return {
		itemId: id,
		sessionId: "session",
		role: "system",
		state: "completed",
		content: [{ type: "text", text: id }],
		createdAt: options.createdAt ?? date,
		completedAt: options.createdAt ?? date,
		botMessage: {
			messageId: id,
			kind,
			sender,
			recipient,
			...(options.replyTo ? { replyTo: { messageId: options.replyTo, excerpt: "request" } } : {}),
			...(options.files ? { files: options.files } : {}),
		},
	};
}

function ordinary(id: string): ItemView {
	return {
		itemId: id,
		sessionId: "session",
		role: "assistant",
		state: "completed",
		content: [{ type: "text", text: id }],
		createdAt: date,
		completedAt: date,
	};
}

function group(items: readonly ItemView[]): BotPeerMessageRow[] {
	return groupBotPeerMessageRows(
		items.map((item) => ({ key: `row-${item.itemId}`, itemIds: [item.itemId] })),
		new Map(items.map((item) => [item.itemId, item])),
		bot.botId,
	);
}

describe("groupBotPeerMessageRows", () => {
	it("links a reply to its request across ordinary work with a stable row key", () => {
		const rows = group([
			mail("request", "request"),
			ordinary("work"),
			mail("reply", "reply", peer, bot, { replyTo: "request" }),
		]);
		expect(rows).toHaveLength(2);
		expect(rows[0]!.itemIds).toEqual(["work"]);
		expect(rows[1]).toEqual({ key: "row-request", itemIds: ["request", "reply"] });
	});

	it("keeps interleaved peers in independent groups", () => {
		const rows = group([
			mail("request-a", "request"),
			mail("request-b", "request", bot, other),
			mail("reply-a", "reply", peer, bot, { replyTo: "request-a" }),
			mail("reply-b", "reply", other, bot, { replyTo: "request-b" }),
		]);
		expect(rows).toHaveLength(2);
		expect(rows[0]!.itemIds).toEqual(["request-a", "reply-a"]);
		expect(rows[1]!.itemIds).toEqual(["request-b", "reply-b"]);
	});

	it("does not fold unrelated messages across ordinary work", () => {
		const rows = group([mail("outgoing", "notification"), ordinary("work"), mail("incoming", "request", peer, bot)]);
		expect(rows.map((row) => row.itemIds)).toEqual([["outgoing"], ["work"], ["incoming"]]);
	});

	it("keeps an incoming attachment and its reply separate", () => {
		const files = [
			{ fileId: "file", name: "brief.txt", byteLength: 12, deliveredAt: date, availability: "available" as const },
		];
		const rows = group([
			mail("incoming-file", "request", peer, bot, { files }),
			mail("reply", "reply", bot, peer, { replyTo: "incoming-file" }),
		]);
		expect(rows.map((row) => row.itemIds)).toEqual([["incoming-file"], ["reply"]]);
	});

	it("does not link a reply across a date boundary", () => {
		const rows = group([
			mail("request", "request"),
			mail("reply", "reply", peer, bot, { replyTo: "request", createdAt: "2026-11-26T02:00:00.000Z" }),
		]);
		expect(rows.map((row) => row.itemIds)).toEqual([["request"], ["reply"]]);
	});
});
