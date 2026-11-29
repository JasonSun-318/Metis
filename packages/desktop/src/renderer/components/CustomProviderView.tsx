import type { ModelSettingsProviderView } from "@metis/app-protocol";
import { type Dispatch, type ReactNode, type SetStateAction, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { CheckCircle, XCircle } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { CustomModelManager } from "./CustomModelManager.tsx";
import { MenuSelect } from "./MenuSelect.tsx";
import type { DiscoveredModel } from "./ModelDiscovery.tsx";
import { API_FORMATS, type CustomModelDraft, type CustomProviderDraft } from "./model-provider-draft.ts";
import { SettingsCard, SettingsSecretInput, SettingsSection, SettingsSubViewHeader } from "./SettingsPrimitives.tsx";

export function CustomProviderView({
	addDiscovered,
	api,
	busy,
	confirmRemoval,
	customDirty,
	customDraft,
	defaultModelId,
	error,
	expandedModelKey,
	fieldId,
	notice,
	onBack,
	onSetDefault,
	onTestModel,
	operation,
	quickModelId,
	removeCustomModel,
	removeCustomProvider,
	saveCustomProvider,
	savedCustom,
	serverReady,
	setConfirmRemoval,
	setCustomDraft,
	setExpandedModelKey,
	setQuickModelId,
	testingModelId,
	testNotice,
	updateCustomModel,
}: {
	readonly addDiscovered: (found: readonly DiscoveredModel[]) => void;
	readonly api: Pick<MetisDesktopApi, "discoverModels">;
	readonly busy: boolean;
	readonly confirmRemoval: "provider" | "credentials" | null;
	readonly customDirty: boolean;
	readonly customDraft: CustomProviderDraft;
	readonly defaultModelId: string | null;
	readonly error: string | null;
	readonly expandedModelKey: string | null;
	readonly fieldId: string;
	readonly notice: string | null;
	readonly onBack: () => void;
	readonly onSetDefault: (modelId: string) => void;
	readonly onTestModel: (modelId: string) => void;
	readonly operation: "save" | "test" | "defaults" | "remove" | null;
	readonly quickModelId: string;
	readonly removeCustomModel: (index: number) => void;
	readonly removeCustomProvider: () => Promise<void>;
	readonly saveCustomProvider: () => Promise<void>;
	readonly savedCustom: ModelSettingsProviderView | undefined;
	readonly serverReady: boolean;
	readonly setConfirmRemoval: Dispatch<SetStateAction<"provider" | "credentials" | null>>;
	readonly setCustomDraft: Dispatch<SetStateAction<CustomProviderDraft | null>>;
	readonly setExpandedModelKey: Dispatch<SetStateAction<string | null>>;
	readonly setQuickModelId: Dispatch<SetStateAction<string>>;
	readonly testingModelId: string | null;
	readonly testNotice: ReactNode;
	readonly updateCustomModel: (index: number, model: CustomModelDraft) => void;
}) {
	const { t } = useTranslation();
	const nameInputRef = useRef<HTMLInputElement>(null);
	const isExisting = Boolean(customDraft.provider);
	const defaultTestModelId =
		(defaultModelId && savedCustom?.models.some((model) => model.modelId === defaultModelId)
			? defaultModelId
			: savedCustom?.models[0]?.modelId) ?? "";

	useEffect(() => {
		if (!isExisting) nameInputRef.current?.focus();
	}, [isExisting]);

	return (
		<section
			aria-label={isExisting ? customDraft.name : t("Custom provider")}
			className="settings-page model-settings-page model-subview model-custom-provider-view"
			data-model-view="custom"
			data-provider-id={customDraft.provider || "new"}
			data-settings-layout="wide"
		>
			<SettingsSubViewHeader
				backAriaLabel={t("Back to models")}
				backLabel={t("Models")}
				busy={busy}
				onBack={onBack}
				title={isExisting ? customDraft.name || customDraft.provider : t("New custom provider")}
				trailing={
					<>
						<span className="settings-status-pill">{t("Custom")}</span>
						{isExisting && defaultTestModelId ? (
							<button
								className="settings-secondary-button"
								disabled={busy || customDirty}
								onClick={() => onTestModel(defaultTestModelId)}
								title={t("Tests the saved configuration. Model calls may incur usage charges.")}
								type="button"
							>
								{operation === "test" && testingModelId === defaultTestModelId
									? t("Testing…")
									: t("Test connection")}
							</button>
						) : null}
						{isExisting ? (
							<button
								className="settings-danger-button"
								disabled={busy}
								onClick={() => setConfirmRemoval("provider")}
								type="button"
							>
								{t("Remove provider")}
							</button>
						) : null}
					</>
				}
			/>

			{confirmRemoval === "provider" ? (
				<div className="model-removal-confirm" role="alert">
					<p>{t("Remove this custom provider and its model configuration?")}</p>
					<button
						className="settings-secondary-button"
						disabled={busy}
						onClick={() => setConfirmRemoval(null)}
						type="button"
					>
						{t("Cancel")}
					</button>
					<button
						className="settings-danger-button"
						disabled={busy}
						onClick={() => {
							setConfirmRemoval(null);
							void removeCustomProvider();
						}}
						type="button"
					>
						{t("Confirm remove provider")}
					</button>
				</div>
			) : null}

			<form
				className="model-custom-provider-form"
				onSubmit={(event) => {
					event.preventDefault();
					void saveCustomProvider();
				}}
			>
				<SettingsSection id="custom-connection" title={t("Connection")}>
					<SettingsCard className="model-connection-card">
						<div className="model-custom-connection-grid">
							<label className="model-api-key-field">
								<span>{t("Provider name")}</span>
								<input
									autoComplete="off"
									disabled={busy}
									onChange={(event) => setCustomDraft({ ...customDraft, name: event.target.value })}
									placeholder="my-provider"
									ref={nameInputRef}
									type="text"
									value={customDraft.name}
								/>
							</label>
							<label className="model-api-key-field" htmlFor={`${fieldId}-custom-api`}>
								<span>{t("API format")}</span>
								<MenuSelect
									ariaLabel={t("API format")}
									disabled={busy}
									id={`${fieldId}-custom-api`}
									onChange={(apiFormat) => setCustomDraft({ ...customDraft, api: apiFormat })}
									options={API_FORMATS.map((format) => ({
										value: format.value,
										label: t(format.label),
									}))}
									value={customDraft.api}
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
							<label className="model-api-key-field" htmlFor={`${fieldId}-custom-api-key`}>
								<span>{t("API key")}</span>
								<SettingsSecretInput
									autoComplete="off"
									disabled={busy}
									hideLabel={t("Hide API key")}
									id={`${fieldId}-custom-api-key`}
									onChange={(apiKey) => setCustomDraft({ ...customDraft, apiKey })}
									placeholder={savedCustom?.auth.configured ? t("Leave blank to keep the saved key") : "sk-…"}
									showLabel={t("Show API key")}
									value={customDraft.apiKey}
								/>
							</label>
						</div>
					</SettingsCard>
				</SettingsSection>

				<CustomModelManager
					addDiscovered={addDiscovered}
					api={api}
					busy={busy}
					customDirty={customDirty}
					customDraft={customDraft}
					defaultModelId={defaultModelId}
					expandedModelKey={expandedModelKey}
					fieldId={fieldId}
					onSetDefault={onSetDefault}
					onTestModel={onTestModel}
					quickModelId={quickModelId}
					removeCustomModel={removeCustomModel}
					savedCustom={savedCustom}
					setCustomDraft={setCustomDraft}
					setExpandedModelKey={setExpandedModelKey}
					setQuickModelId={setQuickModelId}
					testingModelId={testingModelId}
					updateCustomModel={updateCustomModel}
				/>

				<footer className="model-subview-footer">
					<div className="model-subview-footer-messages">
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
					</div>
					<div className="model-subview-footer-actions">
						<button className="settings-secondary-button" disabled={busy} onClick={onBack} type="button">
							{customDirty ? t("Cancel") : t("Close")}
						</button>
						<button
							className="settings-primary-button"
							disabled={busy || !serverReady || !customDirty}
							type="submit"
						>
							{operation === "save" ? t("Saving…") : t("Save provider")}
						</button>
					</div>
				</footer>
			</form>
			{testNotice}
		</section>
	);
}
