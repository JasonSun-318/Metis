import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import {
	CONTENT_FONT_SIZE_OPTIONS,
	type ContentFontSizePreference,
	type GeneralPreferences,
	PROSE_FONT_OPTIONS,
	type ProseFontPreference,
	proseFontStack,
} from "../general-preferences.ts";
import type { DesktopUpdateControls } from "../hooks/use-desktop-update.ts";
import { APP_LOCALES, type AppLocale, setLocale } from "../i18n.ts";
import { ChatCircle, Check, Code, Desktop, Moon, Sun } from "../icons.tsx";
import { APP_THEMES, type AppTheme } from "../theme.ts";
import { iconSize } from "../ui/icon-size.ts";
import type { WorkMode } from "../work-mode.ts";
import { MenuSelect } from "./MenuSelect.tsx";
import { ReleaseNotesDialog } from "./ReleaseNotesDialog.tsx";
import { SCHEDULE_KEEP_AWAKE_KEY } from "./ScheduledTasksPanel.tsx";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSwitch } from "./SettingsPrimitives.tsx";
import { UpdateDownloadProgress } from "./UpdateDownloadProgress.tsx";
import { WebSearchSettingsPanel } from "./WebSearchSettingsPanel.tsx";

const CODE_PROJECT_LOCATION_KEY = "metis.codeProjectLocation";

function readKeepAwakePreference(): boolean {
	try {
		return localStorage.getItem(SCHEDULE_KEEP_AWAKE_KEY) === "true";
	} catch {
		return false;
	}
}

function readCustomProjectLocation(): string | null {
	try {
		return localStorage.getItem(CODE_PROJECT_LOCATION_KEY);
	} catch {
		return null;
	}
}

