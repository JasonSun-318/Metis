import type { SessionSummary } from "@metis/app-protocol";
import { describe, expect, it } from "vitest";
import { sameAppShell, selectAppShell } from "../src/renderer/app-shell-selector.ts";
import type { AppStoreSnapshot } from "../src/renderer/store/app-store.ts";

function summary(overrides: Partial<SessionSummary> = {}): SessionSummary {
	return {
		sessionId: "session-1",
		cwdOrigin: "project",
		cwd: "/work",
		createdAt: 1,
		updatedAt: 1,
		state: "idle",
		archived: false,
		unread: false,
		useMemory: true,
		contributeMemory: true,
		...overrides,
	} as SessionSummary;
}

function snapshot(sessionsById: ReadonlyMap<string, SessionSummary>, sidebarRevision: number): AppStoreSnapshot {
	return {
		sidebarRevision,
		sessionsById,
		sessionOrder: [],
		activeSessionId: null,
		activeTurnId: null,
		interactionsById: new Map(),
		interactionOrder: [],
		notifications: [],
		turnOrder: [],
		turnsById: new Map(),
		sessions: new Map(),
	} as unknown as AppStoreSnapshot;
}

describe("selectAppShell", () => {
	it("uses the sidebar revision to invalidate summaries mutated in place", () => {
		const sessions = new Map<string, SessionSummary>([["session-1", summary()]]);
		const state = snapshot(sessions, 1);
		const before = selectAppShell(state);
		sessions.set("session-1", summary({ cwd: "/elsewhere" }));
		const after = selectAppShell({ ...state, sidebarRevision: 2 });

		expect(sameAppShell(before, after)).toBe(false);
		expect(after.sidebarRevision).toBe(2);
	});

	it("keeps the selected state equal when the summary revision is unchanged", () => {
		const sessions = new Map<string, SessionSummary>([["session-1", summary()]]);
		const state = snapshot(sessions, 1);
		const before = selectAppShell(state);
		const after = selectAppShell({ ...state });

		expect(sameAppShell(before, after)).toBe(true);
	});

	it("does not traverse the session index for streaming-only selections", () => {
		const sessions = new Map<string, SessionSummary>([["session-1", summary()]]);
		let traversals = 0;
		const observed = new Proxy(sessions, {
			get(target, property) {
				if (property === "values" || property === "entries" || property === Symbol.iterator) traversals += 1;
				const value = Reflect.get(target, property, target) as unknown;
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		const state = snapshot(observed, 1);

		const before = selectAppShell(state);
		const after = selectAppShell({ ...state });
		expect(sameAppShell(before, after)).toBe(true);
		expect(traversals).toBe(0);
	});
});
