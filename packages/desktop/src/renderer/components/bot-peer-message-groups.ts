import type { ItemView } from "@metis/app-protocol";

export interface BotPeerMessageRow {
	readonly key: string;
	readonly itemIds: string[];
}

function peerId(item: ItemView, botId: string): string | undefined {
	const mail = item.botMessage;
	if (!mail) return undefined;
	if (mail.sender.botId === botId && mail.recipient.botId !== botId) return mail.recipient.botId;
	if (mail.recipient.botId === botId && mail.sender.botId !== botId) return mail.sender.botId;
	return undefined;
}

function incomingWithFiles(item: ItemView, botId: string): boolean {
	const mail = item.botMessage;
	return !!mail && mail.recipient.botId === botId && (mail.files?.length ?? 0) > 0;
}

function sameDay(left: ItemView, right: ItemView): boolean {
	return new Date(left.createdAt).toDateString() === new Date(right.createdAt).toDateString();
}

function itemsFor(row: BotPeerMessageRow, itemsById: ReadonlyMap<string, ItemView>): ItemView[] | undefined {
	const items = row.itemIds.map((id) => itemsById.get(id));
	return items.every((item): item is ItemView => item !== undefined) ? items : undefined;
}

function rowPeer(items: readonly ItemView[], botId: string): string | undefined {
	if (!items.length || items.some((item) => !item.botMessage)) return undefined;
	const first = peerId(items[0]!, botId);
	return first && items.every((item) => peerId(item, botId) === first) ? first : undefined;
}

function linkReplies(
	rows: readonly BotPeerMessageRow[],
	itemsById: ReadonlyMap<string, ItemView>,
	botId: string,
): BotPeerMessageRow[] {
	const linked: BotPeerMessageRow[] = [];
	const requests = new Map<string, string>();
	for (const row of rows) {
		const items = itemsFor(row, itemsById);
		const item = items?.length === 1 ? items[0] : undefined;
		const mail = item?.botMessage;
		const replyTo = mail && (mail.kind === "reply" || mail.kind === "failed") ? mail.replyTo?.messageId : undefined;
		const requestKey = replyTo ? requests.get(replyTo) : undefined;
		const targetIndex = requestKey === undefined ? -1 : linked.findIndex((candidate) => candidate.key === requestKey);
		const target = targetIndex < 0 ? undefined : linked[targetIndex];
		const targetItems = target ? itemsFor(target, itemsById) : undefined;
		if (
			item &&
			target &&
			targetItems &&
			!incomingWithFiles(item, botId) &&
			rowPeer([...targetItems, item], botId) &&
			!targetItems.some((candidate) => incomingWithFiles(candidate, botId)) &&
			sameDay(targetItems[0]!, item)
		) {
			const merged = { ...target, itemIds: [...target.itemIds, item.itemId] };
			linked.splice(targetIndex, 1);
			linked.push(merged);
			continue;
		}
		linked.push(row);
		if (item && mail?.kind === "request" && !incomingWithFiles(item, botId)) requests.set(mail.messageId, row.key);
	}
	return linked;
}

export function groupBotPeerMessageRows(
	rows: readonly BotPeerMessageRow[],
	itemsById: ReadonlyMap<string, ItemView>,
	botId?: string,
): BotPeerMessageRow[] {
	if (!botId) return [...rows];
	const grouped: BotPeerMessageRow[] = [];
	let run: { row: BotPeerMessageRow; items: ItemView[]; peer: string }[] = [];
	const closeRun = () => {
		const byPeer = new Map<string, { row: BotPeerMessageRow; itemIds: string[] }>();
		for (const entry of run) {
			let group = byPeer.get(entry.peer);
			if (!group) {
				group = { row: entry.row, itemIds: [] };
				byPeer.set(entry.peer, group);
			}
			group.itemIds.push(...entry.row.itemIds);
		}
		for (const group of byPeer.values())
			grouped.push(
				group.itemIds.length === group.row.itemIds.length
					? group.row
					: { key: group.row.key, itemIds: group.itemIds },
			);
		run = [];
	};
	for (const row of linkReplies(rows, itemsById, botId)) {
		const items = itemsFor(row, itemsById);
		const peer = items ? rowPeer(items, botId) : undefined;
		if (!items || !peer || items.some((item) => incomingWithFiles(item, botId))) {
			closeRun();
			grouped.push(row);
			continue;
		}
		if (run.length && !sameDay(run.at(-1)!.items.at(-1)!, items[0]!)) closeRun();
		run.push({ row, items, peer });
	}
	closeRun();
	return grouped;
}
