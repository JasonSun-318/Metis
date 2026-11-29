import type { BotGroupMessageView, BotGroupView, ClientResult } from "@metis/app-protocol";
import { useCallback, useEffect, useState } from "react";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";

export function useBotGroups(api: MetisDesktopApi, epoch: string | null, onError: (error: unknown) => void) {
	const [groups, setGroups] = useState<BotGroupView[]>([]);
	const merge = useCallback((items: readonly BotGroupView[]) => {
		setGroups((previous) => {
			const next = new Map(previous.map((group) => [group.groupId, group]));
			for (const item of items) {
				const current = next.get(item.groupId);
				if (!current) next.set(item.groupId, item);
				else {
					const members = current.memberIds.length > item.memberIds.length ? current.memberIds : item.memberIds;
					const lastMessageAt =
						(current.lastMessageAt ?? "") > (item.lastMessageAt ?? "")
							? current.lastMessageAt
							: item.lastMessageAt;
					next.set(item.groupId, { ...item, memberIds: members, lastMessageAt });
				}
			}
			return [...next.values()];
		});
	}, []);
	useEffect(() => {
		setGroups([]);
		if (!epoch) return;
		let active = true;
		const load = async () => {
			let afterGroupId: string | undefined;
			do {
				const page: ClientResult<"bot/group/list"> = await api.listBotGroups(afterGroupId ? { afterGroupId } : {});
				if (!active) return;
				merge(page.groups);
				afterGroupId = page.nextAfterGroupId;
			} while (afterGroupId);
		};
		void load().catch((error) => {
			if (active) onError(error);
		});
		return () => {
			active = false;
		};
	}, [api, epoch, merge, onError]);
	return { groups, merge };
}

export function useBotGroupHistory(api: MetisDesktopApi, groupId: string, epoch: string | null) {
	const [messages, setMessages] = useState<BotGroupMessageView[]>([]);
	const [cursor, setCursor] = useState<number>();
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const merge = useCallback((items: readonly BotGroupMessageView[]) => {
		setMessages((last) => {
			const byId = new Map(last.map((message) => [message.messageId, message]));
			for (const item of items) byId.set(item.messageId, item);
			return [...byId.values()].sort((a, b) => a.sequence - b.sequence);
		});
	}, []);
	useEffect(() => {
		if (!epoch) return;
		let active = true;
		setLoading(true);
		setError(null);
		const unsubscribe = api.subscribe((event) => {
			if (event.type !== "app-server" || "id" in event.envelope) return;
			for (const change of event.envelope.params.events) {
				if (change.type === "bot/group/changed" && change.group.groupId === groupId && change.message)
					merge([change.message]);
			}
		});
		void api
			.readBotGroupHistory({ groupId })
			.then((page) => {
				if (!active) return;
				merge(page.messages);
				setCursor(page.nextBeforeSequence);
			})
			.catch((cause: unknown) => {
				if (active) setError(String(cause));
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
			unsubscribe();
		};
	}, [api, epoch, groupId, merge]);
	const loadOlder = async () => {
		if (loading || !cursor) return;
		setLoading(true);
		setError(null);
		try {
			const page = await api.readBotGroupHistory({ groupId, beforeSequence: cursor });
			merge(page.messages);
			setCursor(page.nextBeforeSequence);
		} catch (cause) {
			setError(String(cause));
		} finally {
			setLoading(false);
		}
	};
	return { messages, merge, loading, error, hasOlder: cursor !== undefined, loadOlder };
}
