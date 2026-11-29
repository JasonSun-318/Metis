// @vitest-environment jsdom

import type { BotGroupView, BotView, SessionSummary } from "@metis/app-protocol";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotDirectoryContext } from "../src/renderer/components/BotDirectoryContext.tsx";
import { BotDirectorySidebar } from "../src/renderer/components/BotDirectorySidebar.tsx";
import { type BotDirectoryFilter, BotDirectoryToolbar } from "../src/renderer/components/BotDirectoryToolbar.tsx";
import { BotGroupAvatar } from "../src/renderer/components/BotGroupAvatar.tsx";
import { SessionSidebar, type SessionSidebarState } from "../src/renderer/components/SessionSidebar.tsx";
import { setLocale } from "../src/renderer/i18n.ts";
import {
	type BotSidebarLayout,
	createBotSidebarSection,
	DEFAULT_BOT_SIDEBAR_LAYOUT,
} from "../src/renderer/store/bot-sidebar-layout.ts";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";

function makeBot(id: string, name: string, description = ""): BotView {
	return {
		botId: id,
		name,
		description,
		systemPrompt: "",
		appearance: { shape: "hex", color: "#5b8def" },
		mainSessionId: `session-${id}`,
		createdAt: "2026-11-20T10:00:00.000Z",
		updatedAt: "2026-11-26T10:00:00.000Z",
	};
}

function makeBotSession(bot: BotView, overrides: Partial<SessionSummary> = {}): SessionSummary {
	return {
		sessionId: bot.mainSessionId,
		name: bot.name,
		cwd: `/tmp/bots/${bot.botId}`,
		cwdOrigin: "managed",
		archived: false,
		useMemory: false,
		contributeMemory: false,
		state: "idle",
		unread: false,
		attentionRequired: false,
		createdAt: bot.createdAt,
		updatedAt: bot.updatedAt,
		bot: { kind: "main", botId: bot.botId },
		botMessagePreview: "Ready to help",
		...overrides,
	};
}

function makeGroup(id: string, name: string, memberIds: readonly string[]): BotGroupView {
	return {
		groupId: id,
		name,
		memberIds: [...memberIds],
		createdAt: "2026-11-25T10:00:00.000Z",
		lastMessageAt: "2026-11-26T09:00:00.000Z",
	};
}

