import type { ScheduleTaskView, SessionSummary } from "@metis/app-protocol";
import type { ReactNode } from "react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DesktopChangelog, DesktopUpdateState, MetisDesktopApi } from "../../shared/desktop-api.ts";
import type { AgentActivity } from "../agent-activity.ts";
import { useAgentActivities } from "../hooks/use-agent-activities.ts";
import { localeForIntl } from "../i18n.ts";
import { Briefcase, CaretDown, CaretRight, Plus, Robot } from "../icons.tsx";
import type { ProjectDeletePreview, ProjectSessionGroup } from "../session-groups.ts";
import { SESSION_INDICATOR_LABELS, sessionIndicator } from "../session-view-utils.ts";
import type { AppStoreSnapshot } from "../store/app-store.ts";
import type { ProjectPreferenceMap } from "../store/project-preferences.ts";
import {
	DEFAULT_SESSION_GROUPING,
	groupSessionsByDate,
	groupSessionsByStatus,
	groupSessionsByUnread,
	loadSessionGroupingPreferences,
	type SessionGroupBy,
	saveSessionGroupingPreferences,
	sidebarSessions,
} from "../store/session-grouping.ts";
import { iconSize } from "../ui/icon-size.ts";
import { sessionBelongsToSpace, type WorkspaceSpace } from "../workspace-space.ts";
import { AccountMenu } from "./AccountMenu.tsx";
import { AgentSidebarBranch, type AgentSidebarNavigation } from "./AgentSidebarBranch.tsx";
import { AnimatedNavIcon } from "./AnimatedNavIcon.tsx";
import { useBotDirectory } from "./BotDirectoryContext.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";
import { ProjectActions } from "./ProjectActions.tsx";
import { ScheduledTaskActions } from "./ScheduledTaskActions.tsx";
import { SessionActions } from "./SessionActions.tsx";
import { SessionGroupingMenu } from "./SessionGroupingMenu.tsx";
import { SessionStatusIndicator } from "./SessionStatusIndicator.tsx";
import { SidebarListMotion } from "./SidebarListMotion.tsx";

export type { ProjectSessionGroup } from "../session-groups.ts";

export type SidebarDestination = "tasks" | "skills" | "schedules";

const SESSION_SIDEBAR_DEFAULT_WIDTH = 302;
const SESSION_SIDEBAR_NARROW_WIDTH = 232;
const SESSION_SIDEBAR_MAX_WIDTH = SESSION_SIDEBAR_DEFAULT_WIDTH * 2;

/** Mirrors the @media (max-width: 980px) override in app.css. */
export function sessionSidebarDefaultWidth(): number {
	return window.innerWidth <= 980 ? SESSION_SIDEBAR_NARROW_WIDTH : SESSION_SIDEBAR_DEFAULT_WIDTH;
}

export function clampSessionSidebarPreferredWidth(value: number): number {
	return Math.max(SESSION_SIDEBAR_NARROW_WIDTH, Math.min(SESSION_SIDEBAR_MAX_WIDTH, Math.round(value)));
}

export function clampSessionSidebarWidth(value: number, viewportWidth = window.innerWidth): number {
	const maximum = Math.max(
		SESSION_SIDEBAR_NARROW_WIDTH,
		Math.min(SESSION_SIDEBAR_MAX_WIDTH, Math.floor(viewportWidth / 3)),
	);
	return Math.min(maximum, clampSessionSidebarPreferredWidth(value));
}

export type SessionSidebarState = Pick<
	AppStoreSnapshot,
	"sessionsById" | "sessionOrder" | "activeSessionId" | "activeTurnId" | "interactionsById" | "interactionOrder"
>;

