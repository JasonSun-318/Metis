import type { SessionSummary } from "@metis/app-protocol";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { MetisDesktopApi } from "../shared/desktop-api.ts";
import type { AppStore } from "./store/app-store.ts";
import { loadWorkspaceLayout, saveWorkspaceLayout, workspaceLayoutStorageKey } from "./workspace-layout-storage.ts";
import { validateRestoredWorkspaceLayout } from "./workspace-layout-validation.ts";
import { sessionBelongsToSpace, type WorkspaceSpace } from "./workspace-space.ts";
import {
	activateTab,
	addTab,
	chatTab,
	defaultWorkspace,
	findChatTab,
	removeTabs,
	type SessionWorkspace,
	workspaceTabs,
} from "./workspace-tabs.ts";

type KnownSession = Pick<SessionSummary, "sessionId"> & Partial<Pick<SessionSummary, "archived" | "bot">>;

function hasStoredLayout(storage: Pick<Storage, "getItem">, key: string): boolean {
	try {
		return storage.getItem(key) !== null;
	} catch {
		return false;
	}
}

function hasPersistedChatTabs(workspace: SessionWorkspace): boolean {
	return workspaceTabs(workspace).some((tab) => tab.kind === "chat" && tab.sessionId !== null);
}

export function seedWorkspaceLayout(sessionId: string | null): SessionWorkspace {
	return addTab(defaultWorkspace(), chatTab(sessionId));
}

/** Restore chrome silently while keeping App's current conversation and mode authoritative. */
export function reconcileWorkspaceChat(workspace: SessionWorkspace, sessionId: string | null): SessionWorkspace {
	const existing = findChatTab(workspace, sessionId);
	if (existing) return activateTab(workspace, existing.id);
	const pane = workspace.panes.find((candidate) => !candidate.placeholder) ?? workspace.panes[0]!;
	return addTab(workspace, chatTab(sessionId), pane.id);
}

export function crossSpaceChatTabIds(
	workspace: SessionWorkspace,
	sessionsById: ReadonlyMap<string, KnownSession>,
	space: WorkspaceSpace,
): Set<string> {
	const wrongSpaceIds = new Set<string>();
	for (const tab of workspaceTabs(workspace)) {
		if (tab.kind !== "chat" || tab.sessionId === null) continue;
		const session = sessionsById.get(tab.sessionId);
		if (session && !sessionBelongsToSpace(session, space)) wrongSpaceIds.add(tab.id);
	}
	return wrongSpaceIds;
}

export function pruneCrossSpaceTabs(
	workspace: SessionWorkspace,
	sessionsById: ReadonlyMap<string, KnownSession>,
	space: WorkspaceSpace,
): SessionWorkspace {
	const wrongSpaceIds = crossSpaceChatTabIds(workspace, sessionsById, space);
	if (wrongSpaceIds.size === 0) return workspace;
	const pruned = removeTabs(workspace, wrongSpaceIds);
	return pruned.panes.some((pane) => pane.tabs.length > 0 || pane.placeholder) ? pruned : defaultWorkspace();
}

function hasRestorableContent(workspace: SessionWorkspace): boolean {
	return workspace.panes.some((pane) => pane.tabs.length > 0 || pane.placeholder);
}

function initSpaceLayout(
	targetSpace: WorkspaceSpace,
	activeSpace: WorkspaceSpace,
	sessionsById: ReadonlyMap<string, KnownSession>,
	chatSessionId: string | null,
) {
	const key = workspaceLayoutStorageKey(targetSpace);
	const fromLegacy = targetSpace === "bot" && !hasStoredLayout(localStorage, key);
	const sourceKey = fromLegacy ? workspaceLayoutStorageKey("work") : key;
	const rawSaved = loadWorkspaceLayout(localStorage, () => true, sourceKey);
	const prunedSaved = rawSaved ? pruneCrossSpaceTabs(rawSaved, sessionsById, targetSpace) : null;
	const saved = prunedSaved && hasRestorableContent(prunedSaved) ? prunedSaved : null;
	const immediate = saved?.panes.every((pane) =>
		pane.tabs.every(
			(tab) =>
				tab.kind === "chat" &&
				!tab.agentId &&
				tab.sessionId !== null &&
				sessionsById.has(tab.sessionId) &&
				!sessionsById.get(tab.sessionId)?.archived &&
				sessionBelongsToSpace(sessionsById.get(tab.sessionId)!, targetSpace),
		),
	);
	const initialChat = targetSpace === activeSpace ? chatSessionId : null;
	const workspace =
		immediate && saved
			? targetSpace === activeSpace
				? reconcileWorkspaceChat(saved, initialChat)
				: saved
			: targetSpace === activeSpace
				? seedWorkspaceLayout(initialChat)
				: defaultWorkspace();
	return {
		fromLegacy,
		pending: immediate ? null : saved,
		workspace,
	};
}

