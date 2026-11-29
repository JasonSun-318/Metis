// @vitest-environment jsdom

import type { ModelSettingsView, UsageRangeDays, UsageSummaryView, WebSearchSettingsView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelSettingsPanel } from "../src/renderer/components/ModelSettingsPanel.tsx";
import { SettingsDialog } from "../src/renderer/components/SettingsDialog.tsx";
import { UsagePanel } from "../src/renderer/components/UsagePanel.tsx";
import { WebSearchSettingsPanel } from "../src/renderer/components/WebSearchSettingsPanel.tsx";
import type { GeneralPreferences } from "../src/renderer/general-preferences.ts";
import { APP_LOCALE_STORAGE_KEY, setLocale } from "../src/renderer/i18n.ts";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";

const generalPreferences: GeneralPreferences = {
	motion: "system",
	chatFont: "anthropic-serif",
	codeFont: "system-sans",
	contentFontSize: "15px",
	botShowTabbar: true,
};

const modelSettings: ModelSettingsView = {
	defaultModel: { provider: "openai", modelId: "gpt-5" },
	defaultThinkingSelection: "high",
	autoSessionTitle: true,
	permissionReviewer: { config: null, status: "unconfigured" },
	providers: [
		{
			provider: "openai",
			name: "OpenAI",
			builtin: true,
			baseUrl: null,
			api: null,
			auth: { configured: true, source: "stored", label: "••••1234" },
			models: [
				{
					provider: "openai",
					modelId: "gpt-5",
					name: "GPT-5",
					contextWindow: 400_000,
					maxOutputTokens: 128_000,
					reasoning: true,
					thinkingLevels: ["off", "minimal", "low", "medium", "high"],
					reasoningMode: null,
					reasoningSource: null,
					imageInput: true,
					custom: false,
				},
			],
		},
	],
	loadError: null,
};

const profileSummary = {
	generatedAt: "2026-08-08T12:00:00.000Z",
	totalTokens: 0,
	peakDailyTokens: 0,
	longestSessionMs: 0,
	currentStreakDays: 0,
	longestStreakDays: 0,
	sessionCount: 0,
	mostUsedThinkingLevel: null,
	mostUsedThinkingLevelPercent: 0,
	usedSkillCount: 0,
	skillUseCount: 0,
	activity: [],
	topSkills: [],
};

function usage(rangeDays: UsageRangeDays): UsageSummaryView {
	const daily = Array.from({ length: rangeDays }, (_, index) => ({
		date: new Date(Date.UTC(2026, 7, 8 - rangeDays + index + 1)).toISOString().slice(0, 10),
		totalTokens: index === rangeDays - 1 ? 100 : 0,
		inputTokens: index === rangeDays - 1 ? 60 : 0,
		outputTokens: index === rangeDays - 1 ? 40 : 0,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
	}));
	return {
		generatedAt: "2026-08-08T12:00:00.000Z",
		rangeDays,
		totalTokens: 100,
		inputTokens: 60,
		outputTokens: 40,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		sessionCount: 2,
		daily,
		topModels: [{ provider: "openai", modelId: "gpt-5", totalTokens: 100 }],
	};
}

async function flush() {
	await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

function button(container: ParentNode, label: string): HTMLButtonElement {
	const match = [...container.querySelectorAll("button")].find(
		(candidate) => candidate.getAttribute("aria-label") === label || candidate.textContent?.trim() === label,
	);
	if (!match) throw new Error(`Missing button: ${label}`);
	return match;
}

function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
	Object.getOwnPropertyDescriptor(
		element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
		"value",
	)?.set?.call(element, value);
	element.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	await setLocale("en");
});

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

const memorySettings = {
	enabled: true,
	dream: { enabled: false, minHours: 24, minSessions: 5, maxUnusedDays: 90, nextEligible: false },
	activeContext: true,
	vault: { globalDir: "/tmp/agent/memory/global" },
};