interface SessionSidebarProps {
	readonly state: SessionSidebarState;
	readonly agentNavigation?: AgentSidebarNavigation;
	readonly isClosing?: boolean;
	readonly destination: SidebarDestination;
	readonly onSettings: () => void;
	readonly onUpdate: () => void;
	readonly onCheckUpdate?: () => void;
	readonly checkingUpdate?: boolean;
	readonly onSkills: () => void;
	readonly onCreateBot: () => void;
	readonly onSchedules: () => void;
	readonly onOpenSchedule: (taskId: string) => void;
	readonly onDeleteSchedule: MetisDesktopApi["deleteSchedule"];
	readonly onWidthChange: (width: number, persist?: boolean) => void;
	readonly loadChangelog?: () => Promise<DesktopChangelog>;
	readonly scheduleTasks: readonly ScheduleTaskView[];
	readonly selectedScheduleTaskId: string | null;
	readonly updateState: DesktopUpdateState;
	readonly width: number;
	readonly workspace: SessionSidebarWorkspace;
}

export interface SessionSidebarWorkspace {
	readonly busy: boolean;
	readonly space: WorkspaceSpace;
	readonly newTaskOpen: boolean;
	readonly onSpaceChange: (space: WorkspaceSpace) => void;
	readonly onNewTask: () => void;
	readonly onOpen: (sessionId: string) => Promise<void>;
	readonly onArchiveSession?: (session: SessionSummary) => Promise<void>;
	readonly onDeleteSession: (session: SessionSummary) => Promise<void>;
	readonly onPinSession: (session: SessionSummary, pinned: boolean) => void;
	readonly onRenameSession: (session: SessionSummary, name: string) => Promise<void>;
	readonly onCopySessionTitle: (title: string) => Promise<void>;
	readonly onCreateProjectSession: (group: ProjectSessionGroup) => Promise<void>;
	readonly onDeleteProject: (group: ProjectSessionGroup, preview: ProjectDeletePreview) => Promise<void>;
	readonly onPinProject: (group: ProjectSessionGroup, pinned: boolean) => void;
	readonly onPreviewProjectDelete: (group: ProjectSessionGroup) => Promise<ProjectDeletePreview>;
	readonly onRenameProject: (group: ProjectSessionGroup, alias: string) => void;
	readonly projectBusy: (group: ProjectSessionGroup) => boolean;
	readonly preferences: ProjectPreferenceMap;
	readonly pinnedSessionIds: ReadonlySet<string>;
}

export interface SessionTree {
	readonly projects: readonly ProjectSessionGroup[];
	readonly tasks: readonly SessionSummary[];
}

function projectName(cwd: string): string {
	return cwd.split(/[\\/]/u).filter(Boolean).at(-1) ?? cwd;
}

export function buildSessionTree(
	state: Pick<AppStoreSnapshot, "sessionOrder" | "sessionsById">,
	preferences: ProjectPreferenceMap,
	excludedSessionIds: ReadonlySet<string> = new Set(),
): SessionTree {
	const projects = new Map<string, SessionSummary[]>();
	const tasks: SessionSummary[] = [];
	for (const session of sidebarSessions(state)) {
		if (session.scheduled || session.bot) continue;
		if (session.cwdOrigin === "managed" || !session.cwd) {
			if (!excludedSessionIds.has(session.sessionId)) tasks.push(session);
			continue;
		}
		const sessions = projects.get(session.cwd) ?? [];
		if (!excludedSessionIds.has(session.sessionId)) sessions.push(session);
		projects.set(session.cwd, sessions);
	}
	const groups = [...projects].map(([cwd, sessions]) => {
		const preference = preferences.get(cwd);
		return {
			cwd,
			name: preference?.alias ?? projectName(cwd),
			pinned: preference?.pinned ?? false,
			sessions,
		};
	});
	return {
		projects: [...groups.filter((group) => group.pinned), ...groups.filter((group) => !group.pinned)],
		tasks,
	};
}

export function taskTitle(session: SessionSummary, locale: Intl.LocalesArgument = "en-US", taskLabel = "Task"): string {
	if (session.name) return session.name;
	return `${taskLabel} · ${new Date(session.createdAt).toLocaleDateString(locale, { month: "short", day: "numeric" })}`;
}

