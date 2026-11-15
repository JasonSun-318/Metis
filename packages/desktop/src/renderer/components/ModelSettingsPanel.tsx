import type { ModelSettingsProviderView, ModelSettingsView, ThinkingSelectionView } from "@metis/app-protocol";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { CaretLeft, CaretRight, MagnifyingGlass, Plus, X, XCircle } from "../icons.tsx";
import { cachedSettingsView, rememberSettingsView } from "../settings-async.ts";
import { iconSize } from "../ui/icon-size.ts";
import { BuiltinProviderEditor } from "./BuiltinProviderEditor.tsx";
import { CustomProviderEditor } from "./CustomProviderEditor.tsx";
import { trapDialogTab } from "./dialog-focus.ts";
import { ImageGenerationSettingsPanel } from "./ImageGenerationSettingsPanel.tsx";
import type { DiscoveredModel } from "./ModelDiscovery.tsx";
import { reasoningError, reasoningMutation } from "./ModelReasoningEditor.tsx";
import { ModelSettingsCard } from "./ModelSettingsCard.tsx";
import {
	type CustomModelDraft,
	type CustomProviderDraft,
	clampTokenCount,
	customProviderDraft,
	DEFAULT_CONTEXT_WINDOW,
	DEFAULT_MAX_OUTPUT_TOKENS,
	draftThinkingLevels,
	type EditorBaseline,
	newCustomModelDraft,
	PROVIDER_CATALOG_PAGE_SIZE,
	PROVIDER_SECTIONS,
	type ProviderDraft,
	type ProviderSection,
	providerDraft,
	THINKING_LEVELS,
	thinkingLevelLabel,
} from "./model-provider-draft.ts";
import { ReviewerModelSettingsPanel } from "./ReviewerModelSettingsPanel.tsx";
import { FloatingSystemNotice, type SystemNoticeProps } from "./SystemNotice.tsx";

const MODEL_SETTINGS_CACHE_KEY = "model";