describe("SettingsDialog", () => {
	it("opens the image model editor directly from the conversation configuration action", async () => {
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			getProfile: vi.fn().mockResolvedValue(profileSummary),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		try {
			await act(async () =>
				root.render(
					<SettingsDialog
						api={api}
						generalPreferences={generalPreferences}
						onClose={vi.fn()}
						onGeneralPreferencesChange={vi.fn()}
						onThemeChange={vi.fn()}
						serverReady
						theme="dark"
						focusImageGeneration
					/>,
				),
			);
			await flush();
			const dialog = container.querySelector<HTMLDialogElement>(".image-generation-settings-dialog");
			expect(dialog?.open).toBe(true);
			expect(dialog?.textContent).toContain("Image generation model");
			expect(document.activeElement).toBe(dialog?.querySelector("input"));
			await act(async () => button(dialog!, "Cancel").click());
			await act(async () => button(container, "Profile").click());
			await act(async () => button(container, "Model").click());
			expect(container.querySelector<HTMLDialogElement>(".image-generation-settings-dialog")?.open ?? false).toBe(
				false,
			);
		} finally {
			await act(async () => root.unmount());
			container.remove();
		}
	});

	it("reuses loaded model settings during a pending refresh without remounting the page shell", async () => {
		let resolveRefresh!: (settings: ModelSettingsView) => void;
		const getModelSettings = vi
			.fn()
			.mockResolvedValueOnce(modelSettings)
			.mockImplementationOnce(
				() =>
					new Promise<ModelSettingsView>((resolve) => {
						resolveRefresh = resolve;
					}),
			)
			.mockRejectedValueOnce(new Error("refresh unavailable"));
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getModelSettings,
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		try {
			await act(async () =>
				root.render(
					<SettingsDialog
						api={api}
						generalPreferences={generalPreferences}
						onClose={vi.fn()}
						onGeneralPreferencesChange={vi.fn()}
						onThemeChange={vi.fn()}
						serverReady
						theme="dark"
					/>,
				),
			);
			const shell = container.querySelector(".settings-page-mount");
			await act(async () => button(container, "Model").click());
			expect(container.textContent).toContain("GPT-5");
			await act(async () => button(container, "Profile").click());
			await act(async () => button(container, "Model").click());
			expect(getModelSettings).toHaveBeenCalledTimes(2);
			expect(container.querySelector(".settings-page-mount")).toBe(shell);
			expect(container.querySelector('[aria-label="Loading model settings"]')).toBeNull();
			expect(container.textContent).toContain("GPT-5");
			const refreshed = { ...modelSettings, defaultThinkingSelection: "low" as const };
			await act(async () => resolveRefresh(refreshed));
			expect(container.querySelector(".model-default-summary")?.textContent).toContain("Low");
			await act(async () => button(container, "Profile").click());
			await act(async () => button(container, "Model").click());
			expect(container.textContent).toContain("GPT-5");
			expect(container.querySelector('[role="alert"]')?.textContent).toContain("refresh unavailable");
		} finally {
			await act(async () => root.unmount());
		}
	});

	it("protects an unsaved personalization draft and keeps navigation focus", async () => {
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
			getPersonalization: vi.fn().mockResolvedValue({ instructions: "" }),
			updatePersonalization: vi.fn().mockRejectedValue(new Error("offline")),
			getMemorySettings: vi.fn().mockResolvedValue(memorySettings),
			getModelSettings: vi.fn().mockResolvedValue({
				defaultModel: null,
				defaultThinkingSelection: "off",
				autoSessionTitle: true,
				providers: [],
				loadError: null,
			}),
			listMemoryNotes: vi.fn().mockResolvedValue({ notes: [] }),
			listMemoryHistory: vi.fn().mockResolvedValue({ entries: [] }),
			undoMemoryChange: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		const onClose = vi.fn();
		await act(async () =>
			root.render(
				<SettingsDialog
					api={api}
					generalPreferences={generalPreferences}
					onClose={onClose}
					onGeneralPreferencesChange={() => undefined}
					onThemeChange={() => undefined}
					serverReady
					theme="dark"
					closeDelayMs={0}
				/>,
			),
		);
		await act(async () => {
			button(container, "Personalization").focus();
			button(container, "Personalization").click();
		});
		await flush();
		expect(document.activeElement).toBe(button(container, "Personalization"));
		act(() => setValue(container.querySelector("textarea")!, "Keep this draft"));
		const pageScroll = container.querySelector<HTMLElement>(".settings-page-scroll")!;
		pageScroll.scrollTop = 120;
		act(() => button(container, "Memory").click());
		expect(container.textContent).toContain("Unsaved changes");
		act(() => button(container, "Keep editing").click());
		expect(container.querySelector("textarea")?.value).toBe("Keep this draft");
		expect(pageScroll.scrollTop).toBe(120);
		await act(async () => button(container, "Save instructions").click());
		act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
		expect(onClose).not.toHaveBeenCalled();
		expect(container.textContent).toContain("Unsaved changes");
		act(() => button(container, "Keep editing").click());
		expect(container.querySelector("textarea")?.value).toBe("Keep this draft");
		act(() => button(container, "Memory").click());
		act(() => button(container, "Discard changes").click());
		await flush();
		expect(container.querySelector(".memory-page")).not.toBeNull();
		expect(container.querySelector(".personalization-page")).toBeNull();
		expect(pageScroll.scrollTop).toBe(0);
		await act(async () => root.unmount());
	});

	it("keeps only the active page mounted and closes with Escape", async () => {
		const listBrowserProfiles = vi.fn().mockResolvedValue([]);
		const listBrowserDownloads = vi.fn().mockResolvedValue([]);
		const listBrowserHistory = vi.fn().mockResolvedValue([]);
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getUsage: vi.fn(({ rangeDays }: { rangeDays: UsageRangeDays }) => Promise.resolve(usage(rangeDays))),
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			updateModelSettings: vi.fn().mockResolvedValue(modelSettings),
			testModelConnection: vi.fn(),
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
			getMemorySettings: vi.fn().mockResolvedValue(memorySettings),
			listMemoryNotes: vi.fn().mockResolvedValue({ notes: [] }),
			listMemoryHistory: vi.fn().mockResolvedValue({ entries: [] }),
			undoMemoryChange: vi.fn(),
			listBrowserProfiles,
			listBrowserDownloads,
			listBrowserHistory,
			getBrowserDownloadDirectory: vi.fn().mockResolvedValue("/Users/test/Downloads"),
			openBrowserDownloadDirectory: vi.fn().mockResolvedValue(undefined),
			subscribeBrowser: vi.fn(() => () => undefined),
		} as unknown as MetisDesktopApi;
		const onClose = vi.fn();
		const onGeneralPreferencesChange = vi.fn();
		const onThemeChange = vi.fn();
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () =>
			root.render(
				<SettingsDialog
					api={api}
					generalPreferences={generalPreferences}
					onClose={onClose}
					onGeneralPreferencesChange={onGeneralPreferencesChange}
					onThemeChange={onThemeChange}
					serverReady
					theme="dark"
				/>,
			),
		);
		await flush();
		expect(api.getProfile).not.toHaveBeenCalled();
		expect(api.getWebSearchSettings).toHaveBeenCalledTimes(1);
		const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
		const lastControl = [
			...dialog.querySelectorAll<HTMLElement>(
				'button, input, select, textarea, a[href], summary, [tabindex], [contenteditable="true"]',
			),
		].at(-1)!;
		lastControl.focus();
		const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
		act(() => document.dispatchEvent(tab));
		expect(tab.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(button(container, "General"));
		expect(api.getUsage).not.toHaveBeenCalled();
		expect(api.getMemorySettings).not.toHaveBeenCalled();
		expect(listBrowserProfiles).not.toHaveBeenCalled();
		const pageScroll = container.querySelector<HTMLElement>(".settings-page-scroll")!;
		await act(async () => button(container, "Profile").click());
		await flush();
		expect(api.getProfile).toHaveBeenCalledTimes(1);
		pageScroll.scrollTop = 120;
		await act(async () => button(container, "Usage").click());
		await flush();
		expect(pageScroll.scrollTop).toBe(0);
		expect(api.getUsage).toHaveBeenCalledWith({ rangeDays: 30 });
		expect(container.querySelector(".usage-page")).not.toBeNull();
		await act(async () => button(container, "Memory").click());
		await flush();
		expect(api.getMemorySettings).toHaveBeenCalledTimes(1);
		expect(container.querySelector(".profile-panel")).toBeNull();
		expect(container.querySelector(".memory-settings-section")).not.toBeNull();
		await act(async () => button(container, "Browser").click());
		await flush();
		expect(listBrowserProfiles).toHaveBeenCalledTimes(1);
		expect(listBrowserDownloads).toHaveBeenCalledTimes(1);
		expect(listBrowserHistory).toHaveBeenCalledWith({ profileId: "00000000-0000-4000-8000-000000000001" });
		expect(container.querySelector(".browser-settings-page")).not.toBeNull();
		await act(async () => button(container, "Model").click());
		await flush();
		await act(async () => button(container, "New task default reasoning").click());
		const settingsDialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
		expect(settingsDialog.querySelector(".menu-select-popover")).not.toBeNull();
		await act(async () =>
			settingsDialog.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')!.click(),
		);
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		expect(container.querySelector('[data-model-view="builtin"]')).not.toBeNull();
		await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));
		expect(onClose).not.toHaveBeenCalled();
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
		await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));
		expect(onClose).toHaveBeenCalledTimes(1);
		await act(async () => root.unmount());
	});

	it("opens the global Permissions page without a session or project", async () => {
		const getPermissionAutoSettings = vi
			.fn()
			.mockResolvedValue({ reviewerEnabled: false, rules: [], suggestions: ["ls"] });
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getPermissionAutoSettings,
			getModelSettings: vi
				.fn()
				.mockResolvedValue({ ...modelSettings, permissionReviewer: { config: null, status: "unconfigured" } }),
			listRememberedPermissionRules: vi.fn().mockResolvedValue({ groups: [] }),
			installWorkspaceSandbox: vi.fn().mockResolvedValue("unsupported"),
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () =>
			root.render(
				<SettingsDialog
					api={api}
					generalPreferences={generalPreferences}
					onClose={vi.fn()}
					onGeneralPreferencesChange={vi.fn()}
					onThemeChange={vi.fn()}
					serverReady
					theme="dark"
				/>,
			),
		);
		await flush();
		expect(getPermissionAutoSettings).not.toHaveBeenCalled();
		await act(async () => button(container, "Permissions").click());
		await flush();
		expect(getPermissionAutoSettings).toHaveBeenCalled();
		expect(container.querySelector(".permission-settings-page")).not.toBeNull();
		expect(container.textContent).toContain("Auto model approvals");
		expect(container.textContent).toContain("Allowed commands");
		expect(container.textContent).toContain("Remembered permissions");
		expect(container.querySelector(".permission-execution-environment")).not.toBeNull();
		expect(api.listRememberedPermissionRules).toHaveBeenCalled();
		await act(async () => root.unmount());
	});

	it("opens the same approval model dialog from the Permissions page", async () => {
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getPermissionAutoSettings: vi.fn().mockResolvedValue({ reviewerEnabled: false, rules: [], suggestions: [] }),
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			listRememberedPermissionRules: vi.fn().mockResolvedValue({ groups: [] }),
			installWorkspaceSandbox: vi.fn().mockResolvedValue("unsupported"),
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () =>
			root.render(
				<SettingsDialog
					api={api}
					generalPreferences={generalPreferences}
					onClose={vi.fn()}
					onGeneralPreferencesChange={vi.fn()}
					onThemeChange={vi.fn()}
					serverReady
					theme="dark"
				/>,
			),
		);
		await flush();
		await act(async () => button(container, "Permissions").click());
		await flush();
		await act(async () => button(container, "Configure approval model").click());
		await flush();
		expect(container.querySelector(".reviewer-model-card")).toBeNull();
		const dialog = container.querySelector("dialog");
		expect(dialog).not.toBeNull();
		expect(dialog?.getAttribute("aria-label")).toBe("Approval model");
		expect(dialog?.textContent).toContain("Save approval model");
		await act(async () => root.unmount());
	});

	it("changes language, appearance, motion, content size, and independent prose fonts from General", async () => {
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
		} as unknown as MetisDesktopApi;
		const onClose = vi.fn();
		const onGeneralPreferencesChange = vi.fn();
		const onThemeChange = vi.fn();
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () =>
			root.render(
				<SettingsDialog
					api={api}
					generalPreferences={generalPreferences}
					onClose={onClose}
					onGeneralPreferencesChange={onGeneralPreferencesChange}
					onThemeChange={onThemeChange}
					serverReady
					theme="dark"
				/>,
			),
		);
		await flush();
		await act(async () => button(container, "General").click());
		await flush();
		expect(container.querySelector(".general-page")).not.toBeNull();
		expect(container.querySelector(".web-search-toggle")).not.toBeNull();
		expect(button(container, "English").getAttribute("aria-pressed")).toBe("true");
		await act(async () => button(container, "中文").click());
		expect(localStorage.getItem(APP_LOCALE_STORAGE_KEY)).toBe("zh-CN");
		const dark = button(container, "深色");
		expect(dark.getAttribute("aria-pressed")).toBe("true");
		await act(async () => button(container, "浅色").click());
		expect(onThemeChange).toHaveBeenCalledWith("light");
		await act(async () => button(container, "减少动效").click());
		expect(onGeneralPreferencesChange).toHaveBeenCalledWith({ ...generalPreferences, motion: "reduced" });
		await act(async () => button(container, "隐藏").click());
		expect(onGeneralPreferencesChange).toHaveBeenCalledWith({ ...generalPreferences, botShowTabbar: false });
		await act(async () => button(container, "日常工作回复字体").click());
		await act(async () =>
			container
				.querySelector<HTMLButtonElement>('[role="listbox"][data-menu-state="open"] [role="option"]:last-of-type')!
				.click(),
		);
		expect(onGeneralPreferencesChange).toHaveBeenCalledWith({ ...generalPreferences, chatFont: "system-sans" });
		await act(async () => button(container, "代码开发回复字体").click());
		await act(async () =>
			container
				.querySelectorAll<HTMLButtonElement>('[role="listbox"][data-menu-state="open"] [role="option"]')[1]!
				.click(),
		);
		expect(onGeneralPreferencesChange).toHaveBeenCalledWith({ ...generalPreferences, codeFont: "system-serif" });
		const contentFontSize = button(container, "内容字号");
		expect(contentFontSize.closest(".settings-section")?.querySelector("h3")?.textContent).toBe("排版与字体");
		await act(async () => contentFontSize.click());
		const twentyPixels = [
			...container.querySelectorAll<HTMLButtonElement>('[role="listbox"][data-menu-state="open"] [role="option"]'),
		].find((option) => option.textContent?.trim() === "20 px")!;
		await act(async () => twentyPixels.click());
		expect(onGeneralPreferencesChange).toHaveBeenCalledWith({ ...generalPreferences, contentFontSize: "20px" });
		await act(async () => root.unmount());
	});

	it("renders visual Appearance preview cards and live Typography preview in General", async () => {
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () =>
			root.render(
				<SettingsDialog
					api={api}
					generalPreferences={{
						...generalPreferences,
						chatFont: "system-serif",
						codeFont: "system-sans",
						contentFontSize: "18px",
					}}
					onClose={vi.fn()}
					onGeneralPreferencesChange={vi.fn()}
					onThemeChange={vi.fn()}
					serverReady
					theme="light"
				/>,
			),
		);
		await flush();
		expect(container.querySelectorAll(".appearance-theme-card .appearance-theme-preview")).toHaveLength(3);
		expect(button(container, "Light").getAttribute("aria-pressed")).toBe("true");
		const sample = container.querySelector<HTMLElement>(".general-typography-preview-sample")!;
		expect(sample.style.fontSize).toBe("18px");
		expect(sample.style.fontFamily).toContain("serif");
		await act(async () =>
			container.querySelector<HTMLButtonElement>(".general-typography-preview-header button:last-of-type")!.click(),
		);
		expect(sample.getAttribute("data-preview-mode")).toBe("code");
		expect(sample.style.fontFamily).toContain("Inter");
		await act(async () => root.unmount());
	});

	it("loads and explicitly saves bounded global instructions from Personalization", async () => {
		const getPersonalization = vi.fn().mockResolvedValue({ instructions: "Initial" });
		const updatePersonalization = vi
			.fn()
			.mockImplementation(async ({ instructions }: { instructions: string }) => ({ instructions }));
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getPersonalization,
			updatePersonalization,
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () =>
			root.render(
				<SettingsDialog
					api={api}
					generalPreferences={generalPreferences}
					onClose={vi.fn()}
					onGeneralPreferencesChange={vi.fn()}
					onThemeChange={vi.fn()}
					serverReady
					theme="dark"
				/>,
			),
		);
		expect(getPersonalization).not.toHaveBeenCalled();
		await act(async () => button(container, "Personalization").click());
		await flush();
		const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Global instructions"]')!;
		expect(textarea.value).toBe("Initial");
		expect(getPersonalization).toHaveBeenCalledTimes(1);
		await act(async () => setValue(textarea, "Be concise."));
		await act(async () => button(container, "Save instructions").click());
		await flush();
		expect(updatePersonalization).toHaveBeenCalledWith({ instructions: "Be concise." });
		expect(container.querySelector('output, [role="status"]')?.textContent).toContain("Saved");

		await act(async () => setValue(textarea, "😀".repeat(16_385)));
		expect(button(container, "Save instructions").disabled).toBe(true);
		expect(container.textContent).toContain("Global instructions are too large.");
		expect(updatePersonalization).toHaveBeenCalledTimes(1);

		await act(async () => setLocale("zh-CN"));
		await flush();
		expect(container.querySelector('fieldset[aria-label="快速预设"]')).not.toBeNull();
		expect(container.textContent).not.toContain("Quick presets");
		const presetText = [...container.querySelectorAll(".personalization-preset-chip")]
			.map((node) => node.textContent ?? "")
			.join(" ");
		expect(presetText).not.toMatch(/⚡|🔍|💻|🌐|🛡/u);
		await act(async () => root.unmount());
	});
});

