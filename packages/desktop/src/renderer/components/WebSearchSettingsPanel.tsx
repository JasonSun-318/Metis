import type { WebSearchProvider, WebSearchSettingsView } from "@metis/app-protocol";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { Eye, EyeSlash, XCircle } from "../icons.tsx";
import { cachedSettingsView, rememberSettingsView, useDelayedLoading } from "../settings-async.ts";
import { iconSize } from "../ui/icon-size.ts";
import { MenuSelect } from "./MenuSelect.tsx";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSwitch } from "./SettingsPrimitives.tsx";
import { FloatingSystemNotice } from "./SystemNotice.tsx";

const WEB_SEARCH_VIEW_CACHE_KEY = "webSearch";

const PROVIDERS: readonly { readonly value: WebSearchProvider; readonly label: string }[] = [
	{ value: "brave", label: "Brave Search" },
	{ value: "tavily", label: "Tavily" },
	{ value: "serpapi", label: "SerpApi" },
];

export function WebSearchSettingsPanel({
	api,
	serverReady,
	onDirtyChange,
}: {
	readonly api: Pick<
		MetisDesktopApi,
		"getWebSearchSettings" | "revealWebSearchCredential" | "updateWebSearchSettings"
	>;
	readonly onDirtyChange?: (dirty: boolean) => void;
	readonly serverReady: boolean;
}) {
	const { t } = useTranslation();
	const cachedSettings = cachedSettingsView<WebSearchSettingsView>(api, WEB_SEARCH_VIEW_CACHE_KEY);
	const [settings, setSettings] = useState<WebSearchSettingsView | null>(cachedSettings ?? null);
	const [apiKey, setApiKey] = useState("");
	const [revealedCredential, setRevealedCredential] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [revealBusy, setRevealBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [request, setRequest] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies(request): Retry explicitly reloads web search settings.
	useEffect(() => {
		if (!serverReady || typeof api.getWebSearchSettings !== "function") {
			setRevealedCredential(null);
			return;
		}
		let current = true;
		setError(null);
		void api.getWebSearchSettings().then(
			(result) => {
				if (current) {
					rememberSettingsView(api, WEB_SEARCH_VIEW_CACHE_KEY, result);
					setSettings(result);
					setApiKey("");
					setRevealedCredential(null);
				}
			},
			(cause) => {
				if (current) setError(cause instanceof Error ? cause.message : t("Couldn’t load search settings."));
			},
		);
		return () => {
			current = false;
		};
	}, [api, request, serverReady, t]);

	useEffect(() => {
		if (notice === null) return;
		const timer = setTimeout(() => setNotice(null), 2_500);
		return () => clearTimeout(timer);
	}, [notice]);

	const dirty = apiKey.length > 0;
	useEffect(() => {
		onDirtyChange?.(dirty);
	}, [dirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	const showLoadingPlaceholder = useDelayedLoading(settings === null);
	if (!settings) {
		if (!error) {
			if (!showLoadingPlaceholder) return null;
			return <output aria-label={t("Search settings")} className="status-block settings-loading" />;
		}
		return (
			<SettingsSection
				className="personalization-section web-search-section"
				id="web-search"
				title={t("Search engine")}
			>
				<SettingsCard className="web-search-card">
					<div className="web-search-load-error settings-inline-error" role="alert">
						<p>{error}</p>
						<button
							className="settings-secondary-button"
							disabled={!serverReady}
							onClick={() => {
								setError(null);
								setRequest((value) => value + 1);
							}}
							type="button"
						>
							{t("Retry")}
						</button>
					</div>
				</SettingsCard>
			</SettingsSection>
		);
	}

	const persist = async (
		patch: { readonly enabled?: boolean; readonly provider?: WebSearchProvider },
		credentialAction: "set" | "keep" | "remove",
	) => {
		if (!serverReady || busy) return;
		if (credentialAction === "set" && !apiKey.trim()) {
			setError(t("Enter an API key to save."));
			return;
		}
		const previous = settings;
		const nextEnabled = patch.enabled ?? settings.enabled;
		const nextProvider = patch.provider ?? settings.provider;
		const providerChanged = patch.provider !== undefined && patch.provider !== settings.provider;
		const optimisticAuthConfigured = providerChanged
			? (settings.configuredProviders?.includes(nextProvider) ?? false)
			: settings.authConfigured;

		setSettings({
			...settings,
			enabled: nextEnabled,
			provider: nextProvider,
			...(providerChanged
				? {
						authConfigured: optimisticAuthConfigured,
						authSource: optimisticAuthConfigured ? ("stored" as const) : undefined,
					}
				: {}),
		});
		if (providerChanged) {
			setApiKey("");
			setRevealedCredential(null);
		} else {
			setRevealedCredential(null);
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const next = await api.updateWebSearchSettings({
				enabled: nextEnabled,
				provider: nextProvider,
				credential:
					credentialAction === "set"
						? { action: "set", value: apiKey.trim() }
						: credentialAction === "remove"
							? { action: "remove" }
							: { action: "keep" },
			});
			rememberSettingsView(api, WEB_SEARCH_VIEW_CACHE_KEY, next);
			setSettings(next);
			if (credentialAction !== "keep" || providerChanged) setApiKey("");
			setRevealedCredential(null);
			setNotice(credentialAction === "remove" ? t("Credentials cleared") : t("Saved"));
		} catch (cause) {
			setSettings(previous);
			setError(cause instanceof Error ? cause.message : t("Couldn’t save search settings."));
		} finally {
			setBusy(false);
		}
	};

	const toggleCredentialVisibility = async () => {
		if (!settings.authConfigured || apiKey) return;
		if (revealedCredential !== null) {
			setRevealedCredential(null);
			return;
		}
		setRevealBusy(true);
		setError(null);
		try {
			const result = await api.revealWebSearchCredential({ provider: settings.provider });
			if (result.credential === null) {
				setSettings((current) =>
					current
						? {
								...current,
								authConfigured: false,
								configuredProviders: current.configuredProviders?.filter(
									(provider) => provider !== current.provider,
								),
								authSource: undefined,
							}
						: current,
				);
				setError(t("Credential is no longer available."));
				return;
			}
			setRevealedCredential(result.credential);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t reveal the API key."));
		} finally {
			setRevealBusy(false);
		}
	};

	const showDetails = Boolean(settings.enabled || settings.authConfigured || dirty || error !== null);

	return (
		<SettingsSection
			className="personalization-section web-search-section"
			id="web-search"
			title={t("Search engine")}
		>
			<SettingsCard className="web-search-card">
				<SettingsRow
					control={
						<SettingsSwitch
							checked={settings.enabled}
							disabled={!serverReady || busy}
							id="web-search-enabled"
							label={t("Enable web search")}
							onChange={(enabled) => void persist({ enabled }, "keep")}
						/>
					}
					id="web-search-enabled"
					label={t("Enable web search")}
				/>

				<div className="settings-disclosure" data-open={showDetails ? "true" : "false"}>
					<div className="settings-disclosure-inner">
						<SettingsRow
							control={
								<MenuSelect
									ariaLabel={t("Search provider")}
									className="web-search-provider-select"
									disabled={!serverReady || busy}
									menuAlign="end"
									onChange={(provider) => {
										if (provider !== settings.provider) void persist({ provider }, "keep");
									}}
									options={PROVIDERS.map((option) => ({ value: option.value, label: option.label }))}
									value={settings.provider}
								/>
							}
							id="web-search-provider"
							label={t("Provider")}
						/>

						<SettingsRow
							className="web-search-api-row"
							control={
								<>
									<label className="sr-only" htmlFor="web-search-api-key">
										{t("API key")}
									</label>
									<div className="web-search-api-key-field">
										<input
											autoComplete="off"
											disabled={!serverReady || busy || revealBusy}
											id="web-search-api-key"
											onChange={(event) => {
												setApiKey(event.target.value);
												setRevealedCredential(null);
												setNotice(null);
												setError(null);
											}}
											placeholder={settings.authConfigured ? "••••••••••••••••••••••••••••••••" : "sk-…"}
											type={revealedCredential === null ? "password" : "text"}
											value={apiKey || revealedCredential || ""}
										/>
										{settings.authConfigured && !apiKey ? (
											<button
												aria-label={t(revealedCredential === null ? "Show API key" : "Hide API key")}
												className="web-search-api-key-reveal"
												disabled={!serverReady || busy || revealBusy}
												onClick={() => void toggleCredentialVisibility()}
												type="button"
											>
												{revealedCredential === null ? (
													<Eye aria-hidden="true" size={iconSize.lg} />
												) : (
													<EyeSlash aria-hidden="true" size={iconSize.lg} />
												)}
											</button>
										) : null}
									</div>
								</>
							}
							controlClassName="web-search-api-key"
							id="web-search-api-key"
							label={
								<>
									{t("API key")}
									{settings.authConfigured ? (
										<span className="settings-status-pill ok">{t("Configured")}</span>
									) : null}
								</>
							}
						/>

						{settings.authConfigured || dirty ? (
							<div className="settings-form-actions web-search-actions">
								{dirty ? <output className="settings-unsaved-label">{t("Unsaved changes")}</output> : null}
								{settings.authConfigured ? (
									<button
										className="settings-danger-button"
										disabled={!serverReady || busy}
										onClick={() => void persist({}, "remove")}
										type="button"
									>
										{t("Clear credentials")}
									</button>
								) : null}
								{dirty ? (
									<button
										className="settings-primary-button"
										disabled={!serverReady || busy}
										onClick={() => void persist({}, "set")}
										type="button"
									>
										{busy ? t("Saving…") : t("Save")}
									</button>
								) : null}
							</div>
						) : null}

						{error ? (
							<p className="settings-action-message error web-search-message" role="alert">
								<XCircle aria-hidden="true" size={iconSize.lg} />
								{error}
							</p>
						) : null}
					</div>
				</div>
			</SettingsCard>
			{notice ? <FloatingSystemNotice title={notice} tone="success" /> : null}
		</SettingsSection>
	);
}
