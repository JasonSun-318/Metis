import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import {
	type BotGroupMessageView,
	BotGroupMessageViewSchema,
	type BotGroupView,
	type ClientParams,
	type ClientResult,
	MAX_BOT_GROUP_MEMBERS,
	MAX_NAME_UTF16_UNITS,
	resolveBotGroupMentions,
} from "@metis/app-protocol";
import { ensureRealDirectoryDurablySync, identifyRuntimeRequest } from "@metis/coding-agent/host";
import { Compile } from "typebox/compile";
import type { BotService } from "./bot-service.ts";
import { botStorageTransaction } from "./bot-storage-transaction.ts";
import { AppServerError } from "./session-runtime-host.ts";

type Row = Record<string, SQLOutputValue>;

const groupSummaryQuery = `SELECT id, name, created,
	(SELECT json_group_array(bot_id ORDER BY rowid) FROM members WHERE group_id = groups.id) AS member_ids,
	(SELECT json_extract(data, '$.createdAt') FROM messages WHERE group_id = groups.id ORDER BY seq DESC LIMIT 1) AS last_message
	FROM groups`;

function groupOf(row: Row): BotGroupView {
	return {
		groupId: String(row.id),
		name: String(row.name),
		createdAt: String(row.created),
		memberIds: JSON.parse(String(row.member_ids)),
		...(row.last_message ? { lastMessageAt: String(row.last_message) } : {}),
	};
}

const validateMessage = Compile(BotGroupMessageViewSchema);
function messageOf(row: Row): BotGroupMessageView {
	const data: unknown = { ...JSON.parse(String(row.data)), sequence: Number(row.seq) };
	if (!validateMessage.Check(data)) throw new AppServerError("SESSION_CORRUPT");
	return data;
}

export interface GroupDelivery {
	readonly groupId: string;
	readonly groupName: string;
	readonly botId: string;
	readonly deliveryId: string;
	readonly request: BotGroupMessageView;
}

export class BotGroupStore {
	private database?: DatabaseSync;
	private readonly path: string;
	private readonly bots: BotService;
	constructor(agentDir: string, bots: BotService) {
		this.path = join(agentDir, "bots", ".groups.sqlite");
		this.bots = bots;
	}

	private get db(): DatabaseSync {
		if (this.database) return this.database;
		ensureRealDirectoryDurablySync(dirname(this.path));
		const db = new DatabaseSync(this.path);
		db.exec(`CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, created TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS members (group_id TEXT NOT NULL, bot_id TEXT NOT NULL, session_id TEXT NOT NULL UNIQUE, PRIMARY KEY (group_id, bot_id));
			CREATE TABLE IF NOT EXISTS messages (seq INTEGER PRIMARY KEY, group_id TEXT NOT NULL, id TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
			CREATE INDEX IF NOT EXISTS messages_by_group ON messages(group_id, seq);
			CREATE TABLE IF NOT EXISTS pending (delivery_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, request_seq INTEGER NOT NULL);
			CREATE INDEX IF NOT EXISTS pending_by_session ON pending(session_id, request_seq);
			CREATE INDEX IF NOT EXISTS pending_by_request ON pending(request_seq);
			CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, hash TEXT NOT NULL);`);
		this.database = db;
		return db;
	}

	private mutate<T>(method: string, input: { requestId: string }, replay: () => T, write: () => T) {
		const { requestHash } = identifyRuntimeRequest(method, input.requestId, input);
		return botStorageTransaction(this.db, () => {
			const previous = this.db.prepare("SELECT hash FROM receipts WHERE id = ?").get(input.requestId);
			if (previous) {
				if (previous.hash !== requestHash)
					throw new AppServerError("REQUEST_ID_REUSED", { requestId: input.requestId });
				return { value: replay(), replayed: true };
			}
			const value = write();
			this.db.prepare("INSERT INTO receipts VALUES (?, ?)").run(input.requestId, requestHash);
			return { value, replayed: false };
		});
	}

	members(groupId: string) {
		if (!existsSync(this.path)) return [];
		return this.db
			.prepare("SELECT bot_id, session_id FROM members WHERE group_id = ? ORDER BY rowid")
			.all(groupId)
			.map((row) => ({ botId: String(row.bot_id), sessionId: String(row.session_id) }));
	}

	get(groupId: string): BotGroupView {
		if (!existsSync(this.path)) throw new AppServerError("NOT_FOUND");
		const row = this.db.prepare(`${groupSummaryQuery} WHERE id = ?`).get(groupId);
		if (!row) throw new AppServerError("NOT_FOUND");
		return groupOf(row);
	}

	list({ afterGroupId, limit = 100 }: ClientParams<"bot/group/list">): ClientResult<"bot/group/list"> {
		if (!existsSync(this.path)) return { groups: [] };
		const rows = this.db
			.prepare(`${groupSummaryQuery} WHERE id > ? ORDER BY id LIMIT ?`)
			.all(afterGroupId ?? "", limit + 1);
		const groups = rows.slice(0, limit).map(groupOf);
		return { groups, ...(rows.length > limit ? { nextAfterGroupId: groups.at(-1)!.groupId } : {}) };
	}

	private insertMembers(groupId: string, ids: readonly string[]): void {
		const insert = this.db.prepare("INSERT INTO members VALUES (?, ?, ?) ON CONFLICT(group_id, bot_id) DO NOTHING");
		for (const id of ids) insert.run(groupId, id, randomUUID());
	}

