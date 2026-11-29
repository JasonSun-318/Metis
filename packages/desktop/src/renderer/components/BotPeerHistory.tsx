import type { BotView, ClientParams, ClientResult, ItemView, SessionDeliveredFileView } from "@metis/app-protocol";
import { type CSSProperties, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { localeForIntl } from "../i18n.ts";
import { CaretDown, X } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { useBotDirectory } from "./BotDirectoryContext.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";
import { DeliveredFileCards } from "./DeliveredFileCards.tsx";
import { DialogFrame } from "./DialogFrame.tsx";
import { Markdown } from "./Markdown.tsx";
import { messageText } from "./transcript-turn-model.ts";

type Peer = NonNullable<ItemView["botMessage"]>["sender"];
export type ReadBotMessageHistory = (
	input: ClientParams<"bot/messages/history">,
) => Promise<ClientResult<"bot/messages/history">>;

export function BotPeerNotice({
	items,
	bot,
	onOpen,
}: {
	readonly items: readonly ItemView[];
	readonly bot?: BotView;
	readonly onOpen: (peer: Peer) => void;
}) {
	const { t, i18n } = useTranslation();
	const bots = useBotDirectory();
	const first = items[0]!;
	const latest = items.at(-1)!;
	const mail = first.botMessage!;
	const outgoing = mail.sender.botId === bot?.botId;
	const peer = outgoing ? mail.recipient : mail.sender;
	const profile = bots?.botsById.get(peer.botId);
	const name = profile?.name ?? peer.name;
	const grouped = items.length > 1;
	const failed = items.some((item) => item.botMessage?.kind === "failed");
	const reply = mail.kind === "reply";
	const label =
		mail.kind === "failed"
			? "Reply unavailable"
			: outgoing
				? reply
					? "Replied to"
					: "Notified"
				: reply
					? "Reply from"
					: "Message from";
	return (
		<button
			className="bot-peer-notice"
			data-transcript-item={latest.itemId}
			data-group-count={grouped ? items.length : undefined}
			type="button"
			aria-haspopup="dialog"
			aria-label={
				grouped ? t("Open {{count}} messages exchanged with {{name}}", { count: items.length, name }) : undefined
			}
			disabled={!bot}
			onClick={() => onOpen(peer)}
		>
			{grouped ? (
				<>
					<BotIdentityAvatar bot={profile} size={18} paused />
					<strong>{name}</strong>
					<span className="bot-peer-notice-count">
						{t("Exchanged {{count}} messages", { count: items.length })}
					</span>
					{failed && <span className="bot-peer-notice-failed">{t("Reply unavailable")}</span>}
				</>
			) : (
				<>
					<span>{t(label)}</span>
					<BotIdentityAvatar bot={profile} size={18} paused />
					<strong>{name}</strong>
				</>
			)}
			<time dateTime={latest.createdAt}>
				{new Date(latest.createdAt).toLocaleTimeString(localeForIntl(i18n.resolvedLanguage), {
					hour: "2-digit",
					minute: "2-digit",
				})}
			</time>
			<CaretDown aria-hidden="true" size={iconSize.sm} />
		</button>
	);
}

export function BotPeerHistory({
	bot,
	peer,
	anchor,
	liveItems,
	readHistory,
	onOpenFile,
	onPreviewFile,
	onClose,
}: {
	readonly bot: BotView;
	readonly peer: Peer;
	readonly anchor: string;
	readonly liveItems: ReadonlyMap<string, ItemView>;
	readonly readHistory: ReadBotMessageHistory;
	readonly onOpenFile?: (id: string, action: "default" | "reveal") => void;
	readonly onPreviewFile?: (file: SessionDeliveredFileView) => void;
	readonly onClose: () => void;
}) {
	const { t, i18n } = useTranslation();
	const directory = useBotDirectory();
	const locale = localeForIntl(i18n.resolvedLanguage);
	const close = useRef<HTMLButtonElement>(null);
	const selected = useRef<HTMLElement>(null);
	const scroller = useRef<HTMLDivElement>(null);
	const anchored = useRef(false);
	const follow = useRef(false);
	const [history, setHistory] = useState<ItemView[]>([]);
	const [cursor, setCursor] = useState<number>();
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const { botId, mainSessionId } = bot;
	const peerBotId = peer.botId;
	useEffect(() => {
		let active = true;
		const loadAnchor = async () => {
			let beforeSequence: number | undefined;
			do {
				const page = await readHistory({ botId, peerBotId, ...(beforeSequence ? { beforeSequence } : {}) });
				if (!active) return;
				setHistory((current) => [...page.items, ...current]);
				setCursor(page.nextBeforeSequence);
				beforeSequence = page.nextBeforeSequence;
				if (page.items.some((item) => item.itemId === anchor)) break;
			} while (beforeSequence);
		};
		void loadAnchor()
			.catch((cause) => {
				if (active) setError(String(cause));
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [anchor, botId, peerBotId, readHistory]);
	const loadOlder = async () => {
		if (!cursor || loading) return;
		setLoading(true);
		setError("");
		try {
			const page = await readHistory({ botId, peerBotId, beforeSequence: cursor });
			setHistory((current) => [...page.items, ...current]);
			setCursor(page.nextBeforeSequence);
		} catch (cause) {
			setError(String(cause));
		} finally {
			setLoading(false);
		}
	};
	const items = useMemo(() => {
		const byId = new Map(history.map((item) => [item.itemId, item]));
		for (const item of liveItems.values()) {
			const mail = item.botMessage;
			if (
				item.sessionId === mainSessionId &&
				mail &&
				((mail.sender.botId === botId && mail.recipient.botId === peerBotId) ||
					(mail.recipient.botId === botId && mail.sender.botId === peerBotId))
			)
				byId.set(item.itemId, item);
		}
		return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}, [botId, history, liveItems, mainSessionId, peerBotId]);
	const lastId = items.at(-1)?.itemId;
	// biome-ignore lint/correctness/useExhaustiveDependencies(lastId): A new reply follows the reader only at the bottom.
	useLayoutEffect(() => {
		if (loading) return;
		if (!anchored.current && selected.current) {
			selected.current.scrollIntoView?.({ block: "center" });
			anchored.current = true;
			const box = scroller.current;
			if (box) follow.current = box.scrollHeight - box.clientHeight - box.scrollTop < 24;
		} else if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
	}, [loading, lastId]);
	const peerProfile = directory?.botsById.get(peerBotId);
	const peerName = peerProfile?.name ?? peer.name;
	const dayFormatter = useMemo(() => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }), [locale]);
	const dayKeyOf = (iso: string) => {
		const date = new Date(iso);
		return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
	};
	return createPortal(
		<DialogFrame
			className="project-dialog bot-peer-history"
			titleId="bot-peer-history-title"
			cancellable
			initialFocus={close}
			onCancel={onClose}
		>
			<header>
				<div className="bot-peer-history-heading">
					<span aria-hidden="true" className="bot-peer-history-avatars">
						<BotIdentityAvatar bot={peerProfile} paused size={24} />
						<BotIdentityAvatar bot={bot} paused size={24} />
					</span>
					<div className="bot-peer-history-title-group">
						<h2 id="bot-peer-history-title">
							{bot.name} · {peerName}
						</h2>
						{items.length > 0 && (
							<span className="bot-peer-history-count">{t("{{count}} messages", { count: items.length })}</span>
						)}
					</div>
				</div>
				<button type="button" aria-label={t("Close")} onClick={onClose} ref={close}>
					<X size={iconSize.md} />
				</button>
			</header>
			<div
				className="bot-peer-history-scroll"
				ref={scroller}
				style={{ "--bot-peer-self-color": bot.appearance.color } as CSSProperties}
				onScroll={(event) => {
					const box = event.currentTarget;
					follow.current = box.scrollHeight - box.clientHeight - box.scrollTop < 24;
				}}
			>
				{cursor && (
					<button className="button-secondary" type="button" disabled={loading} onClick={() => void loadOlder()}>
						{t("Load older messages")}
					</button>
				)}
				{loading && <output className="bot-peer-history-status">{t("Loading…")}</output>}
				{error && (
					<p className="bot-peer-history-error" role="alert">
						{error}
					</p>
				)}
				{items.map((item, index) => {
					const mail = item.botMessage!;
					const isSelf = mail.sender.botId === botId;
					const sender = directory?.botsById.get(mail.sender.botId);
					const senderProfile = sender ?? (isSelf ? bot : peerProfile);
					const currentDayKey = dayKeyOf(item.createdAt);
					const previousDayKey = index > 0 ? dayKeyOf(items[index - 1]!.createdAt) : null;
					const showDay = previousDayKey !== currentDayKey;
					const createdDate = new Date(item.createdAt);
					return (
						<Fragment key={item.itemId}>
							{showDay && (
								<div className="bot-peer-history-day">
									<time dateTime={item.createdAt}>{dayFormatter.format(createdDate)}</time>
								</div>
							)}
							<article
								ref={item.itemId === anchor ? selected : undefined}
								data-selected={item.itemId === anchor || undefined}
								data-side={isSelf ? "outgoing" : "incoming"}
							>
								<span className="bot-peer-history-avatar">
									<BotIdentityAvatar bot={senderProfile} size={32} paused />
								</span>
								<div className="bot-peer-history-bubble-wrap">
									<div className="bot-peer-history-meta">
										<strong>{sender?.name ?? mail.sender.name}</strong>
										<time dateTime={item.createdAt}>
											{createdDate.toLocaleTimeString(locale, {
												hour: "2-digit",
												minute: "2-digit",
											})}
										</time>
									</div>
									<div className="bot-peer-history-bubble">
										{mail.replyTo && (
											<blockquote className="bot-peer-history-reply">
												{t("In reply to {{message}}", { message: mail.replyTo.excerpt })}
											</blockquote>
										)}
										{mail.kind === "failed" ? (
											<p className="bot-peer-history-failed">
												{t("The Bot could not complete this request.")}
											</p>
										) : (
											<div className="turn-answer bot-peer-history-markdown">
												<Markdown text={messageText(item)} />
											</div>
										)}
										{mail.files && onOpenFile && (
											<DeliveredFileCards
												files={mail.files}
												onOpen={onOpenFile}
												onPreview={
													onPreviewFile &&
													((file) => {
														onClose();
														onPreviewFile(file);
													})
												}
											/>
										)}
									</div>
								</div>
							</article>
						</Fragment>
					);
				})}
			</div>
		</DialogFrame>,
		document.body,
	);
}