export function GeneralPanel({
	api,
	desktopUpdate,
	workMode = "chat",
	onWorkModeChange,
	generalPreferences,
	onGeneralPreferencesChange,
	onThemeChange,
	onDirtyChange,
	serverReady,
	theme,
}: {
	readonly api: Pick<
		MetisDesktopApi,
		"getWebSearchSettings" | "revealWebSearchCredential" | "updateWebSearchSettings"
	> &
		Partial<
			Pick<
				MetisDesktopApi,
				"setScheduleKeepAwake" | "getDefaultProjectLocation" | "selectProjectFolder" | "getChangelog"
			>
		>;
	readonly desktopUpdate?: DesktopUpdateControls;
	readonly workMode?: WorkMode;
	readonly onWorkModeChange?: (mode: WorkMode) => void;
	readonly generalPreferences: GeneralPreferences;
	readonly onGeneralPreferencesChange: (preferences: GeneralPreferences) => void;
	readonly onThemeChange: (theme: AppTheme) => void;
	readonly onDirtyChange?: (dirty: boolean) => void;
	readonly serverReady: boolean;
	readonly theme: AppTheme;
}) {
	const { i18n, t } = useTranslation();
	const locale: AppLocale = i18n.resolvedLanguage === "zh-CN" ? "zh-CN" : "en";
	const themeIcons = { dark: Moon, light: Sun, system: Desktop } as const;
	const fontOptions = PROSE_FONT_OPTIONS.map((option) => ({ ...option, label: t(option.label) }));
	const hasKeepAwake = typeof api.setScheduleKeepAwake === "function";
	const hasProjectLocation =
		typeof api.getDefaultProjectLocation === "function" && typeof api.selectProjectFolder === "function";
	const hasUpdates = desktopUpdate !== undefined;
	const hasChangelog = typeof api.getChangelog === "function";
	const showDesktopSection = hasKeepAwake || hasProjectLocation || hasUpdates || hasChangelog;

	const [keepAwake, setKeepAwake] = useState(readKeepAwakePreference);
	const [keepAwakeBusy, setKeepAwakeBusy] = useState(false);
	const [keepAwakeError, setKeepAwakeError] = useState<string | null>(null);
	const [customProjectLocation, setCustomProjectLocation] = useState<string | null>(readCustomProjectLocation);
	const [defaultProjectLocation, setDefaultProjectLocation] = useState("");
	const [projectLocationBusy, setProjectLocationBusy] = useState(false);
	const [projectLocationError, setProjectLocationError] = useState<string | null>(null);
	const [updateFeedback, setUpdateFeedback] = useState<{
		readonly tone: "info" | "error";
		readonly text: string;
	} | null>(null);
	const [updateRunning, setUpdateRunning] = useState(false);
	const [typographyPreviewMode, setTypographyPreviewMode] = useState<WorkMode>(workMode);

	useEffect(() => {
		if (!hasProjectLocation || !api.getDefaultProjectLocation) return;
		let active = true;
		void api
			.getDefaultProjectLocation()
			.then((location) => {
				if (active) setDefaultProjectLocation(location);
			})
			.catch(() => undefined);
		return () => {
			active = false;
		};
	}, [api, hasProjectLocation]);

	const toggleKeepAwake = async (enabled: boolean) => {
		if (!api.setScheduleKeepAwake || keepAwakeBusy) return;
		setKeepAwakeBusy(true);
		setKeepAwakeError(null);
		try {
			await api.setScheduleKeepAwake(enabled);
			setKeepAwake(enabled);
			try {
				localStorage.setItem(SCHEDULE_KEEP_AWAKE_KEY, String(enabled));
			} catch {
				// Preference remains active in memory when storage is unavailable.
			}
		} catch (cause) {
			setKeepAwakeError(cause instanceof Error ? cause.message : t("Keep Awake could not be changed."));
		} finally {
			setKeepAwakeBusy(false);
		}
	};

	const chooseProjectLocation = async () => {
		if (!api.selectProjectFolder || projectLocationBusy) return;
		setProjectLocationBusy(true);
		setProjectLocationError(null);
		try {
			const selected = await api.selectProjectFolder();
			if (!selected) return;
			try {
				localStorage.setItem(CODE_PROJECT_LOCATION_KEY, selected);
			} catch {
				// Preference remains active in memory when storage is unavailable.
			}
			setCustomProjectLocation(selected);
		} catch (cause) {
			setProjectLocationError(
				cause instanceof Error ? cause.message : t("Default code project location could not be updated."),
			);
		} finally {
			setProjectLocationBusy(false);
		}
	};

	const resetProjectLocation = () => {
		try {
			localStorage.removeItem(CODE_PROJECT_LOCATION_KEY);
		} catch {
			// Ignore storage errors when clearing override.
		}
		setCustomProjectLocation(null);
		setProjectLocationError(null);
	};

	const handleUpdateAction = async () => {
		if (!desktopUpdate) return;
		const status = desktopUpdate.state.status;
		setUpdateFeedback(null);
		if (status === "available" || status === "ready") {
			setUpdateRunning(true);
			try {
				await desktopUpdate.run();
			} catch {
				setUpdateFeedback({ tone: "error", text: t("The update could not be downloaded or applied.") });
			} finally {
				setUpdateRunning(false);
			}
			return;
		}
		try {
			const next = await desktopUpdate.check();
			if (next === "unsupported") {
				setUpdateFeedback({
					tone: "info",
					text: t("Update checks are not available in this build. Reinstall Metis from the source you used."),
				});
			} else if (next.status === "unavailable") {
				setUpdateFeedback({ tone: "info", text: t("Metis is up to date.") });
			}
		} catch {
			setUpdateFeedback({
				tone: "error",
				text: t("Could not check for updates. Check your connection and try again."),
			});
		}
	};

	const updateState = desktopUpdate?.state;
	const checkingUpdate = desktopUpdate?.checking || updateState?.status === "checking" || false;
	const downloadingUpdate = updateState?.status === "downloading";
	const applyingUpdate = updateState?.status === "applying";
	const updateBusy = checkingUpdate || downloadingUpdate || applyingUpdate || updateRunning;
	const updateStatusText = checkingUpdate
		? t("Checking for updates…")
		: updateState?.status === "downloading"
			? t("Downloading update {{progress}}%", { progress: updateState.progress })
			: updateState?.status === "available"
				? t("Version {{version}} is available.", { version: updateState.version })
				: updateState?.status === "ready"
					? t("Update {{version}} is ready to apply.", { version: updateState.version })
					: applyingUpdate
						? t("Applying update…")
						: null;
	const updateButtonLabel = applyingUpdate
		? t("Applying update…")
		: updateState?.status === "ready"
			? t(updateState.openInstaller ? "Open installer" : "Restart and apply")
			: updateState?.status === "available"
				? t("Update")
				: checkingUpdate
					? t("Checking for updates…")
					: t("Check for updates");
	const displayedProjectLocation = customProjectLocation ?? defaultProjectLocation;
	const previewFont = typographyPreviewMode === "chat" ? generalPreferences.chatFont : generalPreferences.codeFont;

	return (
		<div className="settings-page general-page" data-settings-layout="form">
			<SettingsSection id="interface" title={t("Interface & Appearance")}>
				<SettingsCard>
					<SettingsRow
						control={
							<fieldset
								aria-label={t("Work mode")}
								className="control-group work-mode-segmented work-mode-cards"
							>
								{(
									[
										{
											value: "chat",
											title: "Daily work",
											description: "Focused conversation and document workflow",
											Icon: ChatCircle,
										},
										{
											value: "code",
											title: "Code development",
											description: "Workspace, terminal, and file review tools",
											Icon: Code,
										},
									] as const
								).map(({ value, title, description, Icon }) => {
									const active = workMode === value;
									return (
										<button
											aria-label={t(title)}
											aria-pressed={active}
											className="work-mode-card"
											key={value}
											onClick={() => onWorkModeChange?.(value)}
											type="button"
										>
											<span className="work-mode-card-header">
												<span aria-hidden="true" className="work-mode-card-icon">
													<Icon size={iconSize.lg} />
												</span>
												<strong>{t(title)}</strong>
												<span aria-hidden="true" className="work-mode-card-check">
													{active ? <Check size={iconSize.sm} weight="bold" /> : null}
												</span>
											</span>
											<small>{t(description)}</small>
										</button>
									);
								})}
							</fieldset>
						}
						id="work-mode"
						label={t("Work mode")}
						layout="stacked"
					/>
					<SettingsRow
						control={
							<fieldset aria-label={t("Appearance")} className="control-group appearance-theme-grid">
								{APP_THEMES.map(({ value, label }) => {
									const Icon = themeIcons[value];
									const active = theme === value;
									return (
										<button
											aria-label={t(label)}
											aria-pressed={active}
											className="appearance-theme-card"
											key={value}
											onClick={() => onThemeChange(value)}
											title={t(label)}
											type="button"
										>
											<span
												aria-hidden="true"
												className="appearance-theme-preview"
												data-preview-theme={value}
											>
												<span className="appearance-preview-frame">
													<span className="appearance-preview-sidebar">
														<span className="appearance-preview-line" />
														<span className="appearance-preview-line short" />
													</span>
													<span className="appearance-preview-main">
														<span className="appearance-preview-bubble" />
														<span className="appearance-preview-line" />
														<span className="appearance-preview-line medium" />
														<span className="appearance-preview-composer" />
													</span>
												</span>
											</span>
											<span className="appearance-theme-meta">
												<Icon aria-hidden="true" size={iconSize.sm} />
												<span>{t(label)}</span>
												<span aria-hidden="true" className="appearance-theme-check">
													{active ? <Check size={iconSize.sm} weight="bold" /> : null}
												</span>
											</span>
										</button>
									);
								})}
							</fieldset>
						}
						id="appearance"
						label={t("Appearance")}
						layout="stacked"
					/>
					<SettingsRow
						control={
							<fieldset aria-label={t("Language")} className="control-group settings-segmented">
								{APP_LOCALES.map((option) => (
									<button
										aria-pressed={locale === option.value}
										key={option.value}
										onClick={() => void setLocale(option.value)}
										type="button"
									>
										{option.label}
									</button>
								))}
							</fieldset>
						}
						id="language"
						label={t("Language")}
					/>
					<SettingsRow
						control={
							<fieldset aria-label={t("Motion")} className="control-group settings-segmented">
								{(["system", "reduced"] as const).map((motion) => (
									<button
										aria-pressed={generalPreferences.motion === motion}
										key={motion}
										onClick={() => onGeneralPreferencesChange({ ...generalPreferences, motion })}
										type="button"
									>
										{t(motion === "system" ? "System" : "Reduced")}
									</button>
								))}
							</fieldset>
						}
						id="motion"
						label={t("Motion")}
					/>
					<SettingsRow
						control={
							<fieldset aria-label={t("Bot mode tab bar")} className="control-group settings-segmented">
								{([true, false] as const).map((botShowTabbar) => (
									<button
										aria-pressed={generalPreferences.botShowTabbar === botShowTabbar}
										key={String(botShowTabbar)}
										onClick={() => onGeneralPreferencesChange({ ...generalPreferences, botShowTabbar })}
										type="button"
									>
										{t(botShowTabbar ? "Show" : "Hide")}
									</button>
								))}
							</fieldset>
						}
						id="bot-tabbar"
						label={t("Bot mode tab bar")}
					/>
				</SettingsCard>
			</SettingsSection>

			<SettingsSection id="typography" title={t("Typography")}>
				<SettingsCard>
					<div className="general-typography-controls">
						<div className="general-typography-field" data-setting-id="content-font-size">
							<span>{t("Content font size")}</span>
							<MenuSelect<ContentFontSizePreference>
								ariaLabel={t("Content font size")}
								className="general-font-select"
								menuAlign="end"
								onChange={(contentFontSize) =>
									onGeneralPreferencesChange({ ...generalPreferences, contentFontSize })
								}
								options={CONTENT_FONT_SIZE_OPTIONS}
								value={generalPreferences.contentFontSize}
							/>
						</div>
						<div className="general-typography-field" data-setting-id="chat-font">
							<span>{t("Daily work reply font")}</span>
							<MenuSelect<ProseFontPreference>
								ariaLabel={t("Daily work reply font")}
								className="general-font-select"
								menuAlign="end"
								onChange={(chatFont) => {
									setTypographyPreviewMode("chat");
									onGeneralPreferencesChange({ ...generalPreferences, chatFont });
								}}
								options={fontOptions}
								value={generalPreferences.chatFont}
							/>
						</div>
						<div className="general-typography-field" data-setting-id="code-font">
							<span>{t("Code development reply font")}</span>
							<MenuSelect<ProseFontPreference>
								ariaLabel={t("Code development reply font")}
								className="general-font-select"
								menuAlign="end"
								onChange={(codeFont) => {
									setTypographyPreviewMode("code");
									onGeneralPreferencesChange({ ...generalPreferences, codeFont });
								}}
								options={fontOptions}
								value={generalPreferences.codeFont}
							/>
						</div>
					</div>
					<div className="general-typography-preview">
						<div className="general-typography-preview-header">
							<span>{t("Live preview")}</span>
							<fieldset aria-label={t("Live preview")} className="control-group settings-segmented">
								{(["chat", "code"] as const).map((mode) => (
									<button
										aria-pressed={typographyPreviewMode === mode}
										key={mode}
										onClick={() => setTypographyPreviewMode(mode)}
										type="button"
									>
										{t(mode === "chat" ? "Daily work" : "Code development")}
									</button>
								))}
							</fieldset>
						</div>
						<div
							className="general-typography-preview-sample"
							data-preview-mode={typographyPreviewMode}
							style={{
								fontFamily: proseFontStack(previewFont),
								fontSize: generalPreferences.contentFontSize,
							}}
						>
							<p>
								{t("Metis adjusts reading typography while keeping interface controls and inline code crisp.")}{" "}
								<code>metis.config.json</code>
							</p>
						</div>
					</div>
				</SettingsCard>
			</SettingsSection>

			<WebSearchSettingsPanel api={api} onDirtyChange={onDirtyChange} serverReady={serverReady} />

			{showDesktopSection ? (
				<SettingsSection id="desktop" title={t("Desktop & Updates")}>
					<SettingsCard>
						{hasKeepAwake ? (
							<SettingsRow
								control={
									<SettingsSwitch
										checked={keepAwake}
										disabled={keepAwakeBusy}
										id="keep-awake"
										label={t("Keep computer awake")}
										onChange={(checked) => void toggleKeepAwake(checked)}
									/>
								}
								id="keep-awake"
								label={t("Keep computer awake")}
								meta={
									keepAwakeError ? (
										<p className="settings-inline-error" role="alert">
											{keepAwakeError}
										</p>
									) : null
								}
							/>
						) : null}
						{hasProjectLocation ? (
							<SettingsRow
								control={
									<>
										{customProjectLocation ? (
											<button
												className="settings-secondary-button"
												disabled={projectLocationBusy}
												onClick={resetProjectLocation}
												type="button"
											>
												{t("Reset")}
											</button>
										) : null}
										<button
											className="settings-secondary-button"
											disabled={projectLocationBusy}
											onClick={() => void chooseProjectLocation()}
											type="button"
										>
											{t("Choose folder")}
										</button>
									</>
								}
								controlClassName="general-setting-actions"
								id="default-project-location"
								label={t("Default code project location")}
								meta={
									<>
										{displayedProjectLocation ? (
											<small className="browser-settings-path" title={displayedProjectLocation}>
												{displayedProjectLocation}
											</small>
										) : null}
										{projectLocationError ? (
											<p className="settings-inline-error" role="alert">
												{projectLocationError}
											</p>
										) : null}
									</>
								}
							/>
						) : null}
						{hasUpdates ? (
							<SettingsRow
								control={
									!downloadingUpdate ? (
										<button
											className="settings-secondary-button"
											disabled={updateBusy}
											onClick={() => void handleUpdateAction()}
											type="button"
										>
											{updateButtonLabel}
										</button>
									) : null
								}
								id="application-updates"
								label={t("Application updates")}
								meta={
									<>
										{updateStatusText ? <p>{updateStatusText}</p> : null}
										{downloadingUpdate && updateState ? (
											<UpdateDownloadProgress progress={updateState.progress} />
										) : null}
										{updateFeedback ? (
											<p
												className={
													updateFeedback.tone === "error"
														? "settings-inline-error"
														: "general-setting-feedback"
												}
												role={updateFeedback.tone === "error" ? "alert" : "status"}
											>
												{updateFeedback.text}
											</p>
										) : null}
									</>
								}
							/>
						) : null}
						{hasChangelog && api.getChangelog ? (
							<SettingsRow
								control={
									<ReleaseNotesDialog
										availableVersion={updateState && "version" in updateState ? updateState.version : null}
										loadChangelog={api.getChangelog}
										variant="button"
									/>
								}
								id="release-notes"
								label={t("Release notes")}
							/>
						) : null}
					</SettingsCard>
				</SettingsSection>
			) : null}
		</div>
	);
}
