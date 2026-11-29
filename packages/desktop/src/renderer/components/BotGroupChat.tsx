import { type BotGroupView, type BotView, MAX_BOT_GROUP_MEMBERS, resolveBotGroupMentions } from "@metis/app-protocol";
import {
	type FormEvent,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { useBotGroupHistory } from "../hooks/use-bot-groups.ts";
import { localeForIntl } from "../i18n.ts";
import { ArrowUp, Plus, X } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { BotGroupAvatar } from "./BotGroupAvatar.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";
import { Markdown } from "./Markdown.tsx";

interface GroupChatProps {
	readonly api: MetisDesktopApi;
	readonly bots: ReadonlyMap<string, BotView>;
	readonly epoch: string | null;
	readonly children?: ReactNode;
	readonly hideHeader?: boolean;
	readonly onAdd: () => void;
}

interface GroupDraft {
	text: string;
	mentions: string[];
	requestId: string;
}

export function BotGroupWorkspace({ group, ...props }: GroupChatProps & { group?: BotGroupView }) {
	const [drafts, setDrafts] = useState(new Map<string, GroupDraft>());
	if (!group) return null;
	const id = group.groupId;
	const draft = drafts.get(id);
	return (
		<BotGroupChat
			key={id}
			{...props}
			group={group}
			value={draft}
			onChange={(text, mentions) => {
				const next = { text, mentions, requestId: crypto.randomUUID() };
				setDrafts((last) => new Map(last).set(id, next));
			}}
			onSent={() =>
				setDrafts((last) => {
					if (last.get(id) !== draft) return last;
					const next = new Map(last);
					next.delete(id);
					return next;
				})
			}
		/>
	);
}

function BotGroupChat({
	api,
	children,
	group,
	bots,
	epoch,
	hideHeader = false,
	onAdd,
	value,
	onChange,
	onSent,
}: GroupChatProps & {
	group: BotGroupView;
	value: GroupDraft | undefined;
	onChange: (text: string, mentions: string[]) => void;
	onSent: () => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = localeForIntl(i18n.resolvedLanguage);
	const history = useBotGroupHistory(api, group.groupId, epoch);
	const draft = value?.text ?? "";
	const mentions = value?.mentions ?? [];
	const [caret, setCaret] = useState<number | null>(null);
	const [choice, setChoice] = useState(0);
	const [sending, setSending] = useState(false);
	const text = draft.trim();
	const canSend = !!value && !!epoch && !sending && (text.length > 0 || mentions.length > 0);
	const [error, setError] = useState<string | null>(null);
	const input = useRef<HTMLTextAreaElement>(null);
	const transcript = useRef<HTMLDivElement>(null);
	const atBottom = useRef(true);
	const members = group.memberIds.flatMap((id) => bots.get(id) ?? []);
	const fragment = caret === null ? null : /(?<![a-zA-Z0-9._%+-])[@＠]([^\s@＠]*)$/u.exec(draft.slice(0, caret));
	const choices = fragment
		? members.filter(
				(bot) => !mentions.includes(bot.botId) && bot.name.toLowerCase().includes(fragment[1]!.toLowerCase()),
			)
		: [];
	const tail = history.messages.at(-1)?.sequence;
	const messagesById = useMemo(
		() => new Map(history.messages.map((message) => [message.messageId, message])),
		[history.messages],
	);
	useLayoutEffect(() => {
		if (tail !== undefined && atBottom.current && transcript.current)
			transcript.current.scrollTop = transcript.current.scrollHeight;
	}, [tail]);
	// Keep the group textarea auto-sized to its content without an ugly manual resize grip.
	// biome-ignore lint/correctness/useExhaustiveDependencies(draft): Recalculate textarea height whenever the draft text changes.
	useEffect(() => {
		const el = input.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(180, Math.max(40, el.scrollHeight))}px`;
	}, [draft]);
	const pick = (bot: BotView) => {
		if (!fragment || caret === null) return;
		const offset = caret - fragment[1]!.length - 1;
		onChange(draft.slice(0, offset) + draft.slice(caret), [...mentions, bot.botId]);
		setCaret(null);
		setChoice(0);
		requestAnimationFrame(() => {
			input.current?.focus();
			input.current?.setSelectionRange(offset, offset);
		});
	};
	const insertMentionTrigger = () => {
		const el = input.current;
		const pos = el?.selectionStart ?? draft.length;
		const before = draft.slice(0, pos);
		const needsSpace = before.length > 0 && !/\s$/u.test(before);
		const insertion = needsSpace ? " @" : "@";
		const nextDraft = `${before}${insertion}${draft.slice(pos)}`;
		const nextCaret = pos + insertion.length;
		onChange(nextDraft, mentions);
		setCaret(nextCaret);
		setChoice(0);
		setError(null);
		requestAnimationFrame(() => {
			input.current?.focus();
			input.current?.setSelectionRange(nextCaret, nextCaret);
		});
	};
	const send = async () => {
		if (!canSend) return;
		const parsed = resolveBotGroupMentions(text, members);
		if (parsed.unresolved) {
			setError(t("Choose a group member for @{{name}}.", { name: parsed.unresolved }));
			return;
		}
		setSending(true);
		setError(null);
		try {
			const { message } = await api.sendBotGroupMessage({
				groupId: group.groupId,
				requestId: value.requestId,
				text,
				...(mentions.length ? { mentionIds: mentions } : {}),
			});
			atBottom.current = true;
			history.merge([message]);
			onSent();
			setCaret(null);
		} catch (cause) {
			setError(String(cause));
		} finally {
			setSending(false);
			input.current?.focus();
		}
	};
	const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
		if (choices.length) {
			if (e.key === "Escape") {
				setCaret(null);
				e.preventDefault();
				return;
			}
			if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				setChoice((choice + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
				e.preventDefault();
				return;
			}
			if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
				e.preventDefault();
				pick(choices[choice] ?? choices[0]!);
				return;
			}
		}
		if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			void send();
		}
	};
	const names = (ids: readonly string[]) => ids.map((id) => bots.get(id)?.name ?? id);
	const unmentionedCount = members.filter((bot) => !mentions.includes(bot.botId)).length;
	return (
		<section className="bot-group-chat" aria-label={t("Group chat")}>
			{!hideHeader && (
				<header className="bot-group-header">
					<div className="bot-group-header-identity">
						<BotGroupAvatar bots={bots} group={group} size={32} />
						<div className="bot-group-header-copy">
							<h2>{group.name}</h2>
							<span>{names(group.memberIds).join(" · ")}</span>
						</div>
					</div>
					{members.length < bots.size && group.memberIds.length < MAX_BOT_GROUP_MEMBERS && (
						<button className="button-secondary bot-group-add-button" type="button" onClick={onAdd}>
							<Plus aria-hidden="true" size={iconSize.sm} />
							{t("Add members")}
						</button>
					)}
				</header>
			)}
			<div
				className="bot-group-transcript"
				role="log"
				aria-label={t("Group messages")}
				ref={transcript}
				onScroll={(e) => {
					const node = e.currentTarget;
					atBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 64;
				}}
			>
				{history.hasOlder && (
					<button
						type="button"
						className="button-secondary"
						disabled={history.loading}
						onClick={() => void history.loadOlder()}
					>
						{t("Load earlier messages")}
					</button>
				)}
				{!history.loading && history.messages.length === 0 && (
					<div className="bot-group-empty">
						<BotGroupAvatar bots={bots} group={group} size={52} />
						<strong>{group.name}</strong>
						<p>{t("Send a message to chat with all members, or type @ to mention a specific bot.")}</p>
					</div>
				)}
				{history.messages.map((message) => {
					const timeLabel = new Date(message.createdAt).toLocaleTimeString(locale, {
						hour: "2-digit",
						minute: "2-digit",
					});
					const replyExcerpt = message.replyToMessageId
						? t("In reply to {{message}}", {
								message: messagesById.get(message.replyToMessageId)?.text.slice(0, 100) ?? t("Group message"),
							})
						: null;
					if (message.author.kind === "user") {
						return (
							<article key={message.messageId} className="bot-group-message" data-author="user">
								<header>
									{message.mentions && message.mentions.length > 0 && (
										<span className="bot-group-message-mentions">
											{message.mentions.map(({ name }) => `@${name}`).join(" ")}
										</span>
									)}
									<time dateTime={message.createdAt}>{timeLabel}</time>
								</header>
								{replyExcerpt && <small className="bot-group-reply">{replyExcerpt}</small>}
								<p className="bot-group-user-bubble">{message.text}</p>
							</article>
						);
					}
					return (
						<article key={message.messageId} className="bot-group-message" data-author="bot">
							<span className="bot-group-message-avatar">
								<BotIdentityAvatar bot={bots.get(message.author.botId)} size={32} paused />
							</span>
							<div className="bot-group-message-body">
								<header>
									<strong>{message.author.name}</strong>
									{message.mentions && message.mentions.length > 0 && (
										<span className="bot-group-message-mentions">
											{message.mentions.map(({ name }) => `@${name}`).join(" ")}
										</span>
									)}
									<time dateTime={message.createdAt}>{timeLabel}</time>
								</header>
								<div className="bot-group-bubble">
									{replyExcerpt && <small className="bot-group-reply">{replyExcerpt}</small>}
									{message.failed ? (
										<output className="bot-group-failed">
											{t("This bot could not complete its reply.")}
										</output>
									) : (
										<div className="turn-answer">
											<Markdown text={message.text} />
										</div>
									)}
								</div>
							</div>
						</article>
					);
				})}
			</div>
			{children && <div className="bot-group-pending">{children}</div>}
			{(error || history.error) && (
				<p className="bot-group-error" role="alert">
					{error || history.error}
				</p>
			)}
			<form
				className="bot-group-composer"
				onSubmit={(e: FormEvent) => {
					e.preventDefault();
					void send();
				}}
			>
				{choices.length > 0 && (
					<div role="listbox" aria-label={t("Mention a bot")} className="bot-group-choices">
						{choices.map((bot, index) => (
							<button
								type="button"
								key={bot.botId}
								role="option"
								aria-selected={index === choice}
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => pick(bot)}
							>
								<BotIdentityAvatar bot={bot} size={22} paused />
								<span className="bot-group-choice-name">{bot.name}</span>
								{bot.description && <small>{bot.description}</small>}
							</button>
						))}
					</div>
				)}
				<div className="bot-group-composer-box">
					{mentions.length > 0 && (
						<div className="bot-group-mentions">
							{mentions.map((id) => {
								const mentioned = bots.get(id);
								const mentionName = mentioned?.name ?? id;
								return (
									<button
										aria-label={`@${mentionName}`}
										key={id}
										className="bot-group-mention"
										type="button"
										disabled={sending}
										onClick={() =>
											onChange(
												draft,
												mentions.filter((item) => item !== id),
											)
										}
									>
										<BotIdentityAvatar bot={mentioned} size={16} paused />
										<span>@{mentionName}</span>
										<X aria-hidden="true" size={iconSize.sm} />
									</button>
								);
							})}
						</div>
					)}
					<textarea
						ref={input}
						rows={1}
						aria-label={t("Group message")}
						placeholder={t("Message the group, or @ a bot")}
						value={draft}
						readOnly={sending}
						onKeyDown={keyDown}
						onClick={(e) => setCaret(e.currentTarget.selectionStart)}
						onChange={(e) => {
							onChange(e.target.value, mentions);
							setCaret(e.currentTarget.selectionStart);
							setChoice(0);
							setError(null);
						}}
					/>
					<div className="bot-group-composer-footer">
						<div className="bot-group-composer-leading">
							<button
								aria-label={t("Mention a member")}
								className="bot-group-mention-trigger"
								disabled={sending || unmentionedCount === 0}
								onClick={insertMentionTrigger}
								title={t("Mention a member")}
								type="button"
							>
								@
							</button>
							<span className="bot-group-member-count">
								{t("{{count}} members", { count: group.memberIds.length })}
							</span>
						</div>
						<button aria-label={t("Send message")} className="bot-group-send" type="submit" disabled={!canSend}>
							<ArrowUp aria-hidden="true" size={iconSize.md} />
						</button>
					</div>
				</div>
			</form>
		</section>
	);
}