describe("BotDirectorySidebar & BotGroupAvatar", () => {
	const roots: ReturnType<typeof createRoot>[] = [];

	beforeEach(async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		localStorage.clear();
		await setLocale("en");
	});

	afterEach(async () => {
		for (const root of roots.splice(0)) {
			await act(async () => root.unmount());
		}
		document.body.replaceChildren();
	});

	it("renders Needs attention, Pinned Grid, custom sections, and context menu actions without role badges", async () => {
		const alpha = makeBot("alpha", "Alpha", "Product strategist. Helps shape roadmap.");
		const beta = makeBot("beta", "Beta", "Code reviewer");
		const botsById = new Map([
			[alpha.botId, alpha],
			[beta.botId, beta],
		]);
		const sessions = [makeBotSession(alpha), makeBotSession(beta, { attentionRequired: true })];
		const group = makeGroup("g1", "Alpha & Beta", ["alpha", "beta"]);
		const onOpenSession = vi.fn().mockResolvedValue(undefined);
		const onOpenProfile = vi.fn();
		const onSelectGroup = vi.fn();

		function Harness() {
			const [layout, setLayout] = useState<BotSidebarLayout>(DEFAULT_BOT_SIDEBAR_LAYOUT);
			const [editing, setEditing] = useState<string | null>(null);
			return (
				<BotDirectoryContext.Provider
					value={{
						botsById,
						onOpenProfile,
						onUpdateBot: vi.fn(),
					}}
				>
					<button
						data-testid="add-section"
						onClick={() => {
							const created = createBotSidebarSection(layout, "Product Team", "sec-1");
							setLayout(created.layout);
						}}
						type="button"
					>
						Add section
					</button>
					<BotDirectorySidebar
						activityBySession={new Map()}
						botGroups={{
							items: [group],
							pending: new Set(),
							selected: null,
							onSelect: onSelectGroup,
							onCreate: vi.fn(),
						}}
						botSessions={sessions}
						busy={false}
						destination="tasks"
						editingSectionId={editing}
						layout={layout}
						onCancelEditingSection={() => setEditing(null)}
						onLayoutChange={(updater) => setLayout(updater)}
						onOpenSession={onOpenSession}
						onStartEditingSection={setEditing}
						selectedSessionId={alpha.mainSessionId}
						visibleGroups={[group]}
					/>
				</BotDirectoryContext.Provider>
			);
		}

		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);
		await act(async () => root.render(<Harness />));

		// Beta needs attention, so it is surfaced in the Needs attention card with an attention corner badge.
		const waiting = container.querySelector(".bot-waiting-section");
		expect(waiting).not.toBeNull();
		expect(waiting?.textContent).toContain("Beta");
		expect(waiting?.querySelector('.bot-avatar-badge[data-status="attention"]')).not.toBeNull();

		// Alpha stays in the default Bots list without showing description text beside its name.
		const alphaRow = [...container.querySelectorAll<HTMLElement>(".bot-session-row")].find((el) =>
			el.textContent?.includes("Alpha"),
		)!;
		expect(alphaRow.querySelector(".bot-session-title")?.textContent).toBe("Alpha");
		expect(alphaRow.querySelector(".bot-role-badge")).toBeNull();

		// Right-click Alpha and pin it to the Pinned Grid.
		await act(async () => {
			alphaRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 80, clientY: 120 }));
		});
		const pinButton = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
			(btn) => btn.textContent?.trim() === "Pin to top",
		)!;
		expect(pinButton).toBeDefined();
		await act(async () => pinButton.click());

		const pinnedGrid = container.querySelector(".bot-pinned-grid");
		expect(pinnedGrid).not.toBeNull();
		expect(pinnedGrid?.textContent).toContain("Alpha");

		// Create a custom section and move the group into it via context menu.
		await act(async () => {
			container.querySelector<HTMLButtonElement>('[data-testid="add-section"]')!.click();
		});
		const groupRow = container.querySelector<HTMLElement>(".bot-group-row")!;
		await act(async () => {
			groupRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 80, clientY: 200 }));
		});
		const moveButton = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((btn) =>
			btn.textContent?.includes("Move to Product Team"),
		)!;
		expect(moveButton).toBeDefined();
		await act(async () => moveButton.click());

		const customSection = container.querySelector(".bot-custom-section");
		expect(customSection).not.toBeNull();
		expect(customSection?.textContent).toContain("Product Team");
		expect(customSection?.textContent).toContain("Alpha & Beta");
	});

	it("renders dynamic member layouts for 2, 3, and 5 group members", async () => {
		const bots = new Map(["a", "b", "c", "d", "e"].map((id) => [id, makeBot(id, id.toUpperCase())]));
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);

		await act(async () =>
			root.render(
				<div>
					<BotGroupAvatar bots={bots} group={makeGroup("g2", "Two", ["a", "b"])} />
					<BotGroupAvatar bots={bots} group={makeGroup("g3", "Three", ["a", "b", "c"])} />
					<BotGroupAvatar bots={bots} group={makeGroup("g5", "Five", ["a", "b", "c", "d", "e"])} />
				</div>,
			),
		);

		const avatars = [...container.querySelectorAll<HTMLElement>(".bot-group-avatar")];
		expect(avatars.map((el) => el.dataset.count)).toEqual(["2", "3", "4"]);
		expect(avatars[2]?.querySelector(".bot-group-avatar-count")?.textContent).toBe("+2");
	});

	it("omits the shortcut hint from the search bar and toggles the filter menu closed on a second click", async () => {
		function ToolbarHarness() {
			const [filter, setFilter] = useState<BotDirectoryFilter>({ show: "all", unread: false, working: false });
			return (
				<BotDirectoryToolbar
					busy={false}
					counts={{ all: 2, bots: 2, groups: 0, unread: 1, working: 0 }}
					filter={filter}
					onCreateBot={vi.fn()}
					onFilterChange={setFilter}
					onOpenSearch={vi.fn()}
				/>
			);
		}

		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);
		await act(async () => root.render(<ToolbarHarness />));

		expect(container.querySelector(".bot-directory-search-shortcut")).toBeNull();
		const filterButton = container.querySelector<HTMLButtonElement>('[aria-label="Filter conversations"]')!;
		expect(filterButton.getAttribute("aria-expanded")).toBe("false");

		await act(async () => {
			filterButton.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			filterButton.click();
		});
		expect(filterButton.getAttribute("aria-expanded")).toBe("true");
		expect(document.body.querySelector('[role="menu"][aria-label="Filter conversations"]')).not.toBeNull();

		await act(async () => {
			filterButton.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			filterButton.click();
		});
		expect(filterButton.getAttribute("aria-expanded")).toBe("false");
	});

	it("includes running sub-agent bots under Working filter and pending groups under Unread filter", async () => {
		const alpha = makeBot("alpha", "Alpha");
		const beta = makeBot("beta", "Beta");
		const sessionAlpha = makeBotSession(alpha, { unread: false, state: "idle" });
		const sessionBeta = makeBotSession(beta, { unread: false, state: "idle" });
		const group = makeGroup("g-pending", "Pending Group", ["alpha", "beta"]);
		const sidebarState: SessionSidebarState = {
			sessionsById: new Map([
				[sessionAlpha.sessionId, sessionAlpha],
				[sessionBeta.sessionId, sessionBeta],
			]),
			sessionOrder: [sessionAlpha.sessionId, sessionBeta.sessionId],
			activeSessionId: null,
			activeTurnId: null,
			interactionsById: new Map(),
			interactionOrder: [],
		};
		const agentApi = {
			listAgents: vi.fn().mockImplementation(async ({ sessionId }: { sessionId: string }) =>
				sessionId === sessionAlpha.sessionId
					? {
							agents: [
								{
									agentId: "sub-1",
									agentPath: ["sub-1"],
									name: "Helper",
									status: "running",
									runControl: "running",
									archived: false,
									createdAt: "2026-11-26T10:00:00.000Z",
									updatedAt: "2026-11-26T10:01:00.000Z",
								},
							],
						}
					: { agents: [] },
			),
			subscribe: vi.fn(() => () => undefined),
		} as unknown as MetisDesktopApi;

		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);
		await act(async () => {
			root.render(
				<BotDirectoryContext.Provider
					value={{
						botsById: new Map([
							[alpha.botId, alpha],
							[beta.botId, beta],
						]),
						onOpenProfile: vi.fn(),
						onUpdateBot: vi.fn(),
					}}
				>
					<SessionSidebar
						agentNavigation={{
							api: agentApi,
							active: null,
							onOpen: vi.fn(),
							onRemoved: vi.fn(),
							onRenamed: vi.fn(),
						}}
						botGroups={{
							items: [group],
							pending: new Set([group.groupId]),
							selected: null,
							onSelect: vi.fn(),
							onCreate: vi.fn(),
						}}
						destination="tasks"
						onCreateBot={vi.fn()}
						onDeleteSchedule={vi.fn()}
						onOpenSchedule={vi.fn()}
						onSchedules={vi.fn()}
						onSettings={vi.fn()}
						onSkills={vi.fn()}
						onUpdate={vi.fn()}
						onWidthChange={vi.fn()}
						scheduleTasks={[]}
						selectedScheduleTaskId={null}
						state={sidebarState}
						updateState={{ status: "idle" } as never}
						width={302}
						workspace={{
							busy: false,
							space: "bot",
							newTaskOpen: false,
							onSpaceChange: vi.fn(),
							onNewTask: vi.fn(),
							onOpen: vi.fn().mockResolvedValue(undefined),
							onDeleteSession: vi.fn().mockResolvedValue(undefined),
							onPinSession: vi.fn(),
							onRenameSession: vi.fn().mockResolvedValue(undefined),
							onCopySessionTitle: vi.fn().mockResolvedValue(undefined),
							onCreateProjectSession: vi.fn().mockResolvedValue(undefined),
							onDeleteProject: vi.fn().mockResolvedValue(undefined),
							onPinProject: vi.fn(),
							onPreviewProjectDelete: vi.fn(),
							onRenameProject: vi.fn(),
							projectBusy: () => false,
							preferences: new Map(),
							pinnedSessionIds: new Set(),
						}}
					/>
				</BotDirectoryContext.Provider>,
			);
			for (let i = 0; i < 4; i += 1) await Promise.resolve();
		});

		const filterBtn = container.querySelector<HTMLButtonElement>('[aria-label="Filter conversations"]')!;
		await act(async () => {
			filterBtn.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			filterBtn.click();
		});

		const unreadItem = [...document.body.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find((el) =>
			el.textContent?.includes("Unread"),
		)!;
		const workingItem = [...document.body.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find((el) =>
			el.textContent?.includes("Working"),
		)!;
		expect(unreadItem.textContent).toContain("1");
		expect(workingItem.textContent).toContain("1");

		// Unread keeps the pending group visible.
		await act(async () => unreadItem.click());
		expect(container.querySelector(".bot-directory-row")?.textContent).toContain("Pending Group");

		// Switching to Working (and turning off Unread) shows only Alpha (running via sub-agent).
		await act(async () => unreadItem.click());
		await act(async () => workingItem.click());
		expect(container.querySelectorAll(".bot-session-row")).toHaveLength(1);
		expect(container.querySelector(".bot-session-row")?.textContent).toContain("Alpha");
	});
});
