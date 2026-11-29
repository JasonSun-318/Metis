// @vitest-environment jsdom

import type { BotView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotDirectoryContext } from "../src/renderer/components/BotDirectoryContext.tsx";
import type { SessionChatViewContext } from "../src/renderer/components/SessionChatView.tsx";
import { SessionWorkspaceView } from "../src/renderer/components/SessionWorkspace.tsx";
import { setLocale } from "../src/renderer/i18n.ts";
import { AppStore } from "../src/renderer/store/app-store.ts";
import {
	DEFAULT_BROWSER_PROFILE_ID,
	type DesktopBrowserEvent,
	type DesktopBrowserState,
	type MetisDesktopApi,
} from "../src/shared/desktop-api.ts";

vi.mock("../src/renderer/components/preview/UniversalFilePreviewer.tsx", () => ({
	UniversalFilePreviewer: () => null,
}));

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const BROWSER_ID = "22222222-2222-4222-8222-222222222222";
let roots: Root[] = [];

function fixture() {
	const listeners = new Set<(event: DesktopBrowserEvent) => void>();
	const state: DesktopBrowserState = {
		browserId: BROWSER_ID,
		profileId: DEFAULT_BROWSER_PROFILE_ID,
		url: "",
		title: "New tab",
		faviconUrl: null,
		loading: false,
		canGoBack: false,
		canGoForward: false,
		zoomPercent: 100,
	};
	const api = {
		listBrowserProfiles: vi.fn().mockResolvedValue([
			{
				profileId: DEFAULT_BROWSER_PROFILE_ID,
				name: "Default",
				sourceId: null,
				sourceProfileId: null,
			},
		]),
		createBrowser: vi
			.fn()
			.mockImplementation(async ({ browserId }: { browserId: string }) => ({ ...state, browserId })),
		captureBrowserPreview: vi.fn().mockResolvedValue("data:image/png;base64,cHJldmlldw=="),
		controlBrowser: vi.fn().mockResolvedValue(undefined),
		closeBrowser: vi.fn().mockResolvedValue(undefined),
		listBrowserDownloads: vi.fn().mockResolvedValue([]),
		listBrowserHistory: vi.fn().mockResolvedValue([]),
		clearBrowserHistory: vi.fn().mockResolvedValue(undefined),
		subscribeBrowser: vi.fn((listener: (event: DesktopBrowserEvent) => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		}),
		listSkills: vi.fn().mockResolvedValue({ skills: [] }),
		listMcpServers: vi.fn().mockResolvedValue({ servers: [] }),
		listHooks: vi.fn().mockResolvedValue({ hooks: [] }),
		retainWorkspaceSessions: vi.fn().mockResolvedValue(undefined),
	} as unknown as MetisDesktopApi;
	const onActivateSession = vi.fn();
	const chatView: SessionChatViewContext = {
		api,
		bootstrapped: false,
		composerFormRef: { current: null },
		registerSubmit: vi.fn(),
		unregisterSubmit: vi.fn(),
		onChangeModel: vi.fn(),
		onChangePermissionPreset: vi.fn(),
		onChangeThinking: vi.fn(),
		onClearError: vi.fn(),
		onError: vi.fn(),
		onFork: vi.fn(),
		onManageMcp: vi.fn(),
		onManageSkills: vi.fn(),
		onNotice: vi.fn(),
		onOpenKnowledge: vi.fn(),
		onOpenPlan: vi.fn(),
		onPickFiles: vi.fn(async () => []),
		onPreviewDeliveredFile: vi.fn(),
		onResolveDroppedFiles: vi.fn(() => []),
		onRespond: vi.fn(async () => {}),
		reducedMotion: true,
		skillCatalogEpoch: 0,
		store: new AppStore(),
	};
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	roots.push(root);
	void act(() =>
		root.render(
			<SessionWorkspaceView
				api={api}
				chat={<div />}
				chatView={chatView}
				chatCwd={null}
				chatFocusRequest={null}
				chatIsDraft={false}
				chatSessionId={SESSION_ID}
				cleanupSessionIds={[]}
				mode="chat"
				onActivateSession={onActivateSession}
				onChatSession={vi.fn()}
				onCleanupSessionIdsHandled={vi.fn()}
				onDirtySessionIdsChange={vi.fn()}
				onError={vi.fn()}
				onLiveSessionsChange={vi.fn()}
				sessionsById={new Map([[SESSION_ID, { sessionId: SESSION_ID, cwd: null }]])}
				sessionTitleFor={() => "Chat"}
				store={{} as AppStore}
				theme="dark"
				visible
			/>,
		),
	);
	return {
		api,
		container,
		onActivateSession,
		emit: async (event: DesktopBrowserEvent) => {
			await act(async () => {
				for (const listener of [...listeners]) listener(event);
				await Promise.resolve();
			});
		},
	};
}

