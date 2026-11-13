import type { MemoryChangelogEntryView, MemorySettingsView, ModelSettingsView } from "@metis/app-protocol";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { useMemoryNotes } from "../hooks/use-memory-notes.ts";
import { ArrowCounterClockwise, CaretRight, Database, FolderOpen, Info, Moon, XCircle } from "../icons.tsx";
import { cachedSettingsView, rememberSettingsView, useDelayedLoading } from "../settings-async.ts";
import { iconSize } from "../ui/icon-size.ts";
import { MemoryDialog } from "./MemoryDialog.tsx";
import { MemoryDreamSettings } from "./MemoryDreamSettings.tsx";
import { MemoryHistoryDialog } from "./MemoryHistoryDialog.tsx";
import { MemoryNotesDialogs } from "./MemoryNotesDialogs.tsx";
import { MemorySessionSettings } from "./MemorySessionSettings.tsx";
import { type DreamSettingsDraft, parseDreamDraft, toDreamDraft } from "./memory-dream-settings.ts";
import { FloatingSystemNotice } from "./SystemNotice.tsx";

interface MemorySettingsCache {
	readonly view: MemorySettingsView;
	readonly history: readonly MemoryChangelogEntryView[];
}

function memorySettingsCacheKey(sessionId: string | undefined): string {
	return `memory:${sessionId ?? "global"}`;
}

const HISTORY_LIMIT = 20;
function dreamTimestamp(at: string): string {
	const parsed = Date.parse(at);
	return Number.isNaN(parsed) ? at : new Date(parsed).toLocaleString();
}

