import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	DEFAULT_BROWSER_PROFILE_ID,
	type DesktopBrowserImportResult,
	type DesktopBrowserProfile,
	type DesktopDownloadControlType,
	type DesktopDownloadItem,
	type DesktopHistoryEntry,
	type MetisDesktopApi,
} from "../../shared/desktop-api.ts";
import { browserProfileLabel } from "../browser-display.ts";
import { CaretDown, ClockCounterClockwise, DownloadSimple, FolderOpen } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { BrowserDownloadActions } from "./BrowserDownloadActions.tsx";
import { BrowserImportDialog } from "./BrowserImportDialog.tsx";
import { browserDownloadPresentation } from "./browser-download-presentation.ts";
import { DelayedPlaceholder } from "./DelayedPlaceholder.tsx";
import { MenuSelect } from "./MenuSelect.tsx";
import {
	SettingsCard,
	SettingsNavRow,
	SettingsRow,
	SettingsSearchField,
	SettingsSection,
	SettingsSubViewHeader,
	useResetSettingsScroll,
	useSubViewEscape,
} from "./SettingsPrimitives.tsx";

type BrowserSettingsView = "overview" | "history" | "downloads";

const BROWSER_PROFILE_STORAGE_KEY = "metis.browser-profile.v1";

function readDefaultBrowserProfileId(): string {
	try {
		return localStorage.getItem(BROWSER_PROFILE_STORAGE_KEY) || DEFAULT_BROWSER_PROFILE_ID;
	} catch {
		return DEFAULT_BROWSER_PROFILE_ID;
	}
}

function HistoryClearDialog({
	busy,
	error,
	onCancel,
	onConfirm,
}: {
	readonly busy: boolean;
	readonly error: string | null;
	readonly onCancel: () => void;
	readonly onConfirm: () => void;
}) {
	const { t } = useTranslation();
	const dialogRef = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		dialogRef.current?.showModal?.();
		return () => dialogRef.current?.close?.();
	}, []);
	return (
		<dialog
			aria-labelledby="browser-settings-clear-title"
			className="browser-settings-confirm"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onCancel();
			}}
			onMouseDown={(event) => {
				if (event.target === event.currentTarget && !busy) onCancel();
			}}
			ref={dialogRef}
		>
			<div>
				<h2 id="browser-settings-clear-title">{t("Clear browsing history?")}</h2>
				<p>{t("This permanently removes history from the selected Metis browser profile.")}</p>
				{error && (
					<p className="settings-inline-error" role="alert">
						{error}
					</p>
				)}
				<footer>
					<button className="settings-secondary-button" disabled={busy} onClick={onCancel} type="button">
						{t("Cancel")}
					</button>
					<button
						aria-label={t("Confirm clear browsing history")}
						className="settings-danger-button"
						disabled={busy}
						onClick={onConfirm}
						type="button"
					>
						{t(busy ? "Clearing…" : "Clear history")}
					</button>
				</footer>
			</div>
		</dialog>
	);
}

function ReadError({ message, onRetry }: { readonly message: string; readonly onRetry: () => void }) {
	const { t } = useTranslation();
	return (
		<div className="settings-inline-error" role="alert">
			<span>{message}</span>
			<button className="settings-secondary-button" onClick={onRetry} type="button">
				{t("Retry")}
			</button>
		</div>
	);
}

function DownloadRow({
	download,
	onAction,
}: {
	readonly download: DesktopDownloadItem;
	readonly onAction: (type: DesktopDownloadControlType, downloadId: string) => void;
}) {
	const { t } = useTranslation();
	const { actions, percent, showProgress, showProgressPercent, size, stateLabel } = browserDownloadPresentation(
		download,
		t,
	);
	return (
		<li className="browser-settings-download" data-download-state={download.state}>
			<div className="browser-settings-download-copy">
				<strong title={download.filename}>{download.filename}</strong>
				<span>
					{size} · {stateLabel}
					{showProgressPercent ? ` · ${percent}%` : ""}
				</span>
			</div>
			<BrowserDownloadActions
				actions={actions}
				className="browser-settings-download-actions"
				downloadId={download.downloadId}
				iconSize={iconSize.md}
				onAction={onAction}
				revealIcon={FolderOpen}
			/>
			{showProgress && (
				<div aria-hidden="true" className="browser-settings-download-progress">
					<i style={{ width: `${percent ?? 0}%` }} />
				</div>
			)}
		</li>
	);
}

