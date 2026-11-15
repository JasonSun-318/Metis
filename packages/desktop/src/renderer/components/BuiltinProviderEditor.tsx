import type { ModelSettingsProviderView, ModelSettingsView, ThinkingSelectionView } from "@metis/app-protocol";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { CheckCircle, Key, X, XCircle } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { MenuSelect } from "./MenuSelect.tsx";
import { ModelCatalog } from "./ModelCatalog.tsx";
import type { ProviderDraft, ProviderSection } from "./model-provider-draft.ts";
export function BuiltinProviderEditor({
	draft,
	requestCloseEditor,
	providerDialogRef,
	saveProvider,
	selectedProvider,
	busy,
	providerNavigation,
	fieldId,
	providerSection,
	setDraft,
	connectionTestModelId,
	setConnectionTestModelId,
	setDefaultThinking,
	defaultThinkingOptions,
	providerDefaultThinking,
	saveDefaults,
	operation,
	settings,
	runUpdate,
	setConfirmRemoval,
	testConnection,
	serverReady,
	confirmRemoval,
	error,
	notice,
	testNotice,
}: {
	readonly draft: ProviderDraft;
	readonly requestCloseEditor: () => void;
	readonly providerDialogRef: RefObject<HTMLDialogElement | null>;
	readonly saveProvider: (credentialAction?: "set" | "remove") => Promise<void>;
	readonly selectedProvider: ModelSettingsProviderView | undefined;
	readonly busy: boolean;
	readonly providerNavigation: ReactNode;
	readonly fieldId: string;
	readonly providerSection: ProviderSection;
	readonly setDraft: Dispatch<SetStateAction<ProviderDraft | null>>;
	readonly connectionTestModelId: string;
	readonly setConnectionTestModelId: Dispatch<SetStateAction<string>>;
	readonly setDefaultThinking: Dispatch<SetStateAction<ThinkingSelectionView>>;
	readonly defaultThinkingOptions: { value: ThinkingSelectionView; label: string }[];
	readonly providerDefaultThinking: ThinkingSelectionView;
	readonly saveDefaults: () => Promise<void>;
	readonly operation: "save" | "test" | "defaults" | "remove" | null;
	readonly settings: ModelSettingsView | null;
	readonly runUpdate: (
		mutation: Parameters<MetisDesktopApi["updateModelSettings"]>[0]["mutation"],
		success: string,
		action?: "save" | "defaults" | "remove",
	) => Promise<ModelSettingsView | null>;
	readonly setConfirmRemoval: Dispatch<SetStateAction<"provider" | "credentials" | null>>;
	readonly testConnection: () => Promise<void>;
	readonly serverReady: boolean;
	readonly confirmRemoval: "provider" | "credentials" | null;
	readonly error: string | null;
	readonly notice: string | null;
	readonly testNotice: ReactNode;
}) {
	const { t } = useTranslation();
	return (
		/* biome-ignore lint/a11y/useKeyWithClickEvents: Only a native dialog backdrop click dismisses here; Escape is handled by onCancel. */
		<dialog
			aria-label={t("Configure {{provider}}", { provider: draft.name })}
			className="model-provider-dialog model-built-in-provider-dialog"
			onCancel={(event) => {
				event.preventDefault();
				requestCloseEditor();
			}}
			onClick={(event) => {
				if (event.target === event.currentTarget) requestCloseEditor();
			}}
			ref={providerDialogRef}
		>
			<div className="model-provider-dialog-content">
				<form
					className="model-provider-editor"
					onSubmit={(event) => {
						event.preventDefault();
						void saveProvider();
					}}
				>
					<header className="model-provider-editor-header">
						<div>
							<h2>{draft.name}</h2>
							<p>
								{t("Add the provider API key. Endpoint, protocol, and model catalog are already configured.")}
							</p>
						</div>
						<div className="model-provider-dialog-heading-actions">
							{selectedProvider ? (
								<span className={selectedProvider.auth.configured ? "configured" : ""}>
									{selectedProvider.auth.configured ? (
										<CheckCircle aria-hidden="true" size={iconSize.md} />
									) : (
										<Key aria-hidden="true" size={iconSize.md} />
									)}
									{selectedProvider.auth.configured ? t("Configured") : t("Not configured")}
								</span>
							) : null}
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
							{selectedProvider?.auth.configured ? (
								<div className="model-saved-credential">
									<span>{t("Saved API key")}</span>
									<code>••••••••••••</code>
								</div>
							) : null}
							<label className="model-api-key-field">
								<span>{t("API key")}</span>
								<input
									aria-describedby="model-auth-source"
									autoComplete="off"
									onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
									placeholder={
										selectedProvider?.auth.configured
											? t("Enter a new key to replace the saved credential")
											: "sk-…"
									}
									type="password"
									value={draft.apiKey}
								/>
							</label>
							<p className="model-auth-source" id="model-auth-source">
								{selectedProvider?.auth.configured
									? selectedProvider.auth.source === "environment"
										? t("Configured by environment: {{source}}", {
												source: selectedProvider.auth.label ?? t("environment"),
											})
										: t("Credential is stored locally by Metis.")
									: t("This provider is unavailable until credentials are configured.")}
							</p>

							{selectedProvider?.models.length ? (
								<label htmlFor={`${fieldId}-test-model`}>
									<span>{t("Test model")}</span>
									<MenuSelect
										id={`${fieldId}-test-model`}
										ariaLabel={t("Test model")}
										value={connectionTestModelId}
										disabled={busy}
										options={selectedProvider.models.map((model) => ({
											value: model.modelId,
											label: model.name,
										}))}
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
							id={`${fieldId}-defaults-panel`}
							aria-labelledby={`${fieldId}-defaults-tab`}
							hidden={providerSection !== "defaults"}
							inert={providerSection !== "defaults"}
							aria-hidden={providerSection !== "defaults"}
						>
							{!selectedProvider?.auth.configured ? (
								<p>{t("Save this provider before choosing a default model.")}</p>
							) : null}

							{selectedProvider?.auth.configured && selectedProvider.models.length > 0 ? (
								<div className="model-use-section">
									<div>
										<h2>{t("Default model")}</h2>
										<p>{t("Choose the model and reasoning effort used for new tasks.")}</p>
									</div>
									<div className="model-use-row">
										<label htmlFor={`${fieldId}-select-0`}>
											<span>{t("Model")}</span>
											<MenuSelect
												id={`${fieldId}-select-0`}
												ariaLabel={t("Default model")}
												disabled={busy}
												onChange={(testModelId) => setDraft({ ...draft, testModelId })}
												options={selectedProvider.models.map((model) => ({
													value: model.modelId,
													label: model.name,
												}))}
												value={draft.testModelId}
											/>
										</label>
										<label htmlFor={`${fieldId}-select-1`}>
											<span>{t("Default reasoning")}</span>
											<MenuSelect
												id={`${fieldId}-select-1`}
												ariaLabel={t("Default reasoning")}
												disabled={busy}
												onChange={setDefaultThinking}
												options={defaultThinkingOptions}
												value={providerDefaultThinking}
											/>
										</label>
										<button
											className="settings-primary-button"
											disabled={busy || !draft.testModelId}
											onClick={saveDefaults}
											type="button"
										>
											{operation === "defaults" ? t("Saving…") : t("Set as default for new tasks")}
										</button>
									</div>
									<div className="general-setting-row">
										<div className="general-setting-copy">
											<span>{t("Generate session titles with the model")}</span>
											<p>
												{t(
													"Use the default model to title new sessions. Turning this off uses the first message as the title.",
												)}
											</p>
										</div>
										<div className="general-setting-control">
											<label className="web-search-toggle">
												<span className="sr-only">{t("Generate session titles with the model")}</span>
												<input
													aria-checked={settings?.autoSessionTitle ?? true}
													aria-label={t("Generate session titles with the model")}
													checked={settings?.autoSessionTitle ?? true}
													disabled={busy || settings === null}
													onChange={(event) =>
														void runUpdate(
															{ type: "set_auto_session_title", enabled: event.target.checked },
															t("Session title preference saved"),
															"defaults",
														)
													}
													role="switch"
													type="checkbox"
												/>
												<span aria-hidden="true" className="web-search-toggle-track" />
											</label>
										</div>
									</div>
								</div>
							) : null}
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
							{selectedProvider ? (
								<ModelCatalog key={selectedProvider.provider} models={selectedProvider.models} />
							) : null}
						</div>
					</div>
					<footer className="model-provider-editor-footer">
						<div className="settings-form-actions">
							{selectedProvider?.auth.source === "stored" || selectedProvider?.auth.source === "oauth" ? (
								<button
									className="settings-danger-button"
									disabled={busy}
									onClick={() => setConfirmRemoval("credentials")}
									type="button"
								>
									{t("Clear credentials")}
								</button>
							) : null}
							{selectedProvider?.auth.configured && selectedProvider.models.length > 0 ? (
								<button
									className="settings-secondary-button"
									disabled={busy || Boolean(draft.apiKey.trim())}
									onClick={() => void testConnection()}
									title={t("Tests the saved key and selected model. Model calls may incur usage charges.")}
									type="button"
								>
									{operation === "test" ? t("Testing…") : t("Test connection")}
								</button>
							) : null}
							<button
								className="settings-primary-button"
								disabled={busy || !serverReady || !draft.apiKey.trim()}
								type="submit"
							>
								{operation === "save" ? t("Saving…") : t("Save API key")}
							</button>
						</div>
						{confirmRemoval === "credentials" ? (
							<div className="model-removal-confirm" role="alert">
								<p>{t("Clear the saved key for this provider?")}</p>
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
										void saveProvider("remove");
									}}
								>
									{t("Confirm clear credentials")}
								</button>
							</div>
						) : null}
						{draft.apiKey.trim() ? <p>{t("Save the new key before testing the connection.")}</p> : null}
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
					</footer>
					{testNotice}
				</form>
			</div>
		</dialog>
	);
}