export function MemorySettingsPanel({
	api,
	onDirtyChange,
	serverReady,
	sessionId,
	theme = "dark",
}: {
	readonly api: Pick<
		MetisDesktopApi,
		| "getMemorySettings"
		| "updateMemorySettings"
		| "listMemoryNotes"
		| "readMemoryNote"
		| "writeMemoryNote"
		| "listMemoryHistory"
		| "readMemoryHistory"
		| "undoMemoryChange"
		| "undoMemoryRun"
		| "runMemoryDream"
		| "setSessionMemoryFlags"
		| "listSessions"
		| "getModelSettings"
	>;
	readonly onDirtyChange?: (dirty: boolean) => void;
	readonly serverReady: boolean;
	readonly sessionId?: string;
	readonly theme?: "dark" | "light";
}) {
	const { t } = useTranslation();
	const [activePanel, setActivePanel] = useState<"notes" | "advanced" | "history" | "storage" | null>(null);
	const [advancedBaseline, setAdvancedBaseline] = useState<DreamSettingsDraft | null>(null);
	const cachedSettings = cachedSettingsView<MemorySettingsCache>(api, memorySettingsCacheKey(sessionId));
	const [settings, setSettings] = useState<MemorySettingsView | null>(cachedSettings?.view ?? null);
	const [savedSettings, setSavedSettings] = useState<MemorySettingsView | null>(cachedSettings?.view ?? null);
	const [history, setHistory] = useState<MemoryChangelogEntryView[] | null>(
		cachedSettings ? [...cachedSettings.history] : null,
	);
	const [busy, setBusy] = useState(false);
	const [dreamBusy, setDreamBusy] = useState<"run" | "undo" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [dreamDraft, setDreamDraft] = useState<DreamSettingsDraft | null>(
		cachedSettings ? toDreamDraft(cachedSettings.view.dream) : null,
	);
	const [savedDreamDraft, setSavedDreamDraft] = useState<DreamSettingsDraft | null>(
		cachedSettings ? toDreamDraft(cachedSettings.view.dream) : null,
	);
	const [modelSettings, setModelSettings] = useState<ModelSettingsView | null>(null);
	const [modelChoicesError, setModelChoicesError] = useState(false);
	const [failedRunId, setFailedRunId] = useState<string | null>(null);
	const [loadRequest, setLoadRequest] = useState(0);

	const reloadHistory = async () => {
		const recent = await api.listMemoryHistory({ limit: HISTORY_LIMIT });
		setHistory([...recent.entries]);
	};

	// biome-ignore lint/correctness/useExhaustiveDependencies(loadRequest): Retry explicitly reloads memory settings.
	useEffect(() => {
		if (!serverReady) return;
		let current = true;
		setError(null);
		void Promise.all([
			api.getMemorySettings(sessionId === undefined ? undefined : { sessionId }),
			api.listMemoryHistory({ limit: HISTORY_LIMIT }),
		]).then(
			([view, recent]) => {
				if (!current) return;
				rememberSettingsView<MemorySettingsCache>(api, memorySettingsCacheKey(sessionId), {
					view,
					history: recent.entries,
				});
				setSettings(view);
				setSavedSettings(view);
				setHistory([...recent.entries]);
				setDreamDraft((currentDraft) => currentDraft ?? toDreamDraft(view.dream));
				setSavedDreamDraft((currentDraft) => currentDraft ?? toDreamDraft(view.dream));
			},
			(cause) => {
				if (current) setError(cause instanceof Error ? cause.message : t("Couldn’t load memory settings."));
			},
		);
		return () => {
			current = false;
		};
	}, [api, loadRequest, serverReady, sessionId, t]);

	// Model choices load independently: a failure must not take down the rest of the panel.
	useEffect(() => {
		if (!serverReady) return;
		let current = true;
		void api.getModelSettings().then(
			(view) => {
				if (current) {
					setModelSettings(view);
					setModelChoicesError(false);
				}
			},
			() => {
				if (current) setModelChoicesError(true);
			},
		);
		return () => {
			current = false;
		};
	}, [api, serverReady]);

	const notesModel = useMemoryNotes({
		api,
		serverReady,
		sessionId,
		onError: setError,
		onNotice: setNotice,
		reloadHistory,
	});
	const { noteDirty, reloadNotes } = notesModel;

	useEffect(() => {
		if (notice === null) return;
		const timer = setTimeout(() => setNotice(null), 2_500);
		return () => clearTimeout(timer);
	}, [notice]);

	const dreamDraftDirty = Boolean(
		dreamDraft &&
			savedDreamDraft &&
			(dreamDraft.enabled !== savedDreamDraft.enabled ||
				dreamDraft.modelKey !== savedDreamDraft.modelKey ||
				dreamDraft.minHours !== savedDreamDraft.minHours ||
				dreamDraft.minSessions !== savedDreamDraft.minSessions ||
				dreamDraft.maxUnusedDays !== savedDreamDraft.maxUnusedDays),
	);
	const dreamParse = dreamDraft ? parseDreamDraft(dreamDraft) : null;
	const settingsDirty = Boolean(
		(savedSettings &&
			settings &&
			(settings.enabled !== savedSettings.enabled || settings.activeContext !== savedSettings.activeContext)) ||
			dreamDraftDirty,
	);
	const dirty = settingsDirty || noteDirty;
	useEffect(() => {
		onDirtyChange?.(dirty);
	}, [dirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	/** Refresh run state/history/notes after a dream run; unsaved Dream drafts survive. */
	const reloadAfterDream = async () => {
		const [view, recent] = await Promise.all([
			api.getMemorySettings(sessionId === undefined ? undefined : { sessionId }),
			api.listMemoryHistory({ limit: HISTORY_LIMIT }),
		]);
		setHistory([...recent.entries]);
		setSavedSettings(view);
		setSettings((current) =>
			current === null
				? view
				: {
						...view,
						enabled: current.enabled,
						activeContext: current.activeContext,
					},
		);
		if (!dreamDraftDirty) {
			const next = toDreamDraft(view.dream);
			setDreamDraft(next);
			setSavedDreamDraft(next);
		}
		void reloadNotes().catch(() => undefined);
	};

	const runDreamNow = async () => {
		setDreamBusy("run");
		setError(null);
		setNotice(null);
		try {
			const result = await api.runMemoryDream();
			if (!result.ok) {
				if (result.runId) {
					// Partial writes are committed under this runId and can be reverted.
					setFailedRunId(result.runId);
					setError(t("Consolidation did not finish. Saved changes are still available to undo."));
					await reloadAfterDream();
				} else {
					setError(result.error ?? t("Couldn’t run memory consolidation."));
				}
				return;
			}
			setFailedRunId(null);
			setNotice(t("Dream finished"));
			await reloadAfterDream();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t run memory consolidation."));
		} finally {
			setDreamBusy(null);
		}
	};

	const undoDreamRun = async (runId: string) => {
		setDreamBusy("undo");
		setError(null);
		setNotice(null);
		try {
			const result = await api.undoMemoryRun({ runId });
			if (result.undone.length === 0 && result.skipped.length === 0) {
				setError(t("Nothing left to undo for the last dream."));
				return;
			}
			if (result.undone.length > 0) {
				setNotice(
					result.skipped.length > 0
						? t("{{undone}} change(s) undone; {{skipped}} skipped.", {
								undone: result.undone.length,
								skipped: result.skipped.length,
							})
						: t("Undid the last dream"),
				);
			}
			if (result.skipped.length > 0) {
				setError(result.skipped.map((item) => `${item.changeId}: ${item.reason}`).join("; "));
			}
			setFailedRunId((current) => (current === runId ? null : current));
			await reloadAfterDream();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t undo the last dream."));
		} finally {
			setDreamBusy(null);
		}
	};

	const update = (patch: Partial<Pick<MemorySettingsView, "enabled" | "activeContext">>) => {
		setSettings((current) => (current ? { ...current, ...patch } : current));
		setNotice(null);
		setError(null);
	};

	const toggleDream = (enabled: boolean) => {
		setDreamDraft((current) => (current ? { ...current, enabled } : current));
		setNotice(null);
		setError(null);
	};

	const save = async () => {
		if (!settings) return;
		const parsed = dreamDraft ? parseDreamDraft(dreamDraft) : null;
		if (parsed && !parsed.ok) {
			setError(t(parsed.message));
			return;
		}
		const submittedDream = dreamDraft;
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const next = await api.updateMemorySettings({
				...(sessionId === undefined ? {} : { sessionId }),
				enabled: settings.enabled,
				activeContext: settings.activeContext,
				...(parsed ? { dream: parsed.value } : {}),
			});
			setSettings(next);
			setSavedSettings(next);
			// Only the submitted draft version becomes the new baseline; edits made
			// while the save was in flight stay dirty.
			if (submittedDream) setSavedDreamDraft(submittedDream);
			setNotice(t("Saved"));
			return true;
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t save memory settings."));
		} finally {
			setBusy(false);
		}
	};

	const showLoadingPlaceholder = useDelayedLoading(settings === null);
	if (!settings) {
		if (!error) {
			if (!showLoadingPlaceholder) return null;
			return <output aria-label={t("Memory settings")} className="status-block settings-loading" />;
		}
		return (
			<div className="settings-page memory-page">
				<section className="settings-section memory-settings-section">
					<header className="settings-section-heading">
						<h3>{t("Memory preferences")}</h3>
					</header>
					<div className="settings-card memory-settings-card">
						<div className="memory-load-error settings-inline-error" role="alert">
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
			</div>
		);
	}

	const dreamLastRun = settings?.dream.lastRun;
	const projectScopeAvailable = settings?.vault.projectDir !== undefined;
	const dreamModelOptions = (() => {
		const options = (modelSettings?.providers ?? [])
			.filter((provider) => provider.auth.configured)
			.flatMap((provider) =>
				provider.models.map((model) => ({
					value: JSON.stringify([model.provider, model.modelId]),
					label: `${provider.name} / ${model.name}`,
				})),
			);
		const savedKey = savedDreamDraft?.modelKey ?? "";
		if (savedKey !== "" && !options.some((option) => option.value === savedKey)) {
			options.push({ value: savedKey, label: t("Saved model (currently unavailable)") });
		}
		return options;
	})();
	const dreamFieldError = dreamDraftDirty && dreamParse && !dreamParse.ok ? dreamParse.message : null;

	const openPanel = (panel: "notes" | "advanced" | "history" | "storage") => {
		setError(null);
		setNotice(null);
		setActivePanel(panel);
	};
	const dialogFeedback = (
		<>
			{error && (
				<p className="settings-action-message error" role="alert">
					{error}
				</p>
			)}
			{notice && <output className="status-paragraph memory-dialog-notice">{notice}</output>}
		</>
	);

	return (
		<div className="settings-page memory-page">
			<section className="settings-section memory-settings-section">
				<header className="settings-section-heading">
					<h3>{t("Memory preferences")}</h3>
					<span className="memory-section-caption">{t("Applies to all conversations")}</span>
				</header>
				<div className="settings-card memory-settings-card">
					<div className="general-setting-row">
						<div className="general-setting-copy">
							<span>{t("Enable long-term memory")}</span>
							<p>
								{t(
									"Let Metis remember your preferences and useful context across conversations. Turning this off keeps existing notes.",
								)}
							</p>
						</div>
						<div className="general-setting-control">
							<label className="web-search-toggle">
								<span className="sr-only">{t("Enable long-term memory")}</span>
								<input
									aria-label={t("Enable long-term memory")}
									checked={settings?.enabled ?? false}
									disabled={!serverReady || busy}
									onChange={(event) => update({ enabled: event.target.checked })}
									aria-checked={settings?.enabled ?? false}
									role="switch"
									type="checkbox"
								/>
								<span aria-hidden="true" className="web-search-toggle-track" />
							</label>
						</div>
					</div>
					<div className="general-setting-row">
						<div className="general-setting-copy">
							<span>{t("Remember project progress")}</span>
							<p>
								{t("Keep a short summary of each project’s progress and next steps for future conversations.")}
							</p>
						</div>
						<div className="general-setting-control">
							<label className="web-search-toggle">
								<span className="sr-only">{t("Remember project progress")}</span>
								<input
									aria-label={t("Remember project progress")}
									checked={settings?.activeContext ?? false}
									disabled={!serverReady || busy}
									onChange={(event) => update({ activeContext: event.target.checked })}
									aria-checked={settings?.activeContext ?? false}
									role="switch"
									type="checkbox"
								/>
								<span aria-hidden="true" className="web-search-toggle-track" />
							</label>
						</div>
					</div>
				</div>
			</section>

			<section className="settings-section">
				<header className="settings-section-heading">
					<h3>{t("Manage memory")}</h3>
				</header>
				<div className="settings-card memory-management-card">
					<button
						aria-label={t("Manage saved memories")}
						className="memory-manage-row"
						onClick={() => openPanel("notes")}
						type="button"
					>
						<Database aria-hidden="true" size={iconSize.xl} />
						<span className="memory-manage-copy">
							<strong>{t("Saved memories")}</strong>
							<span>{t("Review what Metis remembers. You can edit or remove any note.")}</span>
						</span>
						<CaretRight aria-hidden="true" size={iconSize.md} />
					</button>
					<MemorySessionSettings api={api} currentSessionId={sessionId} serverReady={serverReady} />
					<button
						aria-label={t("Recent changes")}
						className="memory-manage-row"
						onClick={() => openPanel("history")}
						type="button"
					>
						<ArrowCounterClockwise aria-hidden="true" size={iconSize.xl} />
						<span className="memory-manage-copy">
							<strong>{t("Recent changes")}</strong>
							<span>{t("Review and undo")}</span>
						</span>
						<CaretRight aria-hidden="true" size={iconSize.md} />
					</button>
					<button
						aria-label={t("Storage location")}
						className="memory-manage-row"
						onClick={() => openPanel("storage")}
						type="button"
					>
						<FolderOpen aria-hidden="true" size={iconSize.xl} />
						<span className="memory-manage-copy">
							<strong>{t("Storage location")}</strong>
							<span>{t("Global and current project memory folders")}</span>
						</span>
						<CaretRight aria-hidden="true" size={iconSize.md} />
					</button>
				</div>
			</section>

			<section className="settings-section">
				<header className="settings-section-heading">
					<h3>{t("Automatic consolidation")}</h3>
				</header>
				<div className="settings-card">
					<div className="general-setting-row">
						<div className="general-setting-copy">
							<span>{t("Consolidate memory while idle")}</span>
							<p>{t("Review past conversations to combine useful memories and remove outdated details.")}</p>
						</div>
						<div className="general-setting-control">
							<label className="web-search-toggle">
								<span className="sr-only">{t("Consolidate memory while idle")}</span>
								<input
									aria-label={t("Consolidate memory while idle")}
									checked={dreamDraft?.enabled ?? settings?.dream.enabled ?? false}
									disabled={!serverReady || busy}
									onChange={(event) => toggleDream(event.target.checked)}
									aria-checked={dreamDraft?.enabled ?? settings?.dream.enabled ?? false}
									role="switch"
									type="checkbox"
								/>
								<span aria-hidden="true" className="web-search-toggle-track" />
							</label>
						</div>
					</div>
					{modelChoicesError ? (
						<div className="memory-info-banner" role="alert">
							<XCircle aria-hidden="true" size={iconSize.lg} />
							<span>{t("Couldn’t load memory model choices.")}</span>
						</div>
					) : null}
					<button
						aria-label={t("Advanced settings")}
						className="memory-manage-row memory-advanced-entry"
						onClick={() => {
							setAdvancedBaseline(dreamDraft);
							openPanel("advanced");
						}}
						type="button"
					>
						<span className="memory-manage-copy">
							<strong>{t("Advanced settings")}</strong>
							<span>{t("Model, frequency and cleanup")}</span>
						</span>
						<CaretRight aria-hidden="true" size={iconSize.md} />
					</button>
					{dreamLastRun ? (
						<div className="memory-info-banner">
							<Moon aria-hidden="true" size={iconSize.lg} />
							<span>
								{t("Last dream: {{added}} added, {{updated}} updated, {{deleted}} deleted", {
									added: dreamLastRun.added,
									updated: dreamLastRun.updated,
									deleted: dreamLastRun.deleted,
								})}
								{` · ${dreamTimestamp(dreamLastRun.at)}`}
							</span>
						</div>
					) : null}
					{settings?.dream.modelAvailable === false ? (
						<div className="memory-info-banner">
							<Info aria-hidden="true" size={iconSize.lg} />
							<span>{t("No credentialed model is available for dreaming.")}</span>
						</div>
					) : null}
					<div className="memory-dream-actions">
						<span className="memory-run-hint">{t("Uses your saved settings and model quota.")}</span>
						<button
							aria-label={t("Run memory consolidation now")}
							className="settings-secondary-button"
							disabled={!serverReady || dreamBusy !== null || settings?.dream.modelAvailable === false}
							onClick={() => void runDreamNow()}
							type="button"
						>
							<Moon aria-hidden="true" size={iconSize.md} />
							{dreamBusy === "run" ? t("Running…") : t("Run now")}
						</button>
						{dreamDraftDirty ? (
							<span className="memory-history-meta">{t("Save changes to use them for the next run.")}</span>
						) : null}
						{failedRunId !== null ? (
							<button
								aria-label={t("Undo changes from failed run")}
								className="settings-secondary-button"
								disabled={!serverReady || dreamBusy !== null}
								onClick={() => void undoDreamRun(failedRunId)}
								type="button"
							>
								<ArrowCounterClockwise aria-hidden="true" size={iconSize.md} />
								{dreamBusy === "undo" ? t("Undoing…") : t("Undo changes from failed run")}
							</button>
						) : null}
						{dreamLastRun ? (
							<button
								aria-label={t("Undo the last dream run")}
								className="settings-secondary-button"
								disabled={!serverReady || dreamBusy !== null}
								onClick={() => void undoDreamRun(dreamLastRun.runId)}
								type="button"
							>
								<ArrowCounterClockwise aria-hidden="true" size={iconSize.md} />
								{dreamBusy === "undo" ? t("Undoing…") : t("Undo last run")}
							</button>
						) : null}
					</div>
				</div>
			</section>

			<MemoryNotesDialogs
				notesModel={notesModel}
				open={activePanel === "notes"}
				onClose={() => setActivePanel(null)}
				projectScopeAvailable={projectScopeAvailable}
				projectRoot={settings.vault.projectRoot}
				serverReady={serverReady}
				feedback={dialogFeedback}
			/>
			{activePanel === "storage" && (
				<MemoryDialog title={t("Storage location")} onClose={() => setActivePanel(null)}>
					<div className="memory-storage-location">
						<strong>{t("Global")}</strong>
						<p className="memory-vault-path">{settings?.vault.globalDir}</p>
					</div>
					{settings?.vault.projectDir && (
						<div className="memory-storage-location">
							<strong>{t("Project")}</strong>
							<p>{settings.vault.projectRoot}</p>
							<p className="memory-vault-path">{settings.vault.projectDir}</p>
						</div>
					)}
				</MemoryDialog>
			)}
			{activePanel === "advanced" && dreamDraft && (
				<MemoryDialog
					title={t("Advanced settings")}
					description={t("Model, frequency and cleanup")}
					dirty={JSON.stringify(dreamDraft) !== JSON.stringify(advancedBaseline)}
					busy={busy}
					onClose={() => {
						if (advancedBaseline) setDreamDraft(advancedBaseline);
						setActivePanel(null);
					}}
					footer={
						<button
							className="settings-primary-button"
							disabled={!serverReady || busy || Boolean(dreamParse && !dreamParse.ok)}
							onClick={() =>
								void save().then((saved) => {
									if (saved) setActivePanel(null);
								})
							}
							type="button"
						>
							{t(busy ? "Saving…" : "Save settings")}
						</button>
					}
				>
					<div className="memory-advanced-body memory-note-editor-grid">
						<MemoryDreamSettings
							disabled={!serverReady || busy}
							draft={dreamDraft}
							modelOptions={dreamModelOptions}
							onChange={setDreamDraft}
						/>
					</div>
					{dreamFieldError && (
						<p role="alert" className="settings-action-message error">
							{t(dreamFieldError)}
						</p>
					)}
					{dialogFeedback}
				</MemoryDialog>
			)}
			<MemoryHistoryDialog
				api={api}
				history={history}
				reloadHistory={reloadHistory}
				reloadNotes={reloadNotes}
				open={activePanel === "history"}
				onClose={() => setActivePanel(null)}
				serverReady={serverReady}
				dreamBusy={dreamBusy}
				theme={theme}
				onError={setError}
				feedback={dialogFeedback}
			/>

			<div className="settings-form-actions memory-form-actions">
				{settingsDirty ? (
					<output className="settings-unsaved-label">{t("Unsaved changes")}</output>
				) : (
					<span className="memory-section-caption">
						{t("Preferences and consolidation settings apply after saving.")}
					</span>
				)}
				{error ? (
					<p className="settings-action-message error web-search-message" role="alert">
						<XCircle aria-hidden="true" size={iconSize.lg} />
						{error}
					</p>
				) : null}
				{dreamFieldError ? (
					<p className="settings-action-message error web-search-message" role="alert">
						<XCircle aria-hidden="true" size={iconSize.lg} />
						{t(dreamFieldError)}
					</p>
				) : null}
				<button
					className="settings-primary-button"
					disabled={!serverReady || busy || !settingsDirty || dreamFieldError !== null}
					onClick={() => void save()}
					type="button"
				>
					{busy ? t("Saving…") : t("Save")}
				</button>
			</div>

			{notice ? <FloatingSystemNotice title={notice} tone="success" /> : null}
		</div>
	);
}
