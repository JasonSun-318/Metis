// @vitest-environment jsdom

import type { ModelSettingsView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelSettingsPanel } from "../src/renderer/components/ModelSettingsPanel.tsx";
import { SettingsDialog } from "../src/renderer/components/SettingsDialog.tsx";
import { setLocale } from "../src/renderer/i18n.ts";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";

const roots: Root[] = [];
function settings(): ModelSettingsView {
	return {
		defaultModel: { provider: "openai", modelId: "gpt-5" },
		defaultThinkingSelection: "high",
		autoSessionTitle: true,
		permissionReviewer: { config: null, status: "unconfigured" },
		loadError: null,
		providers: [
			{
				provider: "openai",
				name: "OpenAI",
				builtin: true,
				api: null,
				baseUrl: null,
				auth: { configured: true, source: "stored" },
				models: [
					{
						provider: "openai",
						modelId: "gpt-5",
						name: "GPT-5",
						contextWindow: 128000,
						maxOutputTokens: 16384,
						reasoning: true,
						thinkingLevels: ["off", "low", "high"],
						reasoningMode: null,
						reasoningSource: null,
						imageInput: true,
						custom: false,
					},
				],
			},
		],
	};
}
function button(root: ParentNode, label: string): HTMLButtonElement {
	const result = Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find(
		(candidate) => candidate.getAttribute("aria-label") === label || candidate.textContent?.trim() === label,
	);
	if (!result) throw new Error(`Missing button: ${label}`);
	return result;
}
function field(root: ParentNode, label: string): HTMLInputElement {
	const result = Array.from(root.querySelectorAll("label"))
		.find((candidate) => candidate.querySelector("span")?.textContent === label)
		?.querySelector("input");
	if (!result) throw new Error(`Missing field: ${label}`);
	return result;
}
async function click(root: ParentNode, label: string) {
	await act(async () => button(root, label).click());
}
async function fill(root: ParentNode, label: string, value: string) {
	await act(async () => {
		const input = field(root, label);
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
	});
}
async function quickAddModel(root: ParentNode, modelId: string) {
	const input = root.querySelector<HTMLInputElement>('input[aria-label="Quick add model ID"]')!;
	await act(async () => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, modelId);
		input.dispatchEvent(new Event("input", { bubbles: true }));
	});
	await act(async () => {
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
	});
}
async function openNewCustom(root: ParentNode) {
	await click(root, "Add provider");
	await click(root, "Add custom provider");
}
async function pressEscape() {
	await act(async () =>
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })),
	);
}
async function mount(fullSettings = false, view = settings()) {
	const api = {
		platform: "darwin",
		getModelSettings: vi.fn().mockResolvedValue(view),
		getProfile: vi.fn().mockResolvedValue(null),
		getWebSearchSettings: vi.fn().mockResolvedValue({ enabled: false, provider: "brave", authConfigured: false }),
		updateModelSettings: vi.fn().mockResolvedValue(view),
		testModelConnection: vi.fn(),
		discoverModels: vi.fn(),
	};
	const onDirtyChange = vi.fn(),
		onClose = vi.fn();
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	roots.push(root);
	await act(async () =>
		root.render(
			fullSettings ? (
				<SettingsDialog
					api={api as unknown as MetisDesktopApi}
					closeDelayMs={0}
					generalPreferences={{
						motion: "system",
						chatFont: "anthropic-serif",
						codeFont: "system-sans",
						contentFontSize: "15px",
						botShowTabbar: true,
					}}
					onClose={onClose}
					onGeneralPreferencesChange={() => undefined}
					onThemeChange={() => undefined}
					serverReady
					theme="dark"
				/>
			) : (
				<ModelSettingsPanel api={api} onDirtyChange={onDirtyChange} serverReady />
			),
		),
	);
	if (fullSettings) await click(container, "Model");
	return { container, api, view, onDirtyChange, onClose };
}
beforeEach(async () => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	await setLocale("en");
});
afterEach(async () => {
	for (const root of roots.splice(0)) await act(async () => root.unmount());
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

describe("model editor unsaved changes", () => {
	it("does not close settings for an Escape consumed by a nested control", async () => {
		const { container, onClose } = await mount(true);
		const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		event.preventDefault();
		await act(async () => container.querySelector('[role="dialog"]')!.dispatchEvent(event));
		expect(onClose).not.toHaveBeenCalled();
		await pressEscape();
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("focuses Provider name when opening a new custom provider and returns to overview on Escape", async () => {
		const { container, onClose } = await mount(true);
		const trigger = button(container, "Add provider");
		trigger.focus();
		await openNewCustom(container);
		expect(container.querySelector('[data-model-view="custom"]')).not.toBeNull();
		expect(document.activeElement).toBe(field(container, "Provider name"));
		// Escape navigates back to overview without closing SettingsDialog
		await pressEscape();
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
		expect(onClose).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(button(container, "Add provider"));
	});

	it("clears built-in credential dirty state after a successful save and supports reveal toggle", async () => {
		const { container, onDirtyChange } = await mount();
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		const input = field(container, "API key");
		expect(input.type).toBe("password");
		await click(container, "Show API key");
		expect(input.type).toBe("text");
		await click(container, "Hide API key");
		expect(input.type).toBe("password");

		await fill(container, "API key", "fake-test-key");
		expect(onDirtyChange).toHaveBeenLastCalledWith(true);
		await click(container, "Save API key");
		expect(field(container, "API key").value).toBe("");
		expect(onDirtyChange).toHaveBeenLastCalledWith(false);
		await pressEscape();
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
		expect(container.querySelector(".settings-unsaved-dialog")).toBeNull();
	});

	it("closes an untouched new custom provider without a discard prompt", async () => {
		const { container, onDirtyChange } = await mount();
		await openNewCustom(container);
		await pressEscape();
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
		expect(container.querySelector(".settings-unsaved-dialog")).toBeNull();
		expect(onDirtyChange).toHaveBeenLastCalledWith(false);
	});

	it("keeps an edited draft on Escape, supports continuing, and discards only explicitly", async () => {
		const { container, api, onDirtyChange } = await mount();
		await openNewCustom(container);
		await fill(container, "Provider name", "My unchanged work");
		await fill(container, "Base URL", "https://example.test/v1");
		expect(onDirtyChange).toHaveBeenLastCalledWith(true);
		await pressEscape();
		expect(container.querySelector(".settings-unsaved-dialog")?.hasAttribute("open")).toBe(true);
		await click(container, "Keep editing");
		expect(field(container, "Provider name").value).toBe("My unchanged work");
		expect(field(container, "Base URL").value).toBe("https://example.test/v1");
		await click(container, "Back to models");
		await click(container, "Discard changes");
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
		expect(api.updateModelSettings).not.toHaveBeenCalled();
		await openNewCustom(container);
		expect(field(container, "Provider name").value).toBe("");
	});

	it("protects built-in credentials until the draft is explicitly discarded", async () => {
		const { container } = await mount();
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		await fill(container, "API key", "fake-test-key");
		await pressEscape();
		await click(container, "Keep editing");
		expect(field(container, "API key").value).toBe("fake-test-key");
		await pressEscape();
		await click(container, "Discard changes");
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
		expect(container.querySelector(".settings-unsaved-dialog")).toBeNull();
	});

	it("retains all input on save failure and continues to protect the draft", async () => {
		const { container, api } = await mount();
		api.updateModelSettings.mockRejectedValue(new Error("offline"));
		await openNewCustom(container);
		await fill(container, "Provider name", "Failed save");
		await fill(container, "Base URL", "https://example.test/v1");
		await fill(container, "API key", "fake-test-key");
		await quickAddModel(container, "model-1");
		await click(container, "Save provider");
		expect(container.textContent).toContain("offline");
		await pressEscape();
		await click(container, "Keep editing");
		expect(field(container, "Provider name").value).toBe("Failed save");
		expect(field(container, "Base URL").value).toBe("https://example.test/v1");
		expect(field(container, "API key").value).toBe("fake-test-key");
		expect(container.querySelector('[data-model-id="model-1"]')).not.toBeNull();
	});

	it("blocks closing while a save is pending and resets dirty state after success", async () => {
		const { container, api, view, onDirtyChange } = await mount();
		let finish!: (value: ModelSettingsView) => void;
		api.updateModelSettings.mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		await openNewCustom(container);
		await fill(container, "Provider name", "Pending save");
		await fill(container, "Base URL", "https://example.test/v1");
		await fill(container, "API key", "fake-test-key");
		await quickAddModel(container, "model-1");
		await click(container, "Save provider");
		await pressEscape();
		await click(container, "Back to models");
		expect(container.querySelector('[data-model-view="custom"]')).not.toBeNull();
		expect(container.querySelector(".settings-unsaved-dialog")).toBeNull();
		await act(async () =>
			finish({
				...view,
				providers: [
					...view.providers,
					{
						provider: "Pending save",
						name: "Pending save",
						builtin: false,
						baseUrl: "https://example.test/v1",
						api: "openai-responses",
						auth: { configured: true, source: "stored" },
						models: [
							{
								...view.providers[0]!.models[0]!,
								provider: "Pending save",
								modelId: "model-1",
								name: "model-1",
								reasoning: false,
								thinkingLevels: ["off"],
								reasoningMode: "off",
								reasoningSource: "off",
								imageInput: false,
								custom: true,
							},
						],
					},
				],
			}),
		);
		expect(container.querySelector('[data-model-view="custom"]')).not.toBeNull();
		expect(onDirtyChange).toHaveBeenLastCalledWith(false);
		await pressEscape();
		expect(container.querySelector(".settings-unsaved-dialog")).toBeNull();
		expect(container.querySelector('[data-model-view="overview"]')).not.toBeNull();
	});

	it.each(["General", "Close settings"])("reports dirty edits to settings navigation: %s", async (destination) => {
		const { container, onClose } = await mount(true);
		await openNewCustom(container);
		await fill(container, "Provider name", "Navigation draft");
		await click(container, destination);
		expect(container.querySelector(".settings-unsaved-dialog")).not.toBeNull();
		await click(container, "Keep editing");
		expect(field(container, "Provider name").value).toBe("Navigation draft");
		expect(onClose).not.toHaveBeenCalled();
	});

	it("protects the independent approval model dialog draft with the existing discard flow", async () => {
		const { container } = await mount(true);
		await act(async () => container.querySelector<HTMLButtonElement>(".reviewer-model-card")!.click());
		await click(container, "Approval reasoning");
		await act(async () => {
			Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'))
				.find((option) => option.textContent?.trim() === "Low")!
				.click();
		});

		await click(container, "Profile");
		expect(container.querySelector(".settings-unsaved-dialog")).not.toBeNull();
		await click(container, "Keep editing");
		expect(button(container, "Approval reasoning").textContent).toContain("Low");
		expect(container.querySelector(".reviewer-model-dialog")).not.toBeNull();

		await click(container, "Profile");
		await click(container, "Discard changes");
		expect(container.querySelector(".settings-dialog")).not.toBeNull();
		await click(container, "Model");
		await act(async () => container.querySelector<HTMLButtonElement>(".reviewer-model-card")!.click());
		expect(button(container, "Approval reasoning").textContent).toContain("Off");
	});
});

describe("provider configuration views", () => {
	it("supports single-page quick-add, single-level expansion, and one-click reasoning presets", async () => {
		const { container } = await mount();
		await openNewCustom(container);
		await fill(container, "Provider name", "Draft provider");
		await quickAddModel(container, "deepseek-chat");
		await quickAddModel(container, "deepseek-reasoner");
		expect(container.querySelectorAll(".model-custom-model-row")).toHaveLength(2);
		// Duplicate quick-add focuses/expands existing model instead of duplicating
		await quickAddModel(container, "deepseek-reasoner");
		expect(container.querySelectorAll(".model-custom-model-row")).toHaveLength(2);
		expect(container.querySelectorAll('.model-custom-model-row[data-expanded="true"]')).toHaveLength(1);
		// Single-level expansion exposes context window & reasoning directly without nested details
		expect(container.querySelector(".model-custom-model-detail details")).toBeNull();
		expect(field(container, "Context window").value).toBe("128000");

		// One-click reasoning preset populates low / medium / high
		await act(async () =>
			container.querySelector<HTMLInputElement>('input[aria-label="Enable reasoning levels"]')!.click(),
		);
		await click(container, "Standard (low / medium / high)");
		expect(container.querySelectorAll(".model-reasoning-row")).toHaveLength(3);
		expect(container.querySelector<HTMLInputElement>('input[aria-label="API value 1"]')!.value).toBe("low");
		expect(container.querySelector<HTMLInputElement>('input[aria-label="API value 2"]')!.value).toBe("medium");
		expect(container.querySelector<HTMLInputElement>('input[aria-label="API value 3"]')!.value).toBe("high");
	});

	it("exposes inline default model and reasoning selectors directly in the default model card", async () => {
		const { container } = await mount();
		expect(
			container.querySelector('.model-default-summary button[aria-label="New task default model"]'),
		).not.toBeNull();
		expect(
			container.querySelector('.model-default-summary button[aria-label="New task default reasoning"]'),
		).not.toBeNull();
	});

	it.each([true, false])("shows connection test results in a dismissible floating notice: %s", async (ok) => {
		const { container, api } = await mount();
		api.testModelConnection.mockResolvedValue({
			ok,
			latencyMs: 42,
			message: ok ? "OK" : "Model requires low, high or max",
		});
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		await click(container, "Test connection");
		const notice = container.querySelector(".system-notice-stack.is-global .system-notice")!;
		expect(notice.getAttribute("data-tone")).toBe(ok ? "success" : "error");
		expect(notice.textContent).toContain("42 ms");
		expect(container.querySelector(".settings-action-message")).toBeNull();
		if (!ok) expect(notice.textContent).toContain("Model requires low, high or max");
		await click(container, "Dismiss notification");
		expect(container.querySelector(".system-notice")).toBeNull();
	});
});