// The editor stays open after save, so the RPC fixture must include the saved provider.
function savedProviderResponse(
	settings: ModelSettingsView,
	{ mutation }: Parameters<MetisDesktopApi["updateModelSettings"]>[0],
): ModelSettingsView {
	if (mutation.type !== "save_provider" || !mutation.baseUrl) return settings;
	return {
		...settings,
		providers: [
			...settings.providers.filter((provider) => provider.provider !== mutation.provider),
			{
				provider: mutation.provider,
				name: mutation.name,
				builtin: false,
				baseUrl: mutation.baseUrl,
				api: mutation.api,
				auth: { configured: true, source: "stored" },
				models: mutation.models.map((model) => ({
					...model,
					provider: mutation.provider,
					custom: true,
					reasoning: model.reasoningMode !== "off",
					reasoningSource:
						model.reasoningMode === "manual" ? "manual" : model.reasoningMode === "off" ? "off" : "generic",
					thinkingLevels: ["off"],
				})),
			},
		],
	};
}

describe("Model settings workflows", () => {
	const roots: ReturnType<typeof createRoot>[] = [];
	afterEach(async () => {
		for (const root of roots.splice(0)) await act(async () => root.unmount());
	});
	async function mount(settings = modelSettings, overrides: Partial<MetisDesktopApi> = {}) {
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(settings),
			updateModelSettings: vi
				.fn()
				.mockImplementation((request) => Promise.resolve(savedProviderResponse(settings, request))),
			testModelConnection: vi.fn().mockResolvedValue({ ok: true, message: "OK", latencyMs: 7 }),
			discoverModels: vi.fn().mockResolvedValue({ models: [] }),
			...overrides,
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();
		return { container, api, root };
	}
	async function newProvider(container: HTMLElement) {
		await act(async () => button(container, "Add provider").click());
		await act(async () => button(container, "Add custom provider").click());
		await act(async () => {
			setValue(container.querySelector('input[placeholder="my-provider"]')!, "custom-example");
			setValue(
				container.querySelector('input[placeholder="https://api.example.com/v1"]')!,
				"https://models.example.invalid/v1",
			);
			setValue(container.querySelector('input[type="password"]')!, "test-only-key");
		});
	}
	async function quickAdd(container: HTMLElement, modelId: string) {
		const input = container.querySelector<HTMLInputElement>('input[aria-label="Quick add model ID"]')!;
		await act(async () => setValue(input, modelId));
		await act(async () => {
			input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		});
	}
	it("shows the built-in catalog before credentials without making a network or save call", async () => {
		const settings = {
			...modelSettings,
			providers: modelSettings.providers.map((provider) => ({ ...provider, auth: { configured: false } })),
		};
		const { container, api } = await mount(settings);
		expect(container.querySelector(".model-default-summary")?.textContent).toContain("GPT-5");
		expect(container.querySelectorAll(".model-provider-card")).toHaveLength(0);
		await act(async () => button(container, "Add provider").click());
		const catalog = container.querySelector('[data-model-view="catalog"]')!;
		await act(async () => catalog.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		const view = container.querySelector('[data-model-view="builtin"]')!;
		expect(view.querySelector(".model-catalog-section")?.textContent).toContain("gpt-5");
		expect(view.textContent).toContain("400K");
		expect(view.textContent).toContain("Image");
		expect(view.querySelectorAll('input[type="password"]')).toHaveLength(1);
		expect(view.textContent).not.toContain("Base URL");
		expect(api.discoverModels).not.toHaveBeenCalled();
		expect(api.updateModelSettings).not.toHaveBeenCalled();
	});
	it("blocks tests of an unsaved key and renders a failed test as an error", async () => {
		const testModelConnection = vi.fn().mockResolvedValue({ ok: false, message: "Permission denied", latencyMs: 9 });
		const { container } = await mount(modelSettings, { testModelConnection });
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		await act(async () => setValue(container.querySelector('input[type="password"]')!, "new-test-key"));
		expect(button(container, "Test connection").disabled).toBe(true);
		expect(container.textContent).toContain("Save the new key before testing");
		expect(testModelConnection).not.toHaveBeenCalled();
		await act(async () => setValue(container.querySelector('input[type="password"]')!, ""));
		await act(async () => button(container, "Test connection").click());
		expect(container.querySelector('[role="alert"]')?.textContent).toContain("9 ms · Permission denied");
		expect(container.querySelector(".settings-action-message:not(.error)")).toBeNull();
	});
	it("discovers before saving, adds only selected models and preserves manual edits", async () => {
		const discoverModels = vi.fn().mockResolvedValue({
			models: [
				{ modelId: "remote-a", name: "Remote A", contextWindow: 64000 },
				{ modelId: "remote-a", name: "Remote A", contextWindow: 64000 },
				{ modelId: "remote-b", name: "Remote B" },
			],
		});
		const { container, api } = await mount(modelSettings, { discoverModels });
		await newProvider(container);
		await quickAdd(container, "manual-model");
		await act(async () => button(container, "Fetch model list").click());
		expect(discoverModels).toHaveBeenCalledWith({
			baseUrl: "https://models.example.invalid/v1",
			api: "openai-responses",
			apiKey: "test-only-key",
		});
		expect(api.updateModelSettings).not.toHaveBeenCalled();
		expect(container.querySelectorAll(".model-discovery-option")).toHaveLength(2);
		await act(async () =>
			container.querySelector<HTMLInputElement>('input[aria-label="Select model remote-a"]')!.click(),
		);
		await act(async () => button(container, "Add selected models (1)").click());
		const ids = [...container.querySelectorAll<HTMLElement>(".model-custom-model-row")].map((row) =>
			row.getAttribute("data-model-id"),
		);
		expect(ids).toEqual(["manual-model", "remote-a"]);
		await act(async () => button(container, "Show fetched models").click());
		expect(container.querySelector<HTMLInputElement>('input[aria-label="Select model remote-a"]')!.disabled).toBe(
			true,
		);
		expect(container.textContent).not.toContain("test-only-key");
		await act(async () => button(container, "Save provider").click());
		expect(api.updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: expect.objectContaining({
					models: [
						expect.objectContaining({ modelId: "manual-model" }),
						expect.objectContaining({ modelId: "remote-a", contextWindow: 64000, reasoningMode: "off" }),
					],
				}),
			}),
		);
	});
	it("discards a pending discovery result when connection settings change", async () => {
		let complete!: (result: Awaited<ReturnType<MetisDesktopApi["discoverModels"]>>) => void;
		const pending = new Promise<Awaited<ReturnType<MetisDesktopApi["discoverModels"]>>>((resolve) => {
			complete = resolve;
		});
		const { container } = await mount(modelSettings, { discoverModels: vi.fn().mockReturnValue(pending) });
		await newProvider(container);
		await act(async () => button(container, "Fetch model list").click());
		await act(async () =>
			setValue(
				container.querySelector('input[placeholder="https://api.example.com/v1"]')!,
				"https://other.example.invalid/v1",
			),
		);
		await act(async () => complete({ models: [{ modelId: "stale-model", name: "Stale model" }] }));
		expect(container.textContent).not.toContain("stale-model");
		expect(button(container, "Fetch model list").disabled).toBe(false);
	});
	it("keeps manual model addition available after discovery fails", async () => {
		const { container, api } = await mount(modelSettings, {
			discoverModels: vi.fn().mockRejectedValue(new Error("Listing is unsupported")),
		});
		await newProvider(container);
		await act(async () => button(container, "Fetch model list").click());
		expect(container.querySelector('[role="alert"]')?.textContent).toContain("Listing is unsupported");
		// Also verifies auto-commit when user types in Quick Add and clicks Save directly
		await act(async () =>
			setValue(container.querySelector('input[aria-label="Quick add model ID"]')!, "manually-specified"),
		);
		await act(async () => button(container, "Save provider").click());
		expect(api.updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: expect.objectContaining({ models: [expect.objectContaining({ modelId: "manually-specified" })] }),
			}),
		);
	});
	it("requires explicit API values and saves the exact per-model mapping", async () => {
		const { container, api } = await mount();
		await newProvider(container);
		await act(async () => button(container, "Add model").click());
		await act(async () => setValue(container.querySelector('input[placeholder="gpt-5"]')!, "custom-model"));
		await act(async () =>
			container.querySelector<HTMLInputElement>('input[aria-label="Enable reasoning levels"]')!.click(),
		);
		await act(async () => button(container, "Add reasoning level").click());
		await act(async () => button(container, "Save provider").click());
		expect(container.textContent).toContain("Enter the API value for every reasoning level.");
		expect(api.updateModelSettings).not.toHaveBeenCalled();
		await act(async () =>
			setValue(container.querySelector('input[aria-label="API value 1"]')!, "vendor-specific-effort"),
		);
		await act(async () => button(container, "Save provider").click());
		expect(api.updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: expect.objectContaining({
					models: [
						expect.objectContaining({
							reasoningMode: "manual",
							thinkingLevelMap: { low: "vendor-specific-effort" },
						}),
					],
				}),
			}),
		);
	});
	it("shows authentication failures returned by discovery as an error, not an empty success", async () => {
		const { container } = await mount(modelSettings, {
			discoverModels: vi
				.fn()
				.mockResolvedValue({ models: [], warnings: ["Model discovery authentication failed (HTTP 401)"] }),
		});
		await newProvider(container);
		await act(async () => button(container, "Fetch model list").click());
		expect(container.querySelector('[role="alert"]')?.textContent).toContain("HTTP 401");
		expect(container.textContent).not.toContain("No models were returned.");
		expect(button(container, "Add model").disabled).toBe(false);
	});
	it("does not mark an unchanged explicit mapping dirty or invent unsupported default levels", async () => {
		const provider = modelSettings.providers[0]!;
		const thinkingLevelMap = {
			off: null,
			minimal: null,
			low: null,
			medium: null,
			high: "vendor-high",
			xhigh: null,
			max: null,
		};
		const settings: ModelSettingsView = {
			...modelSettings,
			providers: [
				{
					...provider,
					builtin: false,
					baseUrl: "https://models.example.invalid/v1",
					api: "openai-responses",
					models: [
						{
							...provider.models[0]!,
							reasoningMode: "manual",
							reasoningSource: "manual",
							thinkingLevels: ["high"],
							thinkingLevelMap,
						},
					],
				},
			],
		};
		const { container } = await mount(settings);
		await act(async () => button(container, "New task default reasoning").click());
		expect(
			[...document.body.querySelectorAll('[role="listbox"][data-menu-state="open"] [role="option"]')].map((item) =>
				item.textContent?.trim(),
			),
		).toEqual(["High"]);
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		expect(button(container, "Test connection").disabled).toBe(false);
		expect(button(container, "Save provider").disabled).toBe(true);
	});
	it("opens a compact approval model dialog without editing shared providers", async () => {
		const { container, api } = await mount();
		const reviewer = container.querySelector(".reviewer-model-card")!;
		expect(reviewer.textContent).toContain("Approval model");
		expect(reviewer.textContent).not.toMatch(/enable auto/i);
		expect(reviewer.querySelector("input[role='switch']")).toBeNull();
		expect(reviewer.querySelector("input[type='password']")).toBeNull();
		expect(reviewer.textContent).not.toContain("Add provider");
		expect(reviewer.textContent).not.toContain("Edit provider");
		expect(button(container, "Configure approval model")).toBe(reviewer);

		await act(async () => container.querySelector<HTMLButtonElement>(".reviewer-model-card")!.click());
		const dialog = container.querySelector(".reviewer-model-dialog");
		expect(dialog).not.toBeNull();
		expect(dialog?.textContent).toContain("Connection type");
		expect(dialog?.textContent).toContain("Existing provider");
		await act(async () => dialog!.querySelector<HTMLButtonElement>(".model-provider-dialog-close")!.click());
		expect(container.querySelector(".reviewer-model-dialog")).toBeNull();
		expect(api.updateModelSettings).not.toHaveBeenCalled();
	});
	it("routes reviewer dialog cancellation through the existing unsaved-changes flow", async () => {
		const { container, api } = await mount();
		await act(async () => container.querySelector<HTMLButtonElement>(".reviewer-model-card")!.click());
		await act(async () => button(container, "Approval reasoning").click());
		await act(async () => {
			Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'))
				.find((option) => option.textContent?.trim() === "Low")!
				.click();
		});

		await act(async () => button(container, "Cancel").click());
		expect(container.querySelector(".settings-unsaved-dialog")).not.toBeNull();
		await act(async () => button(container, "Keep editing").click());
		expect(container.querySelector(".settings-unsaved-dialog")).toBeNull();
		expect(container.querySelector(".reviewer-model-dialog")).not.toBeNull();
		expect(button(container, "Approval reasoning").textContent).toContain("Low");

		await act(async () => button(container, "Cancel").click());
		await act(async () => button(container, "Discard changes").click());
		expect(container.querySelector(".reviewer-model-dialog")).toBeNull();
		expect(api.updateModelSettings).not.toHaveBeenCalled();

		await act(async () => container.querySelector<HTMLButtonElement>(".reviewer-model-card")!.click());
		expect(button(container, "Approval reasoning").textContent).toContain("Off");
	});
});