beforeEach(async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	await setLocale("en");
});

afterEach(async () => {
	for (const root of roots) await act(async () => root.unmount());
	roots = [];
	document.body.replaceChildren();
	localStorage.clear();
	vi.restoreAllMocks();
});

describe("Session workspace browser lifecycle", () => {
	it("uses profile updates emitted by imports outside the workspace", async () => {
		const { container, emit } = fixture();
		const importedProfileId = "33333333-3333-4333-8333-333333333333";
		await emit({
			type: "profiles",
			profiles: [
				{
					profileId: DEFAULT_BROWSER_PROFILE_ID,
					name: "Default",
					sourceId: null,
					sourceProfileId: null,
				},
				{
					profileId: importedProfileId,
					name: "Work",
					sourceId: "chrome",
					sourceProfileId: "Profile 2",
				},
			],
		});
		await emit({ type: "opened", sessionId: SESSION_ID, browserId: BROWSER_ID, profileId: importedProfileId });

		expect(
			[...container.querySelectorAll<HTMLButtonElement>("button")]
				.map((button) => button.getAttribute("aria-label"))
				.join("\n"),
		).toContain("Browser profile: Google Chrome — Work");
	});

	it("deduplicates background tabs and activates the owner only for a requested handoff", async () => {
		const { container, emit, onActivateSession } = fixture();
		const opened: DesktopBrowserEvent = {
			type: "opened",
			sessionId: SESSION_ID,
			browserId: BROWSER_ID,
			profileId: DEFAULT_BROWSER_PROFILE_ID,
		};
		await emit(opened);
		await emit(opened);
		expect(container.querySelectorAll('[role="tab"]')).toHaveLength(3);
		expect(onActivateSession).not.toHaveBeenCalled();

		await emit({ type: "activity", sessionId: SESSION_ID, browserId: BROWSER_ID, active: true });
		expect(container.querySelector('output, [role="status"]')?.textContent).toContain(
			"Metis is controlling this page",
		);
		expect(onActivateSession).not.toHaveBeenCalled();

		await emit({
			type: "handoff",
			sessionId: SESSION_ID,
			browserId: BROWSER_ID,
			status: "requested",
			reason: "captcha",
		});
		expect(container.querySelector('[role="alert"]')?.textContent).toContain("human verification");
		expect(onActivateSession).toHaveBeenCalledOnce();
		expect(onActivateSession).toHaveBeenCalledWith(SESSION_ID);
	});

	it("exits Bot browser takeover on Cmd/Ctrl+W without closing the persistent Bot browser tab", async () => {
		const listeners = new Set<(event: DesktopBrowserEvent) => void>();
		const bot: BotView = {
			botId: "bot-1",
			name: "Navigator",
			description: "Research bot",
			systemPrompt: "Be concise.",
			appearance: { shape: "pebble", color: "#705cff" },
			mainSessionId: SESSION_ID,
			createdAt: "2026-11-20T10:00:00.000Z",
			updatedAt: "2026-11-26T10:00:00.000Z",
		};
		const api = {
			listBrowserProfiles: vi.fn().mockResolvedValue([
				{
					profileId: DEFAULT_BROWSER_PROFILE_ID,
					name: "Default",
					sourceId: null,
					sourceProfileId: null,
				},
			]),
			createBrowser: vi.fn().mockImplementation(async ({ browserId }: { browserId: string }) => ({
				browserId,
				profileId: DEFAULT_BROWSER_PROFILE_ID,
				url: "https://www.google.com/",
				title: "Google",
				faviconUrl: "https://www.google.com/favicon.ico",
				loading: false,
				canGoBack: false,
				canGoForward: false,
				zoomPercent: 100,
			})),
			captureBrowserPreview: vi.fn().mockResolvedValue("data:image/png;base64,cHJldmlldw=="),
			controlBrowser: vi.fn().mockResolvedValue(undefined),
			closeBrowser: vi.fn().mockResolvedValue(undefined),
			listBrowserDownloads: vi.fn().mockResolvedValue([]),
			listBrowserHistory: vi.fn().mockResolvedValue([]),
			clearBrowserHistory: vi.fn().mockResolvedValue(undefined),
			subscribeBrowser: vi.fn((listener: (event: DesktopBrowserEvent) => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			}),
			listSkills: vi.fn().mockResolvedValue({ skills: [] }),
			listMcpServers: vi.fn().mockResolvedValue({ servers: [] }),
			listHooks: vi.fn().mockResolvedValue({ hooks: [] }),
			retainWorkspaceSessions: vi.fn().mockResolvedValue(undefined),
		} as unknown as MetisDesktopApi;
		const chatView: SessionChatViewContext = {
			api,
			bootstrapped: false,
			composerFormRef: { current: null },
			registerSubmit: vi.fn(),
			unregisterSubmit: vi.fn(),
			onChangeModel: vi.fn(),
			onChangePermissionPreset: vi.fn(),
			onChangeThinking: vi.fn(),
			onClearError: vi.fn(),
			onError: vi.fn(),
			onFork: vi.fn(),
			onManageMcp: vi.fn(),
			onManageSkills: vi.fn(),
			onNotice: vi.fn(),
			onOpenKnowledge: vi.fn(),
			onOpenPlan: vi.fn(),
			onPickFiles: vi.fn(async () => []),
			onPreviewDeliveredFile: vi.fn(),
			onResolveDroppedFiles: vi.fn(() => []),
			onRespond: vi.fn(async () => {}),
			reducedMotion: true,
			skillCatalogEpoch: 0,
			store: new AppStore(),
		};
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);
		const botDirectoryValue = {
			botsById: new Map([[bot.botId, bot]]),
			onOpenProfile: vi.fn(),
			onUpdateBot: vi.fn(),
		};
		const renderWorkspace = (closeTabRequest = 0) => (
			<BotDirectoryContext.Provider value={botDirectoryValue}>
				<SessionWorkspaceView
					api={api}
					botSidebarPage="browser"
					chat={<div />}
					chatCwd={null}
					chatFocusRequest={null}
					chatIsDraft={false}
					chatSessionId={SESSION_ID}
					chatView={chatView}
					cleanupSessionIds={[]}
					closeTabRequest={closeTabRequest}
					mode="chat"
					onActivateSession={vi.fn()}
					onChatSession={vi.fn()}
					onCleanupSessionIdsHandled={vi.fn()}
					onDirtySessionIdsChange={vi.fn()}
					onError={vi.fn()}
					onLiveSessionsChange={vi.fn()}
					sessionsById={
						new Map([[SESSION_ID, { sessionId: SESSION_ID, cwd: null, bot: { kind: "main", botId: bot.botId } }]])
					}
					sessionTitleFor={() => "Navigator"}
					space="bot"
					store={{} as AppStore}
					theme="dark"
					toolsSidebarOpen
					visible
				/>
			</BotDirectoryContext.Provider>
		);

		await act(async () => {
			root.render(renderWorkspace(0));
			await Promise.resolve();
		});

		const previewCard = container.querySelector<HTMLButtonElement>(".bot-browser-preview");
		expect(previewCard).not.toBeNull();
		await act(async () => {
			previewCard!.click();
		});
		const expandedDialog = document.body.querySelector<HTMLElement>('[role="dialog"].bot-expanded-browser');
		expect(expandedDialog).not.toBeNull();
		const panelEl = expandedDialog!.querySelector<HTMLElement>(".browser-panel");
		expect(panelEl?.id.startsWith("browser-panel-")).toBe(true);
		const activeBrowserId = panelEl!.id.replace("browser-panel-", "");
		expect(
			expandedDialog!
				.querySelector(".bot-chrome-tab[data-active='true'] img.bot-chrome-favicon")
				?.getAttribute("src"),
		).toBe("https://www.google.com/favicon.ico");

		// Cmd/Ctrl+W originating from the native WebContentsView exits takeover without closing the browser.
		await act(async () => {
			for (const listener of [...listeners]) {
				listener({ type: "command", browserId: activeBrowserId, command: "close-tab" });
			}
			await Promise.resolve();
		});
		expect(document.body.querySelector('[role="dialog"].bot-expanded-browser')).toBeNull();
		expect(api.closeBrowser).not.toHaveBeenCalled();
		expect(container.querySelector(".bot-browser-preview")).not.toBeNull();

		// Re-expand and trigger renderer-level Cmd/Ctrl+W (closeTabRequest): still exits takeover without closing.
		await act(async () => {
			container.querySelector<HTMLButtonElement>(".bot-browser-preview")!.click();
		});
		expect(document.body.querySelector('[role="dialog"].bot-expanded-browser')).not.toBeNull();
		await act(async () => {
			root.render(renderWorkspace(1));
		});
		expect(document.body.querySelector('[role="dialog"].bot-expanded-browser')).toBeNull();
		expect(api.closeBrowser).not.toHaveBeenCalled();
		expect(container.querySelector(".bot-browser-preview")).not.toBeNull();
		// Expanding, exiting takeover, and re-expanding keeps BrowserPanel mounted without calling createBrowser again.
		expect(api.createBrowser).toHaveBeenCalledTimes(1);
	});

	it("hides the native browser view while the profile menu is open on a loaded page and switches tabs on selection", async () => {
		const importedProfileId = "33333333-3333-4333-8333-333333333333";
		const bot: BotView = {
			botId: "bot-1",
			name: "Navigator",
			description: "Research bot",
			systemPrompt: "Be concise.",
			appearance: { shape: "pebble", color: "#705cff" },
			mainSessionId: SESSION_ID,
			createdAt: "2026-11-20T10:00:00.000Z",
			updatedAt: "2026-11-26T10:00:00.000Z",
		};
		const api = {
			listBrowserProfiles: vi.fn().mockResolvedValue([
				{
					profileId: DEFAULT_BROWSER_PROFILE_ID,
					name: "Default",
					sourceId: null,
					sourceProfileId: null,
				},
				{
					profileId: importedProfileId,
					name: "Work",
					sourceId: "chrome",
					sourceProfileId: "Profile 2",
				},
			]),
			createBrowser: vi
				.fn()
				.mockImplementation(async ({ browserId, profileId }: { browserId: string; profileId: string }) => ({
					browserId,
					profileId,
					url: "https://www.google.com/",
					title: profileId === importedProfileId ? "Work Tab" : "Google",
					faviconUrl: null,
					loading: false,
					canGoBack: false,
					canGoForward: false,
					zoomPercent: 100,
				})),
			captureBrowserPreview: vi.fn().mockResolvedValue("data:image/png;base64,cHJldmlldw=="),
			controlBrowser: vi.fn().mockResolvedValue(undefined),
			closeBrowser: vi.fn().mockResolvedValue(undefined),
			listBrowserDownloads: vi.fn().mockResolvedValue([]),
			listBrowserHistory: vi.fn().mockResolvedValue([]),
			clearBrowserHistory: vi.fn().mockResolvedValue(undefined),
			subscribeBrowser: vi.fn(() => () => undefined),
			listSkills: vi.fn().mockResolvedValue({ skills: [] }),
			listMcpServers: vi.fn().mockResolvedValue({ servers: [] }),
			listHooks: vi.fn().mockResolvedValue({ hooks: [] }),
			retainWorkspaceSessions: vi.fn().mockResolvedValue(undefined),
		} as unknown as MetisDesktopApi;
		const chatView: SessionChatViewContext = {
			api,
			bootstrapped: false,
			composerFormRef: { current: null },
			registerSubmit: vi.fn(),
			unregisterSubmit: vi.fn(),
			onChangeModel: vi.fn(),
			onChangePermissionPreset: vi.fn(),
			onChangeThinking: vi.fn(),
			onClearError: vi.fn(),
			onError: vi.fn(),
			onFork: vi.fn(),
			onManageMcp: vi.fn(),
			onManageSkills: vi.fn(),
			onNotice: vi.fn(),
			onOpenKnowledge: vi.fn(),
			onOpenPlan: vi.fn(),
			onPickFiles: vi.fn(async () => []),
			onPreviewDeliveredFile: vi.fn(),
			onResolveDroppedFiles: vi.fn(() => []),
			onRespond: vi.fn(async () => {}),
			reducedMotion: true,
			skillCatalogEpoch: 0,
			store: new AppStore(),
		};
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);
		await act(async () => {
			root.render(
				<BotDirectoryContext.Provider
					value={{ botsById: new Map([[bot.botId, bot]]), onOpenProfile: vi.fn(), onUpdateBot: vi.fn() }}
				>
					<SessionWorkspaceView
						api={api}
						botSidebarPage="browser"
						chat={<div />}
						chatCwd={null}
						chatFocusRequest={null}
						chatIsDraft={false}
						chatSessionId={SESSION_ID}
						chatView={chatView}
						cleanupSessionIds={[]}
						mode="chat"
						onActivateSession={vi.fn()}
						onChatSession={vi.fn()}
						onCleanupSessionIdsHandled={vi.fn()}
						onDirtySessionIdsChange={vi.fn()}
						onError={vi.fn()}
						onLiveSessionsChange={vi.fn()}
						sessionsById={
							new Map([
								[SESSION_ID, { sessionId: SESSION_ID, cwd: null, bot: { kind: "main", botId: bot.botId } }],
							])
						}
						sessionTitleFor={() => "Navigator"}
						space="bot"
						store={{} as AppStore}
						theme="dark"
						toolsSidebarOpen
						visible
					/>
				</BotDirectoryContext.Provider>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			container.querySelector<HTMLButtonElement>(".bot-browser-preview")!.click();
			await Promise.resolve();
		});
		const dialog = document.body.querySelector<HTMLElement>('[role="dialog"].bot-expanded-browser')!;
		expect(dialog).not.toBeNull();
		const profileTrigger = dialog.querySelector<HTMLButtonElement>(".browser-profile-select .menu-select-trigger")!;
		expect(profileTrigger).not.toBeNull();

		await act(async () => {
			profileTrigger.click();
			await Promise.resolve();
		});
		await vi.waitFor(() => {
			expect(dialog.querySelector('[role="listbox"].browser-profile-popover')).not.toBeNull();
		});
		expect(api.captureBrowserPreview).toHaveBeenCalled();
		expect(api.controlBrowser).toHaveBeenCalledWith(expect.objectContaining({ type: "present", visible: false }));

		const workOption = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="option"]')).find((opt) =>
			opt.textContent?.includes("Work"),
		);
		expect(workOption).toBeDefined();
		await act(async () => {
			workOption!.click();
			await Promise.resolve();
		});
		await vi.waitFor(() => {
			expect(
				document.body.querySelector('[role="dialog"].bot-expanded-browser #expanded-browser-title')?.textContent,
			).toBe("Work Tab");
		});
		expect(document.body.querySelectorAll('[role="dialog"].bot-expanded-browser .bot-chrome-tab')).toHaveLength(2);
	});

	it("routes background Bot browser opened and closed events into Bot space while Work space is active", async () => {
		const listeners = new Set<(event: DesktopBrowserEvent) => void>();
		const workSessionId = "33333333-3333-4333-8333-333333333333";
		const bot: BotView = {
			botId: "bot-1",
			name: "Navigator",
			description: "Research bot",
			systemPrompt: "Be concise.",
			appearance: { shape: "pebble", color: "#705cff" },
			mainSessionId: SESSION_ID,
			createdAt: "2026-11-20T10:00:00.000Z",
			updatedAt: "2026-11-26T10:00:00.000Z",
		};
		const api = {
			listBrowserProfiles: vi
				.fn()
				.mockResolvedValue([
					{ profileId: DEFAULT_BROWSER_PROFILE_ID, name: "Default", sourceId: null, sourceProfileId: null },
				]),
			createBrowser: vi.fn().mockImplementation(async ({ browserId }: { browserId: string }) => ({
				browserId,
				profileId: DEFAULT_BROWSER_PROFILE_ID,
				url: "https://example.com/",
				title: "Bot Page",
				faviconUrl: null,
				loading: false,
				canGoBack: false,
				canGoForward: false,
				zoomPercent: 100,
			})),
			captureBrowserPreview: vi.fn().mockResolvedValue("data:image/png;base64,cHJldmlldw=="),
			controlBrowser: vi.fn().mockResolvedValue(undefined),
			closeBrowser: vi.fn().mockResolvedValue(undefined),
			listBrowserDownloads: vi.fn().mockResolvedValue([]),
			listBrowserHistory: vi.fn().mockResolvedValue([]),
			clearBrowserHistory: vi.fn().mockResolvedValue(undefined),
			subscribeBrowser: vi.fn((listener: (event: DesktopBrowserEvent) => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			}),
			listSkills: vi.fn().mockResolvedValue({ skills: [] }),
			listMcpServers: vi.fn().mockResolvedValue({ servers: [] }),
			listHooks: vi.fn().mockResolvedValue({ hooks: [] }),
			retainWorkspaceSessions: vi.fn().mockResolvedValue(undefined),
		} as unknown as MetisDesktopApi;
		const chatView: SessionChatViewContext = {
			api,
			bootstrapped: false,
			composerFormRef: { current: null },
			registerSubmit: vi.fn(),
			unregisterSubmit: vi.fn(),
			onChangeModel: vi.fn(),
			onChangePermissionPreset: vi.fn(),
			onChangeThinking: vi.fn(),
			onClearError: vi.fn(),
			onError: vi.fn(),
			onFork: vi.fn(),
			onManageMcp: vi.fn(),
			onManageSkills: vi.fn(),
			onNotice: vi.fn(),
			onOpenKnowledge: vi.fn(),
			onOpenPlan: vi.fn(),
			onPickFiles: vi.fn(async () => []),
			onPreviewDeliveredFile: vi.fn(),
			onResolveDroppedFiles: vi.fn(() => []),
			onRespond: vi.fn(async () => {}),
			reducedMotion: true,
			skillCatalogEpoch: 0,
			store: new AppStore(),
		};
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);
		const sessionsById = new Map([
			[workSessionId, { sessionId: workSessionId, cwd: null }],
			[SESSION_ID, { sessionId: SESSION_ID, cwd: null, bot: { kind: "main" as const, botId: bot.botId } }],
		]);
		const renderInSpace = (space: "work" | "bot", activeSessionId: string) => (
			<BotDirectoryContext.Provider
				value={{ botsById: new Map([[bot.botId, bot]]), onOpenProfile: vi.fn(), onUpdateBot: vi.fn() }}
			>
				<SessionWorkspaceView
					api={api}
					botSidebarPage="browser"
					chat={<div />}
					chatCwd={null}
					chatFocusRequest={null}
					chatIsDraft={false}
					chatSessionId={activeSessionId}
					chatView={chatView}
					cleanupSessionIds={[]}
					mode="chat"
					onActivateSession={vi.fn()}
					onChatSession={vi.fn()}
					onCleanupSessionIdsHandled={vi.fn()}
					onDirtySessionIdsChange={vi.fn()}
					onError={vi.fn()}
					onLiveSessionsChange={vi.fn()}
					sessionsById={sessionsById}
					sessionTitleFor={() => "Session"}
					space={space}
					store={{} as AppStore}
					theme="dark"
					toolsSidebarOpen
					visible
				/>
			</BotDirectoryContext.Provider>
		);

		await act(async () => {
			root.render(renderInSpace("work", workSessionId));
		});
		await act(async () => {
			for (const listener of [...listeners]) {
				listener({
					type: "opened",
					sessionId: SESSION_ID,
					browserId: BROWSER_ID,
					profileId: DEFAULT_BROWSER_PROFILE_ID,
				});
			}
			await Promise.resolve();
		});
		// Work space must not adopt the background Bot session's browser tab.
		expect(container.querySelector(`#browser-panel-${BROWSER_ID}`)).toBeNull();

		// Switching to Bot space shows the routed browser preview for the Bot session.
		await act(async () => {
			root.render(renderInSpace("bot", SESSION_ID));
			await Promise.resolve();
		});
		expect(container.querySelector(".bot-browser-preview")?.textContent).toBe("Bot Page");

		// Switching back to Work and receiving "closed" clears the background Bot browser cleanly.
		await act(async () => {
			root.render(renderInSpace("work", workSessionId));
		});
		await act(async () => {
			for (const listener of [...listeners]) {
				listener({ type: "closed", sessionId: SESSION_ID, browserId: BROWSER_ID });
			}
			await Promise.resolve();
		});
		await act(async () => {
			root.render(renderInSpace("bot", SESSION_ID));
		});
		expect(document.body.querySelector(`#browser-panel-${BROWSER_ID}`)).toBeNull();
	});
});