function botMessageTime(value: string, locale: Intl.LocalesArgument): string {
	const date = new Date(value);
	const now = new Date();
	return date.toDateString() === now.toDateString()
		? date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
		: date.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

function SessionButton({
	activity,
	busy,
	deleteDisabled,
	onCopy,
	onArchive,
	onDelete,
	onPin,
	onRename,
	pinned,
	selected,
	session,
	onOpen,
	agentNavigation,
}: {
	readonly activity?: AgentActivity;
	readonly agentNavigation?: AgentSidebarNavigation;
	readonly busy: boolean;
	readonly deleteDisabled: boolean;
	readonly onCopy: (title: string) => Promise<void>;
	readonly onArchive?: (session: SessionSummary) => Promise<void>;
	readonly onDelete: (session: SessionSummary) => Promise<void>;
	readonly onPin: (session: SessionSummary, pinned: boolean) => void;
	readonly onRename: (session: SessionSummary, name: string) => Promise<void>;
	readonly pinned: boolean;
	readonly selected: boolean;
	readonly session: SessionSummary;
	readonly onOpen: (sessionId: string) => Promise<void>;
}) {
	const { t, i18n } = useTranslation();
	const botDirectory = useBotDirectory();
	const bot = session.bot?.kind === "main" ? botDirectory?.botsById.get(session.bot.botId) : undefined;
	const locale = localeForIntl(i18n.resolvedLanguage);
	const title = bot?.name ?? taskTitle(session, locale, t("Task"));
	const running = session.state === "running" || activity?.running;
	const indicator = sessionIndicator(session, selected, activity);
	const indicatorLabel = indicator ? SESSION_INDICATOR_LABELS[indicator] : undefined;
	const indicatorDescription = indicatorLabel ? t(indicatorLabel) : undefined;
	// Corrupt and unsupported rows keep their click-to-recover path but never mount the
	// agent branch: listing agents for an unusable session only produces a retry button.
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
		<div
			className={`session-row${session.bot ? " bot-session-row" : ""}`}
			data-scheduled={session.scheduled ? "true" : undefined}
		>
			<button
				aria-busy={running || undefined}
				aria-current={selected ? "page" : undefined}
				aria-description={rowDescription}
				aria-label={title}
				className="session-button"
				disabled={busy}
				onClick={() => void onOpen(session.sessionId)}
				title={recoveryDescription ? `${title} — ${recoveryDescription}` : title}
				type="button"
			>
				{session.bot?.kind === "main" && (
					<span className="bot-session-avatar">
						<BotIdentityAvatar bot={bot} followPointer paused size={46} state={running ? "thinking" : "idle"} />
					</span>
				)}
				{session.bot?.kind === "main" ? (
					<span className="bot-session-copy">
						<span className="bot-session-name">
							<span className="bot-session-title">
								<SessionStatusIndicator indicator={indicator} />
								<span>{title}</span>
							</span>
							<time dateTime={session.updatedAt}>{botMessageTime(session.updatedAt, locale)}</time>
						</span>
						<span className="bot-session-preview">{session.botMessagePreview || t("No messages yet.")}</span>
					</span>
				) : (
					<span className="session-button-title">
						<SessionStatusIndicator indicator={indicator} />
						{title}
					</span>
				)}
			</button>
			{!session.bot && (
				<SessionActions
					onArchive={
						!session.scheduled && session.state !== "unsupported" && session.state !== "corrupt"
							? onArchive
							: undefined
					}
					archiveDisabled={Boolean(running) || deleteDisabled}
					allowRename={!session.scheduled && session.state !== "unsupported"}
					deleteDisabled={deleteDisabled || session.state === "unsupported"}
					disabled={busy}
					displayName={title}
					onCopy={onCopy}
					onDelete={onDelete}
					onPin={onPin}
					onRename={onRename}
					pinned={pinned}
					session={session}
				/>
			)}
			{agentToggle}
		</div>
	);
	return (
		<div className="session-motion-item" data-sidebar-motion-key={`session:${session.sessionId}`}>
			{agentNavigation && !agentRowUnavailable ? (
				<AgentSidebarBranch sessionId={session.sessionId} navigation={agentNavigation}>
					{row}
				</AgentSidebarBranch>
			) : (
				row()
			)}
		</div>
	);
}