describe("ModelSettingsPanel", () => {
	it("keeps configured providers visible and searches the inline provider catalog", async () => {
		const unconfigured = {
			...modelSettings.providers[0]!,
			provider: "anthropic",
			name: "Anthropic",
			auth: { configured: false, source: "none" as const, label: null },
		};
		const api = {
			getModelSettings: vi
				.fn()
				.mockResolvedValue({ ...modelSettings, providers: [...modelSettings.providers, unconfigured] }),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		expect(container.querySelectorAll(".model-provider-card")).toHaveLength(1);
		expect(container.textContent).toContain("Approval model");
		await act(async () => button(container, "Add provider").click());
		const catalog = container.querySelector('[data-model-view="catalog"]')!;
		expect(catalog.querySelectorAll(".model-provider-card")).toHaveLength(1);
		expect(catalog.textContent).toContain("Anthropic");
		act(() => setValue(catalog.querySelector('input[type="search"]')!, "no match"));
		expect(catalog.querySelectorAll(".model-provider-card")).toHaveLength(0);
		expect(catalog.textContent).toContain("No providers match your search.");
		act(() => setValue(catalog.querySelector('input[type="search"]')!, "anthropic"));
		expect(catalog.querySelectorAll(".model-provider-card")).toHaveLength(1);
		expect(catalog.textContent).toContain("Anthropic");
		await act(async () => root.unmount());
	});

	it("opens a built-in provider inline with credentials and per-model test/default controls", async () => {
		const updateModelSettings = vi
			.fn()
			.mockImplementation((request) => Promise.resolve(savedProviderResponse(modelSettings, request)));
		const testModelConnection = vi
			.fn()
			.mockResolvedValue({ ok: true, message: "Connection succeeded", latencyMs: 42 });
		const settingsWithTwo = {
			...modelSettings,
			providers: [
				{
					...modelSettings.providers[0]!,
					models: [
						...modelSettings.providers[0]!.models,
						{
							...modelSettings.providers[0]!.models[0]!,
							modelId: "gpt-5-mini",
							name: "GPT-5 Mini",
						},
					],
				},
			],
		};
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(settingsWithTwo),
			updateModelSettings,
			testModelConnection,
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();
		expect(container.querySelector(".model-settings-page h2")?.textContent).not.toBe("Providers");
		expect(container.querySelectorAll(".model-provider-card")).toHaveLength(1);
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		await flush();
		const view = container.querySelector<HTMLElement>('[data-model-view="builtin"]')!;
		expect(view).not.toBeNull();
		expect(view.textContent).toContain("••••••••••••");
		expect(view.textContent).not.toContain("Add custom provider");
		expect(view.textContent).not.toContain("Base URL");
		expect(view.textContent).not.toContain("Protocol");
		expect(view.textContent).not.toContain("Custom models");
		await act(async () => button(view, "Set GPT-5 Mini as default").click());
		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: {
					type: "set_defaults",
					model: { provider: "openai", modelId: "gpt-5-mini" },
					thinkingSelection: "high",
				},
			}),
		);
		const credential = view.querySelector<HTMLInputElement>('input[type="password"]')!;
		await act(async () => {
			setValue(credential, "updated-key");
		});
		await act(async () => button(view, "Save API key").click());
		await flush();
		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: {
					type: "save_provider",
					provider: "openai",
					name: "OpenAI",
					baseUrl: null,
					api: null,
					models: [],
					credential: { action: "set", value: "updated-key" },
				},
			}),
		);
		await act(async () => button(view, "Test GPT-5").click());
		await flush();
		expect(testModelConnection).toHaveBeenCalledWith(
			expect.objectContaining({ provider: "openai", modelId: "gpt-5" }),
		);
		expect(container.querySelector(".system-notice")?.textContent).toContain("Connection succeeded");
		expect(container.querySelector(".system-notice")?.textContent).toContain("42 ms");
		await act(async () => button(container, "Clear credentials").click());
		expect(updateModelSettings).not.toHaveBeenLastCalledWith(
			expect.objectContaining({ mutation: expect.objectContaining({ credential: { action: "remove" } }) }),
		);
		await act(async () => button(container, "Confirm clear credentials").click());
		await flush();
		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: expect.objectContaining({ provider: "openai", credential: { action: "remove" } }),
			}),
		);
		await act(async () => root.unmount());
	});

	it("keeps chat providers and approval settings without a dedicated vision editor", async () => {
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			updateModelSettings: vi.fn(),
			testModelConnection: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();

		expect(container.querySelector(".model-provider-card")?.textContent).toContain("OpenAI");
		expect(container.textContent).toContain("GPT-5");
		expect(container.textContent).not.toContain("Vision model");
		expect(container.querySelector(".model-specialized-section")?.textContent).toContain("Specialized models");
		expect(container.querySelectorAll(".model-specialized-section .model-settings-card")).toHaveLength(2);
		const reviewerPanel = container.querySelector(".reviewer-model-card")!;
		expect(reviewerPanel.textContent).toContain("Approval model");
		await act(async () => container.querySelector<HTMLButtonElement>(".reviewer-model-card")!.click());
		expect(container.querySelector('dialog[aria-label="Approval model"]')?.hasAttribute("open")).toBe(true);
		expect(container.querySelector('dialog[aria-label="Vision model"]')).toBeNull();
		expect(api.updateModelSettings).not.toHaveBeenCalled();
		expect(api.testModelConnection).not.toHaveBeenCalled();
		await act(async () => root.unmount());
	});

	it("adds a custom provider with base URL, API format, key, and multiple models in a single flow", async () => {
		const updateModelSettings = vi
			.fn()
			.mockImplementation((request) => Promise.resolve(savedProviderResponse(modelSettings, request)));
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			updateModelSettings,
			testModelConnection: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();

		await act(async () => button(container, "Add provider").click());
		await act(async () => button(container, "Add custom provider").click());
		await flush();
		expect(container.querySelector('[data-model-view="custom"]')).not.toBeNull();

		await act(async () => {
			setValue(container.querySelector<HTMLInputElement>('input[placeholder="my-provider"]')!, "my-custom");
			setValue(
				container.querySelector<HTMLInputElement>('input[placeholder="https://api.example.com/v1"]')!,
				"https://api.mycorp.dev/v1",
			);
			setValue(container.querySelector<HTMLInputElement>('input[placeholder="sk-…"]')!, "sk-custom-key");
		});
		// 添加第一行模型（空快速添加栏点 Add model 自动展开单层编辑器）
		await act(async () => button(container, "Add model").click());
		await flush();
		const firstRow = container.querySelectorAll<HTMLElement>(".model-custom-model-row")[0]!;
		expect(firstRow.querySelectorAll(".model-custom-model-fields")).toHaveLength(2);
		expect(firstRow.querySelector(".model-custom-model-identity")?.textContent).toContain("Display name");
		expect(firstRow.querySelector(".model-custom-model-detail details")).toBeNull();
		await act(async () => {
			setValue(firstRow.querySelector<HTMLInputElement>('input[placeholder="gpt-5"]')!, "my-model-a");
			setValue(firstRow.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')[1]!, "My Model A");
			setValue(firstRow.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')[2]!, "200000");
			setValue(firstRow.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')[3]!, "32000");
		});
		await act(async () =>
			firstRow.querySelector<HTMLInputElement>('input[aria-label="Enable reasoning levels"]')!.click(),
		);
		await act(async () => button(firstRow, "Add reasoning level").click());
		await act(async () =>
			setValue(firstRow.querySelector<HTMLInputElement>('input[aria-label="API value 1"]')!, "high"),
		);
		// 添加第二行
		await act(async () => button(container, "Add model").click());
		await flush();
		const secondRow = container.querySelectorAll<HTMLElement>(".model-custom-model-row")[1]!;
		await act(async () => {
			setValue(secondRow.querySelector<HTMLInputElement>('input[placeholder="gpt-5"]')!, "my-model-b");
			setValue(secondRow.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')[1]!, "My Model B");
		});

		// 切换 API 格式为 Anthropic Messages
		await act(async () => button(container, "OpenAI Responses").click());
		await flush();
		await act(async () => {
			[
				...document.body.querySelectorAll<HTMLButtonElement>(
					'[role="listbox"][data-menu-state="open"] [role="option"]',
				),
			]
				.find((item) => item.textContent?.includes("Anthropic Messages"))
				?.click();
		});
		await flush();

		await act(async () => button(container, "Save provider").click());
		await flush();
		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: {
					type: "save_provider",
					provider: "my-custom",
					name: "my-custom",
					baseUrl: "https://api.mycorp.dev/v1",
					api: "anthropic-messages",
					models: [
						{
							modelId: "my-model-a",
							name: "My Model A",
							contextWindow: 200000,
							maxOutputTokens: 32000,
							reasoningMode: "manual",
							thinkingLevelMap: { low: "high" },
							imageInput: false,
						},
						{
							modelId: "my-model-b",
							name: "My Model B",
							contextWindow: 128000,
							maxOutputTokens: 16384,
							reasoningMode: "off",
							imageInput: false,
						},
					],
					credential: { action: "set", value: "sk-custom-key" },
				},
			}),
		);
		await act(async () => root.unmount());
	});

	it("keeps model controls and their labels attached when a preceding model is removed", async () => {
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		try {
			await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
			await flush();
			await act(async () => button(container, "Add provider").click());
			await act(async () => button(container, "Add custom provider").click());
			await act(async () => button(container, "Add model").click());
			await act(async () => button(container, "Add model").click());
			const [first, second] = container.querySelectorAll<HTMLElement>(".model-custom-model-row");
			const input = second!.querySelector<HTMLInputElement>('input[placeholder="gpt-5"]')!;
			await act(async () => {
				input.focus();
				setValue(input, "kept-model");
			});
			await act(async () => button(first!, "Remove model").click());
			expect(container.querySelector(".model-custom-model-row")).toBe(second);
			expect(document.activeElement).toBe(input);
			expect(input.value).toBe("kept-model");
			const labels = [...container.querySelectorAll<HTMLLabelElement>("label[for]")];
			expect(labels.length).toBeGreaterThan(0);
			for (const label of labels) {
				expect(label.control).not.toBeNull();
				expect(label.control?.id).toBe(label.htmlFor);
				expect(document.getElementById(label.htmlFor)).toBe(label.control);
			}
		} finally {
			await act(async () => root.unmount());
		}
	});

	it("edits and removes an existing custom provider with its saved values", async () => {
		const customSettings: ModelSettingsView = {
			...modelSettings,
			defaultModel: { provider: "my-custom", modelId: "my-model-a" },
			defaultThinkingSelection: "high",
			autoSessionTitle: true,
			providers: [
				{
					provider: "my-custom",
					name: "My Custom",
					builtin: false,
					baseUrl: "https://api.mycorp.dev/v1",
					api: "anthropic-messages",
					auth: { configured: true, source: "stored", label: "••••1234" },
					models: [
						{
							provider: "my-custom",
							modelId: "my-model-a",
							name: "My Model A",
							contextWindow: 200000,
							maxOutputTokens: 32000,
							reasoning: true,
							thinkingLevels: ["off", "low", "medium", "high"],
							reasoningMode: "generic",
							reasoningSource: "generic",
							imageInput: false,
							custom: true,
						},
						{
							provider: "my-custom",
							modelId: "my-model-b",
							name: "My Model B",
							contextWindow: 128000,
							maxOutputTokens: 16384,
							reasoning: false,
							thinkingLevels: ["off"],
							reasoningMode: "auto",
							reasoningSource: "unrecognized",
							imageInput: false,
							custom: true,
						},
					],
				},
			],
		};
		const updateModelSettings = vi
			.fn()
			.mockImplementation((request) => Promise.resolve(savedProviderResponse(customSettings, request)));
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(customSettings),
			updateModelSettings,
			testModelConnection: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();

		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		await flush();
		const editor = container.querySelector<HTMLElement>('[data-model-view="custom"]')!;
		expect(editor.querySelector<HTMLInputElement>('input[placeholder="https://api.example.com/v1"]')!.value).toBe(
			"https://api.mycorp.dev/v1",
		);
		expect(editor.textContent).toContain("My Model A");
		expect(editor.querySelector<HTMLInputElement>('input[placeholder="my-provider"]')!.value).toBe("My Custom");
		// Expand first model to inspect preserved legacy reasoning toggle
		await act(async () => editor.querySelectorAll<HTMLButtonElement>(".model-custom-item-toggle")[0]!.click());
		expect(editor.textContent).toContain("Existing reasoning settings are preserved until you edit the mapping.");
		expect(editor.querySelector<HTMLInputElement>('input[aria-label="Enable reasoning levels"]')!.checked).toBe(true);
		// Set second model as default in one click
		await act(async () => button(editor, "Set My Model B as default").click());
		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: {
					type: "set_defaults",
					model: { provider: "my-custom", modelId: "my-model-b" },
					thinkingSelection: "off",
				},
			}),
		);

		// 保存后保持在详情视图，provider id 与凭据不变。
		const nameInput = editor.querySelector<HTMLInputElement>('input[placeholder="my-provider"]')!;
		await act(async () => {
			setValue(nameInput, "My Custom Renamed");
		});
		await act(async () => button(editor, "Save provider").click());
		await flush();
		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: expect.objectContaining({
					provider: "my-custom",
					name: "My Custom Renamed",
					credential: { action: "keep" },
				}),
			}),
		);
		expect(container.querySelector('[data-model-view="custom"]')).not.toBeNull();
		await act(async () => button(container, "Back to models").click());

		// 重新打开并移除
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		await flush();
		await act(async () => button(container, "Remove provider").click());
		await act(async () => button(container, "Confirm remove provider").click());
		await flush();
		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: { type: "remove_provider", provider: "my-custom" },
			}),
		);
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
		await act(async () => root.unmount());
	});

	it("marks a custom model as image-capable when the Image input switch is toggled", async () => {
		const updateModelSettings = vi
			.fn()
			.mockImplementation((request) => Promise.resolve(savedProviderResponse(modelSettings, request)));
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			updateModelSettings,
			testModelConnection: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();

		await act(async () => button(container, "Add provider").click());
		await act(async () => button(container, "Add custom provider").click());
		await flush();
		await act(async () => {
			setValue(container.querySelector<HTMLInputElement>('input[placeholder="my-provider"]')!, "vision-provider");
			setValue(
				container.querySelector<HTMLInputElement>('input[placeholder="https://api.example.com/v1"]')!,
				"https://api.vision.dev/v1",
			);
			setValue(container.querySelector<HTMLInputElement>('input[placeholder="sk-…"]')!, "sk-vision-key");
		});
		await act(async () => button(container, "Add model").click());
		const firstRow = container.querySelectorAll<HTMLElement>(".model-custom-model-row")[0]!;
		await act(async () =>
			setValue(firstRow.querySelector<HTMLInputElement>('input[placeholder="gpt-5"]')!, "vision-model"),
		);
		const imageToggle = firstRow.querySelector<HTMLInputElement>('input[aria-label="Image input"]')!;
		expect(imageToggle.checked).toBe(false);
		await act(async () => imageToggle.click());
		await act(async () => button(container, "Save provider").click());
		await flush();

		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: expect.objectContaining({
					provider: "vision-provider",
					models: [expect.objectContaining({ modelId: "vision-model", imageInput: true })],
				}),
			}),
		);
		await act(async () => root.unmount());
	});

	it("restores the saved image input toggle when editing a custom provider", async () => {
		const customSettings: ModelSettingsView = {
			...modelSettings,
			defaultModel: null,
			providers: [
				{
					provider: "vision-provider",
					name: "Vision Provider",
					builtin: false,
					baseUrl: "https://api.vision.dev/v1",
					api: "openai-responses",
					auth: { configured: true, source: "stored", label: "••••1234" },
					models: [
						{
							provider: "vision-provider",
							modelId: "vision-model",
							name: "Vision Model",
							contextWindow: 128000,
							maxOutputTokens: 16384,
							reasoning: false,
							thinkingLevels: ["off"],
							reasoningMode: "off",
							reasoningSource: "off",
							imageInput: true,
							custom: true,
						},
					],
				},
			],
		};
		const updateModelSettings = vi
			.fn()
			.mockImplementation((request) => Promise.resolve(savedProviderResponse(customSettings, request)));
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(customSettings),
			updateModelSettings,
			testModelConnection: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();

		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		await flush();
		const firstRow = container.querySelectorAll<HTMLElement>(".model-custom-model-row")[0]!;
		expect(firstRow.textContent).toContain("Image");
		await act(async () => firstRow.querySelector<HTMLButtonElement>(".model-custom-item-toggle")!.click());
		expect(firstRow.querySelector<HTMLInputElement>('input[aria-label="Image input"]')!.checked).toBe(true);
		await act(async () => root.unmount());
	});

	it("rejects a custom provider name that collides with an existing provider", async () => {
		const updateModelSettings = vi
			.fn()
			.mockImplementation((request) => Promise.resolve(savedProviderResponse(modelSettings, request)));
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			updateModelSettings,
			testModelConnection: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();

		await act(async () => button(container, "Add provider").click());
		await act(async () => button(container, "Add custom provider").click());
		await flush();
		await act(async () => {
			setValue(container.querySelector<HTMLInputElement>('input[placeholder="my-provider"]')!, "openai");
			setValue(
				container.querySelector<HTMLInputElement>('input[placeholder="https://api.example.com/v1"]')!,
				"https://api.example.com/v1",
			);
			setValue(container.querySelector<HTMLInputElement>('input[placeholder="sk-…"]')!, "sk-key");
		});
		await act(async () => button(container, "Save provider").click());
		await flush();
		expect(container.textContent).toContain("A provider with this name already exists");
		expect(updateModelSettings).not.toHaveBeenCalled();
		await act(async () => root.unmount());
	});

	it("rejects duplicate model IDs within a custom provider", async () => {
		const updateModelSettings = vi
			.fn()
			.mockImplementation((request) => Promise.resolve(savedProviderResponse(modelSettings, request)));
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			updateModelSettings,
			testModelConnection: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();

		await act(async () => button(container, "Add provider").click());
		await act(async () => button(container, "Add custom provider").click());
		await flush();
		await act(async () => {
			setValue(container.querySelector<HTMLInputElement>('input[placeholder="my-provider"]')!, "my-dup");
			setValue(
				container.querySelector<HTMLInputElement>('input[placeholder="https://api.example.com/v1"]')!,
				"https://api.example.com/v1",
			);
			setValue(container.querySelector<HTMLInputElement>('input[placeholder="sk-…"]')!, "sk-key");
		});
		await act(async () => button(container, "Add model").click());
		await act(async () => button(container, "Add model").click());
		await flush();
		const rows = container.querySelectorAll<HTMLElement>(".model-custom-model-row");
		await act(async () => {
			rows[0]!.querySelector<HTMLButtonElement>(".model-custom-item-toggle")!.click();
		});
		await act(async () => {
			setValue(rows[0]!.querySelector('input[placeholder="gpt-5"]')!, "same-id");
		});
		await act(async () => {
			rows[1]!.querySelector<HTMLButtonElement>(".model-custom-item-toggle")!.click();
		});
		await act(async () => {
			setValue(rows[1]!.querySelector('input[placeholder="gpt-5"]')!, "same-id");
		});
		await act(async () => button(container, "Save provider").click());
		await flush();
		expect(container.textContent).toContain("Model IDs must be unique");
		expect(updateModelSettings).not.toHaveBeenCalled();
		await act(async () => root.unmount());
	});

	it("renders only one inline model view at a time with no nested provider dialogs", async () => {
		const updateModelSettings = vi
			.fn()
			.mockImplementation((request) => Promise.resolve(savedProviderResponse(modelSettings, request)));
		const api = {
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			updateModelSettings,
			testModelConnection: vi.fn(),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
		await flush();

		await act(async () => button(container, "Add provider").click());
		await act(async () => button(container, "Add custom provider").click());
		await flush();
		expect(container.querySelectorAll("[data-model-view]")).toHaveLength(1);
		expect(container.querySelector(".model-provider-dialog")).toBeNull();
		await act(async () => button(container, "Back to models").click());
		await flush();
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		await flush();
		expect(container.querySelectorAll("[data-model-view]")).toHaveLength(1);
		expect(container.querySelector('[data-model-view="builtin"]')).not.toBeNull();
		expect(container.querySelector(".model-provider-dialog")).toBeNull();
		await act(async () => root.unmount());
	});
});

