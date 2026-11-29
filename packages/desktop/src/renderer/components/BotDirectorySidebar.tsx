import type { BotGroupView, BotView, SessionSummary } from "@metis/app-protocol";
import type { DragEvent, MouseEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AgentActivity } from "../agent-activity.ts";
import { localeForIntl } from "../i18n.ts";
import {
	CaretDown,
	CaretRight,
	ChatCircleDots,
	DotsThree,
	Folder,
	FolderOpen,
	FolderPlus,
	PencilSimple,
	PushPin,
	PushPinSimple,
	Trash,
	User,
	WarningCircle,
} from "../icons.tsx";
import {
	botMessageTime,
	SESSION_INDICATOR_LABELS,
	type SessionIndicator,
	sessionIndicator,
	taskTitle,
} from "../session-view-utils.ts";
import {
	type BotSidebarItemKey,
	type BotSidebarLayout,
	type BotSidebarSection,
	botSidebarItemKey,
	createBotSidebarSection,
	deleteBotSidebarSection,
	moveBotSidebarItemToSection,
	pinBotSidebarItem,
	renameBotSidebarSection,
	reorderBotSidebarSections,
	reorderPinnedBotSidebarItems,
	sectionIdForBotSidebarItem,
	toggleBotSidebarSectionCollapsed,
	unpinBotSidebarItem,
} from "../store/bot-sidebar-layout.ts";
import { iconSize } from "../ui/icon-size.ts";
import { AgentSidebarBranch, type AgentSidebarNavigation } from "./AgentSidebarBranch.tsx";
import { useBotDirectory } from "./BotDirectoryContext.tsx";
import { BotAvatarStatusBadge, BotDirectoryRow } from "./BotDirectoryRow.tsx";
import { BotGroupAvatar } from "./BotGroupAvatar.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";
import { WorkspaceTabMenu, type WorkspaceTabMenuAnchor, type WorkspaceTabMenuItem } from "./WorkspaceTabMenu.tsx";

const ITEM_DRAG_MIME = "application/x-metis-bot-item";
const SECTION_DRAG_MIME = "application/x-metis-bot-section";

type BotEntry =
	| {
			readonly kind: "bot";
			readonly key: BotSidebarItemKey;
			readonly session: SessionSummary;
			readonly bot?: BotView;
	  }
	| {
			readonly kind: "group";
			readonly key: BotSidebarItemKey;
			readonly group: BotGroupView;
	  };

type DropTarget =
	| { readonly kind: "pinned" }
	| { readonly kind: "pinned-tile"; readonly itemKey: BotSidebarItemKey }
	| { readonly kind: "section"; readonly sectionId: string }
	| { readonly kind: "default" };

type ContextMenuState =
	| { readonly kind: "item"; readonly entry: BotEntry; readonly anchor: WorkspaceTabMenuAnchor }
	| { readonly kind: "section"; readonly section: BotSidebarSection; readonly anchor: WorkspaceTabMenuAnchor };

function SectionHeadingInput({
	initialValue,
	onCancel,
	onCommit,
}: {
	readonly initialValue: string;
	readonly onCancel: () => void;
	readonly onCommit: (value: string) => void;
}) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState(initialValue);
	const inputRef = useRef<HTMLInputElement>(null);
	const settledRef = useRef(false);

	useEffect(() => {
		const input = inputRef.current;
		if (!input) return;
		input.focus();
		input.select();
	}, []);

	const commit = () => {
		if (settledRef.current) return;
		settledRef.current = true;
		onCommit(draft);
	};

	const cancel = () => {
		if (settledRef.current) return;
		settledRef.current = true;
		onCancel();
	};

	return (
		<input
			aria-label={t("Rename folder")}
			className="bot-section-rename-input"
			maxLength={40}
			onBlur={commit}
			onChange={(event) => setDraft(event.target.value)}
			onClick={(event) => event.stopPropagation()}
			onKeyDown={(event) => {
				if (event.nativeEvent.isComposing || event.keyCode === 229) return;
				if (event.key === "Enter") {
					event.preventDefault();
					commit();
				} else if (event.key === "Escape") {
					event.preventDefault();
					cancel();
				}
			}}
			ref={inputRef}
			type="text"
			value={draft}
		/>
	);
}

