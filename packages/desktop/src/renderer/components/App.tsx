import {
	type BotGroupView,
	type BotView,
	type InteractionResponseInput,
	MAX_BOT_GROUP_MEMBERS,
	type ModelOptionView,
	type ModelSettingsView,
	type PermissionPresetView,
	type PlanView,
	type ScheduleTaskView,
	type SessionDeliveredFileView,
	type SessionSummary,
	type SkillSummaryView,
	type ThinkingSelectionView,
} from "@metis/app-protocol";
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DesktopApiEvent, MetisDesktopApi } from "../../shared/desktop-api.ts";
import { sameAppShell, selectAppShell } from "../app-shell-selector.ts";
import type { ConversationSubmission } from "../composer-submission.ts";
import type { AgentConversationTarget } from "../conversation-target.ts";
import { useAppStore } from "../hooks/use-app-store.ts";
import { useAppearancePreferences } from "../hooks/use-appearance-preferences.ts";
import { useBotGroups } from "../hooks/use-bot-groups.ts";
import { useDesktopUpdate } from "../hooks/use-desktop-update.ts";
import { useScheduleStore } from "../hooks/use-schedule-store.ts";
import { useSessionWorkspace } from "../hooks/use-session-workspace.ts";
import { localeForIntl } from "../i18n.ts";
import { ArrowLeft, ArrowRight, Globe, Plus, SidebarSimple } from "../icons.tsx";
import { MODAL_SELECTOR } from "../modal-presence.ts";
import { animateNewTaskComposer } from "../new-task-composer-transition.ts";
import { useProfileIdentity } from "../profile-identity.ts";
import type { ProjectSessionGroup } from "../session-groups.ts";
import { botMessageTime, firstInteractionForSession, taskTitle } from "../session-view-utils.ts";
import { type NewTaskDraft, SessionWorkspaceWorkflow, sessionProjectKey } from "../session-workspace-workflow.ts";
import type { AppStore, AppStoreSnapshot } from "../store/app-store.ts";
import { ScheduleStore } from "../store/schedule-store.ts";
import { sidebarSessions } from "../store/session-grouping.ts";
import { iconSize } from "../ui/icon-size.ts";
import type { WorkMode } from "../work-mode.ts";
import { sessionBelongsToSpace, type WorkspaceSpace } from "../workspace-space.ts";
import { BotCreateDialog, type BotCreateSubmission } from "./BotCreateDialog.tsx";
import { BotDirectoryContext, type BotDirectoryContextValue, useBotProfiles } from "./BotDirectoryContext.tsx";
import { BotGlobalSearchDialog } from "./BotGlobalSearchDialog.tsx";
import { BotGroupAvatar } from "./BotGroupAvatar.tsx";
import { BotGroupWorkspace } from "./BotGroupChat.tsx";
import { BotGroupDialog } from "./BotGroupDialog.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";
import type { BotSidebarPage } from "./BotSidebar.tsx";
import { CodeProjectSetup } from "./CodeProjectSetup.tsx";
import type { ComposerSubmission } from "./Composer.tsx";
import { ConversationScopeProvider, type PermissionRuleReference } from "./ConversationScope.tsx";
import { DelayedPlaceholder } from "./DelayedPlaceholder.tsx";
import { HomeProjectPicker } from "./HomeProjectPicker.tsx";
import { InteractionHost } from "./InteractionHost.tsx";
import { ModelSelector } from "./ModelSelector.tsx";
import { NewTaskHome, recentProjectsFromGroups } from "./NewTaskHome.tsx";
import { PermissionSelector } from "./PermissionSelector.tsx";
import { PluginsPanel } from "./PluginsPanel.tsx";
import { FileSelectionProvider } from "./preview/FileSelectionContext.tsx";
import type { UniversalPreviewTarget } from "./preview/preview-kinds.ts";
import { RecoveryBanner } from "./RecoveryBanner.tsx";
import { SCHEDULE_KEEP_AWAKE_KEY, ScheduledTasksPanel } from "./ScheduledTasksPanel.tsx";
import type { SessionChatSubmit, SessionChatViewContext } from "./SessionChatView.tsx";
import {
	buildSessionTree,
	clampSessionSidebarPreferredWidth,
	clampSessionSidebarWidth,
	SessionSidebar,
	type SessionSidebarState,
	type SidebarDestination,
	sessionSidebarDefaultWidth,
} from "./SessionSidebar.tsx";
import { clampToolsSidebarWidth, SessionWorkspaceView, type WorkspaceProject } from "./SessionWorkspace.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";
import type { SkillCreationTarget } from "./SkillCreationDialog.tsx";
import type { ComposerSlashCommand } from "./SlashCommandMenu.tsx";
import { StartupWarnings } from "./StartupWarnings.tsx";
import { SystemNotice, systemErrorNotice } from "./SystemNotice.tsx";
import { ThinkingSelector } from "./ThinkingSelector.tsx";

interface AppProps {
	readonly startupWarnings?: readonly string[];
	readonly api: MetisDesktopApi;
	readonly store: AppStore;
}

type WindowsNavigationLocation =
	| { readonly view: "settings" }
	| { readonly view: "group"; readonly groupId: string }
	| { readonly view: "tasks"; readonly space: WorkspaceSpace; readonly sessionId: string | null }
	| { readonly view: "skills"; readonly section: "skills" | "mcp" }
	| { readonly view: "schedules"; readonly taskId: string | null };

const ASSISTED_SCHEDULE_PROMPT =
	"I want to set up a scheduled task. Briefly explain how scheduled tasks work in Metis, then ask me a few concise questions to determine what it should do, when it should run, and whether it should use an available Skill. Do not create the task until I confirm the details.";

interface CodeProjectSetupRequest {
	readonly draft: NewTaskDraft;
	readonly generation: number;
}

export function sessionDisplayTitle(session: Pick<SessionSummary, "cwd" | "cwdOrigin" | "name">): string {
	return session.name || (session.cwdOrigin === "managed" ? "Chat" : session.cwd) || "Metis";
}

const SESSION_SIDEBAR_WIDTH_KEY = "metis.session-sidebar-width.v1";
const TOOLS_SIDEBAR_WIDTH_KEY = "metis.tools-sidebar-width.v3";
const TOOLS_SIDEBAR_DEFAULT_WIDTH = 393;
const selectSidebarRevision = (snapshot: AppStoreSnapshot) => snapshot.sidebarRevision;

function loadSessionSidebarPreferredWidth(): number {
	try {
		const value = Number.parseInt(localStorage.getItem(SESSION_SIDEBAR_WIDTH_KEY) ?? "", 10);
		if (!Number.isInteger(value)) return sessionSidebarDefaultWidth();
		return clampSessionSidebarPreferredWidth(value);
	} catch {
		return sessionSidebarDefaultWidth();
	}
}

function loadToolsSidebarPreferredWidth(sessionId?: string): number | undefined {
	try {
		const keys = [TOOLS_SIDEBAR_WIDTH_KEY];
		if (sessionId) keys.push(`metis.tools-sidebar-width.v2:${sessionId}`);
		for (const key of keys) {
			const value = Number(localStorage.getItem(key));
			if (Number.isFinite(value) && value > 0) return value;
		}
	} catch {
		// The current in-memory preference remains usable when storage is unavailable.
	}
	return undefined;
}

function SessionsSidebarToggle({
	onToggle,
	open,
	size,
}: {
	readonly onToggle: () => void;
	readonly open: boolean;
	readonly size: number;
}) {
	const { t } = useTranslation();
	return (
		<button
			aria-label={t(open ? "Hide sessions sidebar" : "Show sessions sidebar")}
			aria-pressed={open}
			className="sessions-sidebar-toggle-fixed"
			onClick={onToggle}
			type="button"
		>
			<SidebarSimple aria-hidden="true" size={size} />
		</button>
	);
}