export function BrowserSettingsPanel({ api }: { readonly api: MetisDesktopApi }) {
	const { i18n, t } = useTranslation();
	const rootRef = useRef<HTMLDivElement>(null);
	const windowsHistoryOnly = api.platform === "win32";
	const [view, setView] = useState<BrowserSettingsView>("overview");
	const [profiles, setProfiles] = useState<readonly DesktopBrowserProfile[]>([]);
	const [defaultProfileId, setDefaultProfileId] = useState(readDefaultBrowserProfileId);
	const [selectedProfileId, setSelectedProfileId] = useState(DEFAULT_BROWSER_PROFILE_ID);
	const selectedProfileIdRef = useRef(selectedProfileId);
	const [history, setHistory] = useState<readonly DesktopHistoryEntry[]>([]);
	const [downloads, setDownloads] = useState<readonly DesktopDownloadItem[]>([]);
	const [downloadDirectory, setDownloadDirectory] = useState("");
	const [search, setSearch] = useState("");
	const [expandedHistoryDates, setExpandedHistoryDates] = useState<ReadonlySet<string>>(new Set());
	const [loading, setLoading] = useState(true);
	const [historyLoading, setHistoryLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [historyError, setHistoryError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [importOpen, setImportOpen] = useState(false);
	const [confirmClear, setConfirmClear] = useState(false);
	const [clearing, setClearing] = useState(false);
	const [clearError, setClearError] = useState<string | null>(null);
	const [reloadRequest, setReloadRequest] = useState(0);
	const [historyReloadRequest, setHistoryReloadRequest] = useState(0);

	useEffect(() => {
		selectedProfileIdRef.current = selectedProfileId;
	}, [selectedProfileId]);

	// biome-ignore lint/correctness/useExhaustiveDependencies(reloadRequest): Retry explicitly reloads browser settings.
	useEffect(() => {
		let active = true;
		setLoading(true);
		setLoadError(null);
		void Promise.allSettled([
			api.listBrowserProfiles(),
			api.listBrowserDownloads(),
			api.getBrowserDownloadDirectory(),
		]).then(([profileResult, downloadResult, directoryResult]) => {
			if (!active) return;
			if (profileResult.status === "fulfilled") {
				setProfiles(profileResult.value);
				if (!profileResult.value.some(({ profileId }) => profileId === selectedProfileIdRef.current)) {
					setSelectedProfileId(profileResult.value[0]?.profileId ?? DEFAULT_BROWSER_PROFILE_ID);
				}
			}
			if (downloadResult.status === "fulfilled") setDownloads(downloadResult.value);
			if (directoryResult.status === "fulfilled") setDownloadDirectory(directoryResult.value);
			if ([profileResult, downloadResult, directoryResult].some(({ status }) => status === "rejected")) {
				setLoadError(t("Browser settings could not be loaded"));
			}
			setLoading(false);
		});
		const unsubscribe = api.subscribeBrowser((event) => {
			if (!active) return;
			if (event.type === "profiles") setProfiles(event.profiles);
			if (event.type === "downloads") setDownloads(event.downloads);
			if (event.type === "history" && event.profileId === selectedProfileIdRef.current) setHistory(event.entries);
		});
		return () => {
			active = false;
			unsubscribe();
		};
	}, [api, reloadRequest, t]);

	// biome-ignore lint/correctness/useExhaustiveDependencies(historyReloadRequest): Retry reloads history for the selected profile.
	useEffect(() => {
		let active = true;
		setHistoryLoading(true);
		setHistoryError(null);
		void api.listBrowserHistory({ profileId: selectedProfileId }).then(
			(entries) => {
				if (active) {
					setHistory(entries);
					setHistoryLoading(false);
				}
			},
			() => {
				if (active) {
					setHistoryError(t("Browser settings could not be loaded"));
					setHistoryLoading(false);
				}
			},
		);
		return () => {
			active = false;
		};
	}, [api, selectedProfileId, historyReloadRequest, t]);

	const filteredHistory = useMemo(() => {
		const query = search.trim().toLocaleLowerCase();
		return query === ""
			? history
			: history.filter(
					(entry) =>
						entry.title.toLocaleLowerCase().includes(query) || entry.url.toLocaleLowerCase().includes(query),
				);
	}, [history, search]);
	const groupedHistory = useMemo(() => {
		const formatter = new Intl.DateTimeFormat(i18n.language, { year: "numeric", month: "long", day: "numeric" });
		const groups = new Map<string, DesktopHistoryEntry[]>();
		for (const entry of filteredHistory) {
			const label = formatter.format(entry.visitedAt);
			groups.set(label, [...(groups.get(label) ?? []), entry]);
		}
		return [...groups.entries()];
	}, [filteredHistory, i18n.language]);

	useEffect(() => {
		if (search.trim() !== "" || groupedHistory.length === 0) return;
		setExpandedHistoryDates((current) => (current.size === 0 ? new Set([groupedHistory[0]![0]]) : current));
	}, [groupedHistory, search]);

	const refreshProfiles = async (result?: DesktopBrowserImportResult) => {
		const next = await api.listBrowserProfiles();
		setProfiles(next);
		if (result) setSelectedProfileId(result.profile.profileId);
	};

	const onImported = (result: DesktopBrowserImportResult) => {
		setImportOpen(false);
		const parts = [
			result.cookies ? t("{{count}} Cookies imported", { count: result.cookies.imported }) : null,
			result.history ? t("{{count}} history entries retained", { count: result.history.retained }) : null,
		].filter(Boolean);
		setNotice(parts.join(" · "));
		void refreshProfiles(result).catch(() => setLoadError(t("Browser settings could not be loaded")));
	};

	const runDownloadAction = async (type: DesktopDownloadControlType, downloadId: string) => {
		setActionError(null);
		try {
			await api.controlBrowserDownload({ type, downloadId });
			setDownloads(await api.listBrowserDownloads());
		} catch {
			setActionError(t("Browser action failed"));
		}
	};

	const clearHistory = async () => {
		setClearing(true);
		setClearError(null);
		try {
			await api.clearBrowserHistory({ profileId: selectedProfileId });
			setHistory([]);
			setConfirmClear(false);
			setNotice(t("Browsing history cleared"));
		} catch {
			setClearError(t("Browser action failed"));
		} finally {
			setClearing(false);
		}
	};

	const returnToOverview = useCallback(() => setView("overview"), []);
	useSubViewEscape(view !== "overview", returnToOverview, confirmClear || importOpen);
	useResetSettingsScroll(rootRef, view);

	if (view === "history") {
		return (
			<div className="browser-settings-root" ref={rootRef}>
				<div
					className="settings-page browser-settings-page browser-settings-detail model-subview"
					data-browser-view="history"
					data-settings-layout="wide"
				>
					<SettingsSubViewHeader
						backAriaLabel={t("Back to browser settings")}
						backLabel={t("Browser")}
						onBack={returnToOverview}
						title={t("Browsing history")}
					/>
					<div className="browser-settings-toolbar">
						<SettingsSearchField
							ariaLabel={t("Search browsing history")}
							clearLabel={t("Clear search")}
							onChange={setSearch}
							placeholder={t("Search browsing history")}
							value={search}
						/>
						<MenuSelect
							ariaLabel={t("Browser profile")}
							className="browser-settings-profile-select"
							onChange={(value) => {
								setSearch("");
								setExpandedHistoryDates(new Set());
								setSelectedProfileId(value);
							}}
							options={profiles.map((profile) => ({
								value: profile.profileId,
								label: browserProfileLabel(profile, t("Default profile")),
							}))}
							value={selectedProfileId}
						/>
						<button
							aria-label={t("Clear browsing history")}
							className="settings-danger-button"
							disabled={history.length === 0 || historyLoading || historyError !== null}
							onClick={() => {
								setClearError(null);
								setConfirmClear(true);
							}}
							type="button"
						>
							{t("Clear history")}
						</button>
					</div>
					{loadError && (
						<ReadError message={loadError} onRetry={() => setReloadRequest((request) => request + 1)} />
					)}
					{actionError && (
						<p className="settings-inline-error" role="alert">
							{actionError}
						</p>
					)}
					{notice && <output className="status-paragraph settings-action-message">{notice}</output>}
					{historyError ? (
						<div className="browser-settings-state">
							<ReadError
								message={historyError}
								onRetry={() => setHistoryReloadRequest((request) => request + 1)}
							/>
						</div>
					) : historyLoading ? (
						<DelayedPlaceholder>
							<output className="status-block browser-settings-state">{t("Loading browsing history…")}</output>
						</DelayedPlaceholder>
					) : groupedHistory.length === 0 ? (
						<div className="browser-settings-state">
							<ClockCounterClockwise aria-hidden="true" size={iconSize.xl} />
							<strong>{t(search.trim() ? "No matching history" : "No history yet")}</strong>
						</div>
					) : (
						<div className="browser-settings-history-groups">
							{groupedHistory.map(([date, entries]) => {
								const expanded = search.trim() !== "" || expandedHistoryDates.has(date);
								return (
									<section className="browser-settings-history-group" key={date}>
										<h3>
											<button
												aria-expanded={expanded}
												onClick={() =>
													setExpandedHistoryDates((current) => {
														const next = new Set(current);
														if (next.has(date)) next.delete(date);
														else next.add(date);
														return next;
													})
												}
												type="button"
											>
												<span>{date}</span>
												<span>{t("{{count}} visits", { count: entries.length })}</span>
												<CaretDown aria-hidden="true" size={iconSize.md} />
											</button>
										</h3>
										{expanded && (
											<ul>
												{entries.map((entry) => (
													<li key={entry.entryId}>
														<span className="browser-settings-history-icon">
															<ClockCounterClockwise aria-hidden="true" size={iconSize.md} />
														</span>
														<div>
															<strong>{entry.title}</strong>
															<span title={entry.url}>{entry.url}</span>
														</div>
														<time dateTime={new Date(entry.visitedAt).toISOString()}>
															{new Date(entry.visitedAt).toLocaleTimeString(i18n.language, {
																hour: "2-digit",
																minute: "2-digit",
															})}
														</time>
													</li>
												))}
											</ul>
										)}
									</section>
								);
							})}
						</div>
					)}
					{confirmClear && (
						<HistoryClearDialog
							busy={clearing}
							error={clearError}
							onCancel={() => setConfirmClear(false)}
							onConfirm={() => void clearHistory()}
						/>
					)}
				</div>
			</div>
		);
	}

	if (view === "downloads") {
		return (
			<div className="browser-settings-root" ref={rootRef}>
				<div
					className="settings-page browser-settings-page browser-settings-detail model-subview"
					data-browser-view="downloads"
					data-settings-layout="wide"
				>
					<SettingsSubViewHeader
						backAriaLabel={t("Back to browser settings")}
						backLabel={t("Browser")}
						onBack={returnToOverview}
						title={t("Current-run downloads")}
					/>
					{loadError && (
						<ReadError message={loadError} onRetry={() => setReloadRequest((request) => request + 1)} />
					)}
					{actionError && (
						<p className="settings-inline-error" role="alert">
							{actionError}
						</p>
					)}
					{notice && <output className="status-paragraph settings-action-message">{notice}</output>}
					{downloads.length === 0 ? (
						<div className="browser-settings-state">
							<DownloadSimple aria-hidden="true" size={iconSize.xl} />
							<strong>{t("No downloads in this run")}</strong>
						</div>
					) : (
						<ul className="browser-settings-download-list">
							{downloads.map((item) => (
								<DownloadRow
									download={item}
									key={item.downloadId}
									onAction={(type, id) => void runDownloadAction(type, id)}
								/>
							))}
						</ul>
					)}
				</div>
			</div>
		);
	}

	return (
		<div className="browser-settings-root" ref={rootRef}>
			<div className="settings-page browser-settings-page" data-browser-view="overview" data-settings-layout="form">
				{loadError && <ReadError message={loadError} onRetry={() => setReloadRequest((request) => request + 1)} />}
				{actionError && (
					<p className="settings-inline-error" role="alert">
						{actionError}
					</p>
				)}
				{notice && <output className="status-paragraph settings-action-message">{notice}</output>}
				<SettingsSection id="browser-data" title={t("Browser data")}>
					<SettingsCard>
						{profiles.length > 0 ? (
							<SettingsRow
								control={
									<MenuSelect
										ariaLabel={t("Default browser profile")}
										className="browser-settings-profile-select"
										menuAlign="end"
										onChange={(profileId) => {
											setDefaultProfileId(profileId);
											try {
												localStorage.setItem(BROWSER_PROFILE_STORAGE_KEY, profileId);
											} catch {
												// Preference remains active in memory when storage is unavailable.
											}
										}}
										options={profiles.map((profile) => ({
											value: profile.profileId,
											label: browserProfileLabel(profile, t("Default profile")),
										}))}
										value={
											profiles.some((profile) => profile.profileId === defaultProfileId)
												? defaultProfileId
												: (profiles[0]?.profileId ?? DEFAULT_BROWSER_PROFILE_ID)
										}
									/>
								}
								id="default-browser-profile"
								label={t("Default browser profile")}
							/>
						) : null}
						<SettingsRow
							control={
								<button
									aria-label={t("Import browser data")}
									className="settings-secondary-button"
									onClick={() => setImportOpen(true)}
									type="button"
								>
									{t("Import…")}
								</button>
							}
							id="import-browser-data"
							label={
								<>
									{t("Import browser data")}
									{windowsHistoryOnly ? (
										<span className="settings-status-pill">{t("History only")}</span>
									) : null}
								</>
							}
						/>
						<SettingsNavRow
							ariaLabel={t("Manage browsing history")}
							icon={<ClockCounterClockwise size={iconSize.lg} />}
							id="browsing-history"
							meta={
								loading
									? t("Loading…")
									: t("{{count}} profiles · {{count2}} entries in selected profile", {
											count: profiles.length,
											count2: history.length,
										})
							}
							onClick={() => setView("history")}
							title={t("Browsing history")}
						/>
					</SettingsCard>
				</SettingsSection>
				<SettingsSection id="browser-downloads" title={t("Downloads")}>
					<SettingsCard>
						<SettingsRow
							control={
								<button
									aria-label={t("Open Downloads folder")}
									className="settings-secondary-button"
									disabled={!downloadDirectory}
									onClick={() =>
										void api
											.openBrowserDownloadDirectory()
											.catch(() => setActionError(t("Browser action failed")))
									}
									type="button"
								>
									<FolderOpen aria-hidden="true" size={iconSize.md} />
									{t("Open")}
								</button>
							}
							id="downloads-folder"
							label={t("System Downloads folder")}
							meta={
								downloadDirectory ? (
									<small className="browser-settings-path" title={downloadDirectory}>
										{downloadDirectory}
									</small>
								) : null
							}
						/>
						<SettingsNavRow
							ariaLabel={t("Manage downloads")}
							icon={<DownloadSimple size={iconSize.lg} />}
							id="current-downloads"
							meta={t("{{count}} downloads", { count: downloads.length })}
							onClick={() => setView("downloads")}
							title={t("Current-run downloads")}
						/>
					</SettingsCard>
				</SettingsSection>
				{importOpen && (
					<BrowserImportDialog api={api} onCancel={() => setImportOpen(false)} onImported={onImported} />
				)}
			</div>
		</div>
	);
}