	create(input: ClientParams<"bot/group/create">) {
		return this.mutate(
			"bot/group/create",
			input,
			() => this.get(input.requestId),
			() => {
				const members = input.memberIds.map((id) => this.bots.get(id));
				let name = input.name?.trim();
				if (!name) {
					name = members[0]!.name;
					for (const member of members.slice(1)) {
						if (name.length + 1 + member.name.length > MAX_NAME_UTF16_UNITS) break;
						name += `、${member.name}`;
					}
				}
				this.db.prepare("INSERT INTO groups VALUES (?, ?, ?)").run(input.requestId, name, new Date().toISOString());
				this.insertMembers(input.requestId, input.memberIds);
				return this.get(input.requestId);
			},
		);
	}

	addMembers(input: ClientParams<"bot/group/addMembers">) {
		return this.mutate(
			"bot/group/addMembers",
			input,
			() => this.get(input.groupId),
			() => {
				const group = this.get(input.groupId);
				if (new Set([...group.memberIds, ...input.memberIds]).size > MAX_BOT_GROUP_MEMBERS)
					throw new AppServerError("INVALID_PARAMS");
				for (const id of input.memberIds) this.bots.get(id);
				this.insertMembers(input.groupId, input.memberIds);
				return this.get(input.groupId);
			},
		);
	}

	private append(groupId: string, data: Omit<BotGroupMessageView, "sequence">): BotGroupMessageView {
		const row = this.db
			.prepare("INSERT INTO messages(group_id, id, data) VALUES (?, ?, ?)")
			.run(groupId, data.messageId, JSON.stringify(data));
		return { ...data, sequence: Number(row.lastInsertRowid) };
	}

	send(input: ClientParams<"bot/group/send">) {
		return this.mutate(
			"bot/group/send",
			input,
			() => {
				const row = this.db.prepare("SELECT seq,data FROM messages WHERE id = ?").get(input.requestId);
				if (!row) throw new AppServerError("SESSION_CORRUPT");
				return messageOf(row);
			},
			() => {
				const members = this.members(input.groupId);
				if (!members.length) throw new AppServerError("NOT_FOUND");
				const text = input.text.trim();
				const peers = members.map(({ botId }) => ({ botId, name: this.bots.get(botId).name }));
				const mentions = resolveBotGroupMentions(text, peers);
				const ids = new Set([...(input.mentionIds ?? []), ...mentions.ids]);
				const mentioned = peers.filter(({ botId }) => ids.has(botId));
				if ((!text && !ids.size) || mentions.unresolved || mentioned.length !== ids.size)
					throw new AppServerError("INVALID_PARAMS");
				const message = this.append(input.groupId, {
					messageId: input.requestId,
					createdAt: new Date().toISOString(),
					author: { kind: "user" },
					text,
					...(mentioned.length ? { mentions: mentioned } : {}),
				});
				const insert = this.db.prepare("INSERT INTO pending VALUES (?, ?, ?)");
				for (const member of members) {
					if (!ids.size || ids.has(member.botId)) insert.run(randomUUID(), member.sessionId, message.sequence);
				}
				return message;
			},
		);
	}

	history({
		groupId,
		beforeSequence,
		limit = 32,
	}: ClientParams<"bot/group/history">): ClientResult<"bot/group/history"> {
		if (!existsSync(this.path) || !this.db.prepare("SELECT 1 FROM groups WHERE id = ?").get(groupId))
			throw new AppServerError("NOT_FOUND");
		const rows = this.db
			.prepare("SELECT seq,data FROM messages WHERE group_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?")
			.all(groupId, beforeSequence ?? Number.MAX_SAFE_INTEGER, limit + 1);
		const messages = rows.slice(0, limit).reverse().map(messageOf);
		return { messages, ...(rows.length > limit ? { nextBeforeSequence: messages[0]!.sequence } : {}) };
	}

	pendingSessions(requestSequence?: number): string[] {
		if (!existsSync(this.path)) return [];
		const rows =
			requestSequence === undefined
				? this.db.prepare("SELECT DISTINCT session_id FROM pending").all()
				: this.db.prepare("SELECT session_id FROM pending WHERE request_seq = ?").all(requestSequence);
		return rows.map((row) => String(row.session_id));
	}

	next(sessionId: string): GroupDelivery | undefined {
		const row = this.db
			.prepare(`SELECT p.delivery_id, m.seq, m.data, m.group_id, g.name, b.bot_id FROM pending p
			JOIN messages m ON m.seq = p.request_seq JOIN groups g ON g.id = m.group_id
			JOIN members b ON b.session_id = p.session_id
			WHERE p.session_id = ? ORDER BY p.request_seq LIMIT 1`)
			.get(sessionId);
		return (
			row && {
				groupId: String(row.group_id),
				groupName: String(row.name),
				botId: String(row.bot_id),
				deliveryId: String(row.delivery_id),
				request: messageOf(row),
			}
		);
	}

	finish(work: GroupDelivery, text: string | undefined): BotGroupMessageView {
		return botStorageTransaction(this.db, () => {
			const bot = this.bots.get(work.botId);
			const reply = this.append(work.groupId, {
				messageId: work.deliveryId,
				createdAt: new Date().toISOString(),
				author: { kind: "bot", botId: bot.botId, name: bot.name },
				replyToMessageId: work.request.messageId,
				text: text ?? "",
				...(!text ? { failed: true } : {}),
			});
			this.db.prepare("DELETE FROM pending WHERE delivery_id = ?").run(work.deliveryId);
			return reply;
		});
	}

	close(): void {
		this.database?.close();
	}
}
