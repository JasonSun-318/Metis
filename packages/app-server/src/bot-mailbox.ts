import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import type { ClientParams, ClientResult } from "@metis/app-protocol";
import {
	ensureRealDirectoryDurablySync,
	identifyRuntimeRequest,
	importSessionAttachments,
	removeSessionAttachment,
} from "@metis/coding-agent/host";
import { Compile } from "typebox/compile";
import {
	type BotDelivery,
	BotDeliverySchema,
	botMessageForPeer,
	projectBotMessage,
	type SendBotMessage,
} from "./bot-message.ts";
import type { BotService } from "./bot-service.ts";
import { botStorageTransaction } from "./bot-storage-transaction.ts";

const validator = Compile(BotDeliverySchema);
function readDelivery(row: Record<string, SQLOutputValue>): BotDelivery {
	const value: unknown = JSON.parse(String(row.payload));
	if (!validator.Check(value)) throw new Error("Invalid persisted Bot delivery");
	return value;
}

export class BotMailbox {
	private readonly path: string;
	private database?: DatabaseSync;

	private readonly agentDir: string;
	private readonly bots: BotService;

	constructor(agentDir: string, bots: BotService) {
		this.agentDir = agentDir;
		this.bots = bots;
		this.path = join(agentDir, "bots", ".messages.sqlite");
	}

	private get db(): DatabaseSync {
		if (this.database) return this.database;
		ensureRealDirectoryDurablySync(dirname(this.path));
		const db = new DatabaseSync(this.path);
		db.exec(`CREATE TABLE IF NOT EXISTS deliveries (
			id TEXT PRIMARY KEY, batch TEXT NOT NULL, request_hash TEXT NOT NULL, recipient TEXT NOT NULL, reply_to TEXT UNIQUE,
			payload TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0
		);
		CREATE INDEX IF NOT EXISTS deliveries_pair ON deliveries(recipient, json_extract(payload, '$.botMessage.sender.botId'));
		CREATE INDEX IF NOT EXISTS deliveries_batch ON deliveries(batch);
		CREATE INDEX IF NOT EXISTS deliveries_pending ON deliveries(recipient) WHERE completed = 0;`);
		this.database = db;
		return db;
	}

	history({
		botId,
		peerBotId,
		beforeSequence = Number.MAX_SAFE_INTEGER,
		limit = 32,
	}: ClientParams<"bot/messages/history">): ClientResult<"bot/messages/history"> {
		const { mainSessionId } = this.bots.get(botId);
		if (!existsSync(this.path)) return { items: [] };
		const rows = this.db
			.prepare(`SELECT rowid AS seq, payload FROM deliveries
			WHERE rowid < ? AND ((recipient = ? AND json_extract(payload, '$.botMessage.sender.botId') = ?)
			OR (recipient = ? AND json_extract(payload, '$.botMessage.sender.botId') = ?))
			ORDER BY rowid DESC LIMIT ?`)
			.all(beforeSequence, botId, peerBotId, peerBotId, botId, limit + 1);
		const page = rows.slice(0, limit).reverse();
		const items = page.map((row) => projectBotMessage(mainSessionId, botMessageForPeer(readDelivery(row), botId)));
		return { items, ...(rows.length > limit ? { nextBeforeSequence: Number(page[0]!.seq) } : {}) };
	}

	pendingRecipients(): string[] {
		if (!existsSync(this.path)) return [];
		return this.db
			.prepare("SELECT DISTINCT recipient FROM deliveries WHERE completed = 0")
			.all()
			.map((row) => String(row.recipient));
	}

	next(recipient: string): BotDelivery | undefined {
		const row = this.db
			.prepare("SELECT payload FROM deliveries WHERE recipient = ? AND completed = 0 ORDER BY rowid LIMIT 1")
			.get(recipient);
		return row && readDelivery(row);
	}

	complete(messageId: string): void {
		this.db.prepare("UPDATE deliveries SET completed = 1 WHERE id = ?").run(messageId);
	}

