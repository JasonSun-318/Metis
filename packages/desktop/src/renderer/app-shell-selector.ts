import type { AppStoreSnapshot } from "./store/app-store.ts";

interface AppShellState {
	readonly sidebarRevision: AppStoreSnapshot["sidebarRevision"];
	readonly sessionsById: AppStoreSnapshot["sessionsById"];
	readonly sessionOrder: AppStoreSnapshot["sessionOrder"];
	readonly activeSessionId: AppStoreSnapshot["activeSessionId"];
	readonly activeTurnId: AppStoreSnapshot["activeTurnId"];
	readonly interactionsById: AppStoreSnapshot["interactionsById"];
	readonly interactionOrder: AppStoreSnapshot["interactionOrder"];
	readonly notifications: AppStoreSnapshot["notifications"];
	readonly latestTurnErrorCode: string | undefined;
	readonly model: AppStoreSnapshot["model"];
	readonly availableModels: AppStoreSnapshot["availableModels"];
	readonly thinkingSelection: AppStoreSnapshot["thinkingSelection"];
	readonly actualThinkingLevel: AppStoreSnapshot["actualThinkingLevel"];
	readonly availableThinkingSelections: AppStoreSnapshot["availableThinkingSelections"];
	readonly permissionPreset: AppStoreSnapshot["permissionPreset"];
	readonly constrainedByParent: AppStoreSnapshot["constrainedByParent"];
	readonly sandboxHealth: AppStoreSnapshot["sandboxHealth"];
	readonly activeReview: AppStoreSnapshot["activeReview"];
	readonly process: AppStoreSnapshot["process"];
	readonly sessions: AppStoreSnapshot["sessions"];
	readonly supervisor: AppStoreSnapshot["supervisor"];
	// Session projections mutate permission and sandbox health in place. The shell
	// reads those values off `sessions`, so the key copies them at selection time.
	readonly sessionShellKey: string;
}

function selectLatestTurnErrorCode(snapshot: AppStoreSnapshot): string | undefined {
	const turnId = snapshot.turnOrder.at(-1);
	return turnId === undefined ? undefined : snapshot.turnsById.get(turnId)?.error?.name;
}

function selectSessionShellKey(sessions: AppStoreSnapshot["sessions"]): string {
	let key = "";
	for (const [sessionId, session] of sessions) {
		key += `${sessionId}\0${session.permissionPreset}\0${session.sandboxHealth}\0`;
	}
	return key;
}

export function selectAppShell(snapshot: AppStoreSnapshot): AppShellState {
	return {
		sidebarRevision: snapshot.sidebarRevision,
		sessionsById: snapshot.sessionsById,
		sessionOrder: snapshot.sessionOrder,
		activeSessionId: snapshot.activeSessionId,
		activeTurnId: snapshot.activeTurnId,
		interactionsById: snapshot.interactionsById,
		interactionOrder: snapshot.interactionOrder,
		notifications: snapshot.notifications,
		latestTurnErrorCode: selectLatestTurnErrorCode(snapshot),
		model: snapshot.model,
		availableModels: snapshot.availableModels,
		thinkingSelection: snapshot.thinkingSelection,
		actualThinkingLevel: snapshot.actualThinkingLevel,
		availableThinkingSelections: snapshot.availableThinkingSelections,
		permissionPreset: snapshot.permissionPreset,
		constrainedByParent: snapshot.constrainedByParent,
		sandboxHealth: snapshot.sandboxHealth,
		activeReview: snapshot.activeReview,
		process: snapshot.process,
		sessions: snapshot.sessions,
		supervisor: snapshot.supervisor,
		sessionShellKey: selectSessionShellKey(snapshot.sessions),
	};
}

export function sameAppShell(left: AppShellState, right: AppShellState): boolean {
	for (const key of Object.keys(left) as (keyof AppShellState)[]) {
		if (!Object.is(left[key], right[key])) return false;
	}
	return true;
}
