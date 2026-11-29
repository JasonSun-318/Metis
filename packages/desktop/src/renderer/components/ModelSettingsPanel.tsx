import type { ModelSettingsProviderView, ModelSettingsView, ThinkingSelectionView } from "@metis/app-protocol";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { Plus, XCircle } from "../icons.tsx";
import { cachedSettingsView, rememberSettingsView } from "../settings-async.ts";
import { iconSize } from "../ui/icon-size.ts";
import { BuiltinProviderView } from "./BuiltinProviderView.tsx";
import { CustomProviderView } from "./CustomProviderView.tsx";
import { ImageGenerationSettingsPanel } from "./ImageGenerationSettingsPanel.tsx";
import { MenuSelect } from "./MenuSelect.tsx";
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
	isCustomProviderDirty,
	newCustomModelDraft,
	type ProviderDraft,
	providerDraft,
	THINKING_LEVELS,
	thinkingLevelLabel,
} from "./model-provider-draft.ts";
import { ProviderCatalogView } from "./ProviderCatalogView.tsx";
import { ReviewerModelSettingsPanel } from "./ReviewerModelSettingsPanel.tsx";
import {
	SettingsCard,
	SettingsDiscardDialog,
	SettingsRow,
	SettingsSearchField,
	SettingsSection,
	SettingsSwitch,
	useSubViewEscape,
} from "./SettingsPrimitives.tsx";
import { FloatingSystemNotice, type SystemNoticeProps } from "./SystemNotice.tsx";

const MODEL_SETTINGS_CACHE_KEY = "model";

type ModelSubView = "overview" | "catalog" | "builtin" | "custom";
type ReturnFocusTarget = { readonly kind: "add-provider" } | { readonly kind: "provider"; readonly provider: string };

