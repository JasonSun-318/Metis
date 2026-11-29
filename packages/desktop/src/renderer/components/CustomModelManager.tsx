import type { ModelSettingsProviderView } from "@metis/app-protocol";
import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { CaretRight, Plus, Trash } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import {
	type DiscoveredModel,
	ModelDiscoveryPanel,
	ModelDiscoveryTrigger,
	useModelDiscovery,
} from "./ModelDiscovery.tsx";
import { ModelReasoningEditor } from "./ModelReasoningEditor.tsx";
import {
	type CustomModelDraft,
	type CustomProviderDraft,
	draftThinkingLevels,
	formatCompactTokens,
	newCustomModelDraft,
} from "./model-provider-draft.ts";
import { SettingsCard, SettingsSwitch } from "./SettingsPrimitives.tsx";

export function CustomModelManager({
	addDiscovered,
	api,
	busy,
	customDirty,
	customDraft,
	defaultModelId,
	expandedModelKey,
	fieldId,
	onSetDefault,
	onTestModel,
	quickModelId,
	removeCustomModel,
	savedCustom,
	setCustomDraft,
	setExpandedModelKey,
	setQuickModelId,
	testingModelId,
	updateCustomModel,
}: {
	readonly addDiscovered: (found: readonly DiscoveredModel[]) => void;
	readonly api: Pick<MetisDesktopApi, "discoverModels">;
	readonly busy: boolean;
	readonly customDirty: boolean;
	readonly customDraft: CustomProviderDraft;
	readonly defaultModelId: string | null;
	readonly expandedModelKey: string | null;
	readonly fieldId: string;
	readonly onSetDefault: (modelId: string) => void;
	readonly onTestModel: (modelId: string) => void;
	readonly quickModelId: string;
	readonly removeCustomModel: (index: number) => void;
	readonly savedCustom: ModelSettingsProviderView | undefined;
	readonly setCustomDraft: Dispatch<SetStateAction<CustomProviderDraft | null>>;
	readonly setExpandedModelKey: Dispatch<SetStateAction<string | null>>;
	readonly setQuickModelId: Dispatch<SetStateAction<string>>;
	readonly testingModelId: string | null;
	readonly updateCustomModel: (index: number, model: CustomModelDraft) => void;
}) {
	const { t } = useTranslation();
	const quickInputRef = useRef<HTMLInputElement>(null);
	const focusNewModelKey = useRef<string | null>(null);
	const listRef = useRef<HTMLDivElement>(null);

	const discovery = useModelDiscovery({
		api,
		configured: Boolean(savedCustom?.auth.configured),
		connection: {
			...(customDraft.provider ? { provider: customDraft.provider } : {}),
			baseUrl: customDraft.baseUrl,
			api: customDraft.api,
			...(customDraft.apiKey.trim() ? { apiKey: customDraft.apiKey.trim() } : {}),
		},
	});

	useEffect(() => {
		const targetKey = focusNewModelKey.current;
		if (!targetKey || expandedModelKey !== targetKey) return;
		focusNewModelKey.current = null;
		const row = listRef.current?.querySelector<HTMLElement>(`[data-model-key="${targetKey}"]`);
		row?.querySelector<HTMLInputElement>('input[data-field="model-id"]')?.focus();
	}, [expandedModelKey]);

	const handleQuickAdd = () => {
		const trimmed = quickModelId.trim();
		if (trimmed) {
			const existing = customDraft.models.find((model) => model.modelId.trim() === trimmed);
			if (existing) {
				setExpandedModelKey(existing.key);
				setQuickModelId("");
				return;
			}
			const created = newCustomModelDraft({ modelId: trimmed, name: "" });
			setCustomDraft({ ...customDraft, models: [...customDraft.models, created] });
			setQuickModelId("");
			quickInputRef.current?.focus();
			return;
		}
		const blank = newCustomModelDraft();
		focusNewModelKey.current = blank.key;
		setCustomDraft({ ...customDraft, models: [...customDraft.models, blank] });
		setExpandedModelKey(blank.key);
	};

	const savedModelIds = new Set(savedCustom?.models.map((model) => model.modelId) ?? []);
	const canActOnSaved = Boolean(savedCustom && !customDirty);

	return (
		<SettingsCard className="model-custom-models-card" id="custom-models">
			<div className="model-custom-models-header">
				<div className="model-custom-models-title">
					<h3>{t("Models")}</h3>
					<span className="settings-status-pill">{customDraft.models.length}</span>
				</div>
				<ModelDiscoveryTrigger controller={discovery} disabled={busy} />
			</div>

			<div className="model-quick-add-bar">
				<input
					aria-label={t("Quick add model ID")}
					autoComplete="off"
					disabled={busy}
					onChange={(event) => setQuickModelId(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						event.preventDefault();
						handleQuickAdd();
					}}
					placeholder={t("Add model ID (e.g. gpt-5)…")}
					ref={quickInputRef}
					type="text"
					value={quickModelId}
				/>
				<button className="settings-secondary-button" disabled={busy} onClick={handleQuickAdd} type="button">
					<Plus aria-hidden="true" size={iconSize.md} />
					{t("Add model")}
				</button>
			</div>

			<ModelDiscoveryPanel
				controller={discovery}
				disabled={busy}
				existingIds={customDraft.models.map((model) => model.modelId.trim()).filter(Boolean)}
				onAdd={addDiscovered}
			/>

			<div className="model-custom-list" ref={listRef}>
				{customDraft.models.length === 0 ? (
					<p className="model-custom-empty">{t("Fetch from endpoint or enter a model ID above.")}</p>
				) : (
					customDraft.models.map((model, index) => {
						const expanded = expandedModelKey === model.key;
						const detailId = `${fieldId}-model-detail-${model.key}`;
						const trimmedId = model.modelId.trim();
						const isSavedModel = Boolean(trimmedId && savedModelIds.has(trimmedId));
						const isDefault = Boolean(isSavedModel && defaultModelId === trimmedId);
						const isTesting = Boolean(trimmedId && testingModelId === trimmedId);
						const activeThinkingLevels = draftThinkingLevels(model).filter((level) => level !== "off");
						const hasReasoning =
							model.reasoningMode === "manual"
								? model.reasoningRows.length > 0 || activeThinkingLevels.length > 0
								: activeThinkingLevels.length > 0;
						const displayLabel = model.name.trim() || trimmedId || t("New model");

						return (
							<div
								className={`model-custom-model-row ${expanded ? "is-expanded" : ""}`}
								data-expanded={expanded ? "true" : "false"}
								data-model-id={trimmedId || undefined}
								data-model-key={model.key}
								key={model.key}
							>
								<div className="model-custom-item-header">
									<button
										aria-controls={detailId}
										aria-expanded={expanded}
										className="model-custom-item-toggle"
										onClick={() => setExpandedModelKey(expanded ? null : model.key)}
										type="button"
									>
										<CaretRight aria-hidden="true" className="model-custom-item-caret" size={iconSize.md} />
										<span className="model-custom-item-copy">
											<span className="model-custom-item-title">
												<strong>{displayLabel}</strong>
												{trimmedId && model.name.trim() && model.name.trim() !== trimmedId ? (
													<code>{trimmedId}</code>
												) : null}
												{isDefault ? (
													<span className="settings-status-pill is-accent">{t("Current default")}</span>
												) : null}
											</span>
											<span className="model-capability-chips">
												<span className="model-capability-chip">
													{formatCompactTokens(model.contextWindow)}
												</span>
												<span className="model-capability-chip">
													{formatCompactTokens(model.maxOutputTokens)} out
												</span>
												{model.imageInput ? (
													<span className="model-capability-chip">{t("Image")}</span>
												) : null}
												{hasReasoning ? (
													<span className="model-capability-chip">
														{activeThinkingLevels.length > 0
															? `${t("Reasoning")} · ${activeThinkingLevels.length}`
															: t("Reasoning")}
													</span>
												) : null}
											</span>
										</span>
									</button>
									<div className="model-row-actions">
										{isSavedModel ? (
											<button
												aria-label={t("Test {{model}}", { model: displayLabel })}
												className="settings-secondary-button model-row-action-btn"
												disabled={busy || !canActOnSaved}
												onClick={() => onTestModel(trimmedId)}
												title={
													customDirty
														? t("Save your changes before testing or changing defaults.")
														: t("Tests the saved configuration. Model calls may incur usage charges.")
												}
												type="button"
											>
												{isTesting ? t("Testing…") : t("Test")}
											</button>
										) : null}
										{isSavedModel && !isDefault ? (
											<button
												aria-label={t("Set {{model}} as default", { model: displayLabel })}
												className="settings-secondary-button model-row-action-btn"
												disabled={busy || !canActOnSaved}
												onClick={() => onSetDefault(trimmedId)}
												title={
													customDirty
														? t("Save your changes before testing or changing defaults.")
														: undefined
												}
												type="button"
											>
												{t("Set default")}
											</button>
										) : null}
										<button
											aria-label={t("Remove model")}
											className="model-icon-button is-danger"
											disabled={busy}
											onClick={() => removeCustomModel(index)}
											type="button"
										>
											<Trash aria-hidden="true" size={iconSize.md} />
										</button>
									</div>
								</div>

								{expanded ? (
									<div className="model-custom-model-detail" id={detailId}>
										<div className="model-custom-model-fields model-custom-model-identity">
											<label>
												<span>{t("Model ID")}</span>
												<input
													autoComplete="off"
													data-field="model-id"
													disabled={busy}
													onChange={(event) =>
														updateCustomModel(index, { ...model, modelId: event.target.value })
													}
													placeholder="gpt-5"
													type="text"
													value={model.modelId}
												/>
											</label>
											<label>
												<span>{t("Display name")}</span>
												<input
													autoComplete="off"
													disabled={busy}
													onChange={(event) =>
														updateCustomModel(index, { ...model, name: event.target.value })
													}
													placeholder={model.modelId || t("Model name")}
													type="text"
													value={model.name}
												/>
											</label>
										</div>
										<div className="model-custom-model-fields model-custom-model-limits">
											<label>
												<span>{t("Context window")}</span>
												<input
													disabled={busy}
													min={1}
													onChange={(event) =>
														updateCustomModel(index, {
															...model,
															contextWindow: Number(event.target.value),
														})
													}
													type="number"
													value={Number.isFinite(model.contextWindow) ? model.contextWindow : ""}
												/>
											</label>
											<label>
												<span>{t("Max output tokens")}</span>
												<input
													disabled={busy}
													min={1}
													onChange={(event) =>
														updateCustomModel(index, {
															...model,
															maxOutputTokens: Number(event.target.value),
														})
													}
													type="number"
													value={Number.isFinite(model.maxOutputTokens) ? model.maxOutputTokens : ""}
												/>
											</label>
										</div>
										<div className="model-custom-capability-row">
											<span>{t("Image input")}</span>
											<SettingsSwitch
												checked={model.imageInput}
												disabled={busy}
												id={`image-input-${model.key}`}
												label={t("Image input")}
												onChange={(imageInput) => updateCustomModel(index, { ...model, imageInput })}
											/>
										</div>
										<ModelReasoningEditor
											api={customDraft.api}
											disabled={busy}
											id={`${fieldId}-reasoning-${model.key}`}
											model={model}
											onChange={(patch) => updateCustomModel(index, { ...model, ...patch })}
										/>
									</div>
								) : null}
							</div>
						);
					})
				)}
			</div>
		</SettingsCard>
	);
}
