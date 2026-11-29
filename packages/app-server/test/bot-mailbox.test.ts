import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BotDeliveryWorkers } from "../src/bot-delivery-workers.ts";
import { BotMailbox } from "../src/bot-mailbox.ts";
import type { SendBotMessage } from "../src/bot-message.ts";
import { BotMessaging } from "../src/bot-messaging.ts";
import { BotService } from "../src/bot-service.ts";
import { SessionCatalog } from "../src/session-catalog.ts";
import { AppServerError } from "../src/session-runtime-host.ts";

const roots: string[] = [];

async function fixture() {
	const agentDir = mkdtempSync(join(tmpdir(), "metis-peer-mail-"));
	roots.push(agentDir);
	const catalog = new SessionCatalog({ agentDir });
	await catalog.refresh();
	const bots = new BotService({ agentDir, catalog });
	const create = async (name: string) => (await bots.create({ requestId: randomUUID(), name, greeting: "Hello" })).bot;
	const [a, b, c] = await Promise.all([create("A"), create("B"), create("C")]);
	return { agentDir, bots, a, b, c };
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("durable Bot mailbox", () => {
	it("recovers pending recipients in order, replays each tool call once and binds replies to the addressed peer", async () => {
		const { agentDir, bots, a, b, c } = await fixture();
		const first = new BotMailbox(agentDir, bots);
		const request = { recipientBotIds: [b.botId, c.botId], text: "Read the brief" };
		const [toB, toC] = first.enqueue(a.botId, "ask", request);
		const [notice] = first.enqueue(a.botId, "notify", {
			recipientBotIds: [b.botId],
			text: "One way",
			expectsReply: false,
		});
		first.close();
		const mailbox = new BotMailbox(agentDir, bots);
		try {
			expect(mailbox.pendingRecipients().sort()).toEqual([b.botId, c.botId].sort());
			expect(mailbox.enqueue(a.botId, "ask", request)).toEqual([toB, toC]);
			expect(() => mailbox.enqueue(a.botId, "ask", { ...request, text: "Different request" })).toThrow(/different/);
			expect(mailbox.next(b.botId)).toEqual(toB);
			const reply = { recipientBotIds: [a.botId], replyToMessageId: toB!.botMessage.messageId, text: "One answer" };
			for (const [botId, input] of [
				[c.botId, reply],
				[b.botId, { ...reply, recipientBotIds: [a.botId, c.botId] }],
				[b.botId, { ...reply, replyToMessageId: notice!.botMessage.messageId }],
				[b.botId, { ...reply, expectsReply: true }],
			] satisfies [string, SendBotMessage][])
				expect(() => mailbox.enqueue(botId, randomUUID(), input)).toThrow(/addressed to you/);
			expect(() => mailbox.enqueue(a.botId, "self", { recipientBotIds: [a.botId], text: "Self" })).toThrow(
				/other than yourself/,
			);
			const explicit = mailbox.enqueue(b.botId, "explicit", reply);
			expect(mailbox.enqueue(b.botId, "automatic", { ...reply, text: "Automatic summary" }, "reply")).toEqual(
				explicit,
			);
			expect(() => mailbox.enqueue(b.botId, "again", reply)).toThrow(/already has a reply/);
			mailbox.complete(toB!.botMessage.messageId);
			expect(mailbox.next(b.botId)).toEqual(notice);
			mailbox.complete(notice!.botMessage.messageId);
			expect(mailbox.next(b.botId)).toBeUndefined();
			expect(mailbox.next(c.botId)).toEqual(toC);
		} finally {
			mailbox.close();
		}
	});

	it("pages only one pair across both directions and projects files for the viewing Bot", async () => {
		const { agentDir, bots, a, b, c } = await fixture();
		const mailbox = new BotMailbox(agentDir, bots);
		try {
			const file = join(agentDir, "brief.txt");
			writeFileSync(file, "Brief");
			const [first] = mailbox.enqueue(a.botId, "broadcast", {
				recipientBotIds: [b.botId, c.botId],
				text: "Brief",
				paths: [file],
			});
			mailbox.enqueue(c.botId, "third", { recipientBotIds: [a.botId], text: "Third party" });
			const [reply] = mailbox.enqueue(b.botId, "reply", {
				recipientBotIds: [a.botId],
				text: "Reviewed",
				replyToMessageId: first!.botMessage.messageId,
			});
			const pair = { botId: a.botId, peerBotId: b.botId };
			const recent = mailbox.history({ ...pair, limit: 1 });
			expect(recent.items.map((item) => item.itemId)).toEqual([reply!.botMessage.messageId]);
			const older = mailbox.history({ ...pair, beforeSequence: recent.nextBeforeSequence });
			expect(older.items.map((item) => item.itemId)).toEqual([first!.botMessage.messageId]);
			expect(older.nextBeforeSequence).toBeUndefined();
			const reverse = mailbox.history({ botId: b.botId, peerBotId: a.botId });
			expect(reverse.items.map((item) => item.itemId)).toEqual([
				first!.botMessage.messageId,
				reply!.botMessage.messageId,
			]);
			const received = reverse.items[0]!;
			expect(received.sessionId).toBe(b.mainSessionId);
			expect(received.botMessage?.files?.[0]?.name).toBe("brief.txt");
			expect(received.botMessage?.files?.[0]?.fileId).not.toBe(older.items[0]?.botMessage?.files?.[0]?.fileId);
		} finally {
			mailbox.close();
		}
	});

	it("rolls back a partial file broadcast and leaves the original available for retry", async () => {
		const { agentDir, bots, a, b, c } = await fixture();
		const mailbox = new BotMailbox(agentDir, bots);
		try {
			const input = { recipientBotIds: [b.botId, c.botId], text: "Review", paths: ["brief.txt"] };
			const source = join(bots.workingDirectory(a.botId), "brief.txt");
			writeFileSync(source, "Original content");
			const attachments = join(agentDir, "attachments");
			mkdirSync(attachments, { recursive: true });
			const blocked = join(attachments, c.mainSessionId);
			writeFileSync(blocked, "Occupied path");
			expect(() => mailbox.enqueue(a.botId, "batch", input)).toThrow();
			expect(mailbox.pendingRecipients()).toEqual([]);
			expect(readdirSync(join(attachments, a.mainSessionId))).toEqual([]);
			expect(readdirSync(join(attachments, b.mainSessionId))).toEqual([]);
			expect(existsSync(source)).toBe(true);
			rmSync(blocked);
			expect(mailbox.enqueue(a.botId, "batch", input)).toHaveLength(2);
		} finally {
			mailbox.close();
		}
	});

	it("preserves SQLite's original error after an automatic rollback and removes both attachment copies", async () => {
		const { agentDir, bots, a, b } = await fixture();
		const mailbox = new BotMailbox(agentDir, bots);
		const [seed] = mailbox.enqueue(a.botId, "seed", {
			recipientBotIds: [b.botId],
			text: "Hello",
			expectsReply: false,
		});
		mailbox.complete(seed!.botMessage.messageId);
		const db = new DatabaseSync(join(agentDir, "bots", ".messages.sqlite"));
		try {
			db.exec(
				"CREATE TRIGGER abort_insert BEFORE INSERT ON deliveries BEGIN SELECT RAISE(ROLLBACK, 'fixture rolled back'); END",
			);
			const source = join(bots.workingDirectory(a.botId), "brief.txt");
			writeFileSync(source, "Brief");
			const input = { recipientBotIds: [b.botId], paths: ["brief.txt"], text: "Review" };
			expect(() => mailbox.enqueue(a.botId, "files", input)).toThrow("fixture rolled back");
			for (const bot of [a, b]) expect(readdirSync(join(agentDir, "attachments", bot.mainSessionId))).toEqual([]);
			expect(mailbox.pendingRecipients()).toEqual([]);
			expect(existsSync(source)).toBe(true);
			db.exec("DROP TRIGGER abort_insert");
			expect(mailbox.enqueue(a.botId, "files", input)).toHaveLength(1);
		} finally {
			db.close();
			mailbox.close();
		}
	});

	it("records one failure for a rejected request and delivers the next message to that Bot", async () => {
		const { agentDir, bots, a, b } = await fixture();
		const attempted: string[] = [];
		let failedId: string;
		const messaging = new BotMessaging(agentDir, bots, async (_botId, run) =>
			run({
				recordBotMessage() {},
				async receiveBotPrompt({ requestId }) {
					attempted.push(requestId);
					if (requestId === failedId) throw new Error("Fixture rejected this prompt");
					return { completion: Promise.resolve(undefined) };
				},
			}),
		);
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const [first] = messaging.mailbox.enqueue(a.botId, "first", { recipientBotIds: [b.botId], text: "First" });
			failedId = first!.botMessage.messageId;
			const [next] = messaging.mailbox.enqueue(a.botId, "second", {
				recipientBotIds: [b.botId],
				text: "Second",
				expectsReply: false,
			});
			messaging.resume();
			await expect.poll(() => messaging.mailbox.pendingRecipients()).toEqual([]);
			expect(attempted[0]).toBe(failedId);
			expect(attempted.filter((id) => id === failedId)).toHaveLength(1);
			expect(attempted).toContain(next!.botMessage.messageId);
			const { items } = messaging.mailbox.history({ botId: a.botId, peerBotId: b.botId });
			const failed = items.filter((item) => item.botMessage?.kind === "failed");
			expect(failed).toHaveLength(1);
			expect(failed[0]?.botMessage?.replyTo?.messageId).toBe(failedId);
			// A restarted worker may obtain different output for an already persisted automatic reply.
			const [replayed] = messaging.mailbox.enqueue(
				b.botId,
				`return:${failedId}`,
				{
					recipientBotIds: [a.botId],
					replyToMessageId: failedId,
					text: "Later result",
				},
				"reply",
			);
			expect(replayed!.botMessage.messageId).toBe(failed[0]!.itemId);
			expect(replayed!.botMessage.kind).toBe("failed");
		} finally {
			messaging.stop();
			await messaging.close();
			log.mockRestore();
		}
	});

	it("keeps an unadmitted message pending while its recipient is busy, then delivers it once", async () => {
		const { agentDir, bots, a, b } = await fixture();
		vi.useFakeTimers();
		const receive = vi
			.fn(async () => ({ completion: Promise.resolve(undefined) }))
			.mockRejectedValueOnce(new AppServerError("BUSY"));
		const messaging = new BotMessaging(agentDir, bots, async (_id, run) =>
			run({ recordBotMessage() {}, receiveBotPrompt: receive }),
		);
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			messaging.mailbox.enqueue(a.botId, "notice", {
				recipientBotIds: [b.botId],
				text: "Reminder",
				expectsReply: false,
			});
			messaging.resume();
			await vi.advanceTimersByTimeAsync(0);
			expect(messaging.mailbox.pendingRecipients()).toEqual([b.botId]);
			await vi.advanceTimersByTimeAsync(5_000);
			expect(receive).toHaveBeenCalledTimes(2);
			expect(messaging.mailbox.pendingRecipients()).toEqual([]);
			expect(messaging.mailbox.history({ botId: a.botId, peerBotId: b.botId }).items).toHaveLength(1);
		} finally {
			messaging.stop();
			await messaging.close();
			log.mockRestore();
			vi.useRealTimers();
		}
	});

	it("retries a failed pending check once and cancels an outstanding retry on shutdown", async () => {
		vi.useFakeTimers();
		const drain = vi.fn(async () => {});
		const pending = vi
			.fn<() => boolean>()
			.mockImplementationOnce(() => {
				throw new Error("Read failed");
			})
			.mockReturnValue(false);
		const workers = new BotDeliveryWorkers(drain, pending);
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			workers.schedule("recipient");
			await workers.settled();
			expect(log).toHaveBeenCalledTimes(1);
			workers.schedule("recipient");
			await vi.advanceTimersByTimeAsync(5_000);
			await workers.settled();
			expect(drain).toHaveBeenCalledTimes(2);
			drain.mockRejectedValueOnce(new Error("Temporary write failure"));
			workers.schedule("recipient");
			await workers.settled();
			workers.stop();
			await vi.advanceTimersByTimeAsync(10_000);
			expect(drain).toHaveBeenCalledTimes(3);
		} finally {
			workers.stop();
			log.mockRestore();
			vi.useRealTimers();
		}
	});
});