export function ModelSettingsPanel({
	api,
	focusReviewerSection = false,
	focusImageGeneration = false,
	initialSettings,
	onSettingsChange,
	onDirtyChange,
	serverReady,
}: {
	readonly api: Pick<
		MetisDesktopApi,
		"getModelSettings" | "updateModelSettings" | "testModelConnection" | "discoverModels"
	>;
	readonly focusReviewerSection?: boolean;
	readonly focusImageGeneration?: boolean;
	readonly initialSettings?: ModelSettingsView;
	readonly onSettingsChange?: (settings: ModelSettingsView) => void;
	readonly onDirtyChange?: (dirty: boolean) => void;
	readonly serverReady: boolean;
}) {
	const { t } = useTranslation();
	const fieldId = useId();
	const [catalogOpen, setCatalogOpen] = useState(false);
	const [providerSection, setProviderSection] = useState<ProviderSection>("connection");
	const [connectionTestModelId, setConnectionTestModelId] = useState("");
	const [expandedModelKey, setExpandedModelKey] = useState<string | null>(null);
	const [connectionNotice, setConnectionNotice] = useState<SystemNoticeProps | null>(null);
	const [catalogQuery, setCatalogQuery] = useState("");
	const [catalogPage, setCatalogPage] = useState(1);
	const [providerQuery, setProviderQuery] = useState("");
	const [settings, setSettings] = useState<ModelSettingsView | null>(
		initialSettings ?? cachedSettingsView<ModelSettingsView>(api, MODEL_SETTINGS_CACHE_KEY) ?? null,
	);
	const [draft, setDraft] = useState<ProviderDraft | null>(null);
	const [customDraft, setCustomDraft] = useState<CustomProviderDraft | null>(null);
	const [imageGenerationOpen, setImageGenerationOpen] = useState(false);
	const [imageGenerationDirty, setImageGenerationDirty] = useState(false);
	const [imageGenerationBusy, setImageGenerationBusy] = useState(false);
	const imageGenerationFocusHandled = useRef(false);
	const imageGenerationSectionRef = useRef<HTMLDivElement>(null);
	const [reviewerDirty, setReviewerDirty] = useState(false);
	const [reviewerReset, setReviewerReset] = useState(0);
	const [defaultThinking, setDefaultThinking] = useState<ThinkingSelectionView>(
		initialSettings?.defaultThinkingSelection ?? "medium",
	);
	const [operation, setOperation] = useState<"save" | "test" | "defaults" | "remove" | null>(null);
	const busy = operation !== null;
	const [confirmRemoval, setConfirmRemoval] = useState<"credentials" | "provider" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [loadRequest, setLoadRequest] = useState(0);
	const providerDialogRef = useRef<HTMLDialogElement>(null);
	const catalogDialogRef = useRef<HTMLDialogElement>(null);
	const customDialogRef = useRef<HTMLDialogElement>(null);
	const discardDialogRef = useRef<HTMLDialogElement>(null);
	const reviewerSectionRef = useRef<HTMLDivElement>(null);
	const pendingEditorAction = useRef<(() => void) | null>(null);
	const [confirmDiscard, setConfirmDiscard] = useState(false);
	const [editorBaseline, setEditorBaseline] = useState<EditorBaseline>({
		provider: null,
		custom: null,
		thinking: "medium",
	});
	const editorDirty = draft
		? JSON.stringify(draft) !== JSON.stringify(editorBaseline.provider) || defaultThinking !== editorBaseline.thinking
		: customDraft
			? JSON.stringify(customDraft) !== JSON.stringify(editorBaseline.custom) ||
				defaultThinking !== editorBaseline.thinking
			: false;
	const editorState = useRef({ dirty: false, busy: false, confirming: false });
	const settingsDirty = editorDirty || reviewerDirty || imageGenerationDirty;
	editorState.current = { dirty: settingsDirty, busy: busy || imageGenerationBusy, confirming: confirmDiscard };
	useEffect(() => onDirtyChange?.(settingsDirty), [settingsDirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
	useEffect(() => {
		if (!confirmDiscard) return;
		const dialog = discardDialogRef.current!;
		const previous = document.activeElement as HTMLElement | null;
		if (typeof dialog.showModal === "function") dialog.showModal();
		else dialog.setAttribute("open", "");
		dialog.querySelector<HTMLButtonElement>("button")?.focus();
		return () => {
			if (dialog.open && typeof dialog.close === "function") dialog.close();
			else dialog.removeAttribute("open");
			if (previous?.isConnected) previous.focus();
		};
	}, [confirmDiscard]);

	const applySettings = useCallback(
		(next: ModelSettingsView) => {
			rememberSettingsView(api, MODEL_SETTINGS_CACHE_KEY, next);
			setSettings(next);
			setDefaultThinking(next.defaultThinkingSelection);
			onSettingsChange?.(next);
		},
		[api, onSettingsChange],
	);

	// 权限页跳转时定位审批模型区域，避免落在长供应商列表顶部找不到。
	useEffect(() => {
		if (!focusReviewerSection || !settings) return;
		reviewerSectionRef.current?.scrollIntoView?.({ block: "start" });
	}, [focusReviewerSection, settings]);

	useEffect(() => {
		if (!focusImageGeneration) {
			imageGenerationFocusHandled.current = false;
			return;
		}
		if (!settings || imageGenerationFocusHandled.current) return;
		imageGenerationFocusHandled.current = true;
		imageGenerationSectionRef.current?.scrollIntoView?.({ block: "start" });
		setImageGenerationOpen(true);
	}, [focusImageGeneration, settings]);

	// biome-ignore lint/correctness/useExhaustiveDependencies(loadRequest): Retry explicitly reloads model settings.
	useEffect(() => {
		if (!serverReady) return;
		let current = true;
		setError(null);
		void api.getModelSettings().then(
			(result) => {
				// Cached settings allow editing before this background refresh finishes.
				if (current && !editorState.current.dirty && !editorState.current.busy) applySettings(result);
			},
			(cause) => {
				if (current) setError(cause instanceof Error ? cause.message : t("Model settings could not be loaded."));
			},
		);
		return () => {
			current = false;
		};
	}, [api, applySettings, loadRequest, serverReady, t]);

	const selectedProvider = draft
		? settings?.providers.find((provider) => provider.provider === draft.provider)
		: undefined;
	const selectedCustomModel = customDraft?.models.find((model) => model.modelId === customDraft.testModelId);
	const selectedDefaultModel = draft
		? (selectedProvider?.models.find((model) => model.modelId === draft.testModelId) ?? selectedProvider?.models[0])
		: undefined;
	const defaultModelLevels: readonly ThinkingSelectionView[] = selectedDefaultModel?.thinkingLevels ?? THINKING_LEVELS;
	const providerDefaultThinking: ThinkingSelectionView = defaultModelLevels.includes(defaultThinking)
		? defaultThinking
		: (defaultModelLevels.at(-1) ?? "off");
	const customModelLevels = draftThinkingLevels(selectedCustomModel);
	const customDefaultThinking: ThinkingSelectionView = customModelLevels.includes(defaultThinking)
		? defaultThinking
		: (customModelLevels.at(-1) ?? "off");
	const providers = useMemo(
		() =>
			[...(settings?.providers ?? [])].sort(
				(left, right) =>
					Number(right.auth.configured) - Number(left.auth.configured) || left.name.localeCompare(right.name),
			),
		[settings],
	);
	const discardEditor = useCallback(() => {
		setDraft(null);
		setCustomDraft(null);
		setConfirmDiscard(false);
		setError(null);
		setNotice(null);
		setConfirmRemoval(null);
		// Remount the independent model forms so their unsaved drafts are discarded too.
		setImageGenerationOpen(false);
		setReviewerReset((value) => value + 1);
	}, []);

	const requestEditorAction = useCallback((action: () => void) => {
		if (editorState.current.busy || editorState.current.confirming) return;
		if (editorState.current.dirty) {
			pendingEditorAction.current = action;
			setConfirmDiscard(true);
		} else action();
	}, []);
	const requestCloseEditor = useCallback(
		() => requestEditorAction(discardEditor),
		[discardEditor, requestEditorAction],
	);

	const beginCustomEditor = useCallback(
		(provider?: ModelSettingsProviderView) => {
			setError(null);
			setNotice(null);
			setDraft(null);
			setConfirmRemoval(null);
			const next = customProviderDraft(provider, settings?.defaultModel ?? null);
			setProviderSection("connection");
			setConnectionTestModelId(next.testModelId);
			setExpandedModelKey(provider ? null : (next.models[0]?.key ?? null));
			setConnectionNotice(null);
			const thinking = settings?.defaultThinkingSelection ?? "off";
			setDefaultThinking(thinking);
			setEditorBaseline({ provider: null, custom: next, thinking });
			setCustomDraft(next);
		},
		[settings?.defaultModel, settings?.defaultThinkingSelection],
	);
	const openCustomEditor = (provider?: ModelSettingsProviderView, fromCatalog = false) =>
		requestEditorAction(() => {
			if (fromCatalog) setCatalogOpen(false);
			beginCustomEditor(provider);
		});

	const customProvider = customDraft?.provider;
	useEffect(() => {
		if (customProvider === undefined) return;
		const dialog = customDialogRef.current;
		if (!dialog) return;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		try {
			if (typeof dialog.showModal === "function") dialog.showModal();
			else dialog.setAttribute("open", "");
		} catch {
			dialog.setAttribute("open", "");
		}
		dialog
			.querySelector<HTMLElement>(
				'[role="tabpanel"]:not([hidden]) input:not(:disabled), [role="tabpanel"]:not([hidden]) button:not(:disabled)',
			)
			?.focus();
		const onKeyDown = (event: KeyboardEvent) => {
			if (editorState.current.confirming) return;
			trapDialogTab(event, dialog);
			if (event.key !== "Escape" || event.defaultPrevented) return;
			event.preventDefault();
			requestCloseEditor();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			if (dialog.open && typeof dialog.close === "function") dialog.close();
			else dialog.removeAttribute("open");
			if (previous?.isConnected) previous.focus();
		};
	}, [requestCloseEditor, customProvider]);

	const provider = draft?.provider;
	useEffect(() => {
		if (provider === undefined) return;
		const dialog = providerDialogRef.current;
		if (!dialog) return;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		try {
			if (typeof dialog.showModal === "function") dialog.showModal();
			else dialog.setAttribute("open", "");
		} catch {
			dialog.setAttribute("open", "");
		}
		dialog
			.querySelector<HTMLElement>(
				'[role="tabpanel"]:not([hidden]) input:not(:disabled), [role="tabpanel"]:not([hidden]) button:not(:disabled)',
			)
			?.focus();
		const onKeyDown = (event: KeyboardEvent) => {
			if (editorState.current.confirming) return;
			trapDialogTab(event, dialog);
			if (event.key !== "Escape" || event.defaultPrevented) return;
			event.preventDefault();
			requestCloseEditor();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			if (dialog.open && typeof dialog.close === "function") dialog.close();
			else dialog.removeAttribute("open");
			if (previous?.isConnected) previous.focus();
		};
	}, [requestCloseEditor, provider]);

	useEffect(() => {
		if (!catalogOpen) return;
		const dialog = catalogDialogRef.current;
		if (!dialog) return;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		try {
			if (typeof dialog.showModal === "function") dialog.showModal();
			else dialog.setAttribute("open", "");
		} catch {
			dialog.setAttribute("open", "");
		}
		dialog.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus();
		const onKeyDown = (event: KeyboardEvent) => {
			trapDialogTab(event, dialog);
			if (event.key !== "Escape" || event.defaultPrevented) return;
			event.preventDefault();
			setCatalogOpen(false);
		};
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			if (dialog.open && typeof dialog.close === "function") dialog.close();
			else dialog.removeAttribute("open");
			if (previous?.isConnected) previous.focus();
		};
	}, [catalogOpen]);

	const runUpdate = async (
		mutation: Parameters<MetisDesktopApi["updateModelSettings"]>[0]["mutation"],
		success: string,
		action: "save" | "defaults" | "remove" = "save",
	) => {
		setOperation(action);
		setError(null);
		setNotice(null);
		try {
			const next = await api.updateModelSettings({ requestId: crypto.randomUUID(), mutation });
			applySettings(next);
			setNotice(success);
			return next;
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Model settings could not be saved."));
			return null;
		} finally {
			setOperation(null);
		}
	};

	const saveDefaults = async () => {
		if (!draft?.testModelId) return;
		const next = await runUpdate(
			{
				type: "set_defaults",
				model: { provider: draft.provider, modelId: draft.testModelId },
				thinkingSelection: providerDefaultThinking,
			},
			t("Defaults saved"),
			"defaults",
		);
		if (next) {
			setEditorBaseline((current) => ({
				...current,
				provider: current.provider ? { ...current.provider, testModelId: draft.testModelId } : null,
				thinking: next.defaultThinkingSelection,
			}));
		}
	};

	const saveProvider = async (credentialAction: "set" | "remove" = "set") => {
		if (!draft) return;
		if (credentialAction === "set" && !draft.apiKey.trim()) {
			setError(t("Enter an API key to save."));
			return;
		}
		const next = await runUpdate(
			{
				type: "save_provider",
				provider: draft.provider,
				name: draft.name,
				baseUrl: null,
				api: null,
				models: [],
				credential:
					credentialAction === "remove" ? { action: "remove" } : { action: "set", value: draft.apiKey.trim() },
			},
			credentialAction === "remove" ? t("Credentials cleared") : t("Provider saved"),
			credentialAction === "remove" ? "remove" : "save",
		);
		if (!next) return;
		const saved = next.providers.find((item) => item.provider === draft.provider);
		const nextDraft = saved ? providerDraft(saved, next.defaultModel) : null;
		setEditorBaseline({ provider: nextDraft, custom: null, thinking: next.defaultThinkingSelection });
		setDraft(nextDraft);
	};

	const testConnection = async () => {
		const testModelId = connectionTestModelId;
		if (!selectedProvider || !testModelId || draft?.apiKey.trim()) return;
		const model =
			selectedProvider.models.find((candidate) => candidate.modelId === testModelId) ?? selectedProvider.models[0];
		if (!model) return;
		setOperation("test");
		setError(null);
		setNotice(null);
		setConnectionNotice({ title: t("Testing…"), tone: "info" });
		try {
			const result = await api.testModelConnection({
				requestId: crypto.randomUUID(),
				kind: "chat",
				provider: selectedProvider.provider,
				modelId: model.modelId,
			});
			setConnectionNotice({
				title: t(result.ok ? "Connection succeeded" : "Connection failed"),
				message: `${result.latencyMs} ms${result.ok ? "" : ` · ${result.message}`}`,
				tone: result.ok ? "success" : "error",
			});
		} catch (cause) {
			setConnectionNotice({
				title: t("Connection test failed."),
				message: cause instanceof Error ? cause.message : undefined,
				tone: "error",
			});
		} finally {
			setOperation(null);
		}
	};

	const testCustomConnection = async () => {
		if (!customDraft || !connectionTestModelId || customDirty) return;
		setOperation("test");
		setError(null);
		setNotice(null);
		setConnectionNotice({ title: t("Testing…"), tone: "info" });
		try {
			const result = await api.testModelConnection({
				requestId: crypto.randomUUID(),
				kind: "chat",
				provider: customDraft.provider,
				modelId: connectionTestModelId,
			});
			setConnectionNotice({
				title: t(result.ok ? "Connection succeeded" : "Connection failed"),
				message: `${result.latencyMs} ms${result.ok ? "" : ` · ${result.message}`}`,
				tone: result.ok ? "success" : "error",
			});
		} catch (cause) {
			setConnectionNotice({
				title: t("Connection test failed."),
				message: cause instanceof Error ? cause.message : undefined,
				tone: "error",
			});
		} finally {
			setOperation(null);
		}
	};

	const saveCustomProvider = async () => {
		if (!customDraft) return;
		const name = customDraft.name.trim();
		const baseUrl = customDraft.baseUrl.trim();
		// 编辑已有供应商时保留原 provider id，只更新显示名；新建时由名称派生 id。
		const provider = customDraft.provider.trim() || name;
		if (!name) {
			setProviderSection("connection");
			setError(t("Enter a provider name"));
			return;
		}
		const conflict = settings?.providers.some(
			(candidate) => candidate.provider === provider && candidate.provider !== customDraft.provider,
		);
		if (conflict) {
			setProviderSection("connection");
			setError(t("A provider with this name already exists"));
			return;
		}
		if (!/^https?:\/\//iu.test(baseUrl)) {
			setProviderSection("connection");
			setError(t("Enter a valid https:// or http:// URL"));
			return;
		}
		// 编辑已有供应商时，key 留空表示保留已保存的凭据；新建则必须有 key。
		const existingProvider = settings?.providers.find((candidate) => candidate.provider === provider);
		const apiKey = customDraft.apiKey.trim();
		const credential = apiKey
			? { action: "set" as const, value: apiKey }
			: existingProvider?.auth.configured
				? { action: "keep" as const }
				: undefined;
		if (!credential) {
			setProviderSection("connection");
			setError(t("Enter an API key to save."));
			return;
		}
		for (const model of customDraft.models) {
			const message = reasoningError(model);
			if (message) {
				setProviderSection("models");
				setExpandedModelKey(model.key);
				setError(t(message));
				return;
			}
		}
		const models = customDraft.models
			.map((model) => ({ ...model, modelId: model.modelId.trim(), name: model.name.trim() || model.modelId.trim() }))
			.filter((model) => model.modelId !== "");
		if (models.length === 0) {
			setProviderSection("models");
			setExpandedModelKey(customDraft.models[0]?.key ?? null);
			setError(t("Add at least one model"));
			return;
		}
		const modelIds = new Set<string>();
		if (
			models.some((model) => {
				if (modelIds.has(model.modelId)) return true;
				modelIds.add(model.modelId);
				return false;
			})
		) {
			setProviderSection("models");
			setError(t("Model IDs must be unique"));
			return;
		}
		const next = await runUpdate(
			{
				type: "save_provider",
				provider,
				name,
				baseUrl,
				api: customDraft.api,
				models: models.map((model) => ({
					modelId: model.modelId,
					name: model.name,
					contextWindow: clampTokenCount(model.contextWindow, DEFAULT_CONTEXT_WINDOW),
					maxOutputTokens: clampTokenCount(model.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS),
					...reasoningMutation(model),
					imageInput: model.imageInput,
				})),
				credential,
			},
			t("Provider saved"),
		);
		if (!next) return;
		const saved = next.providers.find((candidate) => candidate.provider === provider)!;
		const nextDraft = {
			...customProviderDraft(saved, next.defaultModel),
			testModelId: customDraft.testModelId || saved.models[0]?.modelId || "",
		};
		setCustomDraft(nextDraft);
		setConnectionTestModelId(
			saved.models.some((model) => model.modelId === connectionTestModelId)
				? connectionTestModelId
				: (saved.models[0]?.modelId ?? ""),
		);
		setExpandedModelKey(null);
		setEditorBaseline({ provider: null, custom: nextDraft, thinking: next.defaultThinkingSelection });
	};

	const removeCustomProvider = async () => {
		if (!customDraft) return;
		const provider = customDraft.provider;
		const next = await runUpdate({ type: "remove_provider", provider }, t("Provider removed"), "remove");
		if (!next) return;
		setCustomDraft(null);
	};

	const saveCustomDefaults = async () => {
		if (!customDraft?.testModelId) return;
		const next = await runUpdate(
			{
				type: "set_defaults",
				model: { provider: customDraft.provider, modelId: customDraft.testModelId },
				thinkingSelection: customDefaultThinking,
			},
			t("Defaults saved"),
			"defaults",
		);
		if (next) {
			setEditorBaseline((current) => ({
				...current,
				custom: current.custom ? { ...current.custom, testModelId: customDraft.testModelId } : null,
				thinking: next.defaultThinkingSelection,
			}));
		}
	};

	const updateCustomModel = (index: number, model: CustomModelDraft) => {
		if (!customDraft) return;
		const models = customDraft.models.map((candidate, candidateIndex) =>
			candidateIndex === index ? model : candidate,
		);
		const testModelId = models.some((candidate) => candidate.modelId === customDraft.testModelId)
			? customDraft.testModelId
			: (models[0]?.modelId ?? "");
		setCustomDraft({ ...customDraft, models, testModelId });
	};

	const removeCustomModel = (index: number) => {
		if (!customDraft) return;
		const models = customDraft.models.filter((_, candidateIndex) => candidateIndex !== index);
		const testModelId = models.some((candidate) => candidate.modelId === customDraft.testModelId)
			? customDraft.testModelId
			: (models[0]?.modelId ?? "");
		setCustomDraft({ ...customDraft, models, testModelId });
	};

	const openProvider = (
		provider: ModelSettingsProviderView,
		fromCatalog = false,
		section: ProviderSection = "connection",
	) =>
		requestEditorAction(() => {
			if (fromCatalog) setCatalogOpen(false);
			discardEditor();
			setConfirmRemoval(null);
			setError(null);
			setNotice(null);
			if (provider.builtin) {
				setCustomDraft(null);
				const next = providerDraft(provider, settings?.defaultModel ?? null);
				const thinking = settings?.defaultThinkingSelection ?? "off";
				setDefaultThinking(thinking);
				setEditorBaseline({ provider: next, custom: null, thinking });
				setDraft(next);
				setConnectionTestModelId(next.testModelId);
			} else {
				beginCustomEditor(provider);
			}
			setProviderSection(section);
			setConnectionNotice(null);
		});

	const renderProvider = (provider: ModelSettingsProviderView, fromCatalog = false) => (
		<ModelSettingsCard
			key={provider.provider}
			onClick={() => openProvider(provider, fromCatalog)}
			status={provider.auth.configured ? "configured" : "unconfigured"}
			title={provider.name}
			description={`${t("{{count}} models", { count: provider.models.length })} · ${provider.builtin ? t("Built-in") : t("Custom")}${settings?.defaultModel?.provider === provider.provider ? ` · ${t("Current default")}` : ""}`}
		/>
	);
	const matchesProvider = (provider: ModelSettingsProviderView) =>
		`${provider.name} ${provider.provider}`.toLocaleLowerCase().includes(providerQuery.trim().toLocaleLowerCase());
	const currentDefaultProvider = settings?.providers.find((item) => item.provider === settings.defaultModel?.provider);
	const currentDefaultModel = currentDefaultProvider?.models.find(
		(item) => item.modelId === settings?.defaultModel?.modelId,
	);
	const defaultEditorProvider = currentDefaultProvider ?? providers.find((item) => item.auth.configured);
	const savedCustom = settings?.providers.find((item) => item.provider === customDraft?.provider);
	const customDirty = Boolean(
		customDraft &&
			(!savedCustom ||
				customDraft.apiKey.trim() ||
				customDraft.name !== savedCustom.name ||
				customDraft.baseUrl !== savedCustom.baseUrl ||
				customDraft.api !== savedCustom.api ||
				JSON.stringify(
					customDraft.models.map((model) => ({
						modelId: model.modelId,
						name: model.name,
						contextWindow: model.contextWindow,
						maxOutputTokens: model.maxOutputTokens,
						imageInput: model.imageInput,
						...reasoningMutation(model),
					})),
				) !==
					JSON.stringify(
						savedCustom.models.map((model) => ({
							modelId: model.modelId,
							name: model.name,
							contextWindow: model.contextWindow,
							maxOutputTokens: model.maxOutputTokens,
							imageInput: model.imageInput,
							reasoningMode: model.reasoningMode ?? "auto",
							...(model.reasoningMode === "manual"
								? {
										thinkingLevelMap: Object.fromEntries(
											THINKING_LEVELS.flatMap((level) =>
												typeof model.thinkingLevelMap?.[level] === "string"
													? [[level, model.thinkingLevelMap[level]]]
													: [],
											),
										),
									}
								: {}),
						})),
					)),
	);
	const addDiscovered = (found: readonly DiscoveredModel[]) =>
		setCustomDraft((current) => {
			if (!current) return current;
			const ids = new Set(current.models.map((model) => model.modelId.trim()));
			const added = found.filter((model) => !ids.has(model.modelId));
			const models = current.models.filter(
				(model) =>
					model.modelId ||
					model.name ||
					model.imageInput ||
					model.reasoningMode !== "off" ||
					model.reasoningRows.length > 0 ||
					model.contextWindow !== DEFAULT_CONTEXT_WINDOW ||
					model.maxOutputTokens !== DEFAULT_MAX_OUTPUT_TOKENS,
			);
			return { ...current, models: [...models, ...added.map(newCustomModelDraft)] };
		});
	const configuredProviders = providers.filter((provider) => provider.auth.configured && matchesProvider(provider));
	const catalogProviders = providers.filter(
		(provider) =>
			!provider.auth.configured &&
			`${provider.name} ${provider.provider}`.toLocaleLowerCase().includes(catalogQuery.trim().toLocaleLowerCase()),
	);
	const catalogPages = Math.max(1, Math.ceil(catalogProviders.length / PROVIDER_CATALOG_PAGE_SIZE));
	const catalogCurrentPage = Math.min(catalogPage, catalogPages);
	const catalogPageProviders = catalogProviders.slice(
		(catalogCurrentPage - 1) * PROVIDER_CATALOG_PAGE_SIZE,
		catalogCurrentPage * PROVIDER_CATALOG_PAGE_SIZE,
	);
	const openCatalog = () => {
		setCatalogQuery("");
		setCatalogPage(1);
		setCatalogOpen(true);
	};

	if (!settings) {
		if (!error)
			return (
				<section aria-busy="true" className="settings-page model-settings-page">
					<output aria-label={t("Loading model settings")} className="model-settings-loading">
						<span aria-hidden="true" />
						<span aria-hidden="true" />
						<span aria-hidden="true" />
					</output>
				</section>
			);
		return (
			<section className="settings-page model-settings-page">
				<div className="settings-section">
					<div className="settings-inline-error" role="alert">
						<p>{error}</p>
						<button
							className="settings-secondary-button"
							disabled={!serverReady}
							onClick={() => {
								setError(null);
								setLoadRequest((value) => value + 1);
							}}
							type="button"
						>
							{t("Retry")}
						</button>
					</div>
				</div>
			</section>
		);
	}
	const thinkingOptions = THINKING_LEVELS.map((level) => ({
		value: level,
		label: t(thinkingLevelLabel(level)),
	}));
	const providerNavigation = (
		<div className="model-provider-tabs" role="tablist" aria-label={t("Provider settings")}>
			{PROVIDER_SECTIONS.map((section, index) => (
				<button
					key={section.value}
					type="button"
					role="tab"
					id={`${fieldId}-${section.value}-tab`}
					aria-controls={`${fieldId}-${section.value}-panel`}
					aria-selected={providerSection === section.value}
					tabIndex={providerSection === section.value ? 0 : -1}
					onClick={() => {
						setProviderSection(section.value);
						setNotice(null);
					}}
					onKeyDown={(event) => {
						const next =
							event.key === "ArrowRight"
								? (index + 1) % 3
								: event.key === "ArrowLeft"
									? (index + 2) % 3
									: event.key === "Home"
										? 0
										: event.key === "End"
											? 2
											: null;
						if (next === null) return;
						event.preventDefault();
						setProviderSection(PROVIDER_SECTIONS[next]!.value);
						setNotice(null);
						event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
					}}
				>
					{t(section.label)}
				</button>
			))}
		</div>
	);
	const testNotice = connectionNotice ? (
		<FloatingSystemNotice {...connectionNotice} onDismiss={() => setConnectionNotice(null)} />
	) : null;
	const customThinkingOptions = thinkingOptions.filter(({ value }) => customModelLevels.includes(value));
	const defaultThinkingOptions = thinkingOptions.filter(({ value }) => defaultModelLevels.includes(value));
	return (
		<section className="settings-page model-settings-page">
			<section className="model-default-summary" aria-label={t("New task defaults")}>
				<div>
					<h3>{t("New task defaults")}</h3>
					<strong>{currentDefaultModel?.name ?? settings?.defaultModel?.modelId ?? t("No default model")}</strong>
					<p>
						{settings?.defaultModel ? (
							<>
								{currentDefaultProvider?.name ?? settings.defaultModel.provider} · {t("Default reasoning")}:{" "}
								{t(thinkingLevelLabel(settings.defaultThinkingSelection))}
							</>
						) : (
							t("Configure a provider, then choose a default model.")
						)}
					</p>
					<p>{t("Applies to new tasks. Existing conversations keep their current model.")}</p>
				</div>
				<button
					type="button"
					className="settings-secondary-button"
					disabled={!defaultEditorProvider || busy}
					onClick={() => defaultEditorProvider && openProvider(defaultEditorProvider, false, "defaults")}
				>
					{currentDefaultProvider ? t("Change default model") : t("Choose default model")}
				</button>
			</section>
			<section
				className="settings-section model-specialized-section"
				aria-labelledby={`${fieldId}-specialized-title`}
			>
				<header className="settings-section-heading">
					<h3 id={`${fieldId}-specialized-title`}>{t("Specialized models")}</h3>
				</header>
				<div className="model-provider-grid">
					<div ref={imageGenerationSectionRef}>
						<ImageGenerationSettingsPanel
							api={api}
							busy={busy}
							key={reviewerReset}
							onBusyChange={setImageGenerationBusy}
							onDirtyChange={setImageGenerationDirty}
							onOpenChange={setImageGenerationOpen}
							onRequestClose={requestCloseEditor}
							onSaved={applySettings}
							open={imageGenerationOpen}
							serverReady={serverReady}
							settings={settings}
						/>
					</div>
					<div ref={reviewerSectionRef}>
						<ReviewerModelSettingsPanel
							api={api}
							busy={busy}
							key={reviewerReset}
							onDirtyChange={setReviewerDirty}
							onRequestClose={requestCloseEditor}
							onSaved={applySettings}
							serverReady={serverReady}
							settings={settings}
						/>
					</div>
				</div>
			</section>
			<div className="settings-section">
				<header className="settings-section-heading">
					<h3>{t("Providers")}</h3>
				</header>
				<p className="model-provider-intro">
					{t("Manage your connected providers and add more when you need them.")}
				</p>
				{settings?.loadError ? (
					<p className="settings-inline-error" role="alert">
						{settings.loadError}
					</p>
				) : null}
				<div className="model-provider-toolbar">
					<div className="plugins-search">
						<MagnifyingGlass aria-hidden="true" size={iconSize.lg} />
						<input
							type="search"
							aria-label={t("Search providers")}
							placeholder={t("Search providers…")}
							value={providerQuery}
							onChange={(event) => setProviderQuery(event.target.value)}
						/>
					</div>
					<button
						className="settings-primary-button"
						disabled={!serverReady || busy}
						onClick={openCatalog}
						type="button"
					>
						<Plus aria-hidden="true" size={iconSize.lg} />
						{t("Add provider")}
					</button>
					<button
						className="settings-secondary-button"
						disabled={!serverReady || busy}
						onClick={() => openCustomEditor()}
						type="button"
					>
						<Plus aria-hidden="true" size={iconSize.lg} />
						{t("Add custom provider")}
					</button>
				</div>
				<h4 className="model-group-label">{t("Configured providers")}</h4>
				<div className="model-provider-list-region">
					{configuredProviders.length > 0 ? (
						<div className="model-provider-grid">
							{configuredProviders.map((provider) => renderProvider(provider))}
						</div>
					) : (
						<p className="model-provider-intro">
							{t(
								providers.some((provider) => provider.auth.configured)
									? "No providers match your search."
									: "No providers configured. Browse the catalog to connect one.",
							)}
						</p>
					)}
				</div>
			</div>
			{catalogOpen ? (
				/* biome-ignore lint/a11y/useKeyWithClickEvents: Only a native dialog backdrop click dismisses here; Escape is handled by onCancel. */
				<dialog
					aria-label={t("Add provider")}
					className="model-provider-dialog model-provider-catalog-dialog"
					onCancel={(event) => {
						event.preventDefault();
						setCatalogOpen(false);
					}}
					onClick={(event) => {
						if (event.target === event.currentTarget) setCatalogOpen(false);
					}}
					ref={catalogDialogRef}
				>
					<div className="model-provider-dialog-content">
						<div className="model-provider-editor">
							<header className="model-provider-editor-header">
								<div>
									<h2>{t("Add provider")}</h2>
									<p>{t("Choose a provider to connect, or add a custom endpoint.")}</p>
								</div>
								<div className="model-provider-dialog-heading-actions">
									<button
										aria-label={t("Close provider catalog")}
										className="model-provider-dialog-close"
										disabled={busy}
										onClick={() => setCatalogOpen(false)}
										type="button"
									>
										<X aria-hidden="true" size={iconSize.xl} />
									</button>
								</div>
							</header>
							<div className="model-provider-editor-body model-provider-catalog-body">
								<div className="plugins-search">
									<MagnifyingGlass aria-hidden="true" size={iconSize.lg} />
									<input
										type="search"
										aria-label={t("Search providers")}
										placeholder={t("Search providers…")}
										value={catalogQuery}
										onChange={(event) => {
											setCatalogQuery(event.target.value);
											setCatalogPage(1);
										}}
									/>
								</div>
								{catalogProviders.length > 0 ? (
									<div className="model-provider-grid">
										{catalogPageProviders.map((provider) => renderProvider(provider, true))}
									</div>
								) : (
									<p className="model-provider-intro">{t("No providers match your search.")}</p>
								)}
							</div>
							<footer className="model-provider-editor-footer model-provider-catalog-footer">
								<div className="model-provider-pager">
									<button
										aria-label={t("Previous page")}
										disabled={catalogCurrentPage <= 1}
										onClick={() => setCatalogPage(catalogCurrentPage - 1)}
										type="button"
									>
										<CaretLeft aria-hidden="true" size={iconSize.lg} />
									</button>
									<span>
										{t("Page {{page}} of {{pages}}", {
											page: catalogCurrentPage,
											pages: catalogPages,
										})}
									</span>
									<button
										aria-label={t("Next page")}
										disabled={catalogCurrentPage >= catalogPages}
										onClick={() => setCatalogPage(catalogCurrentPage + 1)}
										type="button"
									>
										<CaretRight aria-hidden="true" size={iconSize.lg} />
									</button>
								</div>
								<button
									className="settings-secondary-button"
									disabled={!serverReady || busy}
									onClick={() => openCustomEditor(undefined, true)}
									type="button"
								>
									<Plus aria-hidden="true" size={iconSize.lg} />
									{t("Add custom provider")}
								</button>
							</footer>
						</div>
					</div>
				</dialog>
			) : null}
			{draft ? (
				<BuiltinProviderEditor
					draft={draft}
					requestCloseEditor={requestCloseEditor}
					providerDialogRef={providerDialogRef}
					saveProvider={saveProvider}
					selectedProvider={selectedProvider}
					busy={busy}
					providerNavigation={providerNavigation}
					fieldId={fieldId}
					providerSection={providerSection}
					setDraft={setDraft}
					connectionTestModelId={connectionTestModelId}
					setConnectionTestModelId={setConnectionTestModelId}
					setDefaultThinking={setDefaultThinking}
					defaultThinkingOptions={defaultThinkingOptions}
					providerDefaultThinking={providerDefaultThinking}
					saveDefaults={saveDefaults}
					operation={operation}
					settings={settings}
					runUpdate={runUpdate}
					setConfirmRemoval={setConfirmRemoval}
					testConnection={testConnection}
					serverReady={serverReady}
					confirmRemoval={confirmRemoval}
					error={error}
					notice={notice}
					testNotice={testNotice}
				/>
			) : null}
			{customDraft ? (
				<CustomProviderEditor
					requestCloseEditor={requestCloseEditor}
					customDialogRef={customDialogRef}
					saveCustomProvider={saveCustomProvider}
					customDraft={customDraft}
					busy={busy}
					providerNavigation={providerNavigation}
					fieldId={fieldId}
					providerSection={providerSection}
					setCustomDraft={setCustomDraft}
					connectionTestModelId={connectionTestModelId}
					setConnectionTestModelId={setConnectionTestModelId}
					api={api}
					savedCustom={savedCustom}
					addDiscovered={addDiscovered}
					setExpandedModelKey={setExpandedModelKey}
					expandedModelKey={expandedModelKey}
					removeCustomModel={removeCustomModel}
					updateCustomModel={updateCustomModel}
					customDirty={customDirty}
					setDefaultThinking={setDefaultThinking}
					customThinkingOptions={customThinkingOptions}
					customDefaultThinking={customDefaultThinking}
					saveCustomDefaults={saveCustomDefaults}
					operation={operation}
					error={error}
					notice={notice}
					confirmRemoval={confirmRemoval}
					setConfirmRemoval={setConfirmRemoval}
					removeCustomProvider={removeCustomProvider}
					testCustomConnection={testCustomConnection}
					serverReady={serverReady}
					testNotice={testNotice}
				/>
			) : null}
			{error && !draft && !customDraft ? (
				<p className="settings-action-message error" role="alert">
					<XCircle aria-hidden="true" size={iconSize.lg} />
					{error}
				</p>
			) : null}

			{confirmDiscard ? (
				<dialog
					aria-labelledby={`${fieldId}-discard-title`}
					aria-describedby={`${fieldId}-discard-copy`}
					className="settings-unsaved-dialog"
					onKeyDown={(event) => trapDialogTab(event, event.currentTarget)}
					onCancel={(event) => {
						event.preventDefault();
						setConfirmDiscard(false);
					}}
					ref={discardDialogRef}
				>
					<h2 id={`${fieldId}-discard-title`}>{t("Unsaved changes")}</h2>
					<p id={`${fieldId}-discard-copy`}>
						{t("Your changes have not been saved. Keep editing to save them, or discard them to leave.")}
					</p>
					<div className="settings-form-actions">
						<button className="settings-secondary-button" onClick={() => setConfirmDiscard(false)} type="button">
							{t("Keep editing")}
						</button>
						<button
							className="settings-danger-button"
							onClick={() => {
								const action = pendingEditorAction.current;
								pendingEditorAction.current = null;
								discardEditor();
								action?.();
							}}
							type="button"
						>
							{t("Discard changes")}
						</button>
					</div>
				</dialog>
			) : null}
		</section>
	);
}