export function App({ api, store, startupWarnings }: AppProps) {
	const { i18n, t } = useTranslation();
	const { displayName } = useProfileIdentity();
	const state = useAppStore(store, selectAppShell, sameAppShell);
	const sidebarRevision = useAppStore(store, selectSidebarRevision);
	// biome-ignore lint/correctness/useExhaustiveDependencies(sidebarRevision): The store revision invalidates sidebar projections backed by mutable maps.
	const sidebarState = useMemo<SessionSidebarState>(
		() => ({
			sessionsById: state.sessionsById,
			sessionOrder: state.sessionOrder,
			activeSessionId: state.activeSessionId,
			activeTurnId: state.activeTurnId,
			interactionsById: state.interactionsById,
			interactionOrder: state.interactionOrder,
		}),
		[
			sidebarRevision,
			state.activeSessionId,
			state.activeTurnId,
			state.interactionOrder,
			state.interactionsById,
			state.sessionOrder,
			state.sessionsById,
		],
	);
	const scheduleStoreRef = useRef<ScheduleStore | null>(null);
	if (!scheduleStoreRef.current) scheduleStoreRef.current = new ScheduleStore();
	const scheduleStore = scheduleStoreRef.current;
	const scheduleState = useScheduleStore(scheduleStore);
	const workspaceEventObserver = useRef<(event: DesktopApiEvent) => void>(() => undefined);
	const workspaceVisibleSession = useRef<string | null>(null);
	const workspaceWorkflowRef = useRef<SessionWorkspaceWorkflow | null>(null);
	if (!workspaceWorkflowRef.current) {
		workspaceWorkflowRef.current = new SessionWorkspaceWorkflow({
			api,
			store,
			storage: localStorage,
			getVisibleSessionId: () => workspaceVisibleSession.current,
			onDesktopEvent: (event) => workspaceEventObserver.current(event),
		});
	}
	const workspaceWorkflow = workspaceWorkflowRef.current;
	const workspaceState = useSessionWorkspace(workspaceWorkflow);
	const mode = workspaceState.mode;
	const space = workspaceState.space;
	const newTaskDraft = workspaceState.draft;
	const bootstrapped = workspaceState.bootstrapped;
	const draftBusy = workspaceState.draftBusy;
	const [destination, setDestination] = useState<SidebarDestination>("tasks");
	const [botCreateOpen, setBotCreateOpen] = useState(false);
	const [groupId, setGroupId] = useState<string | null>(null);
	const [groupDialog, setGroupDialog] = useState<"create" | "add" | null>(null);
	const [botSidebarPage, setBotSidebarPage] = useState<BotSidebarPage>("overview");
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [imageGenerationSettingsFocus, setImageGenerationSettingsFocus] = useState(false);
	const [permissionRuleFocus, setPermissionRuleFocus] = useState<PermissionRuleReference | null>(null);
	const [codeProjectSetupOpen, setCodeProjectSetupOpen] = useState(false);
	const codeProjectSetupGeneration = useRef(0);
	const codeProjectSetupRequest = useRef<CodeProjectSetupRequest | null>(null);
	const settingsReturnFocusRef = useRef<HTMLElement | null>(null);
	const [selectedScheduleTaskId, setSelectedScheduleTaskId] = useState<string | null>(null);
	const projectPreferences = workspaceState.projectPreferences;
	const pinnedSessionIds = workspaceState.pinnedSessionIds;
	const [sessionsSidebarOpen, setSessionsSidebarOpen] = useState(true);
	const [sessionSidebarPreferredWidth, setSessionSidebarPreferredWidth] = useState(loadSessionSidebarPreferredWidth);
	const [sessionSidebarWidth, setSessionSidebarWidth] = useState(() =>
		clampSessionSidebarWidth(sessionSidebarPreferredWidth),
	);
	const [knowledgeRequest, setKnowledgeRequest] = useState<{ id: number; sessionId: string }>();
	const [previewRequest, setPreviewRequest] = useState<UniversalPreviewTarget | null>(null);
	const [planPreviewRequest, setPlanPreviewRequest] = useState<{
		readonly sessionId: string;
		readonly plan: PlanView;
	} | null>(null);
	const [activeAgentConversation, setActiveAgentConversation] = useState<AgentConversationTarget | null>(null);
	const [agentRemovalRequest, setAgentRemovalRequest] = useState<{
		nonce: number;
		rootSessionId: string;
		agentIds: readonly string[];
	}>();
	const [agentRenameRequest, setAgentRenameRequest] = useState<{
		nonce: number;
		rootSessionId: string;
		agentId: string;
		name: string;
	}>();
	const [agentFocusRequest, setAgentFocusRequest] = useState<{
		nonce: number;
		target: AgentConversationTarget;
	} | null>(null);
	const chatFocusNonce = useRef(0);
	const focusAgentConversation = useCallback((target: AgentConversationTarget | null) => {
		// A newer child/tab selection supersedes an unfinished mode switch.
		if (target) chatFocusNonce.current += 1;
		setActiveAgentConversation(target);
	}, []);
	const [chatFocusRequest, setChatFocusRequest] = useState<{ nonce: number; sessionId: string | null } | null>(null);
	const requestChatFocus = useCallback((sessionId: string | null) => {
		setActiveAgentConversation(null);
		chatFocusNonce.current += 1;
		setChatFocusRequest({ nonce: chatFocusNonce.current, sessionId });
	}, []);
	const { theme, setTheme, generalPreferences, setGeneralPreferences, reducedMotion, resolvedTheme } =
		useAppearancePreferences(api);
	const [modelSettings, setModelSettings] = useState<ModelSettingsView | null>(null);
	const [skills, setSkills] = useState<readonly SkillSummaryView[]>([]);
	const [pluginSection, setPluginSection] = useState<"skills" | "mcp">("skills");
	const [navigationBack, setNavigationBack] = useState<WindowsNavigationLocation[]>([]);
	const [navigationForward, setNavigationForward] = useState<WindowsNavigationLocation[]>([]);
	const [navigationBusy, setNavigationBusy] = useState(false);
	const [skillCatalogEpoch, setSkillCatalogEpoch] = useState(0);
	const [message, setMessage] = useState("Starting Metis…");
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [composerControl, setComposerControl] = useState<{
		readonly id: number;
		readonly target: "model" | "thinking" | "mcp" | null;
	}>({ id: 0, target: null });
	const dirtyToolSessionIds = [...workspaceState.dirtySessionIds];
	const toolCleanupSessionIds = workspaceState.cleanupSessionIds;
	const [fullscreen, setFullscreen] = useState(false);
	const currentNavigationLocation = useMemo<WindowsNavigationLocation>(() => {
		if (settingsOpen) return { view: "settings" };
		if (destination === "group" && groupId) return { view: "group", groupId };
		if (destination === "skills") return { view: "skills", section: pluginSection };
		if (destination === "schedules") return { view: "schedules", taskId: selectedScheduleTaskId };
		const active = state.activeSessionId ? state.sessionsById.get(state.activeSessionId) : undefined;
		return {
			view: "tasks",
			space,
			sessionId:
				(space === "work" && newTaskDraft) || !active || !sessionBelongsToSpace(active, space)
					? null
					: active.sessionId,
		};
	}, [
		destination,
		groupId,
		newTaskDraft,
		pluginSection,
		selectedScheduleTaskId,
		settingsOpen,
		space,
		state.activeSessionId,
		state.sessionsById,
	]);
	const rememberCurrentNavigation = useCallback(() => {
		if (api.platform !== "win32") return;
		setNavigationBack((entries) => {
			const previous = entries.at(-1);
			return previous && JSON.stringify(previous) === JSON.stringify(currentNavigationLocation)
				? entries
				: [...entries.slice(-49), currentNavigationLocation];
		});
		setNavigationForward([]);
	}, [api.platform, currentNavigationLocation]);
	useEffect(() => {
		let cancelled = false;
		if (api.isFullScreen) {
			void api
				.isFullScreen()
				.then((isFull) => {
					if (!cancelled) setFullscreen(isFull);
				})
				.catch(() => undefined);
		}
		const unsubscribe = api.subscribeFullScreen?.((isFull) => {
			if (!cancelled) setFullscreen(isFull);
		});
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, [api]);
	const modelSettingsGeneration = useRef(0);
	const handlePreviewDeliveredFile = useCallback(
		(sessionId: string, file: SessionDeliveredFileView, rootSessionId?: string) => {
			if (space === "bot") setBotSidebarPage("preview");
			setPreviewRequest({
				source: "delivered",
				sessionId,
				...(rootSessionId ? { rootSessionId } : {}),
				fileId: file.fileId,
				name: file.name,
			});
		},
		[space],
	);
	const updateSessionSidebarWidth = useCallback((width: number, persist = true) => {
		const clamped = clampSessionSidebarWidth(width);
		setSessionSidebarWidth(clamped);
		if (!persist) return;
		setSessionSidebarPreferredWidth(clamped);
		try {
			localStorage.setItem(SESSION_SIDEBAR_WIDTH_KEY, String(clamped));
		} catch {
			// The preference remains renderer-local when storage is unavailable.
		}
	}, []);
	useEffect(() => {
		const resize = () => updateSessionSidebarWidth(sessionSidebarPreferredWidth, false);
		window.addEventListener("resize", resize);
		resize();
		return () => window.removeEventListener("resize", resize);
	}, [sessionSidebarPreferredWidth, updateSessionSidebarWidth]);
	const skillListGeneration = useRef(0);
	const scheduleSubscriptionGeneration = useRef(0);
	const scheduleSnapshotRequest = useRef<Promise<void> | null>(null);
	const activeVisibleSession = state.activeSessionId ? state.sessionsById.get(state.activeSessionId) : undefined;
	const visibleSessionId =
		!settingsOpen &&
		destination === "tasks" &&
		(space === "bot" || newTaskDraft === null) &&
		state.activeSessionId &&
		activeVisibleSession &&
		sessionBelongsToSpace(activeVisibleSession, space)
			? state.activeSessionId
			: null;
	workspaceVisibleSession.current = visibleSessionId;
	const reportError = useCallback((cause: unknown) => {
		setError(cause instanceof Error ? cause.message : "Metis could not complete the request.");
	}, []);
	const { updateNotice, setUpdateNotice, desktopUpdate, checkDesktopUpdate, startDesktopUpdate } = useDesktopUpdate(
		api,
		reportError,
	);
	const clearError = useCallback(() => {
		setError(null);
		workspaceWorkflow.dismissFailure();
	}, [workspaceWorkflow]);
	useEffect(() => {
		setError(workspaceState.failure?.reason ?? null);
	}, [workspaceState.failure]);
	useEffect(() => setMessage(workspaceState.message), [workspaceState.message]);
	const requestComposerControl = useCallback((target: "model" | "thinking" | "mcp" | null) => {
		setComposerControl((current) => ({ id: current.id + 1, target }));
	}, []);
	const handleDirtySessionIdsChange = useCallback(
		(sessionIds: readonly string[]) => workspaceWorkflow.reportDirtySessionIds(sessionIds),
		[workspaceWorkflow],
	);
	const handleToolCleanupHandled = useCallback(
		(sessionIds: readonly string[]) => workspaceWorkflow.acknowledgeCleanup(sessionIds),
		[workspaceWorkflow],
	);

	useEffect(() => {
		void api
			.setWorkspaceEditState({
				dirty: dirtyToolSessionIds.length > 0,
				language: i18n.resolvedLanguage?.startsWith("zh") ? "zh" : "en",
				visibleSessionId,
			})
			.catch(reportError);
	}, [api, dirtyToolSessionIds.length, i18n.resolvedLanguage, reportError, visibleSessionId]);

	const homeComposerFormRef = useRef<HTMLFormElement>(null);
	const conversationComposerFormRef = useRef<HTMLFormElement>(null);
	// The workspace portals its top-row tab strips into this titlebar slot;
	// null until the header mounts. Tool tabs get their own right-side slot so
	// the sidebar's header stays level with the session strips.
	const [titlebarTabsSlot, setTitlebarTabsSlot] = useState<HTMLDivElement | null>(null);
	const [titlebarToolsSlot, setTitlebarToolsSlot] = useState<HTMLDivElement | null>(null);
	const [toolsSidebarOpen, setToolsSidebarOpen] = useState(false);
	const [toolsSidebarClosing, setToolsSidebarClosing] = useState(false);
	const toolsSidebarClosingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	// Closing runs the drawer slide-out first; tests skip the animation entirely.
	const setToolsSidebar = useCallback((open: boolean) => {
		const runtime = globalThis as unknown as {
			IS_REACT_ACT_ENVIRONMENT?: boolean;
			process?: { env?: { NODE_ENV?: string } };
		};
		if (runtime.IS_REACT_ACT_ENVIRONMENT || runtime.process?.env?.NODE_ENV === "test") {
			setToolsSidebarOpen(open);
			return;
		}
		if (toolsSidebarClosingTimeoutRef.current) {
			clearTimeout(toolsSidebarClosingTimeoutRef.current);
			toolsSidebarClosingTimeoutRef.current = null;
		}
		if (open) {
			setToolsSidebarOpen(true);
			setToolsSidebarClosing(false);
			return;
		}
		setToolsSidebarClosing(true);
		toolsSidebarClosingTimeoutRef.current = setTimeout(() => {
			setToolsSidebarOpen(false);
			setToolsSidebarClosing(false);
			toolsSidebarClosingTimeoutRef.current = null;
		}, 200);
	}, []);
	useEffect(
		() => () => {
			if (toolsSidebarClosingTimeoutRef.current) clearTimeout(toolsSidebarClosingTimeoutRef.current);
		},
		[],
	);
	const [toolsSidebarPreferredWidth, setToolsSidebarPreferredWidth] = useState(() => loadToolsSidebarPreferredWidth());
	const [toolsSidebarWidth, setToolsSidebarWidth] = useState(() =>
		clampToolsSidebarWidth(toolsSidebarPreferredWidth ?? TOOLS_SIDEBAR_DEFAULT_WIDTH),
	);
	const toolsSidebarPreferredWidthRef = useRef(toolsSidebarPreferredWidth ?? TOOLS_SIDEBAR_DEFAULT_WIDTH);
	// Bumped by the Cmd/Ctrl+W shortcut that the main process forwards.
	const [closeTabRequest, setCloseTabRequest] = useState(0);
	// Every mounted SessionChatView registers its own submit here so the shared
	// file-selection provider can route "request change" actions to the owning
	// session's composer.
	const conversationSubmitsRef = useRef(new Map<string, SessionChatSubmit>());
	const registerChatSubmit = useCallback((sessionId: string, submit: SessionChatSubmit) => {
		conversationSubmitsRef.current.set(sessionId, submit);
	}, []);
	const unregisterChatSubmit = useCallback((sessionId: string, submit: SessionChatSubmit) => {
		if (conversationSubmitsRef.current.get(sessionId) === submit) conversationSubmitsRef.current.delete(sessionId);
	}, []);
	const submitFileSelection = useCallback((sessionId: string, input: ConversationSubmission) => {
		const submit = conversationSubmitsRef.current.get(sessionId);
		return submit ? submit(input) : Promise.reject(new Error("This conversation is not ready to send"));
	}, []);
	const pendingHomeTransition = useRef<{
		source: DOMRectReadOnly;
		home: HTMLFormElement;
		sessionId: string | null;
	} | null>(null);
	const homeTransitionAnimation = useRef<Animation | null>(null);
	const cancelHomeTransition = useCallback(() => {
		pendingHomeTransition.current = null;
		homeTransitionAnimation.current?.cancel();
		homeTransitionAnimation.current = null;
	}, []);
	useEffect(() => () => cancelHomeTransition(), [cancelHomeTransition]);

	const activateBrowserSession = useCallback(
		(sessionId: string) => {
			if (currentNavigationLocation.view !== "tasks" || currentNavigationLocation.sessionId !== sessionId) {
				rememberCurrentNavigation();
			}
			cancelHomeTransition();
			setDestination("tasks");
			if (store.getSnapshot().activeSessionId === sessionId) {
				workspaceWorkflow.cancelNewTask();
				return;
			}
			void workspaceWorkflow.openVisibleSession(sessionId).catch(() => undefined);
		},
		[cancelHomeTransition, currentNavigationLocation, rememberCurrentNavigation, store, workspaceWorkflow],
	);
	const requestScheduleSnapshot = useCallback(
		(replace = false): Promise<void> => {
			const supervisorEpoch = store.getSnapshot().supervisor.serverEpoch;
			const current = scheduleStore.getSnapshot();
			if (!replace && current.syncStatus === "ready" && current.serverEpoch === supervisorEpoch) {
				return Promise.resolve();
			}
			if (scheduleSnapshotRequest.current) return scheduleSnapshotRequest.current;
			const generation = ++scheduleSubscriptionGeneration.current;
			let pending!: Promise<void>;
			pending = (async () => {
				try {
					if (replace) await api.unsubscribeSchedule().catch(() => undefined);
					const result = await api.subscribeSchedule();
					if (generation === scheduleSubscriptionGeneration.current) scheduleStore.applySnapshot(result.snapshot);
				} catch (cause) {
					if (generation === scheduleSubscriptionGeneration.current) reportError(cause);
				} finally {
					if (scheduleSnapshotRequest.current === pending) scheduleSnapshotRequest.current = null;
				}
			})();
			scheduleSnapshotRequest.current = pending;
			return pending;
		},
		[api, reportError, scheduleStore, store],
	);

	const { botsById, mergeBots } = useBotProfiles(
		api,
		state.supervisor.state === "ready" ? state.supervisor.serverEpoch : null,
		reportError,
	);
	const groupEpoch = space === "bot" && state.supervisor.state === "ready" ? state.supervisor.serverEpoch : null;
	const { groups, merge: mergeGroups } = useBotGroups(api, groupEpoch, reportError);
	const selectedGroup = groups.find((group) => group.groupId === groupId);
	const openGroup = useCallback(
		(id: string) => {
			if (destination === "group" && groupId === id) return;
			rememberCurrentNavigation();
			cancelHomeTransition();
			setGroupId(id);
			setDestination("group");
		},
		[cancelHomeTransition, destination, groupId, rememberCurrentNavigation],
	);
	const openGroupRef = useRef(openGroup);
	openGroupRef.current = openGroup;
	const openGroupStable = useCallback((id: string) => openGroupRef.current(id), []);
	const savedGroup = (group: BotGroupView) => {
		mergeGroups([group]);
		openGroup(group.groupId);
	};
	workspaceEventObserver.current = (event) => {
		if (event.type === "close-tab") {
			setCloseTabRequest((request) => request + 1);
			return;
		}
		if (event.type === "open-session") {
			setDestination("tasks");
			return;
		}
		if (event.type === "supervisor") {
			if (event.view.state === "ready") void requestScheduleSnapshot();
			return;
		}
		if (event.type !== "app-server" || "id" in event.envelope) return;
		for (const change of event.envelope.params.events) {
			if (change.type === "bot/updated") mergeBots([change.bot]);
			if (change.type === "bot/group/changed") mergeGroups([change.group]);
		}
		scheduleStore.applyBatch(event.envelope.params);
		if (scheduleStore.getSnapshot().syncStatus === "resnapshot_required") void requestScheduleSnapshot(true);
	};

	useEffect(() => {
		let active = true;
		void api.setScheduleKeepAwake(localStorage.getItem(SCHEDULE_KEEP_AWAKE_KEY) === "true").catch(reportError);
		void workspaceWorkflow.start().then(() => {
			if (active) void requestScheduleSnapshot();
		});

		return () => {
			active = false;
			workspaceWorkflow.dispose();
			scheduleSubscriptionGeneration.current += 1;
			void api.unsubscribeSchedule().catch(() => undefined);
		};
	}, [api, reportError, requestScheduleSnapshot, workspaceWorkflow]);

	const renameProject = useCallback(
		(group: ProjectSessionGroup, alias: string) => workspaceWorkflow.renameProject(group, alias),
		[workspaceWorkflow],
	);
	const pinProject = useCallback(
		(group: ProjectSessionGroup, pinned: boolean) => workspaceWorkflow.pinProject(group, pinned),
		[workspaceWorkflow],
	);
	const pinSession = useCallback(
		(session: SessionSummary, pinned: boolean) => workspaceWorkflow.pinSession(session, pinned),
		[workspaceWorkflow],
	);
	const copySessionTitle = useCallback((title: string) => api.writeClipboardText({ text: title }), [api]);
	const previewProjectDelete = useCallback(
		(group: ProjectSessionGroup) => workspaceWorkflow.previewProjectDelete({ cwd: group.cwd }),
		[workspaceWorkflow],
	);
	const closeCodeProjectSetup = useCallback(() => {
		codeProjectSetupGeneration.current += 1;
		codeProjectSetupRequest.current = null;
		setCodeProjectSetupOpen(false);
	}, []);
	const restoreWindowsNavigation = useCallback(
		async (target: WindowsNavigationLocation) => {
			setNavigationBusy(true);
			try {
				cancelHomeTransition();
				closeCodeProjectSetup();
				setError(null);
				if (target.view === "settings") {
					setSettingsOpen(true);
					return;
				}
				setSettingsOpen(false);
				setImageGenerationSettingsFocus(false);
				if (target.view === "tasks") {
					setDestination("tasks");
					if (target.sessionId && store.getSnapshot().sessionsById.has(target.sessionId)) {
						await workspaceWorkflow.openVisibleSession(target.sessionId);
						requestChatFocus(target.sessionId);
					} else {
						await workspaceWorkflow.selectSpace(target.space);
						if (target.space === "work") {
							if (!workspaceWorkflow.getSnapshot().draft) workspaceWorkflow.startNewTask();
							requestChatFocus(null);
						}
					}
					return;
				}
				if (target.view === "group") {
					await workspaceWorkflow.selectSpace("bot");
					setGroupId(target.groupId);
					setDestination("group");
					return;
				}
				if (target.view === "skills") {
					setPluginSection(target.section);
					setDestination("skills");
					return;
				}
				setSelectedScheduleTaskId(target.taskId);
				setDestination("schedules");
			} finally {
				setNavigationBusy(false);
			}
		},
		[cancelHomeTransition, closeCodeProjectSetup, requestChatFocus, store, workspaceWorkflow],
	);
	const navigateBack = useCallback(() => {
		const target = navigationBack.at(-1);
		if (!target || navigationBusy) return;
		setNavigationBack((entries) => entries.slice(0, -1));
		setNavigationForward((entries) => [...entries.slice(-49), currentNavigationLocation]);
		void restoreWindowsNavigation(target).catch(reportError);
	}, [currentNavigationLocation, navigationBack, navigationBusy, reportError, restoreWindowsNavigation]);
	const navigateForward = useCallback(() => {
		const target = navigationForward.at(-1);
		if (!target || navigationBusy) return;
		setNavigationForward((entries) => entries.slice(0, -1));
		setNavigationBack((entries) => [...entries.slice(-49), currentNavigationLocation]);
		void restoreWindowsNavigation(target).catch(reportError);
	}, [currentNavigationLocation, navigationBusy, navigationForward, reportError, restoreWindowsNavigation]);
	const createEmptySessionInProject = useCallback(
		async (cwd: string): Promise<void> => {
			rememberCurrentNavigation();
			cancelHomeTransition();
			closeCodeProjectSetup();
			setDestination("tasks");
			await workspaceWorkflow.createSessionInProject(cwd);
			const created = store.getSnapshot().activeSessionId;
			if (created) requestChatFocus(created);
		},
		[
			cancelHomeTransition,
			closeCodeProjectSetup,
			rememberCurrentNavigation,
			requestChatFocus,
			store,
			workspaceWorkflow,
		],
	);

	const createEmptyProjectSession = useCallback(
		(group: ProjectSessionGroup): Promise<void> => createEmptySessionInProject(group.cwd),
		[createEmptySessionInProject],
	);
	const deleteProject = useCallback(
		(group: ProjectSessionGroup, preview: Parameters<SessionWorkspaceWorkflow["deleteProject"]>[1]) =>
			workspaceWorkflow.deleteProject(group, preview),
		[workspaceWorkflow],
	);
	const renameSession = useCallback(
		(session: SessionSummary, name: string) => workspaceWorkflow.renameSession(session, name),
		[workspaceWorkflow],
	);
	const deleteSession = useCallback(
		(session: SessionSummary) => workspaceWorkflow.deleteSession(session),
		[workspaceWorkflow],
	);
	const archiveSession = useCallback(
		(session: SessionSummary) => workspaceWorkflow.archiveSession(session),
		[workspaceWorkflow],
	);
	const restoreArchivedConversation = useCallback(
		(session: SessionSummary, agentId?: string) => workspaceWorkflow.restoreArchivedConversation(session, agentId),
		[workspaceWorkflow],
	);
	const removeAgentConversations = useCallback((rootSessionId: string, agentIds: readonly string[]) => {
		setAgentRemovalRequest((current) => ({ nonce: (current?.nonce ?? 0) + 1, rootSessionId, agentIds }));
		setActiveAgentConversation((current) =>
			current?.sessionId === rootSessionId && agentIds.includes(current.agentId) ? null : current,
		);
	}, []);
	const renameAgentConversation = useCallback((rootSessionId: string, agentId: string, name: string) => {
		setAgentRenameRequest((current) => ({ nonce: (current?.nonce ?? 0) + 1, rootSessionId, agentId, name }));
		setActiveAgentConversation((current) =>
			current?.sessionId === rootSessionId && current.agentId === agentId ? { ...current, name } : current,
		);
	}, []);
	const deleteArchivedAgent = useCallback(
		async (rootSessionId: string, agentId: string) => {
			await api.deleteAgent({ sessionId: rootSessionId, agentId, requestId: crypto.randomUUID() });
			removeAgentConversations(rootSessionId, [agentId]);
		},
		[api, removeAgentConversations],
	);

	const openVisibleSession = useCallback(
		async (sessionId: string) => {
			if (currentNavigationLocation.view !== "tasks" || currentNavigationLocation.sessionId !== sessionId) {
				rememberCurrentNavigation();
			}
			cancelHomeTransition();
			setDestination("tasks");
			closeCodeProjectSetup();
			requestChatFocus(sessionId);
			try {
				await workspaceWorkflow.openVisibleSession(sessionId);
			} catch {
				// The workflow reports the error while preserving the current projection.
			}
		},
		[
			cancelHomeTransition,
			closeCodeProjectSetup,
			currentNavigationLocation,
			rememberCurrentNavigation,
			requestChatFocus,
			workspaceWorkflow,
		],
	);
	const openAgentConversation = useCallback(
		(target: AgentConversationTarget) => {
			cancelHomeTransition();
			setDestination("tasks");
			setSettingsOpen(false);
			setImageGenerationSettingsFocus(false);
			closeCodeProjectSetup();
			focusAgentConversation(target);
			setAgentFocusRequest((current) => ({ nonce: (current?.nonce ?? 0) + 1, target }));
		},
		[cancelHomeTransition, closeCodeProjectSetup, focusAgentConversation],
	);

	const forkFromReply = useCallback(
		async (sessionId: string, entryId: string) => {
			try {
				await workspaceWorkflow.forkSession(entryId, sessionId);
			} catch (cause) {
				reportError(cause);
			}
		},
		[reportError, workspaceWorkflow],
	);
	const openScheduledSession = (sessionId: string) => {
		setDestination("tasks");
		void openVisibleSession(sessionId);
	};

	const chooseNewTaskFolder = () => workspaceWorkflow.chooseDraftFolder().catch(() => undefined);
	const chooseCodeProjectFolder = () => api.selectProjectFolder();
	const createCodeProjectFolder = (input: Parameters<MetisDesktopApi["createProjectFolder"]>[0]) =>
		api.createProjectFolder(input);
	const openCodeProjectSetup = useCallback(() => {
		const draft = workspaceWorkflow.getSnapshot().draft;
		if (!draft || draft.mode !== "code" || draft.sessionId !== null) return;
		const request = {
			draft,
			generation: codeProjectSetupGeneration.current + 1,
		};
		codeProjectSetupGeneration.current = request.generation;
		codeProjectSetupRequest.current = request;
		setCodeProjectSetupOpen(true);
	}, [workspaceWorkflow]);
	const setHomeDraftFolder = useCallback(
		(projectMode: WorkMode, cwd: string | null) => {
			const draft = workspaceWorkflow.getSnapshot().draft;
			if (!draft || draft.mode !== projectMode || draft.sessionId !== null) return;
			workspaceWorkflow.setDraftFolder(cwd);
		},
		[workspaceWorkflow],
	);
	const selectHomeProject = useCallback(
		(projectMode: WorkMode, cwd: string) => {
			setHomeDraftFolder(projectMode, cwd);
		},
		[setHomeDraftFolder],
	);
	const clearHomeProject = useCallback(
		(projectMode: WorkMode) => {
			setHomeDraftFolder(projectMode, null);
		},
		[setHomeDraftFolder],
	);
	const selectCodeProject = useCallback(
		(cwd: string, request: CodeProjectSetupRequest | null) => {
			const current = workspaceWorkflow.getSnapshot().draft;
			const active = codeProjectSetupRequest.current;
			if (
				!request ||
				active?.generation !== request.generation ||
				active.draft !== request.draft ||
				current !== request.draft ||
				current.mode !== "code" ||
				current.sessionId !== null
			)
				return;
			workspaceWorkflow.setDraftFolder(cwd);
			closeCodeProjectSetup();
		},
		[closeCodeProjectSetup, workspaceWorkflow],
	);
	const handleCodeProjectCreated = useCallback(
		(cwd: string, request: CodeProjectSetupRequest | null) => {
			selectCodeProject(cwd, request);
		},
		[selectCodeProject],
	);

	const startNewTask = useCallback(() => {
		if (currentNavigationLocation.view !== "tasks" || currentNavigationLocation.sessionId !== null) {
			rememberCurrentNavigation();
		}
		cancelHomeTransition();
		setDestination("tasks");
		closeCodeProjectSetup();
		setError(null);
		workspaceWorkflow.startNewTask();
		requestChatFocus(null);
	}, [
		cancelHomeTransition,
		closeCodeProjectSetup,
		currentNavigationLocation,
		rememberCurrentNavigation,
		requestChatFocus,
		workspaceWorkflow,
	]);

	const focusWorkspaceSession = useCallback(
		(sessionId: string | null) => {
			if (sessionId === null) {
				startNewTask();
				return;
			}
			void openVisibleSession(sessionId);
		},
		[openVisibleSession, startNewTask],
	);

	const sessionTitleFor = useCallback(
		(sessionId: string) => {
			const session = store.getSnapshot().sessionsById.get(sessionId);
			return session ? sessionDisplayTitle(session) : t("New task");
		},
		[store, t],
	);

	// Tabs are grouped by project in the strip. Managed sessions live under
	// uuid-named directories, so they have no project to show.
	const projectFor = useCallback(
		(sessionId: string): WorkspaceProject | null => {
			const session = store.getSnapshot().sessionsById.get(sessionId);
			if (!session?.cwd || session.cwdOrigin === "managed") return null;
			const name = session.cwd.split(/[\\/]/u).filter(Boolean).at(-1) ?? session.cwd;
			const alias = projectPreferences.get(sessionProjectKey(session.cwd))?.alias;
			return { key: session.cwd, cwd: session.cwd, name: alias ?? name };
		},
		[projectPreferences, store],
	);

	const changeMode = useCallback(
		(nextMode: WorkMode) => {
			void workspaceWorkflow.selectMode(nextMode);
		},
		[workspaceWorkflow],
	);
	const changeSpace = useCallback(
		(nextSpace: WorkspaceSpace) => {
			if (nextSpace !== space) rememberCurrentNavigation();
			cancelHomeTransition();
			closeCodeProjectSetup();
			setActiveAgentConversation(null);
			setDestination("tasks");
			void workspaceWorkflow.selectSpace(nextSpace).catch(reportError);
		},
		[cancelHomeTransition, closeCodeProjectSetup, rememberCurrentNavigation, reportError, space, workspaceWorkflow],
	);

	const visibleNewTaskDraft = destination === "tasks" && space === "work" ? newTaskDraft : null;
	const recentHomeProjects = useMemo(
		() => recentProjectsFromGroups(buildSessionTree(sidebarState, projectPreferences).projects),
		[projectPreferences, sidebarState],
	);
	const activeCodeProjectSetupRequest = codeProjectSetupRequest.current;

	const submitNewTaskDraft = async (input: ComposerSubmission) => {
		if (!visibleNewTaskDraft) return;
		const home = homeComposerFormRef.current;
		const ticket =
			home && !reducedMotion
				? {
						source: home.getBoundingClientRect(),
						home,
						sessionId: visibleNewTaskDraft.sessionId,
					}
				: null;
		pendingHomeTransition.current = ticket;
		try {
			await workspaceWorkflow.submitNewTask(input);
		} catch (cause) {
			if (pendingHomeTransition.current === ticket) cancelHomeTransition();
			throw cause;
		}
	};

	const createScheduleWithMetis = async (cwd: string | null) => {
		rememberCurrentNavigation();
		setDestination("tasks");
		workspaceWorkflow.startNewTask();
		workspaceWorkflow.setDraftFolder(cwd);
		await workspaceWorkflow.submitNewTask(
			{ text: ASSISTED_SCHEDULE_PROMPT, attachments: [] },
			t("Set up a scheduled task"),
		);
	};

	const createSkillWithMetis = async (target: SkillCreationTarget) => {
		rememberCurrentNavigation();
		const prompt =
			target.source === "project"
				? `I want to create a project-level Skill in ${target.cwd}. Use the create-skill Skill and ask me for the information you need before creating it.`
				: "I want to create a user-level Skill. Use the create-skill Skill and ask me for the information you need before creating it.";
		setDestination("tasks");
		workspaceWorkflow.startNewTask();
		workspaceWorkflow.setDraftFolder(target.cwd);
		await workspaceWorkflow.submitNewTask({ text: prompt, attachments: [] });
	};

	const activeSession = state.activeSessionId ? state.sessionsById.get(state.activeSessionId) : undefined;
	const openingSession = workspaceState.openingSessionId
		? state.sessionsById.get(workspaceState.openingSessionId)
		: undefined;
	const newTaskOpen = visibleNewTaskDraft !== null;
	const visibleActiveSession =
		destination === "tasks" && activeSession && !newTaskOpen && sessionBelongsToSpace(activeSession, space)
			? activeSession
			: undefined;
	const toolsSession =
		visibleActiveSession ??
		(visibleNewTaskDraft?.sessionId
			? (state.sessionsById.get(visibleNewTaskDraft.sessionId) ?? {
					sessionId: visibleNewTaskDraft.sessionId,
					cwd: visibleNewTaskDraft.folder,
				})
			: undefined);
	const toolsSidebarAvailable = toolsSession !== undefined;
	const updateToolsSidebarWidth = useCallback((width: number) => {
		const clamped = clampToolsSidebarWidth(width);
		toolsSidebarPreferredWidthRef.current = clamped;
		setToolsSidebarPreferredWidth(clamped);
		setToolsSidebarWidth(clamped);
		try {
			localStorage.setItem(TOOLS_SIDEBAR_WIDTH_KEY, String(clamped));
		} catch {
			// The shared preference still applies in memory when storage is unavailable.
		}
	}, []);
	useEffect(() => {
		// Preserve older per-session widths until the user first adjusts the shared preference.
		const preferred =
			toolsSidebarPreferredWidth ??
			loadToolsSidebarPreferredWidth(toolsSession?.sessionId) ??
			TOOLS_SIDEBAR_DEFAULT_WIDTH;
		toolsSidebarPreferredWidthRef.current = preferred;
		setToolsSidebarWidth(clampToolsSidebarWidth(preferred));
	}, [toolsSession?.sessionId, toolsSidebarPreferredWidth]);
	useEffect(() => {
		const workspace = document.querySelector<HTMLElement>(".workspace");
		const sync = () => setToolsSidebarWidth(clampToolsSidebarWidth(toolsSidebarPreferredWidthRef.current));
		const observer = new ResizeObserver(sync);
		if (workspace) observer.observe(workspace);
		window.addEventListener("resize", sync);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", sync);
		};
	}, []);
	// Session strips stop where the tools column starts so nothing slides under it.
	const toolsTitlebarReserved = toolsSidebarAvailable ? (toolsSidebarOpen ? toolsSidebarWidth : 36) : 0;
	const openKnowledge = useCallback((sessionId: string) => {
		setKnowledgeRequest({ id: Date.now(), sessionId });
	}, []);
	const workspaceProjectName = (() => {
		// Managed sessions live under uuid-named directories, so the cwd
		// basename is not a project name — fall back to the app name like the
		// sidebar's task grouping does.
		const cwd =
			visibleActiveSession?.cwdOrigin === "managed"
				? null
				: (visibleActiveSession?.cwd ?? visibleNewTaskDraft?.folder ?? null);
		if (!cwd) return "Metis";
		const name = cwd.split(/[\\/]/u).filter(Boolean).at(-1) ?? cwd;
		return projectPreferences.get(sessionProjectKey(cwd))?.alias ?? name;
	})();

	useEffect(() => {
		document.title = workspaceProjectName === "Metis" ? "Metis" : `${workspaceProjectName} — Metis`;
	}, [workspaceProjectName]);

	const serverReady = state.supervisor.state === "ready";
	const updateBot = useCallback(
		async (input: Parameters<BotDirectoryContextValue["onUpdateBot"]>[0]) => {
			const result = await api.updateBot(input);
			mergeBots([result.bot]);
			store.upsertSession(result.session);
			return result;
		},
		[api, mergeBots, store],
	);
	const openBotProfile = useCallback(() => {
		setBotSidebarPage("overview");
		setToolsSidebar(true);
	}, [setToolsSidebar]);
	const botDirectory = useMemo<BotDirectoryContextValue>(
		() => ({
			botsById,
			onOpenProfile: openBotProfile,
			onUpdateBot: updateBot,
		}),
		[botsById, openBotProfile, updateBot],
	);
	useLayoutEffect(() => {
		if (destination !== "tasks" || settingsOpen || reducedMotion || workspaceState.failure) {
			cancelHomeTransition();
			return;
		}
		const pending = pendingHomeTransition.current;
		if (!pending) return;
		if (newTaskOpen) {
			if (homeComposerFormRef.current !== pending.home) {
				cancelHomeTransition();
				return;
			}
			pending.source = pending.home.getBoundingClientRect();
			pending.sessionId = visibleNewTaskDraft?.sessionId ?? pending.sessionId;
			return;
		}
		const target = conversationComposerFormRef.current;
		pendingHomeTransition.current = null;
		if (
			!target ||
			!visibleActiveSession ||
			(pending.sessionId !== null && pending.sessionId !== visibleActiveSession.sessionId)
		)
			return;
		homeTransitionAnimation.current?.cancel();
		const animation = animateNewTaskComposer(target, pending.source, reducedMotion);
		homeTransitionAnimation.current = animation;
		const focusTarget = () => {
			if (!target.isConnected || conversationComposerFormRef.current !== target) return;
			if (document.activeElement !== document.body && document.activeElement !== target) return;
			target.querySelector<HTMLElement>(".composer-editable-input")?.focus({ preventScroll: true });
		};
		if (animation) void animation.finished.then(focusTarget).catch(() => undefined);
		else focusTarget();
	});
	useEffect(() => {
		const resize = () => {
			const pending = pendingHomeTransition.current;
			if (pending?.home.isConnected) pending.source = pending.home.getBoundingClientRect();
			homeTransitionAnimation.current?.cancel();
			homeTransitionAnimation.current = null;
		};
		window.addEventListener("resize", resize);
		return () => window.removeEventListener("resize", resize);
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies(sessionSidebarWidth): Resizing the sidebar cancels the previous home transition geometry.
	useEffect(() => {
		homeTransitionAnimation.current?.cancel();
		homeTransitionAnimation.current = null;
	}, [sessionSidebarWidth]);
	// biome-ignore lint/correctness/useExhaustiveDependencies(visibleActiveSession?.sessionId): Switching sessions clears composer controls and the plan preview.
	useEffect(() => {
		requestComposerControl(null);
		setPlanPreviewRequest(null);
	}, [requestComposerControl, visibleActiveSession?.sessionId]);
	// The projected session's chat view fetches its own catalog; this list only
	// feeds the new-task draft composer.
	const skillSessionId = visibleNewTaskDraft?.sessionId;
	const shouldListSkills = destination === "tasks" && newTaskOpen;
	// biome-ignore lint/correctness/useExhaustiveDependencies(skillCatalogEpoch): Catalog changes invalidate the draft composer skill list.
	useEffect(() => {
		const generation = ++skillListGeneration.current;
		if (!bootstrapped || !serverReady || !shouldListSkills) {
			setSkills([]);
			return;
		}
		setSkills([]);
		void api
			.listSkills(skillSessionId ? { sessionId: skillSessionId } : { cwd: visibleNewTaskDraft?.folder ?? null })
			.then((result) => {
				if (generation === skillListGeneration.current) setSkills(result.skills);
			})
			.catch((cause) => {
				if (generation !== skillListGeneration.current) return;
				setSkills([]);
				reportError(cause);
			});
		return () => {
			if (generation === skillListGeneration.current) skillListGeneration.current += 1;
		};
	}, [
		api,
		bootstrapped,
		reportError,
		serverReady,
		shouldListSkills,
		skillCatalogEpoch,
		skillSessionId,
		visibleNewTaskDraft?.folder,
	]);
	// The new-task page configures the model and thinking effort through the
	// global defaults (new sessions inherit them), so keep the settings view
	// fresh whenever the server is ready and after the settings dialog closes.
	useEffect(() => {
		if (!bootstrapped || !serverReady || settingsOpen) return;
		const generation = ++modelSettingsGeneration.current;
		void api
			.getModelSettings()
			.then((result) => {
				if (generation === modelSettingsGeneration.current) setModelSettings(result);
			})
			.catch((cause) => {
				if (generation !== modelSettingsGeneration.current) return;
				setModelSettings(null);
				reportError(cause);
			});
		return () => {
			if (generation === modelSettingsGeneration.current) modelSettingsGeneration.current += 1;
		};
	}, [api, bootstrapped, reportError, serverReady, settingsOpen]);
	const interactiveSessionId =
		destination === "tasks" && openingSession
			? openingSession.sessionId
			: (visibleActiveSession?.sessionId ?? visibleNewTaskDraft?.sessionId ?? undefined);
	const visibleInteraction = firstInteractionForSession(
		state.interactionOrder,
		state.interactionsById,
		interactiveSessionId,
	);
	// Sessions with a pane-active chat tab host their own modal interactions;
	// the global host below picks the first pending modal for any other
	// session. The array-equality guard keeps the workspace's per-render
	// reports from looping React state.
	const [chatPaneSessionIds, setChatPaneSessionIds] = useState<readonly string[]>([]);
	const handleLiveSessionsChange = useCallback(
		(sessionIds: readonly string[], chatSessionIds: readonly string[]) => {
			workspaceWorkflow.setLiveSessions(sessionIds);
			setChatPaneSessionIds((current) =>
				current.length === chatSessionIds.length && current.every((id, index) => id === chatSessionIds[index])
					? current
					: chatSessionIds,
			);
		},
		[workspaceWorkflow],
	);
	// Questions and approvals render inline in their conversation; the workspace
	// brings a covered conversation to the front when one arrives.
	const inlineInteractionKey = state.interactionOrder
		.flatMap((interactionId) => {
			const interaction = state.interactionsById.get(interactionId);
			return interaction &&
				!interaction.botGroup &&
				(interaction.kind === "ask_user" || interaction.kind === "session_permission_approval")
				? [`${interaction.interactionId}\n${interaction.actorSessionId ?? interaction.sessionId}`]
				: [];
		})
		.join("\n\n");
	const inlineInteractions = useMemo(
		() =>
			inlineInteractionKey === ""
				? []
				: inlineInteractionKey.split("\n\n").map((entry) => {
						const [interactionId, sessionId] = entry.split("\n") as [string, string];
						return { interactionId, sessionId };
					}),
		[inlineInteractionKey],
	);
	const groupInteractions = state.interactionOrder.flatMap((id) => {
		const item = state.interactionsById.get(id);
		return item?.botGroup && (item.kind === "ask_user" || item.kind === "session_permission_approval")
			? [{ item, ...item.botGroup }]
			: [];
	});
	const groupPendingKey = groupInteractions
		.map((request) => request.groupId)
		.sort()
		.join("\n");
	const groupPendingIds = useMemo(
		() => new Set(groupPendingKey ? groupPendingKey.split("\n") : []),
		[groupPendingKey],
	);
	const groupInteraction = groupInteractions.find((item) => item.groupId === groupId);
	const chatPaneSessions = new Set(chatPaneSessionIds);
	const globalInteraction = state.interactionOrder
		.map((interactionId) => state.interactionsById.get(interactionId))
		.find(
			(interaction) =>
				interaction !== undefined &&
				((interaction.kind !== "ask_user" && interaction.kind !== "session_permission_approval") ||
					(!interaction.botGroup &&
						interaction.actorSessionId !== undefined &&
						interaction.actorSessionId !== interaction.sessionId)) &&
				!chatPaneSessions.has(interaction.actorSessionId ?? interaction.sessionId),
		);
	const visibleNotifications = state.notifications.filter(
		(notification) =>
			notification.sessionId === undefined || notification.sessionId === visibleActiveSession?.sessionId,
	);
	const latestNotification = visibleNotifications.at(-1);
	const errorNotice = error ? systemErrorNotice(error) : undefined;
	const writableSessionId =
		visibleActiveSession?.scheduled === undefined ? visibleActiveSession?.sessionId : undefined;

	const respond = useCallback(
		async (response: InteractionResponseInput) => {
			try {
				await api.respondToInteraction(response);
				store.removeInteraction(response.interactionId);
			} catch (cause) {
				const message = cause instanceof Error ? cause.message : String(cause);
				if (/stale|unavailable|cancelled|no longer/iu.test(message)) {
					store.removeInteraction(response.interactionId);
					reportError(new Error("This interaction is no longer available."));
				}
				throw cause;
			}
		},
		[api, reportError, store],
	);

	const changeThinking = useCallback(
		async (sessionId: string, selection: AppStoreSnapshot["thinkingSelection"]) => {
			store.setOptimisticThinkingSelection(sessionId, selection);
			try {
				await api.setThinkingSelection({ sessionId, requestId: crypto.randomUUID(), selection });
			} catch (cause) {
				await workspaceWorkflow.resnapshotSession(sessionId);
				reportError(cause);
			}
		},
		[api, reportError, store, workspaceWorkflow],
	);

	const changeModel = useCallback(
		async (sessionId: string, model: AppStoreSnapshot["availableModels"][number]) => {
			try {
				await api.setModel({
					sessionId,
					requestId: crypto.randomUUID(),
					provider: model.provider,
					modelId: model.modelId,
				});
			} catch (cause) {
				reportError(cause);
			}
		},
		[api, reportError],
	);

	// New sessions inherit the global defaults, so the new-task page edits them
	// directly instead of requiring an existing configuration session.
	const updateGlobalModelDefaults = useCallback(
		async (
			model: { readonly provider: string; readonly modelId: string } | null,
			thinkingSelection: ThinkingSelectionView,
		) => {
			try {
				const next = await api.updateModelSettings({
					requestId: crypto.randomUUID(),
					mutation: {
						type: "set_defaults",
						model: model ? { provider: model.provider, modelId: model.modelId } : null,
						thinkingSelection,
					},
				});
				setModelSettings(next);
			} catch (cause) {
				reportError(cause);
			}
		},
		[api, reportError],
	);
	const changeGlobalModel = useCallback(
		(model: ModelOptionView) => {
			void updateGlobalModelDefaults(model, modelSettings?.defaultThinkingSelection ?? "off");
		},
		[modelSettings?.defaultThinkingSelection, updateGlobalModelDefaults],
	);
	const changeGlobalThinking = useCallback(
		(selection: ThinkingSelectionView) => {
			void updateGlobalModelDefaults(modelSettings?.defaultModel ?? null, selection);
		},
		[modelSettings?.defaultModel, updateGlobalModelDefaults],
	);
	const globalAvailableModels = useMemo<readonly ModelOptionView[]>(() => {
		if (!modelSettings) return [];
		return modelSettings.providers
			.filter((provider) => provider.auth.configured)
			.flatMap((provider) =>
				provider.models.map((model) => ({
					provider: model.provider,
					modelId: model.modelId,
					name: model.name,
				})),
			);
	}, [modelSettings]);
	const globalThinkingSelection = modelSettings?.defaultThinkingSelection ?? "off";
	const globalThinkingAvailable = useMemo<ThinkingSelectionView[]>(() => {
		const selected = modelSettings?.defaultModel;
		if (!selected) return ["off"];
		const model = modelSettings.providers
			.find((provider) => provider.provider === selected.provider)
			?.models.find((candidate) => candidate.modelId === selected.modelId);
		return model ? [...model.thinkingLevels] : ["off"];
	}, [modelSettings]);

	const changePermissionPreset = useCallback(
		async (sessionId: string, permissionPreset: PermissionPresetView) => {
			try {
				await api.setPermissionPreset({ sessionId, requestId: crypto.randomUUID(), permissionPreset });
				if (store.getSnapshot().activeSessionId === sessionId)
					setNotice(t("Permissions updated. Applies to subsequent tools; running operations continue."));
			} catch (cause) {
				await workspaceWorkflow.resnapshotSession(sessionId);
				reportError(cause);
				throw cause;
			}
		},
		[api, reportError, store, t, workspaceWorkflow],
	);
	const setupWindowsSandbox = useCallback(async () => {
		try {
			const result = await api.installWorkspaceSandbox();
			if (result === "cancelled") {
				setNotice(t("Windows sandbox setup was cancelled."));
				return;
			}
			if (result === "unsupported") {
				setNotice(t("Windows sandbox setup is not supported on this device."));
				return;
			}
			const activeSessionId = store.getSnapshot().activeSessionId;
			if (activeSessionId) await workspaceWorkflow.resnapshotSession(activeSessionId);
			setNotice(t("Windows sandbox is ready."));
		} catch (cause) {
			reportError(cause);
		}
	}, [api, reportError, store, t, workspaceWorkflow]);

	const configurationSession =
		visibleActiveSession ??
		(newTaskOpen && visibleNewTaskDraft?.sessionId && activeSession?.sessionId === visibleNewTaskDraft.sessionId
			? activeSession
			: undefined);

	const openPlan = useCallback((sessionId: string, plan: PlanView) => {
		setPlanPreviewRequest({ sessionId, plan });
	}, []);

	// The draft composer only serves commands that do not need a session;
	// session-bound commands live inside each SessionChatView.
	const { disabledSlashCommands, disabledSlashReasons } = useMemo(() => {
		const commands = new Set<ComposerSlashCommand>();
		const reasons: Partial<Record<ComposerSlashCommand, string>> = {};
		if (!writableSessionId) {
			commands.add("compact");
			commands.add("goal");
			commands.add("plan");
			commands.add("status");
			reasons.compact = "Open a task to use this command";
			reasons.goal = "Open a task to use this command";
			reasons.plan = "Open a task to use this command";
			reasons.status = "Open a task to use this command";
		}
		if (!configurationSession && !newTaskOpen) {
			commands.add("model");
			commands.add("thinking");
			reasons.model = "Open a task to use this command";
			reasons.thinking = "Open a task to use this command";
		}
		return { disabledSlashCommands: commands, disabledSlashReasons: reasons };
	}, [configurationSession, newTaskOpen, writableSessionId]);

	const handleSlashCommand = useCallback(
		async (command: ComposerSlashCommand) => {
			if (command === "model" || command === "thinking" || command === "mcp") requestComposerControl(command);
		},
		[requestComposerControl],
	);
	const modelControl = configurationSession ? (
		<ModelSelector
			available={state.availableModels}
			commandRequest={{ id: composerControl.id, open: composerControl.target === "model" }}
			disabled={!serverReady}
			onChange={(model) => changeModel(configurationSession.sessionId, model)}
			value={state.model}
		/>
	) : newTaskOpen ? (
		<ModelSelector
			available={globalAvailableModels}
			commandRequest={{ id: composerControl.id, open: composerControl.target === "model" }}
			disabled={!serverReady}
			onChange={changeGlobalModel}
			value={modelSettings?.defaultModel ?? undefined}
		/>
	) : undefined;

	const thinkingControl = configurationSession ? (
		<ThinkingSelector
			actualThinkingLevel={state.actualThinkingLevel}
			available={state.availableThinkingSelections}
			commandRequest={{ id: composerControl.id, open: composerControl.target === "thinking" }}
			disabled={!serverReady}
			onChange={(selection) => void changeThinking(configurationSession.sessionId, selection)}
			reducedMotion={reducedMotion}
			value={state.thinkingSelection}
		/>
	) : newTaskOpen ? (
		<ThinkingSelector
			actualThinkingLevel={globalThinkingSelection}
			available={globalThinkingAvailable}
			commandRequest={{ id: composerControl.id, open: composerControl.target === "thinking" }}
			disabled={!serverReady}
			onChange={changeGlobalThinking}
			reducedMotion={reducedMotion}
			value={globalThinkingSelection}
		/>
	) : undefined;
	const permissionSessionId = visibleNewTaskDraft?.sessionId;
	const permissionSessionOpen = permissionSessionId === undefined || state.activeSessionId === permissionSessionId;
	const draftCreatePending = workspaceState.draftCreatePending;
	const permissionView =
		permissionSessionId && permissionSessionOpen
			? {
					constrainedByParent: state.constrainedByParent,
					sandboxHealth: state.sandboxHealth,
					activeReview: state.activeReview,
				}
			: {
					constrainedByParent: false,
					sandboxHealth: "healthy" as const,
					activeReview: undefined,
				};
	const permissionControl = visibleNewTaskDraft ? (
		<PermissionSelector
			activeReview={permissionView.activeReview}
			constrainedByParent={permissionView.constrainedByParent}
			disabled={draftBusy || !serverReady || draftCreatePending || !permissionSessionOpen}
			onChange={(permissionPreset) =>
				permissionSessionId
					? changePermissionPreset(permissionSessionId, permissionPreset)
					: workspaceWorkflow.setDraftPermission(permissionPreset)
			}
			onSetupSandbox={api.platform === "win32" ? setupWindowsSandbox : undefined}
			sandboxHealth={permissionView.sandboxHealth}
			value={
				permissionSessionId && permissionSessionOpen ? state.permissionPreset : visibleNewTaskDraft.permissionPreset
			}
		/>
	) : undefined;
	const openExtensionManagement = useCallback(
		(section: "skills" | "mcp") => {
			if (space === "bot") {
				setBotSidebarPage(section);
				setToolsSidebar(true);
				return;
			}
			if (currentNavigationLocation.view !== "skills" || currentNavigationLocation.section !== section)
				rememberCurrentNavigation();
			setPluginSection(section);
			setDestination("skills");
		},
		[space, currentNavigationLocation, rememberCurrentNavigation, setToolsSidebar],
	);
	const openMcpManagement = useCallback(() => openExtensionManagement("mcp"), [openExtensionManagement]);
	const pickAttachmentFiles = useCallback(async () => {
		try {
			return await api.selectAttachmentFiles();
		} catch (cause) {
			reportError(cause);
			return [];
		}
	}, [api, reportError]);
	const openSettings = useCallback(() => {
		settingsReturnFocusRef.current =
			document.activeElement instanceof HTMLElement && document.activeElement !== document.body
				? document.activeElement
				: document.querySelector<HTMLElement>(".account-menu-trigger");
		rememberCurrentNavigation();
		setSettingsOpen(true);
	}, [rememberCurrentNavigation]);
	const viewPermissionRule = useCallback(
		(rule: PermissionRuleReference) => {
			setPermissionRuleFocus(rule);
			openSettings();
		},
		[openSettings],
	);
	const configureImageGeneration = useCallback(() => {
		setImageGenerationSettingsFocus(true);
		openSettings();
	}, [openSettings]);
	const closeSettings = useCallback(() => {
		setSettingsOpen(false);
		setImageGenerationSettingsFocus(false);
		setPermissionRuleFocus(null);
		if (api.platform === "win32") {
			setNavigationBack((entries) => entries.slice(0, -1));
			setNavigationForward([]);
		}
		requestAnimationFrame(() => {
			const target = settingsReturnFocusRef.current;
			(target?.isConnected ? target : document.querySelector<HTMLElement>(".account-menu-trigger"))?.focus();
		});
	}, [api.platform]);
	const deleteScheduledTask = useCallback(
		async (input: Parameters<MetisDesktopApi["deleteSchedule"]>[0]) => {
			const result = await api.deleteSchedule(input);
			scheduleStore.removeTask(result.taskId);
			setSelectedScheduleTaskId((current) => (current === result.taskId ? null : current));
			return result;
		},
		[api, scheduleStore],
	);
	const sidebarScheduleTasks = useMemo(
		() =>
			scheduleState.taskOrder
				.map((id) => scheduleState.tasksById.get(id))
				.filter((task): task is ScheduleTaskView => task !== undefined),
		[scheduleState.taskOrder, scheduleState.tasksById],
	);
	const openSkillsDestination = useCallback(() => openExtensionManagement("skills"), [openExtensionManagement]);
	const openSchedulesDestination = useCallback(() => {
		if (currentNavigationLocation.view !== "schedules" || currentNavigationLocation.taskId !== null) {
			rememberCurrentNavigation();
		}
		setDestination("schedules");
		setSelectedScheduleTaskId(null);
	}, [currentNavigationLocation, rememberCurrentNavigation]);
	const openCreateGroup = useCallback(() => setGroupDialog("create"), []);
	const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
	const openGlobalSearch = useCallback(() => setGlobalSearchOpen(true), []);
	const sidebarBotGroups = useMemo(
		() => ({
			items: groups,
			pending: groupPendingIds,
			selected: groupId,
			onSelect: openGroupStable,
			onCreate: openCreateGroup,
		}),
		[groupId, groupPendingIds, groups, openCreateGroup, openGroupStable],
	);
	const globalSearchSessions = useMemo(
		() =>
			globalSearchOpen
				? sidebarSessions(sidebarState).filter(
						(session) => session.scheduled === undefined && sessionBelongsToSpace(session, space),
					)
				: [],
		[globalSearchOpen, sidebarState, space],
	);
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented) return;
			if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
			if (event.key.toLowerCase() !== "k") return;
			if (!globalSearchOpen && document.querySelector(MODAL_SELECTOR)) return;
			event.preventDefault();
			setGlobalSearchOpen((open) => !open);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [globalSearchOpen]);
	const openBotCreator = useCallback(() => setBotCreateOpen(true), []);
	const openBotMain = useCallback(
		async (bot: BotView) => {
			rememberCurrentNavigation();
			cancelHomeTransition();
			closeCodeProjectSetup();
			setDestination("tasks");
			await workspaceWorkflow.openVisibleSession(bot.mainSessionId);
			requestChatFocus(bot.mainSessionId);
		},
		[cancelHomeTransition, closeCodeProjectSetup, rememberCurrentNavigation, requestChatFocus, workspaceWorkflow],
	);
	const createBot = useCallback(
		async ({ name, appearance, requestId }: BotCreateSubmission) => {
			const result = await api.createBot({
				requestId,
				name,
				appearance,
				description: "",
				systemPrompt: "",
				greetingContext: { displayName, language: i18n.resolvedLanguage ?? "en" },
			});
			mergeBots([result.bot]);
			store.upsertSession(result.session);
			await openBotMain(result.bot);
		},
		[api, displayName, i18n.resolvedLanguage, mergeBots, openBotMain, store],
	);
	const openSchedule = useCallback(
		(taskId: string) => {
			if (currentNavigationLocation.view !== "schedules" || currentNavigationLocation.taskId !== taskId) {
				rememberCurrentNavigation();
			}
			setDestination("schedules");
			setSelectedScheduleTaskId(taskId);
		},
		[currentNavigationLocation, rememberCurrentNavigation],
	);
	const [sidebarClosing, setSidebarClosing] = useState(false);
	const sidebarClosingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const hideSessionSidebar = useCallback(() => {
		const runtime = globalThis as unknown as {
			IS_REACT_ACT_ENVIRONMENT?: boolean;
			process?: { env?: { NODE_ENV?: string } };
		};
		const isActEnv = Boolean(runtime.IS_REACT_ACT_ENVIRONMENT || runtime.process?.env?.NODE_ENV === "test");
		if (isActEnv) {
			setSessionsSidebarOpen(false);
			return;
		}
		setSidebarClosing(true);
		if (sidebarClosingTimeoutRef.current) clearTimeout(sidebarClosingTimeoutRef.current);
		sidebarClosingTimeoutRef.current = setTimeout(() => {
			setSessionsSidebarOpen(false);
			setSidebarClosing(false);
			sidebarClosingTimeoutRef.current = null;
		}, 200);
	}, []);

	const showSessionSidebar = useCallback(() => {
		if (sidebarClosingTimeoutRef.current) {
			clearTimeout(sidebarClosingTimeoutRef.current);
			sidebarClosingTimeoutRef.current = null;
		}
		setSidebarClosing(false);
		setSessionsSidebarOpen(true);
	}, []);

	useEffect(() => {
		return () => {
			if (sidebarClosingTimeoutRef.current) clearTimeout(sidebarClosingTimeoutRef.current);
		};
	}, []);

	const sidebarAgentNavigation = useMemo(
		() => ({
			api,
			active: activeAgentConversation,
			onOpen: openAgentConversation,
			onRemoved: removeAgentConversations,
			onRenamed: renameAgentConversation,
		}),
		[api, activeAgentConversation, openAgentConversation, removeAgentConversations, renameAgentConversation],
	);
	const sidebarProjectBusy = useCallback(
		(group: ProjectSessionGroup) => workspaceState.busyProjectKeys.has(sessionProjectKey(group.cwd)),
		[workspaceState.busyProjectKeys],
	);
	const sidebarWorkspace = useMemo(
		() => ({
			busy: !bootstrapped || draftBusy || !serverReady,
			space,
			newTaskOpen,
			onCreateProjectSession: createEmptyProjectSession,
			onDeleteProject: deleteProject,
			onDeleteSession: deleteSession,
			onArchiveSession: archiveSession,
			onSpaceChange: changeSpace,
			onNewTask: startNewTask,
			onOpen: openVisibleSession,
			onCopySessionTitle: copySessionTitle,
			onPinProject: pinProject,
			onPinSession: pinSession,
			onPreviewProjectDelete: previewProjectDelete,
			onRenameProject: renameProject,
			onRenameSession: renameSession,
			pinnedSessionIds,
			preferences: projectPreferences,
			projectBusy: sidebarProjectBusy,
		}),
		[
			bootstrapped,
			changeSpace,
			copySessionTitle,
			createEmptyProjectSession,
			deleteProject,
			deleteSession,
			archiveSession,
			draftBusy,
			space,
			newTaskOpen,
			openVisibleSession,
			pinProject,
			pinSession,
			pinnedSessionIds,
			previewProjectDelete,
			projectPreferences,
			renameProject,
			renameSession,
			serverReady,
			sidebarProjectBusy,
			startNewTask,
		],
	);

	const isCollapsed = !sessionsSidebarOpen || sidebarClosing;
	const toggleSessionsSidebar = () => {
		if (sessionsSidebarOpen && !sidebarClosing) hideSessionSidebar();
		else showSessionSidebar();
	};

	const botSingleHeader = space === "bot" && !generalPreferences.botShowTabbar;

	// Shared context handed to every visible SessionChatView. Kept referentially
	// stable so memoized chat views only re-render on their own bucket changes.
	const chatView = useMemo<SessionChatViewContext>(
		() => ({
			appearance: space === "bot" ? "chat" : mode,
			hideBotHeader: botSingleHeader,
			api,
			bootstrapped,
			composerFormRef: conversationComposerFormRef,
			registerSubmit: registerChatSubmit,
			unregisterSubmit: unregisterChatSubmit,
			onChangeModel: changeModel,
			onChangePermissionPreset: changePermissionPreset,
			onChangeThinking: changeThinking,
			onClearError: clearError,
			onConfigureImageGeneration: configureImageGeneration,
			onError: reportError,
			onFork: forkFromReply,
			onManageMcp: openMcpManagement,
			onManageSkills: openSkillsDestination,
			onNotice: setNotice,
			onOpenKnowledge: openKnowledge,
			onOpenPlan: openPlan,
			onPickFiles: pickAttachmentFiles,
			onPreviewDeliveredFile: handlePreviewDeliveredFile,
			onResolveDroppedFiles: api.resolveDroppedFiles,
			onRespond: respond,
			onSetupSandbox: api.platform === "win32" ? setupWindowsSandbox : undefined,
			reducedMotion,
			skillCatalogEpoch,
			store,
		}),
		[
			api,
			bootstrapped,
			botSingleHeader,
			mode,
			space,
			changeModel,
			changePermissionPreset,
			changeThinking,
			clearError,
			configureImageGeneration,
			forkFromReply,
			handlePreviewDeliveredFile,
			openKnowledge,
			openMcpManagement,
			openPlan,
			openSkillsDestination,
			pickAttachmentFiles,
			reducedMotion,
			registerChatSubmit,
			reportError,
			respond,
			setupWindowsSandbox,
			skillCatalogEpoch,
			store,
			unregisterChatSubmit,
		],
	);

	const quickPickBots = useMemo(() => [...botsById.values()].slice(0, 4), [botsById]);
	const botHome =
		space === "bot" ? (
			<div className="workspace-empty bot-space-empty">
				<div className="bot-space-empty-avatar">
					<BotIdentityAvatar paused={reducedMotion} size={76} />
				</div>
				<strong>{t("Your bots")}</strong>
				<p>{t("Choose a bot or create a new one to start chatting.")}</p>
				{quickPickBots.length > 0 ? (
					<div className="bot-space-empty-bots">
						{quickPickBots.map((bot) => (
							<button
								className="bot-space-empty-bot-chip"
								disabled={!serverReady}
								key={bot.botId}
								onClick={() => void openVisibleSession(bot.mainSessionId)}
								type="button"
							>
								<BotIdentityAvatar bot={bot} paused size={22} />
								<span>{bot.name}</span>
							</button>
						))}
					</div>
				) : (
					<div className="bot-space-empty-hints" aria-hidden="true">
						<span>{t("Dedicated memory")}</span>
						<span>{t("Own browser")}</span>
						<span>{t("Bot collaboration")}</span>
					</div>
				)}
				<button className="button-primary" disabled={!serverReady} onClick={openBotCreator} type="button">
					<Plus aria-hidden="true" size={iconSize.md} />
					{t("New bot")}
				</button>
			</div>
		) : null;
	const draftHome = newTaskDraft ? (
		<>
			<NewTaskHome
				visible={newTaskOpen}
				busy={draftBusy || !serverReady}
				commandRequest={{ id: composerControl.id, open: composerControl.target === "mcp" }}
				composerFormRef={homeComposerFormRef}
				disabledSlashCommands={disabledSlashCommands}
				disabledSlashReasons={disabledSlashReasons}
				folder={newTaskDraft.folder}
				folderLocked={newTaskDraft.sessionId !== null}
				mode={mode}
				modelControl={modelControl}
				knowledge={{
					api,
					sessionId: newTaskDraft.sessionId ?? undefined,
					disabled: draftBusy || !serverReady,
					onPrepare: () => workspaceWorkflow.prepareNewTask(),
					onOpen: openKnowledge,
				}}
				permissionControl={permissionControl}
				onChooseFolder={chooseNewTaskFolder}
				projectControl={
					<HomeProjectPicker
						busy={draftBusy || !serverReady}
						folder={newTaskDraft.folder}
						folderLocked={newTaskDraft.sessionId !== null}
						mode={mode}
						onChooseFolder={chooseNewTaskFolder}
						onClearFolder={() => clearHomeProject(mode)}
						onCreateProject={mode === "code" ? openCodeProjectSetup : undefined}
					/>
				}
				onManageMcp={openMcpManagement}
				onManageSkills={openSkillsDestination}
				onPickFiles={pickAttachmentFiles}
				onResolveDroppedFiles={api.resolveDroppedFiles}
				onSelectRecentProject={(cwd) => selectHomeProject(mode, cwd)}
				reducedMotion={reducedMotion || !newTaskOpen}
				onSlashCommand={handleSlashCommand}
				onSubmit={submitNewTaskDraft}
				recentProjects={recentHomeProjects}
				selectionSessionId={newTaskDraft.sessionId}
				skills={skills}
				thinkingControl={thinkingControl}
			/>
			{mode === "code" && codeProjectSetupOpen && (
				<CodeProjectSetup
					busy={draftBusy || !serverReady}
					initialStep="create"
					onCancel={closeCodeProjectSetup}
					onChooseExisting={chooseCodeProjectFolder}
					onChooseLocation={chooseCodeProjectFolder}
					onCreateProject={createCodeProjectFolder}
					onGetDefaultLocation={api.getDefaultProjectLocation}
					onOpenProject={async (cwd) => selectCodeProject(cwd, activeCodeProjectSetupRequest)}
					onProjectCreated={(cwd) => handleCodeProjectCreated(cwd, activeCodeProjectSetupRequest)}
					onPickFiles={pickAttachmentFiles}
					onResolveDroppedFiles={api.resolveDroppedFiles}
				/>
			)}
		</>
	) : null;

	// Windows keeps navigation in the native 32px overlay. A separate 40px row
	// spans the window for session and tool tabs. It is mounted inside the
	// workspace on every platform so there is a single mount point; because it is
	// fixed, its geometry stays independent of that column. The row starts where
	// the workspace does so the tab cells stay above their panes; macOS keeps the
	// single in-workspace row below.
	const isWindows = api.platform === "win32";
	const winTitlebarSidebarOffset = isCollapsed ? 0 : sessionSidebarWidth;
	const activeSingleHeaderBot =
		botSingleHeader && destination === "tasks" && visibleActiveSession?.bot?.kind === "main"
			? botsById.get(visibleActiveSession.bot.botId)
			: undefined;
	const activeSingleHeaderGroup = botSingleHeader && destination === "group" ? selectedGroup : undefined;
	const activeSingleHeaderGroupCanAdd = Boolean(
		activeSingleHeaderGroup &&
			activeSingleHeaderGroup.memberIds.length < botsById.size &&
			activeSingleHeaderGroup.memberIds.length < MAX_BOT_GROUP_MEMBERS,
	);
	const botBrowserActive = Boolean(
		activeSingleHeaderBot &&
			toolsSidebarAvailable &&
			toolsSidebarOpen &&
			!toolsSidebarClosing &&
			botSidebarPage === "browser",
	);
	const toggleBotBrowserPreview = () => {
		if (botBrowserActive) {
			setToolsSidebar(false);
		} else {
			setBotSidebarPage("browser");
			setToolsSidebar(true);
		}
	};
	const titlebar = (
		<header
			className={`workspace-titlebar${botSingleHeader ? " is-bot-single-header" : ""}${isWindows ? " windows-titlebar-row" : ""}${isWindows && isCollapsed ? " is-sidebar-collapsed" : ""}`}
			data-active-session-id={visibleActiveSession?.sessionId}
			style={
				isWindows ? ({ "--windows-sidebar-offset": `${winTitlebarSidebarOffset}px` } as CSSProperties) : undefined
			}
		>
			{!isWindows && (
				<SessionsSidebarToggle onToggle={toggleSessionsSidebar} open={!isCollapsed} size={iconSize.xl} />
			)}
			<div
				className="workspace-titlebar-tabs"
				hidden={botSingleHeader}
				ref={setTitlebarTabsSlot}
				style={{ right: toolsTitlebarReserved }}
			/>
			{botSingleHeader && (
				<div className="bot-single-titlebar" style={{ right: toolsTitlebarReserved }}>
					{activeSingleHeaderBot ? (
						<button
							aria-label={t("Open {{name}} bot profile", { name: activeSingleHeaderBot.name })}
							className="bot-single-titlebar-identity"
							onClick={openBotProfile}
							title={t("Bot profile")}
							type="button"
						>
							<BotIdentityAvatar bot={activeSingleHeaderBot} size={24} />
							<span className="bot-single-titlebar-copy">
								<strong>{activeSingleHeaderBot.name}</strong>
							</span>
						</button>
					) : activeSingleHeaderGroup ? (
						<div className="bot-single-titlebar-group">
							<BotGroupAvatar bots={botsById} group={activeSingleHeaderGroup} size={24} />
							<span className="bot-single-titlebar-copy">
								<strong>{activeSingleHeaderGroup.name}</strong>
								<small>
									{activeSingleHeaderGroup.memberIds.map((id) => botsById.get(id)?.name ?? id).join(" · ")}
								</small>
							</span>
						</div>
					) : (
						<span className="bot-single-titlebar-placeholder">{t("Bot")}</span>
					)}
					<div className="bot-single-titlebar-actions">
						{activeSingleHeaderGroupCanAdd && (
							<button className="bot-single-titlebar-action" onClick={() => setGroupDialog("add")} type="button">
								<Plus aria-hidden="true" size={iconSize.sm} />
								<span>{t("Add members")}</span>
							</button>
						)}
						{activeSingleHeaderBot && toolsSidebarAvailable && (
							<button
								aria-label={t("Browser")}
								aria-pressed={botBrowserActive}
								className={`bot-single-titlebar-icon${botBrowserActive ? " is-active" : ""}`}
								onClick={toggleBotBrowserPreview}
								title={t("Browser")}
								type="button"
							>
								<Globe aria-hidden="true" size={iconSize.md} />
							</button>
						)}
					</div>
				</div>
			)}
			{toolsSidebarAvailable && (
				<div
					className={`workspace-titlebar-tools${toolsSidebarOpen ? " is-open" : ""}${toolsSidebarClosing ? " is-closing" : ""}`}
				>
					<div
						className="workspace-titlebar-tools-slot"
						ref={setTitlebarToolsSlot}
						style={toolsSidebarOpen ? { width: toolsSidebarWidth } : undefined}
					/>
					<button
						aria-label={t(toolsSidebarOpen && !toolsSidebarClosing ? "Hide tools sidebar" : "Show tools sidebar")}
						aria-pressed={toolsSidebarOpen && !toolsSidebarClosing}
						className="details-sidebar-toggle"
						onClick={() => setToolsSidebar(!(toolsSidebarOpen && !toolsSidebarClosing))}
						type="button"
					>
						<SidebarSimple aria-hidden="true" size={isWindows ? 16 : 17} />
					</button>
				</div>
			)}
		</header>
	);

	return (
		<FileSelectionProvider enabled={Boolean(serverReady && !visibleInteraction)} onSubmit={submitFileSelection}>
			<BotDirectoryContext.Provider value={botDirectory}>
				<ConversationScopeProvider
					value={{ openAgent: openAgentConversation, viewPermissionRule }}
					enabled={Boolean(serverReady && !visibleInteraction)}
				>
					<div
						aria-hidden={settingsOpen || undefined}
						className={`app-shell${isCollapsed ? " sessions-sidebar-collapsed" : ""}`}
						data-fullscreen={fullscreen || undefined}
						inert={settingsOpen || undefined}
						style={{ "--sidebar-width": `${sessionSidebarWidth}px` } as CSSProperties}
					>
						{isWindows && (
							<nav aria-label={t("Window navigation")} className="windows-titlebar-navigation">
								<button
									aria-label={t("Go back")}
									disabled={navigationBusy || navigationBack.length === 0}
									onClick={navigateBack}
									type="button"
								>
									<ArrowLeft aria-hidden="true" size={iconSize.md} />
								</button>
								<button
									aria-label={t("Go forward")}
									disabled={navigationBusy || navigationForward.length === 0}
									onClick={navigateForward}
									type="button"
								>
									<ArrowRight aria-hidden="true" size={iconSize.md} />
								</button>
								<SessionsSidebarToggle
									onToggle={toggleSessionsSidebar}
									open={!isCollapsed}
									size={iconSize.sm}
								/>
							</nav>
						)}
						{sessionsSidebarOpen && (
							<SessionSidebar
								agentNavigation={sidebarAgentNavigation}
								destination={destination}
								isClosing={sidebarClosing}
								onDeleteSchedule={deleteScheduledTask}
								onSettings={openSettings}
								onUpdate={startDesktopUpdate}
								onCheckUpdate={checkDesktopUpdate}
								checkingUpdate={desktopUpdate.checking}
								onSkills={openSkillsDestination}
								onCreateBot={openBotCreator}
								onOpenGlobalSearch={openGlobalSearch}
								botGroups={sidebarBotGroups}
								onSchedules={openSchedulesDestination}
								onOpenSchedule={openSchedule}
								onWidthChange={updateSessionSidebarWidth}
								loadChangelog={api.getChangelog}
								scheduleTasks={sidebarScheduleTasks}
								selectedScheduleTaskId={selectedScheduleTaskId}
								state={sidebarState}
								updateState={desktopUpdate.state}
								width={sessionSidebarWidth}
								workspace={sidebarWorkspace}
							/>
						)}
						<main className="workspace">
							{titlebar}
							<div className="system-notice-stack">
								<StartupWarnings local={startupWarnings} server={state.supervisor.startupWarnings} />
								{state.supervisor.state === "failed" && (
									<SystemNotice
										action={{ label: "Retry", onClick: () => void api.retryServer().catch(reportError) }}
										message={state.supervisor.failure || "App Server could not recover."}
										title="Metis service stopped"
										tone="error"
									/>
								)}
								{state.supervisor.state === "restarting" && (
									<SystemNotice title="App Server is recovering. Your saved session is safe." tone="info" />
								)}
								{visibleActiveSession && (
									<RecoveryBanner errorCode={state.latestTurnErrorCode} session={visibleActiveSession} />
								)}
								{errorNotice && (
									<SystemNotice
										message={errorNotice.message}
										onDismiss={clearError}
										title={errorNotice.title}
										tone="error"
									/>
								)}
								{!errorNotice && updateNotice && (
									<SystemNotice
										message={updateNotice.message}
										onDismiss={() => setUpdateNotice(null)}
										title={updateNotice.title}
										tone={updateNotice.tone}
									/>
								)}
								{!errorNotice && !updateNotice && notice && (
									<SystemNotice onDismiss={() => setNotice(null)} title={notice} tone="info" />
								)}
								{latestNotification && !errorNotice && !updateNotice && !notice && (
									<SystemNotice
										key={latestNotification.notificationId}
										onDismiss={() =>
											store.dismissNotifications(
												visibleNotifications.map((notification) => notification.notificationId),
											)
										}
										title={
											latestNotification.translation
												? t(latestNotification.translation.key, latestNotification.translation.values)
												: latestNotification.message
										}
										tone={latestNotification.level}
									/>
								)}
							</div>
							{!bootstrapped ? (
								<DelayedPlaceholder>
									<output className="app-bootstrap-loading">
										<span aria-hidden="true" className="turn-runtime-spinner" />
										{t(message)}
									</output>
								</DelayedPlaceholder>
							) : destination === "skills" ? (
								<PluginsPanel
									api={api}
									initialSection={pluginSection}
									onCreateSkillWithMetis={createSkillWithMetis}
									onSkillsChanged={() => setSkillCatalogEpoch((value) => value + 1)}
									preferences={projectPreferences}
									serverReady={serverReady}
									state={state}
								/>
							) : destination === "schedules" ? (
								<ScheduledTasksPanel
									api={api}
									onCreateWithMetis={createScheduleWithMetis}
									onOpenSession={openScheduledSession}
									onSelectTask={setSelectedScheduleTaskId}
									selectedTaskId={selectedScheduleTaskId}
									serverReady={serverReady}
									sessions={state.sessionOrder
										.map((id) => state.sessionsById.get(id))
										.filter((session): session is SessionSummary => session !== undefined)}
									store={scheduleStore}
								/>
							) : null}
							{bootstrapped && (
								<BotGroupWorkspace
									api={api}
									group={destination === "group" ? selectedGroup : undefined}
									bots={botsById}
									epoch={groupEpoch}
									hideHeader={botSingleHeader}
									onAdd={() => setGroupDialog("add")}
								>
									{groupInteraction && (
										<article className="bot-group-message" key={groupInteraction.item.interactionId}>
											<strong>{botsById.get(groupInteraction.botId)?.name ?? t("Bot")}</strong>
											<InteractionHost interaction={groupInteraction.item} onRespond={respond} />
										</article>
									)}
								</BotGroupWorkspace>
							)}
							{bootstrapped ? (
								<SessionWorkspaceView
									agentFocusRequest={agentFocusRequest}
									onAgentConversationFocus={focusAgentConversation}
									agentRemovalRequest={agentRemovalRequest}
									agentRenameRequest={agentRenameRequest}
									api={api}
									chat={visibleActiveSession ? null : botHome}
									draftHome={draftHome}
									chatView={chatView}
									chatCwd={toolsSession?.cwd ?? null}
									chatFocusRequest={chatFocusRequest}
									inlineInteractions={inlineInteractions}
									chatIsDraft={newTaskOpen || (space === "bot" && !visibleActiveSession)}
									chatSessionId={toolsSession?.sessionId ?? null}
									cleanupSessionIds={toolCleanupSessionIds}
									closeTabRequest={closeTabRequest}
									mode={space === "bot" ? "chat" : mode}
									space={space}
									onActivateSession={activateBrowserSession}
									onChatSession={focusWorkspaceSession}
									onCleanupSessionIdsHandled={handleToolCleanupHandled}
									onDirtySessionIdsChange={handleDirtySessionIdsChange}
									onError={reportError}
									onLiveSessionsChange={handleLiveSessionsChange}
									onNewSession={(target) => {
										if (space === "bot") openBotCreator();
										else if (target) void createEmptySessionInProject(target.cwd);
										else startNewTask();
									}}
									planPreviewRequest={planPreviewRequest}
									previewRequest={previewRequest}
									knowledgeRequest={knowledgeRequest}
									process={
										visibleActiveSession?.sessionId === state.activeSessionId ? state.process : undefined
									}
									projectFor={projectFor}
									sessionsById={state.sessionsById}
									sessionTitleFor={sessionTitleFor}
									store={store}
									theme={resolvedTheme}
									titlebarTabsSlot={titlebarTabsSlot}
									hideTabbar={botSingleHeader}
									titlebarToolsSlot={toolsSidebarAvailable ? titlebarToolsSlot : null}
									botSidebarPage={botSidebarPage}
									renderBotExtensions={(bot, page) => (
										<PluginsPanel
											key={bot.botId + page}
											api={api}
											bot={bot}
											initialSection={page}
											onSkillsChanged={() => setSkillCatalogEpoch((value) => value + 1)}
											preferences={projectPreferences}
											serverReady={serverReady}
											state={state}
										/>
									)}
									onBotSidebarPageChange={setBotSidebarPage}
									toolsSidebarOpen={toolsSidebarAvailable && toolsSidebarOpen}
									toolsSidebarClosing={toolsSidebarAvailable && toolsSidebarClosing}
									toolsSidebarWidth={toolsSidebarWidth}
									onToolsSidebarOpenChange={setToolsSidebar}
									onToolsSidebarWidthChange={updateToolsSidebarWidth}
									visible={
										!settingsOpen &&
										destination === "tasks" &&
										(space === "bot" ||
											newTaskOpen ||
											visibleActiveSession !== undefined ||
											activeAgentConversation !== null)
									}
								/>
							) : null}
							<div className="sr-only" aria-live="polite">
								{bootstrapped ? t(message) : ""}
							</div>
						</main>
						<InteractionHost
							interaction={globalInteraction}
							key={globalInteraction?.interactionId ?? "none"}
							onRespond={respond}
							sandboxHealth={
								globalInteraction
									? state.sessions.get(globalInteraction.sessionId)?.sandboxHealth
									: state.sandboxHealth
							}
						/>
					</div>
					{(groupDialog === "create" || (groupDialog === "add" && selectedGroup !== undefined)) && (
						<BotGroupDialog
							api={api}
							bots={botsById}
							group={groupDialog === "add" ? selectedGroup : undefined}
							onSaved={savedGroup}
							onClose={() => setGroupDialog(null)}
						/>
					)}
					{globalSearchOpen && (
						<BotGlobalSearchDialog
							bots={botsById}
							formatTime={(value) => botMessageTime(value, localeForIntl(i18n.resolvedLanguage))}
							groups={space === "bot" ? groups : []}
							onClose={() => setGlobalSearchOpen(false)}
							onOpenGroup={openGroupStable}
							onOpenSession={(sessionId) => void openVisibleSession(sessionId)}
							scope={space}
							sessions={globalSearchSessions}
							sessionTitle={(session) => taskTitle(session, localeForIntl(i18n.resolvedLanguage), t("Task"))}
						/>
					)}
					{botCreateOpen && <BotCreateDialog onClose={() => setBotCreateOpen(false)} onCreate={createBot} />}
					{settingsOpen ? (
						<SettingsDialog
							api={api}
							desktopUpdate={desktopUpdate}
							workMode={mode}
							onWorkModeChange={changeMode}
							generalPreferences={generalPreferences}
							onClose={closeSettings}
							onGeneralPreferencesChange={setGeneralPreferences}
							onThemeChange={setTheme}
							serverReady={serverReady}
							sessionId={state.activeSessionId ?? undefined}
							permissionPreset={
								state.activeSessionId ? state.sessions.get(state.activeSessionId)?.permissionPreset : undefined
							}
							permissionRuleFocus={permissionRuleFocus}
							focusImageGeneration={imageGenerationSettingsFocus}
							onDeleteSession={deleteSession}
							onDeleteAgent={deleteArchivedAgent}
							onRestoreConversation={restoreArchivedConversation}
							sessionCwd={state.activeSessionId ? state.sessionsById.get(state.activeSessionId)?.cwd : undefined}
							sessionTitle={
								state.activeSessionId
									? (() => {
											const summary = state.sessionsById.get(state.activeSessionId);
											return summary ? sessionDisplayTitle(summary) : undefined;
										})()
									: undefined
							}
							sandboxHealth={
								state.activeSessionId
									? state.sessions.get(state.activeSessionId)?.sandboxHealth
									: state.sandboxHealth
							}
							theme={theme}
						/>
					) : null}
				</ConversationScopeProvider>
			</BotDirectoryContext.Provider>
		</FileSelectionProvider>
	);
}