function formatProviderSubtitle(
	provider: ModelSettingsProviderView,
	isDefault: boolean,
	t: (key: string, options?: Record<string, unknown>) => string,
): string {
	const countText = t("{{count}} models", { count: provider.models.length });
	const kindText = provider.builtin ? t("Built-in") : t("Custom");
	if (!provider.builtin && provider.models.length > 0) {
		const preview = provider.models
			.slice(0, 2)
			.map((model) => model.name || model.modelId)
			.join(", ");
		const more = provider.models.length > 2 ? ` +${provider.models.length - 2}` : "";
		return `${preview}${more} · ${kindText}${isDefault ? ` · ${t("Current default")}` : ""}`;
	}
	return `${countText} · ${kindText}${isDefault ? ` · ${t("Current default")}` : ""}`;
}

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
	const rootRef = useRef<HTMLDivElement>(null);
	const returnFocusTargetRef = useRef<ReturnFocusTarget | null>(null);
	const [subView, setSubView] = useState<ModelSubView>("overview");
	const [providerQuery, setProviderQuery] = useState("");
	const [settings, setSettings] = useState<ModelSettingsView | null>(
		initialSettings ?? cachedSettingsView<ModelSettingsView>(api, MODEL_SETTINGS_CACHE_KEY) ?? null,
	);
	const [draft, setDraft] = useState<ProviderDraft | null>(null);
	const [customDraft, setCustomDraft] = useState<CustomProviderDraft | null>(null);
	const [quickModelId, setQuickModelId] = useState("");
	const [expandedModelKey, setExpandedModelKey] = useState<string | null>(null);
	const [connectionNotice, setConnectionNotice] = useState<SystemNoticeProps | null>(null);
	const [testingModelId, setTestingModelId] = useState<string | null>(null);
	const [imageGenerationOpen, setImageGenerationOpen] = useState(false);
	const [imageGenerationDirty, setImageGenerationDirty] = useState(false);
	const [imageGenerationBusy, setImageGenerationBusy] = useState(false);
	const imageGenerationFocusHandled = useRef(false);
	const imageGenerationSectionRef = useRef<HTMLDivElement>(null);
	const [reviewerDirty, setReviewerDirty] = useState(false);
	const [reviewerReset, setReviewerReset] = useState(0);
	const [operation, setOperation] = useState<"save" | "test" | "defaults" | "remove" | null>(null);
	const busy = operation !== null;
	const [confirmRemoval, setConfirmRemoval] = useState<"credentials" | "provider" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [loadRequest, setLoadRequest] = useState(0);
	const reviewerSectionRef = useRef<HTMLDivElement>(null);
	const pendingEditorAction = useRef<(() => void) | null>(null);
	const [confirmDiscard, setConfirmDiscard] = useState(false);

	const selectedProvider = draft
		? settings?.providers.find((provider) => provider.provider === draft.provider)
		: undefined;
	const savedCustom = customDraft?.provider
		? settings?.providers.find((item) => item.provider === customDraft.provider)
		: undefined;
	const customDirty = isCustomProviderDirty(customDraft, savedCustom, quickModelId);
	const builtinDirty = Boolean(draft?.apiKey.trim());
	const editorDirty = builtinDirty || customDirty;
	const settingsDirty = editorDirty || reviewerDirty || imageGenerationDirty;

	const editorState = useRef({ dirty: false, busy: false, confirming: false });
	editorState.current = { dirty: settingsDirty, busy: busy || imageGenerationBusy, confirming: confirmDiscard };
	useEffect(() => onDirtyChange?.(settingsDirty), [settingsDirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	useEffect(() => {
		const scroller = rootRef.current?.closest<HTMLElement>(".settings-page-scroll");
		if (scroller) scroller.scrollTop = 0;
		if (subView === "overview" && returnFocusTargetRef.current) {
			const target = returnFocusTargetRef.current;
			returnFocusTargetRef.current = null;
			const element =
				target.kind === "add-provider"
					? rootRef.current?.querySelector<HTMLElement>('[data-model-trigger="add-provider"]')
					: Array.from(rootRef.current?.querySelectorAll<HTMLElement>("[data-provider-card]") ?? []).find(
							(candidate) => candidate.dataset.providerCard === target.provider,
						);
			element?.focus();
		}
	}, [subView]);

	const applySettings = useCallback(
		(next: ModelSettingsView) => {
			rememberSettingsView(api, MODEL_SETTINGS_CACHE_KEY, next);
			setSettings(next);
			onSettingsChange?.(next);
		},
		[api, onSettingsChange],
	);

	// 权限页跳转时定位审批模型区域，避免落在长供应商列表顶部找不到。
	useEffect(() => {
		if (!focusReviewerSection || !settings) return;
		setSubView("overview");
		reviewerSectionRef.current?.scrollIntoView?.({ block: "start" });
	}, [focusReviewerSection, settings]);

	useEffect(() => {
		if (!focusImageGeneration) {
			imageGenerationFocusHandled.current = false;
			return;
		}
		if (!settings || imageGenerationFocusHandled.current) return;
		imageGenerationFocusHandled.current = true;
		setSubView("overview");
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

	const providers = useMemo(
		() =>
			[...(settings?.providers ?? [])].sort(
				(left, right) =>
					Number(right.auth.configured) - Number(left.auth.configured) || left.name.localeCompare(right.name),
			),
		[settings],
	);

	const returnToOverview = useCallback(() => {
		setDraft(null);
		setCustomDraft(null);
		setQuickModelId("");
		setExpandedModelKey(null);
		setSubView("overview");
		setConfirmDiscard(false);
		setError(null);
		setNotice(null);
		setConfirmRemoval(null);
		// Remount independent modal forms so their unsaved drafts are discarded too.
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
		() => requestEditorAction(returnToOverview),
		[returnToOverview, requestEditorAction],
	);

	useSubViewEscape(subView !== "overview", requestCloseEditor, confirmDiscard);

	const rememberReturnTarget = (target: ReturnFocusTarget) => {
		if (subView === "overview") returnFocusTargetRef.current = target;
	};

	const openCatalog = () =>
		requestEditorAction(() => {
			rememberReturnTarget({ kind: "add-provider" });
			setDraft(null);
			setCustomDraft(null);
			setQuickModelId("");
			setError(null);
			setNotice(null);
			setConfirmRemoval(null);
			setSubView("catalog");
		});

	const openCustomEditor = (provider?: ModelSettingsProviderView) =>
		requestEditorAction(() => {
			rememberReturnTarget(provider ? { kind: "provider", provider: provider.provider } : { kind: "add-provider" });
			setError(null);
			setNotice(null);
			setDraft(null);
			setConfirmRemoval(null);
			setConnectionNotice(null);
			setQuickModelId("");
			const next = customProviderDraft(provider);
			setExpandedModelKey(null);
			setCustomDraft(next);
			setSubView("custom");
		});

	const openProvider = (provider: ModelSettingsProviderView) =>
		requestEditorAction(() => {
			rememberReturnTarget({ kind: "provider", provider: provider.provider });
			setConfirmRemoval(null);
			setError(null);
			setNotice(null);
			setConnectionNotice(null);
			setQuickModelId("");
			if (provider.builtin) {
				setCustomDraft(null);
				setDraft(providerDraft(provider));
				setSubView("builtin");
			} else {
				setDraft(null);
				setExpandedModelKey(null);
				setCustomDraft(customProviderDraft(provider));
				setSubView("custom");
			}
		});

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

	const setDefaultModelForProvider = async (providerId: string, modelId: string) => {
		const targetProvider = settings?.providers.find((item) => item.provider === providerId);
		const targetModel = targetProvider?.models.find((item) => item.modelId === modelId);
		const targetLevels = targetModel?.thinkingLevels ?? THINKING_LEVELS;
		const currentSelection = settings?.defaultThinkingSelection ?? "medium";
		const thinkingSelection = targetLevels.includes(currentSelection)
			? currentSelection
			: (targetLevels.at(-1) ?? "off");
		await runUpdate(
			{ type: "set_defaults", model: { provider: providerId, modelId }, thinkingSelection },
			t("Defaults saved"),
			"defaults",
		);
	};

	const testProviderModel = async (providerId: string, modelId: string) => {
		if (!providerId || !modelId) return;
		setOperation("test");
		setTestingModelId(modelId);
		setError(null);
		setNotice(null);
		setConnectionNotice({ title: t("Testing…"), tone: "info" });
		try {
			const result = await api.testModelConnection({
				requestId: crypto.randomUUID(),
				kind: "chat",
				provider: providerId,
				modelId,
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
			setTestingModelId(null);
			setOperation(null);
		}
	};

	const saveBuiltinProvider = async (credentialAction: "set" | "remove" = "set") => {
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
		setDraft(saved ? providerDraft(saved) : null);
	};

	const saveCustomProvider = async () => {
		if (!customDraft) return;
		const name = customDraft.name.trim();
		const baseUrl = customDraft.baseUrl.trim();
		// 编辑已有供应商时保留原 provider id，只更新显示名；新建时由名称派生 id。
		const provider = customDraft.provider.trim() || name;
		if (!name) {
			setError(t("Enter a provider name"));
			return;
		}
		const conflict = settings?.providers.some(
			(candidate) => candidate.provider === provider && candidate.provider !== customDraft.provider,
		);
		if (conflict) {
			setError(t("A provider with this name already exists"));
			return;
		}
		if (!/^https?:\/\//iu.test(baseUrl)) {
			setError(t("Enter a valid https:// or http:// URL"));
			return;
		}
		const existingProvider = settings?.providers.find((candidate) => candidate.provider === provider);
		const apiKey = customDraft.apiKey.trim();
		const credential = apiKey
			? { action: "set" as const, value: apiKey }
			: existingProvider?.auth.configured
				? { action: "keep" as const }
				: undefined;
		if (!credential) {
			setError(t("Enter an API key to save."));
			return;
		}

		// 如果用户在快速添加栏里敲了模型 ID 但直接点了保存，顺手纳入待保存列表，避免误报“至少添加一个模型”。
		const pendingQuick = quickModelId.trim();
		const candidateModels =
			pendingQuick && !customDraft.models.some((model) => model.modelId.trim() === pendingQuick)
				? [...customDraft.models, newCustomModelDraft({ modelId: pendingQuick, name: "" })]
				: customDraft.models;

		for (const model of candidateModels) {
			const message = reasoningError(model);
			if (message) {
				setExpandedModelKey(model.key);
				setError(t(message));
				return;
			}
		}
		const models = candidateModels
			.map((model) => ({ ...model, modelId: model.modelId.trim(), name: model.name.trim() || model.modelId.trim() }))
			.filter((model) => model.modelId !== "");
		if (models.length === 0) {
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
		const saved = next.providers.find((candidate) => candidate.provider === provider);
		setCustomDraft(saved ? customProviderDraft(saved) : null);
		setQuickModelId("");
		setExpandedModelKey(null);
	};

	const removeCustomProvider = async () => {
		if (!customDraft?.provider) return;
		const next = await runUpdate(
			{ type: "remove_provider", provider: customDraft.provider },
			t("Provider removed"),
			"remove",
		);
		if (!next) return;
		returnToOverview();
	};

	const updateCustomModel = (index: number, model: CustomModelDraft) => {
		setCustomDraft((current) =>
			current
				? {
						...current,
						models: current.models.map((candidate, candidateIndex) =>
							candidateIndex === index ? model : candidate,
						),
					}
				: current,
		);
	};

	const removeCustomModel = (index: number) => {
		setCustomDraft((current) =>
			current
				? {
						...current,
						models: current.models.filter((_, candidateIndex) => candidateIndex !== index),
					}
				: current,
		);
	};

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

	const matchesProvider = (provider: ModelSettingsProviderView) => {
		const query = providerQuery.trim().toLocaleLowerCase();
		if (!query) return true;
		const modelText = provider.models.map((model) => `${model.name} ${model.modelId}`).join(" ");
		return `${provider.name} ${provider.provider} ${modelText}`.toLocaleLowerCase().includes(query);
	};

	const currentDefaultProvider = settings?.providers.find((item) => item.provider === settings.defaultModel?.provider);
	const currentDefaultModel = currentDefaultProvider?.models.find(
		(item) => item.modelId === settings?.defaultModel?.modelId,
	);
	const currentDefaultModelKey = settings?.defaultModel
		? JSON.stringify([settings.defaultModel.provider, settings.defaultModel.modelId])
		: "";

	const configuredModelOptions = useMemo(() => {
		const list = providers
			.filter((item) => item.auth.configured)
			.flatMap((item) =>
				item.models.map((model) => ({
					value: JSON.stringify([item.provider, model.modelId]),
					label: model.name,
					description: item.name,
				})),
			);
		if (
			settings?.defaultModel &&
			currentDefaultModelKey &&
			!list.some((option) => option.value === currentDefaultModelKey)
		) {
			list.unshift({
				value: currentDefaultModelKey,
				label: currentDefaultModel?.name ?? settings.defaultModel.modelId,
				description: currentDefaultProvider?.name ?? settings.defaultModel.provider,
			});
		}
		return list;
	}, [
		currentDefaultModel?.name,
		currentDefaultModelKey,
		currentDefaultProvider?.name,
		providers,
		settings?.defaultModel,
	]);

	const selectInlineDefaultModel = (encoded: string) => {
		let parsed: unknown;
		try {
			parsed = JSON.parse(encoded);
		} catch {
			return;
		}
		if (!Array.isArray(parsed) || typeof parsed[0] !== "string" || typeof parsed[1] !== "string") return;
		const [providerId, modelId] = parsed as [string, string];
		void setDefaultModelForProvider(providerId, modelId);
	};

	const selectInlineDefaultThinking = (thinkingSelection: ThinkingSelectionView) => {
		if (!settings?.defaultModel) return;
		void runUpdate(
			{ type: "set_defaults", model: settings.defaultModel, thinkingSelection },
			t("Defaults saved"),
			"defaults",
		);
	};

	const configuredProviders = providers.filter((provider) => provider.auth.configured && matchesProvider(provider));
	const hasAnyConfiguredProvider = providers.some((provider) => provider.auth.configured);
	const testNotice = connectionNotice ? (
		<FloatingSystemNotice {...connectionNotice} onDismiss={() => setConnectionNotice(null)} />
	) : null;

	if (!settings) {
		if (!error)
			return (
				<section aria-busy="true" className="settings-page model-settings-page" data-settings-layout="wide">
					<output aria-label={t("Loading model settings")} className="model-settings-loading">
						<span aria-hidden="true" />
						<span aria-hidden="true" />
						<span aria-hidden="true" />
					</output>
				</section>
			);
		return (
			<section className="settings-page model-settings-page" data-settings-layout="wide">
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
	const inlineThinkingLevels = currentDefaultModel?.thinkingLevels ?? THINKING_LEVELS;
	const inlineThinkingOptions = thinkingOptions.filter(({ value }) => inlineThinkingLevels.includes(value));
	const inlineThinkingValue = inlineThinkingLevels.includes(settings.defaultThinkingSelection)
		? settings.defaultThinkingSelection
		: (inlineThinkingLevels.at(-1) ?? "off");

	const discardDialog = (
		<SettingsDiscardDialog
			copy={t("Your changes have not been saved. Keep editing to save them, or discard them to leave.")}
			discardLabel={t("Discard changes")}
			keepLabel={t("Keep editing")}
			onDiscard={() => {
				const action = pendingEditorAction.current;
				pendingEditorAction.current = null;
				returnToOverview();
				action?.();
			}}
			onKeep={() => setConfirmDiscard(false)}
			open={confirmDiscard}
			title={t("Unsaved changes")}
		/>
	);

	return (
		<div className="model-settings-root" ref={rootRef}>
			{subView === "catalog" ? (
				<ProviderCatalogView
					busy={busy}
					onBack={requestCloseEditor}
					onOpenCustom={() => openCustomEditor()}
					onSelectProvider={openProvider}
					providers={providers}
					serverReady={serverReady}
				/>
			) : subView === "builtin" && draft ? (
				<BuiltinProviderView
					busy={busy}
					confirmRemoval={confirmRemoval}
					defaultModelId={
						settings.defaultModel?.provider === draft.provider ? settings.defaultModel.modelId : null
					}
					draft={draft}
					error={error}
					notice={notice}
					onBack={requestCloseEditor}
					onSetDefault={(modelId) => void setDefaultModelForProvider(draft.provider, modelId)}
					onTestModel={(modelId) => void testProviderModel(draft.provider, modelId)}
					operation={operation}
					saveProvider={saveBuiltinProvider}
					selectedProvider={selectedProvider}
					serverReady={serverReady}
					setConfirmRemoval={setConfirmRemoval}
					setDraft={setDraft}
					testingModelId={testingModelId}
					testNotice={testNotice}
				/>
			) : subView === "custom" && customDraft ? (
				<CustomProviderView
					addDiscovered={addDiscovered}
					api={api}
					busy={busy}
					confirmRemoval={confirmRemoval}
					customDirty={customDirty}
					customDraft={customDraft}
					defaultModelId={
						settings.defaultModel?.provider === customDraft.provider ? settings.defaultModel.modelId : null
					}
					error={error}
					expandedModelKey={expandedModelKey}
					fieldId={fieldId}
					notice={notice}
					onBack={requestCloseEditor}
					onSetDefault={(modelId) => void setDefaultModelForProvider(customDraft.provider, modelId)}
					onTestModel={(modelId) => void testProviderModel(customDraft.provider, modelId)}
					operation={operation}
					quickModelId={quickModelId}
					removeCustomModel={removeCustomModel}
					removeCustomProvider={removeCustomProvider}
					saveCustomProvider={saveCustomProvider}
					savedCustom={savedCustom}
					serverReady={serverReady}
					setConfirmRemoval={setConfirmRemoval}
					setCustomDraft={setCustomDraft}
					setExpandedModelKey={setExpandedModelKey}
					setQuickModelId={setQuickModelId}
					testingModelId={testingModelId}
					testNotice={testNotice}
					updateCustomModel={updateCustomModel}
				/>
			) : (
				<section
					className="settings-page model-settings-page"
					data-model-view="overview"
					data-settings-layout="wide"
				>
					<SettingsSection id="model-defaults" title={t("New task defaults")}>
						<SettingsCard>
							<div className="model-default-summary">
								{configuredModelOptions.length > 0 ? (
									<div className="model-default-console">
										<div className="model-default-field" data-setting-id="default-model">
											<span>{t("Default model")}</span>
											<MenuSelect
												ariaLabel={t("New task default model")}
												className="model-default-select"
												disabled={!serverReady || busy}
												onChange={selectInlineDefaultModel}
												options={configuredModelOptions}
												placeholder="Select a model"
												popoverClassName="model-default-select-menu"
												value={currentDefaultModelKey}
											/>
										</div>
										<div className="model-default-field" data-setting-id="default-reasoning">
											<span>{t("Default reasoning")}</span>
											<MenuSelect<ThinkingSelectionView>
												ariaLabel={t("New task default reasoning")}
												className="model-default-select"
												disabled={!serverReady || busy || !settings.defaultModel}
												onChange={selectInlineDefaultThinking}
												options={inlineThinkingOptions}
												value={inlineThinkingValue}
											/>
										</div>
									</div>
								) : (
									<div className="model-default-summary-header">
										<strong>{t("No default model")}</strong>
										<button
											className="settings-primary-button"
											disabled={!serverReady || busy}
											onClick={openCatalog}
											type="button"
										>
											<Plus aria-hidden="true" size={iconSize.md} />
											{t("Add provider")}
										</button>
									</div>
								)}
							</div>
							<SettingsRow
								control={
									<SettingsSwitch
										checked={settings.autoSessionTitle ?? true}
										disabled={!serverReady || busy}
										id="auto-session-title"
										label={t("Generate session titles with the model")}
										onChange={(enabled) =>
											void runUpdate(
												{ type: "set_auto_session_title", enabled },
												t("Session title preference saved"),
												"defaults",
											)
										}
									/>
								}
								id="auto-session-title"
								label={t("Generate session titles with the model")}
							/>
						</SettingsCard>
					</SettingsSection>

					<section
						aria-labelledby={`${fieldId}-specialized-title`}
						className="settings-section model-specialized-section"
						data-section-id="specialized-models"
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

					<SettingsSection id="providers" title={t("Providers")}>
						{settings.loadError ? (
							<p className="settings-inline-error" role="alert">
								{settings.loadError}
							</p>
						) : null}
						<div className="model-provider-toolbar">
							<SettingsSearchField
								ariaLabel={t("Search providers")}
								clearLabel={t("Clear search")}
								onChange={setProviderQuery}
								placeholder={t("Search providers…")}
								value={providerQuery}
							/>
							<button
								className="settings-primary-button"
								data-model-trigger="add-provider"
								disabled={!serverReady || busy}
								onClick={openCatalog}
								type="button"
							>
								<Plus aria-hidden="true" size={iconSize.lg} />
								{t("Add provider")}
							</button>
						</div>
						<div className="model-provider-list-region">
							{configuredProviders.length > 0 ? (
								<div className="model-provider-grid">
									{configuredProviders.map((provider) => {
										const isDefault = settings.defaultModel?.provider === provider.provider;
										return (
											<ModelSettingsCard
												dataProviderCard={provider.provider}
												description={formatProviderSubtitle(provider, isDefault, t)}
												key={provider.provider}
												onClick={() => openProvider(provider)}
												status="configured"
												title={provider.name}
											/>
										);
									})}
								</div>
							) : (
								<div className="model-providers-empty">
									<p className="model-provider-intro">
										{t(
											hasAnyConfiguredProvider
												? "No providers match your search."
												: "No providers configured. Browse the catalog to connect one.",
										)}
									</p>
									{!hasAnyConfiguredProvider ? (
										<div className="model-providers-empty-actions">
											<button
												className="settings-secondary-button"
												disabled={!serverReady || busy}
												onClick={() => openCustomEditor()}
												type="button"
											>
												<Plus aria-hidden="true" size={iconSize.md} />
												{t("Add custom provider")}
											</button>
										</div>
									) : null}
								</div>
							)}
						</div>
					</SettingsSection>

					{error ? (
						<p className="settings-action-message error" role="alert">
							<XCircle aria-hidden="true" size={iconSize.lg} />
							{error}
						</p>
					) : null}
					{notice ? (
						<FloatingSystemNotice onDismiss={() => setNotice(null)} title={notice} tone="success" />
					) : null}
				</section>
			)}
			{discardDialog}
		</div>
	);
}