export function useWorkspaceLayout({
	api,
	sessionsById,
	chatSessionId,
	space = "work",
	store,
}: {
	readonly api: MetisDesktopApi;
	readonly sessionsById: ReadonlyMap<string, KnownSession>;
	readonly chatSessionId: string | null;
	readonly space?: WorkspaceSpace;
	readonly store: AppStore;
}) {
	const [initial] = useState(() => ({
		work: initSpaceLayout("work", space, sessionsById, chatSessionId),
		bot: initSpaceLayout("bot", space, sessionsById, chatSessionId),
	}));
	const [layouts, setLayouts] = useState<Record<WorkspaceSpace, SessionWorkspace>>({
		work: initial.work.workspace,
		bot: initial.bot.workspace,
	});
	const [resizing, setResizing] = useState(false);
	const spaceRef = useRef(space);
	spaceRef.current = space;
	const generation = useRef<Record<WorkspaceSpace, number>>({ work: 0, bot: 0 });
	const pending = useRef<Record<WorkspaceSpace, boolean>>({
		work: initial.work.pending !== null,
		bot: initial.bot.pending !== null,
	});
	const canSave = useRef<Record<WorkspaceSpace, boolean>>({
		work: !pending.current.work,
		bot: !pending.current.bot,
	});
	const currentSession = useRef(chatSessionId);
	currentSession.current = chatSessionId;
	const knownSessions = useRef(sessionsById);
	knownSessions.current = sessionsById;

	const setWorkspace: Dispatch<SetStateAction<SessionWorkspace>> = useCallback((action) => {
		const targetSpace = spaceRef.current;
		setLayouts((current) => {
			const previous = current[targetSpace];
			const next = typeof action === "function" ? action(previous) : action;
			return next === previous ? current : { ...current, [targetSpace]: next };
		});
	}, []);

	const updateSpaceWorkspace = useCallback((targetSpace: WorkspaceSpace, action: SetStateAction<SessionWorkspace>) => {
		setLayouts((current) => {
			const previous = current[targetSpace];
			const next = typeof action === "function" ? action(previous) : action;
			return next === previous ? current : { ...current, [targetSpace]: next };
		});
	}, []);

	const updateAllSpaceWorkspaces = useCallback(
		(updater: (workspace: SessionWorkspace, targetSpace: WorkspaceSpace) => SessionWorkspace) => {
			setLayouts((current) => {
				const nextWork = updater(current.work, "work");
				const nextBot = updater(current.bot, "bot");
				if (nextWork === current.work && nextBot === current.bot) return current;
				return { work: nextWork, bot: nextBot };
			});
		},
		[],
	);

	const cancelRestore = useCallback(() => {
		const targetSpace = spaceRef.current;
		if (pending.current[targetSpace]) {
			generation.current[targetSpace] += 1;
			pending.current[targetSpace] = false;
		}
	}, []);

	const markLayoutIntent = useCallback(() => {
		const targetSpace = spaceRef.current;
		cancelRestore();
		canSave.current[targetSpace] = true;
	}, [cancelRestore]);

	useEffect(() => {
		const candidate = initial[space].pending;
		if (!candidate || !pending.current[space]) return;
		let disposed = false;
		const ticket = generation.current[space];
		const isCurrent = () => !disposed && generation.current[space] === ticket;
		void validateRestoredWorkspaceLayout(candidate, knownSessions.current, api, isCurrent).then((result) => {
			if (!isCurrent()) return;
			pending.current[space] = false;
			canSave.current[space] = result.complete;
			const mergedSessions = new Map<string, KnownSession>(knownSessions.current);
			for (const session of result.discoveredSessions) {
				store.upsertSession(session);
				mergedSessions.set(session.sessionId, session);
			}
			const scopedWorkspace = pruneCrossSpaceTabs(result.workspace, mergedSessions, space);
			const botScoped =
				space === "work" && initial.bot.fromLegacy && pending.current.bot
					? pruneCrossSpaceTabs(result.workspace, mergedSessions, "bot")
					: null;
			if (botScoped) {
				pending.current.bot = false;
				canSave.current.bot = result.complete;
			}
			setLayouts((current) => {
				const activeChat = spaceRef.current === space ? currentSession.current : null;
				const reconciled =
					activeChat !== null
						? reconcileWorkspaceChat(scopedWorkspace, activeChat)
						: hasRestorableContent(scopedWorkspace)
							? scopedWorkspace
							: current[space];
				const next = {
					...current,
					[space]: {
						...reconciled,
						tools: current[space].tools,
					},
				};
				if (botScoped && hasRestorableContent(botScoped)) {
					next.bot = {
						...botScoped,
						tools: current.bot.tools,
					};
				}
				return next;
			});
		});
		return () => {
			disposed = true;
		};
	}, [api, initial, space, store]);

	const workspace = layouts[space];

	useEffect(() => {
		if (resizing) return;
		for (const targetSpace of ["work", "bot"] as const) {
			if (!canSave.current[targetSpace]) continue;
			const targetWorkspace = layouts[targetSpace];
			if (targetSpace !== space && !hasPersistedChatTabs(targetWorkspace)) continue;
			saveWorkspaceLayout(localStorage, targetWorkspace, workspaceLayoutStorageKey(targetSpace));
		}
	}, [layouts, resizing, space]);

	return {
		workspace,
		setWorkspace,
		updateSpaceWorkspace,
		updateAllSpaceWorkspaces,
		cancelRestore,
		markLayoutIntent,
		setLayoutResizing: setResizing,
	};
}