describe("WebSearchSettingsPanel", () => {
	const webSearchSettings: WebSearchSettingsView = { enabled: false, provider: "brave", authConfigured: false };

	it("reveals a stored API key on demand and hides it again", async () => {
		const getWebSearchSettings = vi.fn().mockResolvedValue({
			enabled: true,
			provider: "brave",
			authConfigured: true,
			configuredProviders: ["brave", "tavily"],
			authSource: "stored",
		});
		const revealWebSearchCredential = vi.fn().mockResolvedValue({ credential: "brave-secret" });
		const api = { getWebSearchSettings, revealWebSearchCredential } as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<WebSearchSettingsPanel api={api} serverReady />));
		await flush();

		const input = container.querySelector<HTMLInputElement>('input[type="password"]')!;
		expect(input.placeholder.length).toBeGreaterThanOrEqual(24);
		await act(async () => button(container, "Show API key").click());
		await flush();
		expect(revealWebSearchCredential).toHaveBeenCalledWith({ provider: "brave" });
		expect(input.type).toBe("text");
		expect(input.value).toBe("brave-secret");

		await act(async () => button(container, "Hide API key").click());
		expect(input.type).toBe("password");
		expect(input.value).toBe("");

		await act(async () => button(container, "Brave Search").click());
		await flush();
		await act(async () => {
			[...document.querySelectorAll<HTMLButtonElement>('[role="option"]')]
				.find((item) => item.textContent?.includes("Tavily"))
				?.click();
		});
		await flush();
		expect(input.placeholder.length).toBeGreaterThanOrEqual(24);
		expect(button(container, "Show API key")).not.toBeNull();
		await act(async () => root.unmount());
	});

	it("loads and saves web search settings with immediate switch/provider updates and API key save", async () => {
		const getWebSearchSettings = vi.fn().mockResolvedValue(webSearchSettings);
		const updateWebSearchSettings = vi.fn(async (input) => ({
			...webSearchSettings,
			enabled: input.enabled,
			provider: input.provider,
			authConfigured: input.credential?.action === "set",
			authSource: input.credential?.action === "set" ? ("stored" as const) : undefined,
		}));
		const api = { getWebSearchSettings, updateWebSearchSettings } as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<WebSearchSettingsPanel api={api} serverReady />));
		await flush();

		expect(container.querySelector(".personalization-section")).not.toBeNull();
		expect(container.querySelector(".web-search-toggle")).not.toBeNull();
		// 切换启用即刻保存，再切供应商即刻保存，最后输入 key 并保存凭证
		await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
		await flush();
		expect(updateWebSearchSettings).toHaveBeenLastCalledWith({
			enabled: true,
			provider: "brave",
			credential: { action: "keep" },
		});
		await act(async () => button(container, "Brave Search").click());
		await flush();
		await act(async () => {
			[...document.querySelectorAll<HTMLButtonElement>('[role="option"]')]
				.find((item) => item.textContent?.includes("SerpApi"))
				?.click();
		});
		await flush();
		expect(updateWebSearchSettings).toHaveBeenLastCalledWith({
			enabled: true,
			provider: "serpapi",
			credential: { action: "keep" },
		});
		await act(async () => {
			setValue(container.querySelector<HTMLInputElement>('input[type="password"]')!, "serp-key");
		});
		await act(async () => button(container, "Save").click());
		await flush();

		expect(updateWebSearchSettings).toHaveBeenLastCalledWith({
			enabled: true,
			provider: "serpapi",
			credential: { action: "set", value: "serp-key" },
		});
		expect(container.querySelector('.system-notice[data-tone="success"]')?.textContent).toContain("Saved");
		await act(async () => root.unmount());
	});

	it("dismisses the saved toast after 2.5 seconds", async () => {
		const getWebSearchSettings = vi.fn().mockResolvedValue(webSearchSettings);
		const updateWebSearchSettings = vi.fn().mockResolvedValue({ ...webSearchSettings, enabled: true });
		const api = { getWebSearchSettings, updateWebSearchSettings } as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<WebSearchSettingsPanel api={api} serverReady />));
		await flush();

		vi.useFakeTimers();
		try {
			await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
			expect(container.querySelector('.system-notice[data-tone="success"]')?.textContent).toContain("Saved");
			await act(async () => vi.advanceTimersByTimeAsync(2_500));
			expect(container.querySelector(".system-notice")).toBeNull();
		} finally {
			vi.useRealTimers();
			await act(async () => root.unmount());
		}
	});

	it("clears the unsaved API key draft when switching providers", async () => {
		const getWebSearchSettings = vi
			.fn()
			.mockResolvedValue({ enabled: true, provider: "brave", authConfigured: false });
		const updateWebSearchSettings = vi.fn(async (input) => ({
			enabled: input.enabled,
			provider: input.provider,
			authConfigured: false,
		}));
		const api = { getWebSearchSettings, updateWebSearchSettings } as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<WebSearchSettingsPanel api={api} serverReady />));
		await flush();

		// 给 Brave 输入未保存的 key
		await act(async () => {
			setValue(container.querySelector<HTMLInputElement>('input[type="password"]')!, "brave-draft");
		});
		// 切到 Tavily：草稿必须被清空，且立即以 keep 保存提供商切换，不能把 Brave 的 key 存到 Tavily
		await act(async () => button(container, "Brave Search").click());
		await flush();
		await act(async () => {
			[...document.querySelectorAll<HTMLButtonElement>('[role="option"]')]
				.find((item) => item.textContent?.includes("Tavily"))
				?.click();
		});
		await flush();
		expect(container.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("");
		expect(updateWebSearchSettings).toHaveBeenCalledWith({
			enabled: true,
			provider: "tavily",
			credential: { action: "keep" },
		});
		await act(async () => root.unmount());
	});

	it("applies is-closing class and calls onClose after delay when closeDelayMs is configured", async () => {
		const onClose = vi.fn();
		const api = {
			getProfile: vi.fn().mockResolvedValue(profileSummary),
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () =>
			root.render(
				<SettingsDialog
					api={api}
					closeDelayMs={160}
					generalPreferences={generalPreferences}
					onClose={onClose}
					onGeneralPreferencesChange={vi.fn()}
					onThemeChange={vi.fn()}
					serverReady
					theme="dark"
				/>,
			),
		);
		await flush();
		const backdrop = container.querySelector(".settings-backdrop")!;
		expect(backdrop.classList.contains("is-closing")).toBe(false);
		vi.useFakeTimers();
		try {
			await act(async () => button(container, "Close settings").click());
			expect(backdrop.classList.contains("is-closing")).toBe(true);
			await act(async () => vi.advanceTimersByTimeAsync(159));
			expect(onClose).not.toHaveBeenCalled();
			await act(async () => vi.advanceTimersByTimeAsync(1));
			expect(onClose).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
			await act(async () => root.unmount());
		}
	});

	it("closes on backdrop click and exposes desktop preferences and session title toggle", async () => {
		localStorage.clear();
		const setScheduleKeepAwake = vi.fn().mockResolvedValue(undefined);
		const getDefaultProjectLocation = vi.fn().mockResolvedValue("/Users/test/Projects");
		const selectProjectFolder = vi.fn().mockResolvedValue("/Users/test/CustomProjects");
		const updateModelSettings = vi.fn().mockResolvedValue({ ...modelSettings, autoSessionTitle: false });
		const checkUpdate = vi.fn().mockResolvedValue({ status: "unavailable" as const });
		const onClose = vi.fn();
		const api = {
			platform: "darwin",
			getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
			getModelSettings: vi.fn().mockResolvedValue(modelSettings),
			updateModelSettings,
			setScheduleKeepAwake,
			getDefaultProjectLocation,
			selectProjectFolder,
		} as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		try {
			await act(async () =>
				root.render(
					<SettingsDialog
						api={api}
						closeDelayMs={0}
						desktopUpdate={{
							state: { status: "unavailable" },
							checking: false,
							check: checkUpdate,
							run: vi.fn(),
						}}
						generalPreferences={generalPreferences}
						onClose={onClose}
						onGeneralPreferencesChange={vi.fn()}
						onThemeChange={vi.fn()}
						serverReady
						theme="dark"
					/>,
				),
			);
			await flush();

			const keepAwake = container.querySelector<HTMLInputElement>('input[aria-label="Keep computer awake"]')!;
			expect(keepAwake.checked).toBe(false);
			await act(async () => keepAwake.click());
			await flush();
			expect(setScheduleKeepAwake).toHaveBeenCalledWith(true);
			expect(localStorage.getItem("metis.scheduleKeepAwake.v1")).toBe("true");

			expect(container.textContent).toContain("/Users/test/Projects");
			await act(async () => button(container, "Choose folder").click());
			await flush();
			expect(localStorage.getItem("metis.codeProjectLocation")).toBe("/Users/test/CustomProjects");
			expect(container.textContent).toContain("/Users/test/CustomProjects");
			await act(async () => button(container, "Reset").click());
			expect(localStorage.getItem("metis.codeProjectLocation")).toBeNull();
			expect(container.textContent).toContain("/Users/test/Projects");

			await act(async () => button(container, "Check for updates").click());
			await flush();
			expect(checkUpdate).toHaveBeenCalledTimes(1);
			expect(container.textContent).toContain("Metis is up to date.");

			await act(async () => button(container, "Model").click());
			await flush();
			const titleSwitch = container.querySelector<HTMLInputElement>(
				'input[aria-label="Generate session titles with the model"]',
			)!;
			expect(titleSwitch.checked).toBe(true);
			await act(async () => titleSwitch.click());
			await flush();
			expect(updateModelSettings).toHaveBeenCalledWith(
				expect.objectContaining({
					mutation: { type: "set_auto_session_title", enabled: false },
				}),
			);

			const backdrop = container.querySelector<HTMLElement>(".settings-backdrop")!;
			await act(async () => {
				backdrop.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			});
			expect(onClose).toHaveBeenCalledTimes(1);
		} finally {
			await act(async () => root.unmount());
		}
	});
});