function CollapsibleDefaultSection({
	children,
	dropActive,
	label,
	motionKey,
	onDragLeave,
	onDragOver,
	onDrop,
}: {
	readonly children: ReactNode;
	readonly dropActive?: boolean;
	readonly label: string;
	readonly motionKey: string;
	readonly onDragLeave?: (event: DragEvent<HTMLElement>) => void;
	readonly onDragOver?: (event: DragEvent<HTMLElement>) => void;
	readonly onDrop?: (event: DragEvent<HTMLElement>) => void;
}) {
	const [open, setOpen] = useState(true);
	return (
		<section
			aria-label={label}
			className="session-section bot-default-section"
			data-drop-target={dropActive || undefined}
			data-open={open}
			data-sidebar-motion-key={motionKey}
			onDragLeave={onDragLeave}
			onDragOver={onDragOver}
			onDrop={onDrop}
		>
			<button
				aria-expanded={open}
				className="session-section-heading"
				data-sidebar-motion-exit="true"
				data-sidebar-motion-key={`${motionKey}:header`}
				onClick={() => setOpen((current) => !current)}
				type="button"
			>
				<span>{label}</span>
				{open ? (
					<CaretDown aria-hidden="true" size={iconSize.sm} />
				) : (
					<CaretRight aria-hidden="true" size={iconSize.sm} />
				)}
			</button>
			<div className="session-section-drawer" inert={!open}>
				<div className="session-section-items">{children}</div>
			</div>
		</section>
	);
}

