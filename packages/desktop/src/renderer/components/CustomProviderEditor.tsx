import type { ModelSettingsProviderView, ThinkingSelectionView } from "@metis/app-protocol";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { CaretRight, CheckCircle, Plus, Trash, X, XCircle } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { MenuSelect } from "./MenuSelect.tsx";
import { type DiscoveredModel, ModelDiscovery } from "./ModelDiscovery.tsx";
import { ModelReasoningEditor } from "./ModelReasoningEditor.tsx";
import {
	API_FORMATS,
	type CustomModelDraft,
	type CustomProviderDraft,
	newCustomModelDraft,
	type ProviderSection,
} from "./model-provider-draft.ts";
export function CustomProviderEditor({
	requestCloseEditor,
	customDialogRef,
	saveCustomProvider,
	customDraft,
	busy,
	providerNavigation,
	fieldId,
	providerSection,
	setCustomDraft,
	connectionTestModelId,
	setConnectionTestModelId,
	api,
	savedCustom,
	addDiscovered,
	setExpandedModelKey,
	expandedModelKey,
	removeCustomModel,
	updateCustomModel,
	customDirty,
	setDefaultThinking,
	customThinkingOptions,
	customDefaultThinking,
	saveCustomDefaults,
	operation,
	error,
	notice,
	confirmRemoval,
	setConfirmRemoval,
	removeCustomProvider,
	testCustomConnection,
	serverReady,
	testNotice,
}: {
	readonly requestCloseEditor: () => void;
	readonly customDialogRef: RefObject<HTMLDialogElement | null>;
	readonly saveCustomProvider: () => Promise<void>;
	readonly customDraft: CustomProviderDraft;
	readonly busy: boolean;
	readonly providerNavigation: ReactNode;
	readonly fieldId: string;
	readonly providerSection: ProviderSection;
	readonly setCustomDraft: Dispatch<SetStateAction<CustomProviderDraft | null>>;
	readonly connectionTestModelId: string;
	readonly setConnectionTestModelId: Dispatch<SetStateAction<string>>;
	readonly api: Pick<
		MetisDesktopApi,
		"getModelSettings" | "updateModelSettings" | "testModelConnection" | "discoverModels"
	>;
	readonly savedCustom: ModelSettingsProviderView | undefined;
	readonly addDiscovered: (found: readonly DiscoveredModel[]) => void;
	readonly setExpandedModelKey: Dispatch<SetStateAction<string | null>>;
	readonly expandedModelKey: string | null;
	readonly removeCustomModel: (index: number) => void;
	readonly updateCustomModel: (index: number, model: CustomModelDraft) => void;
	readonly customDirty: boolean;
	readonly setDefaultThinking: Dispatch<SetStateAction<ThinkingSelectionView>>;
	readonly customThinkingOptions: { value: ThinkingSelectionView; label: string }[];
	readonly customDefaultThinking: ThinkingSelectionView;
	readonly saveCustomDefaults: () => Promise<void>;
	readonly operation: "save" | "test" | "defaults" | "remove" | null;
	readonly error: string | null;
	readonly notice: string | null;
	readonly confirmRemoval: "provider" | "credentials" | null;
	readonly setConfirmRemoval: Dispatch<SetStateAction<"provider" | "credentials" | null>>;
	readonly removeCustomProvider: () => Promise<void>;
	readonly testCustomConnection: () => Promise<void>;
	readonly serverReady: boolean;
	readonly testNotice: ReactNode;
}) {
	const { t } = useTranslation();
	return (
		/* biome-ignore lint/a11y/useKeyWithClickEvents: Only a native dialog backdrop click dismisses here; Escape is handled by onCancel. */
		<dialog
			aria-label={t("Custom provider")}
			className="model-provider-dialog model-custom-provider-dialog"
			onCancel={(event) => {
				event.preventDefault();
				requestCloseEditor();
			}}
			onClick={(event) => {
				if (event.target === event.currentTarget) requestCloseEditor();
			}}
			ref={customDialogRef}
		>
			<div className="model-provider-dialog-content">
				<form
					className="model-provider-editor"
					onSubmit={(event) => {
						event.preventDefault();
						void saveCustomProvider();
					}}
				>
					<header className="model-provider-editor-header">
						<div>
							<h2>{customDraft.provider ? customDraft.name : t("Custom provider")}</h2>
							<p>{t("Configure the connection, then manage models and defaults.")}</p>
						</div>
						<div className="model-provider-dialog-heading-actions">
							<button
								aria-label={t("Close provider settings")}
								className="model-provider-dialog-close"
								disabled={busy}
								onClick={requestCloseEditor}
								type="button"
							>
								<X aria-hidden="true" size={iconSize.xl} />
							</button>
						</div>
					</header>
					{providerNavigation}
					<div className="model-provider-editor-body">
						<div
							className="model-provider-section"
							role="tabpanel"
							id={`${fieldId}-connection-panel`}
							aria-labelledby={`${fieldId}-connection-tab`}
							hidden={providerSection !== "connection"}
							inert={providerSection !== "connection"}
							aria-hidden={providerSection !== "connection"}
						>
							<div className="model-custom-provider-fields">
								<label className="model-api-key-field">
									<span>{t("Provider name")}</span>
									<input
										autoComplete="off"
										disabled={busy}
										onChange={(event) => setCustomDraft({ ...customDraft, name: event.target.value })}
										placeholder="my-provider"
										type="text"
										value={customDraft.name}
									/>
								</label>
								<label className="model-api-key-field">
									<span>{t("Base URL")}</span>
									<input
										autoComplete="off"
										disabled={busy}
										onChange={(event) => setCustomDraft({ ...customDraft, baseUrl: event.target.value })}
										placeholder="https://api.example.com/v1"
										type="text"
										value={customDraft.baseUrl}
									/>
								</label>
								<label htmlFor={`${fieldId}-select-2`} className="model-api-key-field">
									<span>{t("API format")}</span>
									<MenuSelect
										id={`${fieldId}-select-2`}
										ariaLabel={t("API format")}
										disabled={busy}
										onChange={(api) => setCustomDraft({ ...customDraft, api })}
										options={API_FORMATS.map((format) => ({
											value: format.value,
											label: t(format.label),
										}))}
										value={customDraft.api}
									/>
								</label>
								<label className="model-api-key-field">
									<span>{t("API key")}</span>
									<input
										autoComplete="off"
										disabled={busy}
										onChange={(event) => setCustomDraft({ ...customDraft, apiKey: event.target.value })}
										placeholder="sk-…"
										type="password"
										value={customDraft.apiKey}
									/>
								</label>
							</div>

							{customDraft.provider && customDraft.models.length > 0 ? (
								<label htmlFor={`${fieldId}-test-model`}>
									<span>{t("Test model")}</span>
									<MenuSelect
										id={`${fieldId}-test-model`}
										ariaLabel={t("Test model")}
										value={connectionTestModelId}
										disabled={busy}
										options={customDraft.models
											.filter((model) => model.modelId.trim())
											.map((model) => ({ value: model.modelId, label: model.name || model.modelId }))}
										onChange={setConnectionTestModelId}
									/>
								</label>
							) : null}
							<p className="model-provider-test-hint">
								{t("Tests use the saved configuration and the model's lowest available reasoning level.")}
							</p>
						</div>
						<div
							className="model-provider-section"
							role="tabpanel"
							id={`${fieldId}-models-panel`}
							aria-labelledby={`${fieldId}-models-tab`}
							hidden={providerSection !== "models"}
							inert={providerSection !== "models"}
							aria-hidden={providerSection !== "models"}
						>
							<ModelDiscovery
								api={api}
								connection={{
									...(customDraft.provider ? { provider: customDraft.provider } : {}),
									baseUrl: customDraft.baseUrl,
									api: customDraft.api,
									...(customDraft.apiKey.trim() ? { apiKey: customDraft.apiKey.trim() } : {}),
								}}
								configured={Boolean(savedCustom?.auth.configured)}
								existingIds={customDraft.models.map((model) => model.modelId.trim())}
								disabled={busy}
								onAdd={addDiscovered}
							/>
							<div className="model-custom-models">
								<div className="model-custom-models-heading">
									<span>{t("Models")}</span>
									<button
										className="settings-secondary-button"
										disabled={busy}
										onClick={() => {
											const model = newCustomModelDraft();
											setCustomDraft({ ...customDraft, models: [...customDraft.models, model] });
											setExpandedModelKey(model.key);
										}}
										type="button"
									>
										<Plus aria-hidden="true" size={iconSize.md} />
										{t("Add model")}
									</button>
								</div>
								{customDraft.models.map((model, index) => (
									<details
										className="model-custom-model-row"
										key={model.key}
										open={expandedModelKey === model.key}
									>
										{/* biome-ignore lint/a11y/noStaticElementInteractions: Native summary supports keyboard activation; state limits expansion to one model. */}
										<summary
											className="model-custom-model-summary"
											onClick={(event) => {
												event.preventDefault();
												setExpandedModelKey(expandedModelKey === model.key ? null : model.key);
											}}
										>
											<div>
												<strong>{model.name || model.modelId || t("New model")}</strong>
												<span>{model.modelId || t("Enter a model ID to get started.")}</span>
											</div>
											<CaretRight aria-hidden="true" size={iconSize.md} />
										</summary>
										<div className="model-custom-model-detail">
											<button
												aria-label={t("Remove model")}
												className="model-custom-model-remove"
												disabled={busy || customDraft.models.length === 1}
												onClick={() => removeCustomModel(index)}
												type="button"
											>
												<Trash aria-hidden="true" size={iconSize.lg} />
											</button>
											<div className="model-custom-model-fields model-custom-model-identity">
												<label>
													<span>{t("Model ID")}</span>
													<input
														autoComplete="off"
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
											<details className="model-advanced-settings">
												<summary>{t("Advanced model settings")}</summary>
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
												<div className="model-custom-model-options">
													<label className="model-custom-model-capability">
														<input
															aria-label={t("Image input")}
															checked={model.imageInput}
															disabled={busy}
															onChange={(event) =>
																updateCustomModel(index, {
																	...model,
																	imageInput: event.target.checked,
																})
															}
															type="checkbox"
														/>
														<span>{t("Image input")}</span>
													</label>
												</div>
											</details>
											<ModelReasoningEditor
												id={`${fieldId}-reasoning-${model.key}`}
												model={model}
												api={customDraft.api}
												disabled={busy}
												onChange={(patch) => updateCustomModel(index, { ...model, ...patch })}
											/>
										</div>
									</details>
								))}
							</div>
						</div>
						<div
							className="model-provider-section"
							role="tabpanel"
							id={`${fieldId}-defaults-panel`}
							aria-labelledby={`${fieldId}-defaults-tab`}
							hidden={providerSection !== "defaults"}
							inert={providerSection !== "defaults"}
							aria-hidden={providerSection !== "defaults"}
						>
							{!customDraft.provider ? <p>{t("Save this provider before choosing a default model.")}</p> : null}

							{customDraft.provider && customDirty ? (
								<p>{t("Save your changes before testing or changing defaults.")}</p>
							) : null}
							{customDraft.provider && customDraft.models.length > 0 ? (
								<div className="model-use-section">
									<div>
										<h2>{t("Default model")}</h2>
										<p>{t("Choose the model and reasoning effort used for new tasks.")}</p>
									</div>
									<div className="model-use-row">
										<label htmlFor={`${fieldId}-select-4`}>
											<span>{t("Model")}</span>
											<MenuSelect
												id={`${fieldId}-select-4`}
												ariaLabel={t("Default model")}
												disabled={busy}
												onChange={(testModelId) => setCustomDraft({ ...customDraft, testModelId })}
												options={customDraft.models
													.filter((model) => model.modelId.trim() !== "")
													.map((model) => ({
														value: model.modelId,
														label: model.name || model.modelId,
													}))}
												value={customDraft.testModelId || customDraft.models[0]?.modelId}
											/>
										</label>
										<label htmlFor={`${fieldId}-select-5`}>
											<span>{t("Default reasoning")}</span>
											<MenuSelect
												id={`${fieldId}-select-5`}
												ariaLabel={t("Default reasoning")}
												disabled={busy}
												onChange={setDefaultThinking}
												options={customThinkingOptions}
												value={customDefaultThinking}
											/>
										</label>
										<button
											className="settings-primary-button"
											disabled={busy || customDirty || !customDraft.testModelId}
											onClick={saveCustomDefaults}
											type="button"
										>
											{operation === "defaults" ? t("Saving…") : t("Set as default for new tasks")}
										</button>
									</div>
								</div>
							) : null}
						</div>
					</div>
					<footer className="model-provider-editor-footer">
						{error ? (
							<p className="settings-action-message error" role="alert">
								<XCircle aria-hidden="true" size={iconSize.lg} />
								{error}
							</p>
						) : null}
						{notice ? (
							<output className="status-paragraph settings-action-message">
								<CheckCircle aria-hidden="true" size={iconSize.lg} />
								{notice}
							</output>
						) : null}
						{confirmRemoval === "provider" ? (
							<div className="model-removal-confirm" role="alert">
								<p>{t("Remove this custom provider and its model configuration?")}</p>
								<button
									className="settings-secondary-button"
									type="button"
									disabled={busy}
									onClick={() => setConfirmRemoval(null)}
								>
									{t("Cancel")}
								</button>
								<button
									className="settings-danger-button"
									type="button"
									disabled={busy}
									onClick={() => {
										setConfirmRemoval(null);
										void removeCustomProvider();
									}}
								>
									{t("Confirm remove provider")}
								</button>
							</div>
						) : null}
						<div className="settings-form-actions">
							{customDraft.provider && providerSection === "connection" ? (
								<button
									className="settings-danger-button"
									disabled={busy}
									onClick={() => setConfirmRemoval("provider")}
									type="button"
								>
									{t("Remove provider")}
								</button>
							) : null}
							{providerSection === "connection" && customDraft.provider && connectionTestModelId ? (
								<button
									className="settings-secondary-button"
									disabled={busy || customDirty}
									onClick={() => void testCustomConnection()}
									title={t("Tests the saved configuration. Model calls may incur usage charges.")}
									type="button"
								>
									{operation === "test" ? t("Testing…") : t("Test connection")}
								</button>
							) : null}
							{providerSection === "defaults" && !customDirty ? (
								<button
									className="settings-secondary-button"
									type="button"
									disabled={busy}
									onClick={requestCloseEditor}
								>
									{t("Close")}
								</button>
							) : (
								<button
									className="settings-primary-button"
									disabled={busy || !serverReady || !customDirty}
									type="submit"
								>
									{operation === "save" ? t("Saving…") : t("Save provider")}
								</button>
							)}
						</div>
					</footer>
					{testNotice}
				</form>
			</div>
		</dialog>
	);
}