describe("UsagePanel", () => {
	it("switches ranges and exposes chart and table views from one summary", async () => {
		const getUsage = vi.fn(({ rangeDays }: { rangeDays: UsageRangeDays }) => Promise.resolve(usage(rangeDays)));
		const api = { getUsage } as unknown as MetisDesktopApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<UsagePanel api={api} serverReady />));
		await flush();
		expect(container.querySelectorAll(".usage-bar")).toHaveLength(30);
		await act(async () => button(container, "7d").click());
		await flush();
		expect(getUsage).toHaveBeenLastCalledWith({ rangeDays: 7 });
		expect(container.querySelectorAll(".usage-bar")).toHaveLength(7);
		const tableView = button(container, "Table view");
		await act(async () => tableView.click());
		expect(tableView.getAttribute("aria-pressed")).toBe("true");
		expect(button(container, "Chart view").getAttribute("aria-pressed")).toBe("false");
		expect(container.querySelector(".usage-chart-wrap")).toBeNull();
		expect(container.querySelector("table")).not.toBeNull();
		const chartView = button(container, "Chart view");
		await act(async () => chartView.click());
		expect(chartView.getAttribute("aria-pressed")).toBe("true");
		expect(container.querySelector(".usage-chart-wrap")).not.toBeNull();
		expect(container.querySelector("table")).toBeNull();
		await act(async () => root.unmount());
	});
});