function SessionSection({
	actions,
	children,
	label,
	motionKey,
}: {
	readonly actions?: ReactNode;
	readonly children: ReactNode;
	readonly label: string;
	readonly motionKey: string;
}) {
	const [open, setOpen] = useState(true);
	const expansion = useRef({ motionKey, open });
	if (expansion.current.motionKey !== motionKey) expansion.current = { motionKey, open: true };
	else expansion.current = { motionKey, open };
	if (open !== expansion.current.open) setOpen(expansion.current.open);
	return (
		<section className="session-section" data-open={open} data-sidebar-motion-key={motionKey}>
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
			{actions}
			<div className="session-section-drawer" inert={!open}>
				<div className="session-section-items">{children}</div>
			</div>
		</section>
	);
}

function ProjectGroup({
	activityBySession,
	actionsActive,
	group,
	onActivateActions,
	onDeactivateActions,
	isDeleteDisabled,
	selectedSessionId,
	agentNavigation,
	workspace,
}: {
	readonly activityBySession: ReadonlyMap<string, AgentActivity>;
	readonly actionsActive: boolean;
	readonly group: ProjectSessionGroup;
	readonly onActivateActions: () => void;
	readonly onDeactivateActions: () => void;
	readonly isDeleteDisabled: (session: SessionSummary) => boolean;
	readonly selectedSessionId: string | null;
	readonly agentNavigation?: AgentSidebarNavigation;
	readonly workspace: SessionSidebarWorkspace;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(true);
	const owner = group.cwd;
	const expansion = useRef({ owner, open });
	if (expansion.current.owner !== owner) expansion.current = { owner, open: true };
	else expansion.current = { owner, open };
	if (open !== expansion.current.open) setOpen(expansion.current.open);
	const busy = workspace.busy || workspace.projectBusy(group);
	return (
		<div className="project-group" data-open={open} data-sidebar-motion-key={`project:${group.cwd}`}>
			<button
				aria-expanded={open}
				aria-label={t(open ? "Collapse {{name}} project" : "Expand {{name}} project", { name: group.name })}
				className="project-heading"
				data-sidebar-motion-exit="true"
				data-sidebar-motion-key={`project:${group.cwd}:header`}
				onClick={() => setOpen((current) => !current)}
				title={group.cwd}
				type="button"
			>
				<AnimatedNavIcon expanded={open} kind="folder" />
				<span>{group.name}</span>
			</button>
			<ProjectActions
				active={actionsActive}
				busy={busy}
				group={group}
				onActivate={onActivateActions}
				onCreate={workspace.onCreateProjectSession}
				onDeactivate={onDeactivateActions}
				onDelete={workspace.onDeleteProject}
				onPin={workspace.onPinProject}
				onPreviewDelete={workspace.onPreviewProjectDelete}
				onRename={workspace.onRenameProject}
			/>
			<div className="project-drawer" inert={!open}>
				<div className="project-sessions">
					{group.sessions.map((session) => (
						<SessionButton
							activity={activityBySession.get(session.sessionId)}
							agentNavigation={agentNavigation}
							busy={busy}
							deleteDisabled={isDeleteDisabled(session)}
							key={session.sessionId}
							onCopy={workspace.onCopySessionTitle}
							onArchive={workspace.onArchiveSession}
							onDelete={workspace.onDeleteSession}
							onOpen={workspace.onOpen}
							onPin={workspace.onPinSession}
							onRename={workspace.onRenameSession}
							pinned={false}
							selected={selectedSessionId === session.sessionId}
							session={session}
						/>
					))}
				</div>
			</div>
		</div>
	);
}

export const SessionSidebar = memo(function SessionSidebar({
	state,
	agentNavigation: providedAgentNavigation,
	isClosing,
	destination,
	onSettings,
	onUpdate,
	onCheckUpdate,
	checkingUpdate = false,
	onSkills,
	onCreateBot,
	onSchedules,
	onOpenSchedule,
	onDeleteSchedule,
	onWidthChange,
	loadChangelog,
	scheduleTasks,
	selectedScheduleTaskId,
	updateState,
	width,
	workspace,
}: SessionSidebarProps) {
	const { t, i18n } = useTranslation();
	const agentMotionSeen = useRef(new Set<string>());
	const attentionAgentKey = state.interactionOrder
		.flatMap((id) => {
			const interaction = state.interactionsById.get(id);
			return interaction?.agentId ? [interaction.agentId] : [];
		})
		.sort()
		.join("\n");
	const attentionAgentIds = useMemo(
		() => new Set(attentionAgentKey ? attentionAgentKey.split("\n") : []),
		[attentionAgentKey],
	);
	const agentNavigation = useMemo(
		() =>
			providedAgentNavigation
				? {
						...providedAgentNavigation,
						motionSeen: agentMotionSeen.current,
						attentionAgentIds,
					}
				: undefined,
		[providedAgentNavigation, attentionAgentIds],
	);
	const {
		busy,
		space,
		newTaskOpen,
		onCopySessionTitle,
		onArchiveSession,
		onDeleteSession,
		onSpaceChange,
		onNewTask,
		onOpen,
		onPinSession,
		onRenameSession,
		pinnedSessionIds,
		preferences,
	} = workspace;
	const locale = localeForIntl(i18n.resolvedLanguage);
	const scheduledTaskIds = useMemo(() => new Set(scheduleTasks.map(({ id }) => id)), [scheduleTasks]);
	const visibleScheduleTasks = useMemo(
		() => scheduleTasks.filter((task) => task.status === "active" || task.status === "paused"),
		[scheduleTasks],
	);
	const modeSessions = useMemo(() => sidebarSessions(state), [state]);
	const spaceSessions = useMemo(
		() => modeSessions.filter((session) => sessionBelongsToSpace(session, space)),
		[modeSessions, space],
	);
	const { activityBySession, layoutKey: agentLayoutKey } = useAgentActivities(
		agentNavigation?.api,
		spaceSessions,
		agentNavigation?.attentionAgentIds,
	);
	const scheduledSessions = useMemo(
		() => spaceSessions.filter((session) => session.scheduled && !scheduledTaskIds.has(session.scheduled.taskId)),
		[spaceSessions, scheduledTaskIds],
	);
	const tree = useMemo(
		() => buildSessionTree(state, preferences, pinnedSessionIds),
		[pinnedSessionIds, preferences, state],
	);
	const resizeRef = useRef<{ readonly pointerId: number; readonly x: number; readonly width: number } | null>(null);
	const [activeProjectActions, setActiveProjectActions] = useState<string | null>(null);
	const [groupingByMode, setGroupingByMode] = useState(() => {
		try {
			return loadSessionGroupingPreferences(localStorage);
		} catch {
			return DEFAULT_SESSION_GROUPING;
		}
	});
	const grouping = groupingByMode.chat;
	const allSessions = useMemo(
		() => spaceSessions.filter((session) => session.scheduled === undefined),
		[spaceSessions],
	);
	const botSessions = useMemo(() => allSessions.filter((session) => session.bot?.kind === "main"), [allSessions]);
	const ordinarySessions = useMemo(() => allSessions.filter((session) => !session.bot), [allSessions]);
	const pinnedSessions = useMemo(
		() => ordinarySessions.filter((session) => pinnedSessionIds.has(session.sessionId)),
		[ordinarySessions, pinnedSessionIds],
	);
	const sessions = useMemo(
		() => ordinarySessions.filter((session) => !pinnedSessionIds.has(session.sessionId)),
		[ordinarySessions, pinnedSessionIds],
	);
	const hasSessions = space === "bot" ? botSessions.length > 0 : allSessions.length > 0;
	const sections =
		grouping === "date"
			? groupSessionsByDate(sessions, new Date(), locale)
			: grouping === "status"
				? groupSessionsByStatus(sessions, state, activityBySession)
				: grouping === "unread"
					? groupSessionsByUnread(sessions)
					: [];
	const motionLayoutKey = JSON.stringify([
		space,
		width,
		locale,
		agentLayoutKey,
		botSessions.map((session) => session.sessionId),
		pinnedSessions.map((session) => session.sessionId),
		grouping === "project"
			? [
					tree.projects.map((group) => [group.cwd, group.sessions.map((session) => session.sessionId)]),
					tree.tasks.map((session) => session.sessionId),
				]
			: grouping === "none"
				? sessions.map((session) => session.sessionId)
				: sections.map((section) => [section.key, section.sessions.map((session) => session.sessionId)]),
		visibleScheduleTasks.slice(0, 6).map((task) => task.id),
		scheduledSessions.map((session) => session.sessionId),
	]);
	// biome-ignore lint/correctness/useExhaustiveDependencies(space): Changing destination or space dismisses the previous project action menu.
	// biome-ignore lint/correctness/useExhaustiveDependencies(destination): Changing destination or space dismisses the previous project action menu.
	useEffect(() => setActiveProjectActions(null), [destination, space]);
	const isDeleteDisabled = (session: SessionSummary) =>
		session.state === "running" ||
		(state.activeSessionId === session.sessionId && state.activeTurnId !== null) ||
		state.interactionOrder.some(
			(interactionId) => state.interactionsById.get(interactionId)?.sessionId === session.sessionId,
		);
	const selectedSessionId =
		!agentNavigation?.active && !newTaskOpen && destination === "tasks" ? state.activeSessionId : null;
	const renderSession = (session: SessionSummary) => (
		<SessionButton
			activity={activityBySession.get(session.sessionId)}
			agentNavigation={agentNavigation}
			busy={busy}
			deleteDisabled={isDeleteDisabled(session)}
			key={session.sessionId}
			onCopy={onCopySessionTitle}
			onArchive={onArchiveSession}
			onDelete={onDeleteSession}
			onOpen={onOpen}
			onPin={onPinSession}
			onRename={onRenameSession}
			pinned={pinnedSessionIds.has(session.sessionId)}
			selected={selectedSessionId === session.sessionId}
			session={session}
		/>
	);

	return (
		<aside className={`session-sidebar${isClosing ? " is-closing" : ""}`} aria-label={t("Tasks")}>
			<div className="window-drag-region" />
			<fieldset className="control-group mode-switch" data-mode={space} aria-label={t("Workspace mode")}>
				<span aria-hidden="true" className="mode-switch-indicator" />
				<button
					aria-pressed={space === "work"}
					className={space === "work" ? "active" : ""}
					disabled={busy}
					onClick={() => onSpaceChange("work")}
					type="button"
				>
					<Briefcase aria-hidden="true" size={iconSize.lg} />
					{t("Work")}
				</button>
				<button
					aria-pressed={space === "bot"}
					className={space === "bot" ? "active" : ""}
					disabled={busy}
					onClick={() => onSpaceChange("bot")}
					type="button"
				>
					<Robot aria-hidden="true" size={iconSize.lg} />
					{t("Bot")}
				</button>
			</fieldset>
			{space === "work" && (
				<>
					<button
						aria-current={newTaskOpen ? "page" : undefined}
						className="new-task-button"
						disabled={busy}
						onClick={onNewTask}
						type="button"
					>
						<AnimatedNavIcon kind="task" />
						{t("New task")}
					</button>
					<button
						aria-current={destination === "skills" ? "page" : undefined}
						className="sidebar-nav-button"
						disabled={busy}
						onClick={onSkills}
						type="button"
					>
						<AnimatedNavIcon kind="customize" />
						{t("Customize")}
					</button>
					<button
						aria-current={destination === "schedules" ? "page" : undefined}
						className="sidebar-nav-button"
						disabled={busy}
						onClick={onSchedules}
						type="button"
					>
						<AnimatedNavIcon kind="schedule" />
						{t("Scheduled tasks")}
					</button>
				</>
			)}
			<nav
				aria-label={t("Conversation list")}
				className="project-list"
				data-empty={!hasSessions || undefined}
				data-grouping={grouping}
			>
				{space === "work" && (
					<SessionGroupingMenu
						onChange={(nextGrouping: SessionGroupBy) => {
							setGroupingByMode(() => {
								const next = { chat: nextGrouping, code: nextGrouping };
								try {
									saveSessionGroupingPreferences(localStorage, next);
								} catch {
									// The preference remains renderer-local when storage is unavailable.
								}
								return next;
							});
						}}
						value={grouping}
					/>
				)}
				<SidebarListMotion
					layoutKey={motionLayoutKey}
					ownerKey={`unified:${space}:${grouping}:${destination}`}
					scope={`unified:${space}:${grouping}:${destination}:${isClosing ? "closing" : "open"}`}
				>
					{space === "bot" && (
						<SessionSection
							actions={
								<div className="bot-section-actions">
									<button
										aria-label={t("New bot")}
										className="session-section-action"
										disabled={busy}
										onClick={onCreateBot}
										title={t("New bot")}
										type="button"
									>
										<Plus aria-hidden="true" size={iconSize.md} />
									</button>
								</div>
							}
							label={t("Bots")}
							motionKey="unified:section:bots"
						>
							{botSessions.map(renderSession)}
						</SessionSection>
					)}
					{!hasSessions && <p className="empty-copy">{t(space === "bot" ? "No bots yet." : "No tasks yet.")}</p>}
					{pinnedSessions.length > 0 && (
						<SessionSection label={t("Pinned")} motionKey="unified:section:pinned">
							{pinnedSessions.map(renderSession)}
						</SessionSection>
					)}
					{space === "work" && grouping === "project" && tree.projects.length > 0 && (
						<h2 className="ordinary-session-heading" data-sidebar-motion-key="unified:ordinary-projects:header">
							{t("Projects")}
						</h2>
					)}
					{space === "work" &&
						grouping === "project" &&
						tree.projects.map((group) => (
							<ProjectGroup
								activityBySession={activityBySession}
								agentNavigation={agentNavigation}
								actionsActive={activeProjectActions === group.cwd}
								group={group}
								key={group.cwd}
								onActivateActions={() => setActiveProjectActions(group.cwd)}
								onDeactivateActions={() => setActiveProjectActions(null)}
								isDeleteDisabled={isDeleteDisabled}
								selectedSessionId={selectedSessionId}
								workspace={workspace}
							/>
						))}
					{space === "work" && grouping === "project" && tree.tasks.length > 0 && (
						<section className="loose-tasks" data-sidebar-motion-key="unified:loose">
							<h2 data-sidebar-motion-exit="true" data-sidebar-motion-key="unified:loose:header">
								{t("Tasks")}
							</h2>
							{tree.tasks.map(renderSession)}
						</section>
					)}
					{grouping === "date" &&
						sections.map((section) => (
							<SessionSection
								key={`unified:date:${section.key}`}
								label={t(section.label)}
								motionKey={`unified:date:${section.key}`}
							>
								{section.sessions.map(renderSession)}
							</SessionSection>
						))}
					{grouping === "status" &&
						sections.map((section) => (
							<SessionSection
								key={`unified:status:${section.key}`}
								label={t(section.label, { context: "session_grouping" })}
								motionKey={`unified:status:${section.key}`}
							>
								{section.sessions.map(renderSession)}
							</SessionSection>
						))}
					{grouping === "unread" &&
						sections.map((section) => (
							<SessionSection
								key={`unified:unread:${section.key}`}
								label={t(section.label)}
								motionKey={`unified:unread:${section.key}`}
							>
								{section.sessions.map(renderSession)}
							</SessionSection>
						))}
					{grouping === "none" && sessions.map(renderSession)}
					{space === "work" && (visibleScheduleTasks.length > 0 || scheduledSessions.length > 0) && (
						<section
							aria-label={t("Scheduled tasks")}
							className="scheduled-task-quick-list"
							data-sidebar-motion-key="unified:scheduled"
						>
							<h2>{t("Scheduled tasks")}</h2>
							{visibleScheduleTasks.slice(0, 6).map((task) => (
								<div className="session-row scheduled-task-quick-row" key={task.id}>
									<button
										aria-current={
											destination === "schedules" && task.id === selectedScheduleTaskId ? "page" : undefined
										}
										aria-label={task.name}
										className="scheduled-task-quick-open"
										disabled={busy}
										onClick={() => onOpenSchedule(task.id)}
										type="button"
									>
										<span className={`scheduled-task-quick-dot state-${task.status}`} />
										<span>{task.name}</span>
										<small>{t(task.schedule.kind === "once" ? "Once" : task.schedule.kind)}</small>
										{task.unreadCount > 0 && <i>{task.unreadCount}</i>}
									</button>
									<ScheduledTaskActions
										deleteDisabled={task.activeRunId !== undefined}
										disabled={busy}
										onDelete={onDeleteSchedule}
										task={task}
									/>
								</div>
							))}
							{scheduledSessions.map(renderSession)}
						</section>
					)}
				</SidebarListMotion>
			</nav>
			<div className="sidebar-footer">
				<AccountMenu
					onSettings={onSettings}
					onCheckUpdate={onCheckUpdate}
					onUpdate={onUpdate}
					checkingUpdate={checkingUpdate}
					updateState={updateState}
					loadChangelog={loadChangelog}
				/>
			</div>
			<hr
				aria-valuenow={width}
				aria-valuemin={SESSION_SIDEBAR_NARROW_WIDTH}
				aria-valuemax={clampSessionSidebarWidth(SESSION_SIDEBAR_MAX_WIDTH)}
				aria-label={t("Resize sessions sidebar")}
				aria-orientation="vertical"
				className="session-sidebar-resizer"
				onKeyDown={(event) => {
					if (event.key === "ArrowLeft") onWidthChange(width - 16);
					else if (event.key === "ArrowRight") onWidthChange(width + 16);
					else return;
					event.preventDefault();
				}}
				onPointerDown={(event) => {
					resizeRef.current = { pointerId: event.pointerId, x: event.clientX, width };
					event.currentTarget.setPointerCapture(event.pointerId);
				}}
				onPointerMove={(event) => {
					const start = resizeRef.current;
					if (!start || start.pointerId !== event.pointerId) return;
					onWidthChange(start.width + event.clientX - start.x, false);
				}}
				onPointerUp={(event) => {
					const start = resizeRef.current;
					if (start?.pointerId === event.pointerId) {
						onWidthChange(start.width + event.clientX - start.x);
						resizeRef.current = null;
					}
					if (event.currentTarget.hasPointerCapture(event.pointerId))
						event.currentTarget.releasePointerCapture(event.pointerId);
				}}
				onPointerCancel={(event) => {
					const start = resizeRef.current;
					if (start?.pointerId === event.pointerId) onWidthChange(start.width, false);
					resizeRef.current = null;
				}}
				onLostPointerCapture={(event) => {
					const start = resizeRef.current;
					if (start?.pointerId === event.pointerId) onWidthChange(start.width, false);
					resizeRef.current = null;
				}}
				tabIndex={0}
			/>
		</aside>
	);
});
