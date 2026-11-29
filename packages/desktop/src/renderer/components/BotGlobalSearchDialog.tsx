import type { BotGroupView, BotView, SessionSummary } from "@metis/app-protocol";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Briefcase, MagnifyingGlass } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { BotGroupAvatar } from "./BotGroupAvatar.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";
import { DialogFrame } from "./DialogFrame.tsx";

type ResultKind = "bot" | "group" | "conversation";
type SearchTab = "all" | ResultKind;
export type GlobalSearchScope = "all" | "bot" | "work";
interface SearchResult {
	readonly key: string;
	readonly kind: ResultKind;
	readonly title: string;
	readonly preview: string;
	readonly updatedAt: string;
	readonly sessionId?: string;
	readonly group?: BotGroupView;
	readonly bot?: BotView;
}

function Highlight({ query, text }: { readonly query: string; readonly text: string }) {
	const index = query ? text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase()) : -1;
	if (index < 0) return text;
	return (
		<>
			{text.slice(0, index)}
			<strong>{text.slice(index, index + query.length)}</strong>
			{text.slice(index + query.length)}
		</>
	);
}

export function BotGlobalSearchDialog({
	bots,
	formatTime,
	groups,
	onClose,
	onOpenGroup,
	onOpenSession,
	scope = "all",
	sessions,
	sessionTitle,
}: {
	readonly bots: ReadonlyMap<string, BotView>;
	readonly formatTime: (value: string) => string;
	readonly groups: readonly BotGroupView[];
	readonly onClose: () => void;
	readonly onOpenGroup: (groupId: string) => void;
	readonly onOpenSession: (sessionId: string) => void;
	readonly scope?: GlobalSearchScope;
	readonly sessions: readonly SessionSummary[];
	readonly sessionTitle: (session: SessionSummary) => string;
}) {
	const { t } = useTranslation();
	const id = useId();
	const input = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState("");
	const [tab, setTab] = useState<SearchTab>("all");
	const [active, setActive] = useState(0);
	const includeBots = scope !== "work";
	const includeGroups = scope !== "work";
	const includeWork = scope !== "bot";
	const results = useMemo<SearchResult[]>(() => {
		const items: SearchResult[] = [];
		for (const session of sessions) {
			if (session.scheduled) continue;
			if (session.bot?.kind === "main") {
				if (!includeBots) continue;
				const bot = bots.get(session.bot.botId);
				items.push({
					key: `bot:${session.sessionId}`,
					kind: "bot",
					title: bot?.name ?? sessionTitle(session),
					preview: session.botMessagePreview || t("No messages yet."),
					updatedAt: session.updatedAt,
					sessionId: session.sessionId,
					bot,
				});
			} else if (!session.bot && includeWork) {
				items.push({
					key: `conversation:${session.sessionId}`,
					kind: "conversation",
					title: sessionTitle(session),
					preview: session.cwd ?? t("Work conversation"),
					updatedAt: session.updatedAt,
					sessionId: session.sessionId,
				});
			}
		}
		if (includeGroups) {
			for (const group of groups) {
				items.push({
					key: `group:${group.groupId}`,
					kind: "group",
					title: group.name,
					preview: group.memberIds.map((memberId) => bots.get(memberId)?.name ?? memberId).join(" · "),
					updatedAt: group.lastMessageAt ?? group.createdAt,
					group,
				});
			}
		}
		return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title));
	}, [bots, groups, includeBots, includeGroups, includeWork, sessionTitle, sessions, t]);
	const allowedKinds: readonly ResultKind[] = useMemo(
		() =>
			scope === "bot" ? ["bot", "group"] : scope === "work" ? ["conversation"] : ["bot", "group", "conversation"],
		[scope],
	);
	const filterTabs: readonly SearchTab[] = allowedKinds.length > 1 ? ["all", ...allowedKinds] : [];
	const sections = useMemo(() => {
		const normalized = query.trim().toLocaleLowerCase();
		const matching = results.filter(
			(result) =>
				(tab === "all" || result.kind === tab) &&
				(!normalized || `${result.title}\n${result.preview}`.toLocaleLowerCase().includes(normalized)),
		);
		return allowedKinds
			.map((kind) => ({ kind, items: matching.filter((result) => result.kind === kind).slice(0, 8) }))
			.filter((section) => section.items.length > 0);
	}, [allowedKinds, query, results, tab]);
	const flat = sections.flatMap((section) => section.items);
	const activeResult = flat[active] ?? flat[0];
	const activeResultKey = activeResult?.key;
	useEffect(() => {
		if (!activeResultKey) return;
		document.getElementById(`${id}-${activeResultKey}`)?.scrollIntoView?.({ block: "nearest" });
	}, [activeResultKey, id]);
	const labels = { bot: t("Bots"), group: t("Group chats"), conversation: t("Conversations") } as const;
	const placeholder =
		scope === "bot"
			? t("Search bots and groups")
			: scope === "work"
				? t("Search work conversations")
				: t("Search bots, groups, and conversations");
	const open = (result: SearchResult) => {
		if (result.group) onOpenGroup(result.group.groupId);
		else if (result.sessionId) onOpenSession(result.sessionId);
		onClose();
	};
	const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.nativeEvent.isComposing) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
			event.preventDefault();
			if (!flat.length) return;
			setActive((current) => {
				const index = current < flat.length ? current : 0;
				return event.key === "Home"
					? 0
					: event.key === "End"
						? flat.length - 1
						: event.key === "ArrowDown"
							? (index + 1) % flat.length
							: (index - 1 + flat.length) % flat.length;
			});
		} else if (event.key === "Enter" && activeResult) {
			event.preventDefault();
			open(activeResult);
		}
	};
	return createPortal(
		<DialogFrame
			cancellable
			className="bot-global-search-dialog"
			initialFocus={input}
			onCancel={onClose}
			titleId={`${id}-title`}
		>
			<h2 className="sr-only" id={`${id}-title`}>
				{t("Search conversations")}
			</h2>
			<div className="bot-global-search-input">
				<MagnifyingGlass aria-hidden="true" size={iconSize.xl} />
				<input
					aria-activedescendant={activeResult ? `${id}-${activeResult.key}` : undefined}
					aria-controls={`${id}-results`}
					aria-expanded={true}
					aria-autocomplete="list"
					aria-label={t("Search conversations")}
					autoComplete="off"
					onChange={(event) => {
						setQuery(event.target.value);
						setActive(0);
					}}
					onKeyDown={keyDown}
					placeholder={placeholder}
					ref={input}
					role="combobox"
					value={query}
				/>
			</div>
			{filterTabs.length > 0 && (
				<div className="bot-global-search-tabs" role="tablist" aria-label={t("Search filters")}>
					{filterTabs.map((value) => (
						<button
							aria-selected={tab === value}
							className={tab === value ? "active" : undefined}
							key={value}
							onClick={() => {
								setTab(value);
								setActive(0);
								input.current?.focus();
							}}
							role="tab"
							type="button"
						>
							{value === "all" ? t("All") : labels[value]}
						</button>
					))}
				</div>
			)}
			<div
				className="bot-global-search-results"
				id={`${id}-results`}
				role="listbox"
				aria-label={t("Search results")}
			>
				{sections.map((section) => (
					<fieldset key={section.kind}>
						<legend>
							<span>{labels[section.kind]}</span>
							<span>{section.items.length}</span>
						</legend>
						{section.items.map((result) => {
							const index = flat.indexOf(result);
							return (
								<button
									aria-selected={activeResult?.key === result.key}
									className="bot-global-search-result"
									id={`${id}-${result.key}`}
									key={result.key}
									onClick={() => open(result)}
									onMouseEnter={() => setActive(index)}
									role="option"
									tabIndex={-1}
									type="button"
								>
									<span className="bot-global-search-result-avatar">
										{result.kind === "bot" ? (
											<BotIdentityAvatar bot={result.bot} paused size={32} />
										) : result.group ? (
											<BotGroupAvatar bots={bots} group={result.group} size={32} />
										) : (
											<Briefcase aria-hidden="true" size={iconSize.lg} />
										)}
									</span>
									<span className="bot-global-search-result-copy">
										<span>
											<strong>
												<Highlight query={query.trim()} text={result.title} />
											</strong>
											<time>{formatTime(result.updatedAt)}</time>
										</span>
										<small>
											<Highlight query={query.trim()} text={result.preview} />
										</small>
									</span>
								</button>
							);
						})}
					</fieldset>
				))}
				{!flat.length && <output>{t("No matches")}</output>}
			</div>
			<footer>
				<span>↑↓ {t("Navigate")}</span>
				<span>Enter {t("Open")}</span>
				<span>Esc {t("Close")}</span>
			</footer>
		</DialogFrame>,
		document.body,
	);
}
