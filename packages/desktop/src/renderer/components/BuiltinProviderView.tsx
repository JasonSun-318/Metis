import type { ModelSettingsProviderView } from "@metis/app-protocol";
import { type Dispatch, type ReactNode, type SetStateAction, useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle, Key, XCircle } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { ModelCatalog } from "./ModelCatalog.tsx";
import type { ProviderDraft } from "./model-provider-draft.ts";
import { SettingsCard, SettingsSecretInput, SettingsSection, SettingsSubViewHeader } from "./SettingsPrimitives.tsx";

export function BuiltinProviderView({
	busy,
	confirmRemoval,
	defaultModelId,
	draft,
	error,
	notice,
	onBack,
	onSetDefault,
	onTestModel,
	operation,
	saveProvider,
	selectedProvider,
	serverReady,
	setConfirmRemoval,
	setDraft,
	testingModelId,
	testNotice,
}: {
	readonly busy: boolean;
	readonly confirmRemoval: "provider" | "credentials" | null;
	readonly defaultModelId: string | null;
	readonly draft: ProviderDraft;
	readonly error: string | null;
	readonly notice: string | null;
	readonly onBack: () => void;
	readonly onSetDefault: (modelId: string) => void;
	readonly onTestModel: (modelId: string) => void;
	readonly operation: "save" | "test" | "defaults" | "remove" | null;
	readonly saveProvider: (credentialAction?: "set" | "remove") => Promise<void>;
	readonly selectedProvider: ModelSettingsProviderView | undefined;
	readonly serverReady: boolean;
	readonly setConfirmRemoval: Dispatch<SetStateAction<"provider" | "credentials" | null>>;
	readonly setDraft: Dispatch<SetStateAction<ProviderDraft | null>>;
	readonly testingModelId: string | null;
	readonly testNotice: ReactNode;
}) {
	const { t } = useTranslation();
	const keyInputId = useId();
	const apiKeyRef = useRef<HTMLInputElement>(null);
	const configured = Boolean(selectedProvider?.auth.configured);
	const hasUnsavedKey = Boolean(draft.apiKey.trim());
	const defaultTestModelId =
		(defaultModelId && selectedProvider?.models.some((model) => model.modelId === defaultModelId)
			? defaultModelId
			: selectedProvider?.models[0]?.modelId) ?? "";

	useEffect(() => {
		if (draft.provider) apiKeyRef.current?.focus();
	}, [draft.provider]);

	return (
		<section
			aria-label={t("Configure {{provider}}", { provider: draft.name })}
			className="settings-page model-settings-page model-subview model-builtin-provider-view"
			data-model-view="builtin"
			data-provider-id={draft.provider}
			data-settings-layout="wide"
		>
			<SettingsSubViewHeader
				backAriaLabel={t("Back to models")}
				backLabel={t("Models")}
				busy={busy}
				onBack={onBack}
				title={draft.name}
				trailing={
					<>
						<span className={`settings-status-pill ${configured ? "is-configured" : ""}`}>
							{configured ? (
								<CheckCircle aria-hidden="true" size={iconSize.sm} />
							) : (
								<Key aria-hidden="true" size={iconSize.sm} />
							)}
							{configured ? t("Configured") : t("Not configured")}
						</span>
						{configured && selectedProvider?.auth.source === "environment" && selectedProvider.auth.label ? (
							<span className="settings-status-pill">{selectedProvider.auth.label}</span>
						) : null}
					</>
				}
			/>

			<SettingsSection id="builtin-connection" title={t("Connection")}>
				<SettingsCard className="model-connection-card">
					{configured ? (
						<div className="model-saved-credential-row">
							<div className="model-saved-credential-meta">
								<span>{t("Saved API key")}</span>
								<code>••••••••••••</code>
							</div>
							<div className="model-saved-credential-actions">
								{defaultTestModelId ? (
									<button
										className="settings-secondary-button"
										disabled={busy || hasUnsavedKey}
										onClick={() => onTestModel(defaultTestModelId)}
										title={t("Tests the saved key and selected model. Model calls may incur usage charges.")}
										type="button"
									>
										{operation === "test" && testingModelId === defaultTestModelId
											? t("Testing…")
											: t("Test connection")}
									</button>
								) : null}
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
							</div>
						</div>
					) : null}

					{confirmRemoval === "credentials" ? (
						<div className="model-removal-confirm" role="alert">
							<p>{t("Clear the saved key for this provider?")}</p>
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
									void saveProvider("remove");
								}}
								type="button"
							>
								{t("Confirm clear credentials")}
							</button>
						</div>
					) : null}

					<form
						className="model-builtin-key-form"
						onSubmit={(event) => {
							event.preventDefault();
							void saveProvider();
						}}
					>
						<label className="model-api-key-field" htmlFor={keyInputId}>
							<span>{t("API key")}</span>
							<SettingsSecretInput
								autoComplete="off"
								disabled={busy}
								hideLabel={t("Hide API key")}
								id={keyInputId}
								inputRef={apiKeyRef}
								onChange={(apiKey) => setDraft({ ...draft, apiKey })}
								placeholder={configured ? t("Enter a new key to replace the saved credential") : "sk-…"}
								showLabel={t("Show API key")}
								value={draft.apiKey}
							/>
						</label>
						<button
							className="settings-primary-button"
							disabled={busy || !serverReady || !hasUnsavedKey}
							type="submit"
						>
							{operation === "save" ? t("Saving…") : t("Save API key")}
						</button>
					</form>

					{hasUnsavedKey ? (
						<p className="model-inline-hint">{t("Save the new key before testing the connection.")}</p>
					) : null}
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
				</SettingsCard>
			</SettingsSection>

			{selectedProvider ? (
				<SettingsCard className="model-catalog-card">
					<ModelCatalog
						busy={busy}
						canTest={configured && !hasUnsavedKey}
						configured={configured}
						defaultModelId={defaultModelId}
						key={selectedProvider.provider}
						models={selectedProvider.models}
						onSetDefault={onSetDefault}
						onTestModel={onTestModel}
						testingModelId={testingModelId}
					/>
				</SettingsCard>
			) : null}
			{testNotice}
		</section>
	);
}