	private lookup(column: "id" | "reply_to", id: string): BotDelivery | undefined {
		const row = this.db.prepare(`SELECT payload FROM deliveries WHERE ${column} = ?`).get(id);
		return row && readDelivery(row);
	}

	enqueue(senderId: string, callKey: string, input: SendBotMessage, automatic?: "reply" | "failed"): BotDelivery[] {
		const { recipientBotIds, replyToMessageId, paths = [] } = input;
		const text = input.text.trim();
		if (!text) throw new Error("Bot message text is required");
		if (recipientBotIds.includes(senderId)) throw new Error("Choose a Bot other than yourself");
		const batch = createHash("sha256")
			.update(JSON.stringify([senderId, callKey]))
			.digest("hex");
		const { requestHash } = identifyRuntimeRequest("bot/send", batch, input);
		// Generated replies are identified by their original request below, even if a retry produces different text.
		if (!automatic) {
			const previous = this.db
				.prepare("SELECT payload, request_hash FROM deliveries WHERE batch = ? ORDER BY rowid")
				.all(batch);
			if (previous.length) {
				if (previous[0]!.request_hash !== requestHash)
					throw new Error("This Bot tool call was already used for a different message");
				return previous.map(readDelivery);
			}
		}
		const sender = this.bots.get(senderId);
		const recipients = recipientBotIds.map((id) => this.bots.get(id));
		let original: BotDelivery | undefined;
		if (replyToMessageId) {
			original = this.lookup("id", replyToMessageId);
			if (
				original?.botMessage.kind !== "request" ||
				original.botMessage.recipient.botId !== senderId ||
				recipients.length !== 1 ||
				recipients[0]!.botId !== original.botMessage.sender.botId ||
				input.expectsReply === true
			) {
				throw new Error("Reply only to a request addressed to you, with its original sender as the sole recipient");
			}
			const answered = this.lookup("reply_to", replyToMessageId);
			if (answered) {
				if (automatic) return [answered];
				throw new Error("This request already has a reply");
			}
		}
		const kind = original ? (automatic ?? "reply") : input.expectsReply === false ? "notification" : "request";
		const createdAt = new Date().toISOString();
		const created: { sessionId: string; path: string }[] = [];
		const cwd = paths.length ? this.bots.workingDirectory(senderId) : this.agentDir;
		const copy = (sessionId: string, attachments: Parameters<typeof importSessionAttachments>[0]["attachments"]) =>
			importSessionAttachments({
				agentDir: this.agentDir,
				sessionId,
				cwd,
				attachments,
				key: batch,
				onFileCreated: (path) => created.push({ sessionId, path }),
			});
		try {
			return botStorageTransaction(this.db, () => {
				const snapshots = paths.length
					? copy(
							sender.mainSessionId,
							paths.map((path) => ({ path })),
						)
					: [];
				const deliveries = recipients.map((recipient) => {
					const messageId = createHash("sha256")
						.update(JSON.stringify([batch, recipient.botId]))
						.digest("hex");
					const files = snapshots.length ? copy(recipient.mainSessionId, snapshots) : [];
					const delivery: BotDelivery = {
						botMessage: {
							messageId,
							kind,
							sender: { botId: senderId, name: sender.name },
							recipient: { botId: recipient.botId, name: recipient.name },
							...(original
								? {
										replyTo: {
											messageId: original.botMessage.messageId,
											excerpt: Array.from(original.text).slice(0, 160).join(""),
										},
									}
								: {}),
						},
						text,
						createdAt,
						files,
						senderFiles: snapshots,
					};
					this.db
						.prepare(
							"INSERT INTO deliveries(id, batch, request_hash, recipient, reply_to, payload) VALUES (?, ?, ?, ?, ?, ?)",
						)
						.run(
							messageId,
							batch,
							requestHash,
							recipient.botId,
							replyToMessageId ?? null,
							JSON.stringify(delivery),
						);
					return delivery;
				});
				return deliveries;
			});
		} catch (error) {
			for (const file of created) removeSessionAttachment(this.agentDir, file.sessionId, file.path);
			throw error;
		}
	}

	close(): void {
		this.database?.close();
		this.database = undefined;
	}
}