export function BotDirectorySidebar({
	activityBySession,
	agentNavigation,
	botGroups,
	botSessions,
	busy,
	destination,
	editingSectionId,
	layout,
	onCancelEditingSection,
	onLayoutChange,
	onOpenSession,
	onStartEditingSection,
	selectedSessionId,
	visibleGroups,
}: {
	readonly activityBySession: ReadonlyMap<string, AgentActivity>;
	readonly agentNavigation?: AgentSidebarNavigation;
	readonly botGroups?: {
		readonly items: readonly BotGroupView[];
		readonly pending: ReadonlySet<string>;
		readonly selected: string | null;
		readonly onSelect: (id: string) => void;
		readonly onCreate: () => void;
	};
	readonly botSessions: readonly SessionSummary[];
	readonly busy: boolean;
	readonly destination: "tasks" | "skills" | "schedules" | "group";
	readonly editingSectionId: string | null;
	readonly layout: BotSidebarLayout;
	readonly onCancelEditingSection: () => void;
	readonly onLayoutChange: (updater: (current: BotSidebarLayout) => BotSidebarLayout) => void;
	readonly onOpenSession: (sessionId: string) => Promise<void>;
	readonly onStartEditingSection: (sectionId: string) => void;
	readonly selectedSessionId: string | null;
	readonly visibleGroups: readonly BotGroupView[];
}) {
	const { t, i18n } = useTranslation();
	const locale = localeForIntl(i18n.resolvedLanguage);
	const directory = useBotDirectory();
	const [draggingItemKey, setDraggingItemKey] = useState<BotSidebarItemKey | null>(null);
	const [draggingSectionId, setDraggingSectionId] = useState<string | null>(null);
	const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
	const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

	const clearDrag = () => {
		setDraggingItemKey(null);
		setDraggingSectionId(null);
		setDropTarget(null);
	};

	const { entriesByKey, waitingEntries, pinnedEntries, customSectionEntries, defaultBotEntries, defaultGroupEntries } =
		useMemo(() => {
			const entries = new Map<BotSidebarItemKey, BotEntry>();
			const waiting: BotEntry[] = [];
			const waitingKeys = new Set<BotSidebarItemKey>();

			for (const session of botSessions) {
				const botId = session.bot?.kind === "main" ? session.bot.botId : session.sessionId;
				const key = botSidebarItemKey("bot", botId);
				const bot = session.bot?.kind === "main" ? directory?.botsById.get(session.bot.botId) : undefined;
				const entry: BotEntry = { kind: "bot", key, session, bot };
				entries.set(key, entry);
				const activity = activityBySession.get(session.sessionId);
				const status = sessionIndicator(session, selectedSessionId === session.sessionId, activity);
				if (session.attentionRequired || status === "attention") {
					waiting.push(entry);
					waitingKeys.add(key);
				}
			}

			for (const group of visibleGroups) {
				const key = botSidebarItemKey("group", group.groupId);
				const entry: BotEntry = { kind: "group", key, group };
				entries.set(key, entry);
				if (botGroups?.pending.has(group.groupId)) {
					waiting.push(entry);
					waitingKeys.add(key);
				}
			}

			const pinned: BotEntry[] = [];
			const pinnedKeys = new Set<BotSidebarItemKey>();
			for (const key of layout.pinnedIds) {
				if (waitingKeys.has(key)) continue;
				const entry = entries.get(key);
				if (!entry) continue;
				pinned.push(entry);
				pinnedKeys.add(key);
			}

			const sectionedKeys = new Set<BotSidebarItemKey>();
			const bySection = new Map<string, BotEntry[]>();
			for (const section of layout.sections) {
				const list: BotEntry[] = [];
				for (const key of section.itemIds) {
					if (waitingKeys.has(key) || pinnedKeys.has(key)) continue;
					const entry = entries.get(key);
					if (!entry) continue;
					list.push(entry);
					sectionedKeys.add(key);
				}
				bySection.set(section.id, list);
			}

			const defaultBots: BotEntry[] = [];
			for (const session of botSessions) {
				const botId = session.bot?.kind === "main" ? session.bot.botId : session.sessionId;
				const key = botSidebarItemKey("bot", botId);
				if (waitingKeys.has(key) || pinnedKeys.has(key) || sectionedKeys.has(key)) continue;
				const entry = entries.get(key);
				if (entry) defaultBots.push(entry);
			}

			const defaultGroups: BotEntry[] = [];
			for (const group of visibleGroups) {
				const key = botSidebarItemKey("group", group.groupId);
				if (waitingKeys.has(key) || pinnedKeys.has(key) || sectionedKeys.has(key)) continue;
				const entry = entries.get(key);
				if (entry) defaultGroups.push(entry);
			}

			return {
				entriesByKey: entries,
				waitingEntries: waiting,
				pinnedEntries: pinned,
				customSectionEntries: bySection,
				defaultBotEntries: defaultBots,
				defaultGroupEntries: defaultGroups,
			};
		}, [
			activityBySession,
			botGroups?.pending,
			botSessions,
			directory?.botsById,
			layout,
			selectedSessionId,
			visibleGroups,
		]);

	const statusForEntry = (entry: BotEntry): SessionIndicator | null => {
		if (entry.kind === "group") {
			return botGroups?.pending.has(entry.group.groupId) ? "attention" : null;
		}
		if (entry.session.attentionRequired) return "attention";
		const activity = activityBySession.get(entry.session.sessionId);
		return sessionIndicator(entry.session, selectedSessionId === entry.session.sessionId, activity) ?? null;
	};

	const titleForEntry = (entry: BotEntry): string =>
		entry.kind === "group" ? entry.group.name : (entry.bot?.name ?? taskTitle(entry.session, locale, t("Task")));

	const isEntrySelected = (entry: BotEntry): boolean =>
		entry.kind === "group"
			? destination === "group" && botGroups?.selected === entry.group.groupId
			: selectedSessionId === entry.session.sessionId;

	const openEntry = (entry: BotEntry) => {
		if (entry.kind === "group") botGroups?.onSelect(entry.group.groupId);
		else void onOpenSession(entry.session.sessionId);
	};

	const startItemDrag = (entry: BotEntry) => (event: DragEvent<HTMLElement>) => {
		event.stopPropagation();
		setDraggingItemKey(entry.key);
		setDraggingSectionId(null);
		event.dataTransfer.effectAllowed = "move";
		event.dataTransfer.setData(ITEM_DRAG_MIME, entry.key);
		event.dataTransfer.setData("text/plain", titleForEntry(entry));
	};

	const openItemContextMenu = (entry: BotEntry) => (event: MouseEvent<HTMLElement>) => {
		event.preventDefault();
		event.stopPropagation();
		setContextMenu({ kind: "item", entry, anchor: { kind: "point", x: event.clientX, y: event.clientY } });
	};

	const renderEntryRow = (entry: BotEntry) => {
		const selected = isEntrySelected(entry);
		const status = statusForEntry(entry);
		const title = titleForEntry(entry);
		const dragging = draggingItemKey === entry.key;

		if (entry.kind === "group") {
			const updatedAt = entry.group.lastMessageAt ?? entry.group.createdAt;
			const pending = botGroups?.pending.has(entry.group.groupId) ?? false;
			return (
				<div
					className="session-motion-item"
					data-sidebar-motion-key={`group:${entry.group.groupId}`}
					key={entry.key}
				>
					<BotDirectoryRow
						avatar={<BotGroupAvatar bots={directory?.botsById} group={entry.group} />}
						className="bot-group-row"
						dateTime={updatedAt}
						description={pending ? t("Needs attention") : undefined}
						disabled={busy}
						draggable
						dragging={dragging}
						onContextMenu={openItemContextMenu(entry)}
						onDragEnd={clearDrag}
						onDragStart={startItemDrag(entry)}
						onOpen={() => openEntry(entry)}
						preview={entry.group.memberIds.map((id) => directory?.botsById.get(id)?.name ?? id).join(" · ")}
						selected={selected}
						statusBadge={status}
						timeLabel={botMessageTime(updatedAt, locale)}
						title={title}
					/>
				</div>
			);
		}

		const { session, bot } = entry;
		const activity = activityBySession.get(session.sessionId);
		const running = session.state === "running" || Boolean(activity?.running);
		const indicatorLabel = status ? SESSION_INDICATOR_LABELS[status] : undefined;
		const indicatorDescription = indicatorLabel ? t(indicatorLabel) : undefined;
		const agentRowUnavailable =
			agentNavigation !== undefined && (session.state === "corrupt" || session.state === "unsupported");
		const recoveryDescription =
			session.state === "unsupported"
				? t(
						"This session uses a newer format. Open it with a compatible version of Metis. The source data is unchanged.",
					)
				: session.state === "corrupt"
					? t("This session is corrupt. Metis left the source data untouched.")
					: undefined;
		const rowDescription = recoveryDescription ?? indicatorDescription;

		const row = (agentToggle: ReactNode = null) => (
			<BotDirectoryRow
				avatar={
					<BotIdentityAvatar bot={bot} followPointer paused size={46} state={running ? "thinking" : "idle"} />
				}
				className="bot-session-row"
				dateTime={session.updatedAt}
				description={rowDescription}
				disabled={busy}
				draggable
				dragging={dragging}
				onContextMenu={openItemContextMenu(entry)}
				onDragEnd={clearDrag}
				onDragStart={startItemDrag(entry)}
				onOpen={() => openEntry(entry)}
				preview={session.botMessagePreview || t("No messages yet.")}
				running={running}
				selected={selected}
				statusBadge={status}
				timeLabel={botMessageTime(session.updatedAt, locale)}
				title={title}
			>
				{agentToggle}
			</BotDirectoryRow>
		);

		return (
			<div className="session-motion-item" data-sidebar-motion-key={`session:${session.sessionId}`} key={entry.key}>
				{agentNavigation && !agentRowUnavailable ? (
					<AgentSidebarBranch navigation={agentNavigation} sessionId={session.sessionId}>
						{row}
					</AgentSidebarBranch>
				) : (
					row()
				)}
			</div>
		);
	};

	const canDropInDefault =
		draggingItemKey !== null &&
		(layout.pinnedIds.includes(draggingItemKey) || sectionIdForBotSidebarItem(layout, draggingItemKey) !== null);

	const handleDefaultDragOver = (event: DragEvent<HTMLElement>) => {
		if (!canDropInDefault) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		if (dropTarget?.kind !== "default") setDropTarget({ kind: "default" });
	};

	const handleDefaultDragLeave = (event: DragEvent<HTMLElement>) => {
		if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
		if (dropTarget?.kind === "default") setDropTarget(null);
	};

	const handleDefaultDrop = (event: DragEvent<HTMLElement>) => {
		if (!draggingItemKey) return;
		event.preventDefault();
		const droppedKey = draggingItemKey;
		onLayoutChange((current) => moveBotSidebarItemToSection(current, droppedKey, null));
		clearDrag();
	};

	const contextMenuItems = useMemo((): readonly WorkspaceTabMenuItem[] => {
		if (!contextMenu) return [];
		if (contextMenu.kind === "section") {
			const { section } = contextMenu;
			return [
				{
					key: "rename-section",
					label: t("Rename folder"),
					icon: <PencilSimple aria-hidden="true" size={iconSize.md} />,
					onSelect: () => onStartEditingSection(section.id),
				},
				{
					key: "delete-section",
					label: t("Delete folder"),
					icon: <Trash aria-hidden="true" size={iconSize.md} />,
					separatorBefore: true,
					onSelect: () => onLayoutChange((current) => deleteBotSidebarSection(current, section.id)),
				},
			];
		}

		const { entry } = contextMenu;
		const isPinned = layout.pinnedIds.includes(entry.key);
		const currentSectionId = sectionIdForBotSidebarItem(layout, entry.key);
		const items: WorkspaceTabMenuItem[] = [
			{
				key: isPinned ? "unpin" : "pin",
				label: t(isPinned ? "Unpin" : "Pin to top"),
				icon: isPinned ? (
					<PushPinSimple aria-hidden="true" size={iconSize.md} />
				) : (
					<PushPin aria-hidden="true" size={iconSize.md} />
				),
				onSelect: () =>
					onLayoutChange((current) =>
						isPinned ? unpinBotSidebarItem(current, entry.key) : pinBotSidebarItem(current, entry.key),
					),
			},
		];

		layout.sections.forEach((section, index) => {
			items.push({
				key: `move:${section.id}`,
				label: t("Move to {{name}}", { name: section.name }),
				icon: <Folder aria-hidden="true" size={iconSize.md} />,
				selected: !isPinned && currentSectionId === section.id,
				separatorBefore: index === 0,
				onSelect: () => onLayoutChange((current) => moveBotSidebarItemToSection(current, entry.key, section.id)),
			});
		});

		if (currentSectionId !== null) {
			items.push({
				key: "move-default",
				label: t("Move to default list"),
				separatorBefore: layout.sections.length === 0,
				onSelect: () => onLayoutChange((current) => moveBotSidebarItemToSection(current, entry.key, null)),
			});
		}

		items.push({
			key: "new-section-with-item",
			label: t("New folder…"),
			icon: <FolderPlus aria-hidden="true" size={iconSize.md} />,
			separatorBefore: layout.sections.length === 0 && currentSectionId === null,
			onSelect: () => {
				const sectionId = crypto.randomUUID();
				onLayoutChange((current) => {
					const created = createBotSidebarSection(current, t("New folder"), sectionId);
					return moveBotSidebarItemToSection(created.layout, entry.key, created.sectionId);
				});
				onStartEditingSection(sectionId);
			},
		});

		if (entry.kind === "bot") {
			items.push({
				key: "open-profile",
				label: t("Bot profile"),
				icon: <User aria-hidden="true" size={iconSize.md} />,
				separatorBefore: true,
				onSelect: () => {
					void onOpenSession(entry.session.sessionId);
					directory?.onOpenProfile();
				},
			});
		}

		if (botGroups) {
			items.push({
				key: "new-group",
				label: t("New group chat"),
				icon: <ChatCircleDots aria-hidden="true" size={iconSize.md} />,
				separatorBefore: entry.kind !== "bot",
				onSelect: botGroups.onCreate,
			});
		}

		return items;
	}, [botGroups, contextMenu, directory, layout, onLayoutChange, onOpenSession, onStartEditingSection, t]);

	const showPinnedZone = pinnedEntries.length > 0 || draggingItemKey !== null;
	const showDefaultBots = defaultBotEntries.length > 0;
	const showDefaultGroups = Boolean(botGroups) && defaultGroupEntries.length > 0;

	return (
		<>
			{waitingEntries.length > 0 && (
				<section
					aria-label={t("Needs attention")}
					className="session-section bot-waiting-section"
					data-sidebar-motion-key="unified:section:bot-waiting"
				>
					<div className="bot-waiting-heading">
						<WarningCircle aria-hidden="true" size={iconSize.sm} />
						<span>{t("Needs attention")}</span>
						<span className="bot-section-count">{waitingEntries.length}</span>
					</div>
					<div className="bot-waiting-items">{waitingEntries.map(renderEntryRow)}</div>
				</section>
			)}

			{showPinnedZone && (
				<section
					aria-label={t("Pinned")}
					className="bot-pinned-section"
					data-drop-target={dropTarget?.kind === "pinned" || undefined}
					data-empty={pinnedEntries.length === 0 || undefined}
					data-sidebar-motion-key="unified:section:bot-pinned"
					onDragLeave={(event) => {
						if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
						if (dropTarget?.kind === "pinned") setDropTarget(null);
					}}
					onDragOver={(event) => {
						if (!draggingItemKey) return;
						event.preventDefault();
						event.dataTransfer.dropEffect = "move";
						if (dropTarget?.kind !== "pinned") setDropTarget({ kind: "pinned" });
					}}
					onDrop={(event) => {
						if (!draggingItemKey) return;
						event.preventDefault();
						const droppedKey = draggingItemKey;
						onLayoutChange((current) => pinBotSidebarItem(current, droppedKey));
						clearDrag();
					}}
				>
					{pinnedEntries.length > 0 ? (
						<div className="bot-pinned-grid">
							{pinnedEntries.map((entry) => {
								const selected = isEntrySelected(entry);
								const status = statusForEntry(entry);
								const title = titleForEntry(entry);
								const running =
									entry.kind === "bot" &&
									(entry.session.state === "running" ||
										Boolean(activityBySession.get(entry.session.sessionId)?.running));
								return (
									// biome-ignore lint/a11y/noStaticElementInteractions: Tile wraps interactive button with drag-and-drop and right-click menu.
									<div
										className={`bot-pinned-tile${entry.kind === "bot" ? " bot-session-row" : " bot-group-row"}`}
										data-dragging={draggingItemKey === entry.key || undefined}
										data-drop-target={
											(dropTarget?.kind === "pinned-tile" && dropTarget.itemKey === entry.key) || undefined
										}
										draggable
										key={entry.key}
										onContextMenu={openItemContextMenu(entry)}
										onDragEnd={clearDrag}
										onDragLeave={(event) => {
											if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
											if (dropTarget?.kind === "pinned-tile" && dropTarget.itemKey === entry.key) {
												setDropTarget(null);
											}
										}}
										onDragOver={(event) => {
											if (!draggingItemKey || draggingItemKey === entry.key) return;
											event.preventDefault();
											event.stopPropagation();
											event.dataTransfer.dropEffect = "move";
											if (dropTarget?.kind !== "pinned-tile" || dropTarget.itemKey !== entry.key) {
												setDropTarget({ kind: "pinned-tile", itemKey: entry.key });
											}
										}}
										onDragStart={startItemDrag(entry)}
										onDrop={(event) => {
											if (!draggingItemKey) return;
											event.preventDefault();
											event.stopPropagation();
											const sourceKey = draggingItemKey;
											onLayoutChange((current) =>
												reorderPinnedBotSidebarItems(current, sourceKey, entry.key),
											);
											clearDrag();
										}}
									>
										<button
											aria-busy={running || undefined}
											aria-current={selected ? "page" : undefined}
											aria-label={title}
											className="bot-pinned-tile-button"
											disabled={busy}
											onClick={() => openEntry(entry)}
											title={title}
											type="button"
										>
											<span className="bot-pinned-avatar">
												{entry.kind === "group" ? (
													<BotGroupAvatar bots={directory?.botsById} group={entry.group} size={52} />
												) : (
													<BotIdentityAvatar
														bot={entry.bot}
														followPointer
														paused
														size={52}
														state={running ? "thinking" : "idle"}
													/>
												)}
												{status && <BotAvatarStatusBadge status={status} />}
											</span>
											<span className="bot-pinned-name">{title}</span>
										</button>
									</div>
								);
							})}
						</div>
					) : (
						<div className="bot-pinned-drop-hint">
							<PushPin aria-hidden="true" size={iconSize.sm} />
							<span>{t("Drop here to pin")}</span>
						</div>
					)}
				</section>
			)}

			{layout.sections.map((section) => {
				const entries = customSectionEntries.get(section.id) ?? [];
				const isEditing = editingSectionId === section.id;
				const isDropTarget = dropTarget?.kind === "section" && dropTarget.sectionId === section.id;
				const folderStatuses = entries.map(statusForEntry);
				const hasAttention = folderStatuses.includes("attention");
				const hasUnread = hasAttention || folderStatuses.includes("unread");
				const showOpenFolder = !section.collapsed && entries.length > 0;
				return (
					<section
						aria-label={section.name}
						className="session-section bot-custom-section"
						data-dragging={draggingSectionId === section.id || undefined}
						data-drop-target={isDropTarget || undefined}
						data-open={!section.collapsed}
						data-sidebar-motion-key={`bot-section:${section.id}`}
						key={section.id}
						onDragLeave={(event) => {
							if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
							if (isDropTarget) setDropTarget(null);
						}}
						onDragOver={(event) => {
							if (!draggingItemKey && (!draggingSectionId || draggingSectionId === section.id)) return;
							event.preventDefault();
							event.dataTransfer.dropEffect = "move";
							if (!isDropTarget) setDropTarget({ kind: "section", sectionId: section.id });
						}}
						onDrop={(event) => {
							event.preventDefault();
							if (draggingItemKey) {
								const droppedKey = draggingItemKey;
								onLayoutChange((current) => moveBotSidebarItemToSection(current, droppedKey, section.id));
							} else if (draggingSectionId && draggingSectionId !== section.id) {
								const sourceId = draggingSectionId;
								onLayoutChange((current) => reorderBotSidebarSections(current, sourceId, section.id));
							}
							clearDrag();
						}}
					>
						{/* biome-ignore lint/a11y/noStaticElementInteractions: Folder header hosts drag reordering and right-click context menu. */}
						<div
							className="bot-custom-section-header"
							draggable={!isEditing}
							onContextMenu={(event) => {
								event.preventDefault();
								event.stopPropagation();
								setContextMenu({
									kind: "section",
									section,
									anchor: { kind: "point", x: event.clientX, y: event.clientY },
								});
							}}
							onDragEnd={clearDrag}
							onDragStart={(event) => {
								if (isEditing) return;
								event.stopPropagation();
								setDraggingSectionId(section.id);
								setDraggingItemKey(null);
								event.dataTransfer.effectAllowed = "move";
								event.dataTransfer.setData(SECTION_DRAG_MIME, section.id);
								event.dataTransfer.setData("text/plain", section.name);
							}}
						>
							{isEditing ? (
								<div className="bot-section-rename-wrap">
									<Folder aria-hidden="true" className="bot-folder-icon" size={iconSize.md} />
									<SectionHeadingInput
										initialValue={section.name}
										onCancel={onCancelEditingSection}
										onCommit={(value) => {
											onLayoutChange((current) => renameBotSidebarSection(current, section.id, value));
											onCancelEditingSection();
										}}
									/>
								</div>
							) : (
								<button
									aria-expanded={!section.collapsed}
									className="bot-custom-section-toggle"
									onClick={() =>
										onLayoutChange((current) => toggleBotSidebarSectionCollapsed(current, section.id))
									}
									type="button"
								>
									{showOpenFolder ? (
										<FolderOpen aria-hidden="true" className="bot-folder-icon" size={iconSize.md} />
									) : (
										<Folder aria-hidden="true" className="bot-folder-icon" size={iconSize.md} />
									)}
									<span className="bot-custom-section-title">{section.name}</span>
									<span className="bot-folder-meta">
										{section.collapsed && hasUnread && (
											<span
												aria-hidden="true"
												className="bot-folder-unread-dot"
												data-attention={hasAttention || undefined}
											/>
										)}
										<span className="bot-section-count">{entries.length}</span>
									</span>
								</button>
							)}
							{!isEditing && (
								<button
									aria-label={t("Folder options")}
									className="bot-section-more-btn"
									onClick={(event) => {
										event.stopPropagation();
										setContextMenu({
											kind: "section",
											section,
											anchor: { kind: "element", element: event.currentTarget },
										});
									}}
									title={t("Folder options")}
									type="button"
								>
									<DotsThree aria-hidden="true" size={iconSize.md} weight="bold" />
								</button>
							)}
						</div>
						<div className="session-section-drawer" inert={section.collapsed}>
							<div className="session-section-items">
								<div className="bot-folder-items">
									{entries.length > 0 ? (
										entries.map(renderEntryRow)
									) : (
										<p className="bot-section-empty">{t("Drag bots or groups here")}</p>
									)}
								</div>
							</div>
						</div>
					</section>
				);
			})}

			{showDefaultBots && (
				<CollapsibleDefaultSection
					dropActive={dropTarget?.kind === "default"}
					label={t("Bots")}
					motionKey="unified:section:bots"
					onDragLeave={handleDefaultDragLeave}
					onDragOver={handleDefaultDragOver}
					onDrop={handleDefaultDrop}
				>
					{defaultBotEntries.map(renderEntryRow)}
				</CollapsibleDefaultSection>
			)}

			{showDefaultGroups && (
				<CollapsibleDefaultSection
					dropActive={dropTarget?.kind === "default" && !showDefaultBots}
					label={t("Group chats")}
					motionKey="unified:section:bot-groups"
					onDragLeave={handleDefaultDragLeave}
					onDragOver={handleDefaultDragOver}
					onDrop={handleDefaultDrop}
				>
					{defaultGroupEntries.map(renderEntryRow)}
				</CollapsibleDefaultSection>
			)}

			{entriesByKey.size > 0 && canDropInDefault && !showDefaultBots && !showDefaultGroups && (
				// biome-ignore lint/a11y/noStaticElementInteractions: Drop target for returning dragged items to the default list.
				<div
					className="bot-default-drop-hint"
					data-drop-target={dropTarget?.kind === "default" || undefined}
					onDragLeave={handleDefaultDragLeave}
					onDragOver={handleDefaultDragOver}
					onDrop={handleDefaultDrop}
				>
					<span>{t("Drop here to move to default list")}</span>
				</div>
			)}

			<WorkspaceTabMenu
				anchor={contextMenu?.anchor ?? null}
				ariaLabel={
					contextMenu?.kind === "section"
						? t("Folder options")
						: contextMenu
							? titleForEntry(contextMenu.entry)
							: t("Options")
				}
				items={contextMenuItems}
				onClose={() => setContextMenu(null)}
			/>
		</>
	);
}
