// @vitest-environment jsdom

import type { BotView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotBrowserPreview, ExpandedBotBrowser } from "../src/renderer/components/BotBrowserPreview.tsx";
import { BotExtensionImportDialog } from "../src/renderer/components/BotExtensionImportDialog.tsx";
import { BotSidebar, type BotSidebarPage } from "../src/renderer/components/BotSidebar.tsx";
import { setLocale } from "../src/renderer/i18n.ts";

function makeBot(overrides: Partial<BotView> = {}): BotView {
	return {
		botId: "bot-1",
		name: "popcorn",
		description: "Product strategist for roadmap and UX",
		systemPrompt: "Always clarify goals before drafting a proposal.",
		appearance: { shape: "pebble", color: "#705cff" },
		mainSessionId: "session-1",
		createdAt: "2026-11-20T10:00:00.000Z",
		updatedAt: "2026-11-26T10:00:00.000Z",
		...overrides,
	};
}

describe("BotSidebar & BotBrowserPreview", () => {
	const roots: ReturnType<typeof createRoot>[] = [];

	beforeEach(async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		await setLocale("en");
	});

	afterEach(async () => {
		for (const root of roots.splice(0)) {
			await act(async () => root.unmount());
		}
		document.body.replaceChildren();
		vi.restoreAllMocks();
	});

	it("renders top-level tabs, capability counts, bio/prompt previews, and quick appearance editing", async () => {
		const bot = makeBot();
		const onNavigate = vi.fn<(page: BotSidebarPage) => void>();
		const onSave = vi.fn().mockResolvedValue({ bot, session: {} });
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(
				<BotSidebar
					bot={bot}
					browserActive
					browserCount={2}
					extensionCounts={{ skills: 3, mcp: 1, hooks: 2 }}
					hasFilePreview
					onNavigate={onNavigate}
					onSave={onSave}
					page="overview"
				/>,
			);
		});

		const browserTab = host.querySelector<HTMLButtonElement>('button[aria-label="Browser"]');
		expect(browserTab).not.toBeNull();
		expect(browserTab?.querySelector(".bot-sidebar-tab-live")).not.toBeNull();
		expect(browserTab?.querySelector(".bot-sidebar-tab-count")?.textContent).toBe("2");
		expect(host.querySelector('button[aria-label="File preview"]')).not.toBeNull();

		await act(async () => {
			browserTab!.click();
		});
		expect(onNavigate).toHaveBeenCalledWith("browser");

		expect(host.querySelector(".bot-profile-bio")?.textContent).toBe("Product strategist for roadmap and UX");
		expect(host.querySelector(".bot-profile-menu-hint")).toBeNull();

		const skillBtn = host.querySelector<HTMLButtonElement>('.bot-profile-menu button[aria-label="Skill"]');
		const mcpBtn = host.querySelector<HTMLButtonElement>('.bot-profile-menu button[aria-label="MCP"]');
		const hookBtn = host.querySelector<HTMLButtonElement>('.bot-profile-menu button[aria-label="Hook"]');
		expect(skillBtn?.querySelector(".bot-profile-menu-count")?.textContent).toBe("3");
		expect(mcpBtn?.querySelector(".bot-profile-menu-count")?.textContent).toBe("1");
		expect(hookBtn?.querySelector(".bot-profile-menu-count")?.textContent).toBe("2");

		const avatarTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="Quick edit appearance"]');
		expect(avatarTrigger).not.toBeNull();
		await act(async () => {
			avatarTrigger!.click();
		});

		const popover = host.querySelector(".bot-quick-appearance-popover");
		expect(popover).not.toBeNull();

		const hexButton = popover!.querySelector<HTMLButtonElement>('button[aria-label="Hexagon"]');
		const mintButton = popover!.querySelector<HTMLButtonElement>('button[aria-label="Mint"]');
		expect(hexButton).not.toBeNull();
		expect(mintButton).not.toBeNull();
		await act(async () => {
			hexButton!.click();
			mintButton!.click();
		});

		const saveButton = popover!.querySelector<HTMLButtonElement>('button[type="submit"]');
		expect(saveButton?.disabled).toBe(false);
		await act(async () => {
			saveButton!.click();
		});

		expect(onSave).toHaveBeenCalledWith(
			expect.objectContaining({
				botId: "bot-1",
				changes: {
					shape: { expected: "pebble", value: "hex" },
					color: { expected: "#705cff", value: "#27b98b" },
				},
			}),
		);
		expect(host.querySelector(".bot-quick-appearance-popover")).toBeNull();
	});

	it("renders live control pill and hostname meta on BotBrowserPreview without altering button text", async () => {
		const api = {
			captureBrowserPreview: vi.fn().mockResolvedValue("data:image/png;base64,iVBORw0KGgo="),
		};
		const onExpand = vi.fn();
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(
				<BotBrowserPreview
					api={api}
					onExpand={onExpand}
					paused={false}
					tab={{
						kind: "browser",
						id: "browser-1",
						sessionId: "session-1",
						profileId: "default",
						profileName: "Default",
						controlState: "agent",
						title: "Browser notebook",
						url: "https://www.example.com/notebook",
					}}
				/>,
			);
		});

		const card = host.querySelector(".bot-browser-preview-card");
		expect(card?.getAttribute("data-control")).toBe("agent");
		expect(host.querySelector(".bot-browser-live-pill")?.textContent).toContain("Bot controlling");
		expect(host.querySelector(".bot-browser-preview-meta")?.textContent).toBe("example.com");

		const button = host.querySelector<HTMLButtonElement>(".bot-browser-preview");
		expect(button?.textContent).toBe("Browser notebook");
		await act(async () => {
			button!.click();
		});
		expect(onExpand).toHaveBeenCalledTimes(1);
	});

	it("renders Bot-styled subpage cards and sticky footer for profile, appearance, and prompt pages", async () => {
		const bot = makeBot();
		const onSave = vi.fn().mockResolvedValue({ bot, session: {} });
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(<BotSidebar bot={bot} onNavigate={vi.fn()} onSave={onSave} page="profile" />);
		});
		expect(host.querySelector(".bot-profile-card input")).not.toBeNull();
		expect(host.querySelector(".bot-profile-card textarea")).not.toBeNull();
		expect(host.querySelector(".bot-profile-form-footer .bot-profile-save")).not.toBeNull();

		await act(async () => {
			root.render(<BotSidebar bot={bot} onNavigate={vi.fn()} onSave={onSave} page="appearance" />);
		});
		const randomize = host.querySelector<HTMLButtonElement>(".bot-appearance-randomize");
		expect(randomize).not.toBeNull();
		await act(async () => {
			randomize!.click();
		});
		expect(host.querySelector<HTMLButtonElement>(".bot-profile-save")?.disabled).toBe(false);

		await act(async () => {
			root.render(<BotSidebar bot={bot} onNavigate={vi.fn()} onSave={onSave} page="prompt" />);
		});
		expect(host.querySelector(".bot-profile-card textarea.bot-system-prompt-input")).not.toBeNull();
		expect(host.querySelector(".bot-profile-form-footer .bot-profile-save")).not.toBeNull();
	});

	it("uses custom MenuSelect controls in BotExtensionImportDialog without native select elements", async () => {
		const listSkills = vi.fn().mockImplementation(({ cwd }: { cwd: string | null }) =>
			Promise.resolve({
				skills: cwd
					? [{ name: "project-lint", source: "project", description: "", enabled: true }]
					: [
							{ name: "metis-markdown", source: "system", description: "", enabled: true },
							{ name: "ego-browser", source: "user", description: "", enabled: true },
						],
			}),
		);
		const importBotExtension = vi.fn().mockResolvedValue({ imported: true });
		const onImported = vi.fn();
		const onClose = vi.fn();
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(
				<BotExtensionImportDialog
					api={{
						listSkills,
						listMcpServers: vi.fn().mockResolvedValue({ servers: [] }),
						listHooks: vi.fn().mockResolvedValue({ hooks: [] }),
						importBotExtension,
					}}
					botId="bot-1"
					onClose={onClose}
					onImported={onImported}
					projects={[{ cwd: "/repo/metis", name: "Metis" }]}
					section="skills"
				/>,
			);
		});
		await vi.waitFor(() =>
			expect(host.querySelector<HTMLButtonElement>('button[aria-label="Skill"]')?.textContent).toContain(
				"metis-markdown",
			),
		);

		expect(host.querySelectorAll("select")).toHaveLength(0);
		expect(host.querySelector('button[aria-label="Close"]')).not.toBeNull();

		const skillTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="Skill"]')!;
		await act(async () => {
			skillTrigger.click();
		});
		const egoOption = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find((opt) =>
			opt.textContent?.includes("ego-browser"),
		);
		expect(egoOption).toBeDefined();
		await act(async () => {
			egoOption!.click();
		});
		expect(skillTrigger.textContent).toContain("ego-browser");

		const sourceTrigger = host.querySelector<HTMLButtonElement>('button[aria-label="Work source"]')!;
		await act(async () => {
			sourceTrigger.click();
		});
		const projectOption = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
			(opt) => opt.textContent?.trim() === "Metis",
		);
		expect(projectOption).toBeDefined();
		await act(async () => {
			projectOption!.click();
		});
		await vi.waitFor(() =>
			expect(host.querySelector<HTMLButtonElement>('button[aria-label="Skill"]')?.textContent).toContain(
				"project-lint",
			),
		);

		const importBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
			(btn) => btn.textContent === "Import",
		)!;
		await act(async () => {
			importBtn.click();
		});
		expect(importBotExtension).toHaveBeenCalledWith(
			expect.objectContaining({
				botId: "bot-1",
				item: { kind: "skill", source: "project", name: "project-lint", cwd: "/repo/metis" },
			}),
		);
		expect(onImported).toHaveBeenCalledTimes(1);
	});

	it("renders ExpandedBotBrowser as an unclosable Chrome frame with tab switching and exit takeover control", async () => {
		const onBack = vi.fn();
		const onSelectTab = vi.fn();
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(
				<ExpandedBotBrowser
					activeTabId="tab-1"
					controlState="agent"
					onBack={onBack}
					onSelectTab={onSelectTab}
					tabs={[
						{ id: "tab-1", title: "Google", faviconUrl: "https://www.google.com/favicon.ico", loading: false },
						{ id: "tab-2", title: "Docs", faviconUrl: null, loading: true },
					]}
					title="Google"
				>
					<div className="browser-panel is-visible" />
				</ExpandedBotBrowser>,
			);
		});

		const dialog = host.querySelector<HTMLElement>('[role="dialog"].bot-expanded-browser');
		expect(dialog).not.toBeNull();
		expect(dialog?.querySelector("#expanded-browser-title")?.textContent).toBe("Google");
		expect(
			dialog?.querySelector(".bot-chrome-tab[data-active='true'] img.bot-chrome-favicon")?.getAttribute("src"),
		).toBe("https://www.google.com/favicon.ico");
		expect(dialog?.querySelector(".bot-chrome-live-pill")?.textContent).toContain("Bot controlling");

		// Tabs inside the Bot browser must never expose a close button.
		const tabButtons = Array.from(dialog?.querySelectorAll<HTMLButtonElement>(".bot-chrome-tabs button") ?? []);
		expect(tabButtons).toHaveLength(1);
		expect(tabButtons[0]?.textContent).toBe("Docs");
		expect(tabButtons[0]?.querySelector(".bot-chrome-tab-icon.is-spinning")).not.toBeNull();
		await act(async () => {
			tabButtons[0]!.click();
		});
		expect(onSelectTab).toHaveBeenCalledWith("tab-2");

		const exitButton = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Back to browser previews"]');
		expect(exitButton).not.toBeNull();
		expect(exitButton?.textContent).toContain("Exit takeover");
		await act(async () => {
			exitButton!.click();
		});
		expect(onBack).toHaveBeenCalledTimes(1);

		await act(async () => {
			dialog!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		});
		expect(onBack).toHaveBeenCalledTimes(2);
	});
});
