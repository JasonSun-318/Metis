// @vitest-environment jsdom

import type { ModelSettingsView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelSettingsPanel } from "../src/renderer/components/ModelSettingsPanel.tsx";
import { setLocale } from "../src/renderer/i18n.ts";

type PanelApi = Parameters<typeof ModelSettingsPanel>[0]["api"];

const roots: Root[] = [];

function view(loadError: string | null = null): ModelSettingsView {
	return {
		defaultModel: { provider: "openai", modelId: "gpt-5" },
		defaultThinkingSelection: "high",
		autoSessionTitle: true,
		permissionReviewer: { config: null, status: "unconfigured" },
		loadError,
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

function setValue(element: HTMLInputElement, value: string): void {
	Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
	element.dispatchEvent(new Event("input", { bubbles: true }));
}

async function mount(api: PanelApi) {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	roots.push(root);
	await act(async () => root.render(<ModelSettingsPanel api={api} serverReady />));
	return { container };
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

describe("model settings initial load", () => {
	it("preserves edits started from cached settings while a background refresh is pending", async () => {
		let resolveRefresh!: (settings: ModelSettingsView) => void;
		const api = {
			getModelSettings: vi.fn(
				() =>
					new Promise<ModelSettingsView>((resolve) => {
						resolveRefresh = resolve;
					}),
			),
			updateModelSettings: vi.fn(),
			testModelConnection: vi.fn(),
			discoverModels: vi.fn(),
		} as unknown as PanelApi;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		roots.push(root);
		const onDirtyChange = vi.fn();
		await act(async () =>
			root.render(
				<ModelSettingsPanel api={api} initialSettings={view()} onDirtyChange={onDirtyChange} serverReady />,
			),
		);
		await act(async () => container.querySelector<HTMLButtonElement>(".model-provider-card")!.click());
		const apiKeyInput = container.querySelector<HTMLInputElement>('input[type="password"]')!;
		await act(async () => setValue(apiKeyInput, "in-progress-key"));
		expect(onDirtyChange).toHaveBeenLastCalledWith(true);
		await act(async () => resolveRefresh(view()));
		expect(apiKeyInput.value).toBe("in-progress-key");
		expect(onDirtyChange).toHaveBeenLastCalledWith(true);
	});

	it("shows a local error and Retry without editor actions when the transport rejects", async () => {
		const getModelSettings = vi.fn().mockRejectedValue(new Error("transport unavailable"));
		const { container } = await mount({
			getModelSettings,
			updateModelSettings: vi.fn(),
			testModelConnection: vi.fn(),
			discoverModels: vi.fn(),
		} as unknown as PanelApi);

		const alert = container.querySelector('[role="alert"]');
		expect(alert?.textContent).toContain("transport unavailable");
		expect(alert?.textContent).toContain("Retry");
		expect(container.textContent).not.toContain("Choose default model");
		expect(container.textContent).not.toContain("Add provider");
		expect(container.textContent).not.toContain("Configure");
		expect(container.querySelector('[data-model-view="catalog"]')).toBeNull();
		expect(container.querySelector(".model-specialized-section")).toBeNull();
	});

	it("reloads the same view on Retry and then shows built-in providers and controls", async () => {
		const getModelSettings = vi
			.fn()
			.mockRejectedValueOnce(new Error("transport unavailable"))
			.mockResolvedValue(view());
		const { container } = await mount({
			getModelSettings,
			updateModelSettings: vi.fn(),
			testModelConnection: vi.fn(),
			discoverModels: vi.fn(),
		} as unknown as PanelApi);

		expect(container.querySelector('[role="alert"]')?.textContent).toContain("transport unavailable");
		await act(async () => button(container, "Retry").click());

		expect(getModelSettings).toHaveBeenCalledTimes(2);
		expect(container.querySelector('[role="alert"]')).toBeNull();
		expect(container.textContent).toContain("OpenAI");
		expect(container.textContent).toContain("GPT-5");
		expect(container.textContent).toContain("Add provider");
		expect(container.querySelector('button[aria-label="New task default model"]')).not.toBeNull();
	});

	it("keeps catalog and repair controls for a valid view carrying loadError", async () => {
		const loadError = "Provider catalog could not be refreshed.";
		const { container } = await mount({
			getModelSettings: vi.fn().mockResolvedValue(view(loadError)),
			updateModelSettings: vi.fn(),
			testModelConnection: vi.fn(),
			discoverModels: vi.fn(),
		} as unknown as PanelApi);

		const alert = container.querySelector('[role="alert"]');
		expect(alert?.textContent).toContain(loadError);
		expect(container.textContent).toContain("OpenAI");
		expect(container.textContent).toContain("Add provider");
		expect(button(container, "Configure approval model")).toBeTruthy();
		await act(async () => button(container, "Add provider").click());
		expect(container.querySelector('[data-model-view="catalog"]')).not.toBeNull();
		expect(button(container, "Add custom provider")).toBeTruthy();
	});

	it("renders the saved approval model independently from the chat default", async () => {
		const settings = {
			...view(),
			permissionReviewer: {
				config: {
					provider: "openai",
					modelId: "gpt-5",
					thinkingLevel: "low",
					timeoutMs: 8000,
					maxOutputTokens: 2048,
				},
				status: "configured",
			},
		};
		const { container } = await mount({
			getModelSettings: vi.fn().mockResolvedValue(settings),
			updateModelSettings: vi.fn(),
			testModelConnection: vi.fn(),
			discoverModels: vi.fn(),
		} as unknown as PanelApi);

		expect(container.querySelector(".reviewer-model-card")?.textContent).toContain("Configured");
		expect(container.querySelector(".reviewer-model-card")?.textContent).toContain("GPT-5");
		expect(container.querySelector(".reviewer-model-card")?.textContent).toContain("Low");
		expect(container.textContent).toContain("New task defaults");
		expect(container.textContent).toContain("High");
		expect(container.querySelector(".reviewer-model-card input[role='switch']")).toBeNull();
		expect(container.textContent).not.toMatch(/enable auto/i);
	});

	it("updates default model and reasoning inline via New task defaults selectors", async () => {
		const settings = {
			...view(),
			providers: [
				{
					...view().providers[0]!,
					models: [
						...view().providers[0]!.models,
						{
							provider: "openai",
							modelId: "gpt-5-mini",
							name: "GPT-5 Mini",
							custom: false,
							reasoning: true,
							reasoningSource: "auto" as const,
							thinkingLevels: ["low" as const, "medium" as const],
						},
					],
				},
			],
		};
		const updateModelSettings = vi.fn().mockResolvedValue({
			...settings,
			defaultModel: { provider: "openai", modelId: "gpt-5-mini" },
			defaultThinkingSelection: "medium" as const,
		});
		const { container } = await mount({
			getModelSettings: vi.fn().mockResolvedValue(settings),
			updateModelSettings,
			testModelConnection: vi.fn(),
			discoverModels: vi.fn(),
		} as unknown as PanelApi);

		await act(async () => button(container, "New task default model").click());
		await act(async () =>
			[
				...document.body.querySelectorAll<HTMLButtonElement>(
					'[role="listbox"][data-menu-state="open"] [role="option"]',
				),
			]
				.find((option) => option.textContent?.includes("GPT-5 Mini"))!
				.click(),
		);
		expect(updateModelSettings).toHaveBeenCalledWith(
			expect.objectContaining({
				mutation: {
					type: "set_defaults",
					model: { provider: "openai", modelId: "gpt-5-mini" },
					thinkingSelection: "medium",
				},
			}),
		);

		await act(async () => button(container, "New task default reasoning").click());
		await act(async () =>
			[
				...document.body.querySelectorAll<HTMLButtonElement>(
					'[role="listbox"][data-menu-state="open"] [role="option"]',
				),
			]
				.find((option) => option.textContent?.trim() === "Low")!
				.click(),
		);
		expect(updateModelSettings).toHaveBeenLastCalledWith(
			expect.objectContaining({
				mutation: {
					type: "set_defaults",
					model: { provider: "openai", modelId: "gpt-5-mini" },
					thinkingSelection: "low",
				},
			}),
		);
	});
});
