import type { MemoryChangelogEntryView, MemorySettingsView, ModelSettingsView } from "@metis/app-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { useMemoryNotes } from "../hooks/use-memory-notes.ts";
import { ArrowCounterClockwise, ChatCircle, Database, Info, Moon, XCircle } from "../icons.tsx";
import { cachedSettingsView, rememberSettingsView, useDelayedLoading } from "../settings-async.ts";
import { iconSize } from "../ui/icon-size.ts";
import { MemoryDreamSettings } from "./MemoryDreamSettings.tsx";
import { MemoryHistoryView } from "./MemoryHistoryView.tsx";
import { MemoryNotesView } from "./MemoryNotesView.tsx";
import { MemorySessionsView, useMemorySessions } from "./MemorySessionSettings.tsx";
import { type DreamSettingsDraft, parseDreamDraft, toDreamDraft } from "./memory-dream-settings.ts";
import {
	SettingsCard,
	SettingsDiscardDialog,
	SettingsNavRow,
	SettingsRow,
	SettingsSection,
	SettingsSubViewHeader,
	SettingsSwitch,
	useResetSettingsScroll,
	useSubViewEscape,
} from "./SettingsPrimitives.tsx";
import { FloatingSystemNotice } from "./SystemNotice.tsx";

interface MemorySettingsCache {
	readonly view: MemorySettingsView;
	readonly history: readonly MemoryChangelogEntryView[];
}

type MemorySubView = "overview" | "notes" | "sessions" | "history" | "advanced";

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
	const rootRef = useRef<HTMLDivElement>(null);
	const [activePanel, setActivePanel] = useState<MemorySubView>("overview");
	const [advancedBaseline, setAdvancedBaseline] = useState<DreamSettingsDraft | null>(null);
	const [confirmDiscardTarget, setConfirmDiscardTarget] = useState<"advanced" | "note" | null>(null);
	const cachedSettings = cachedSettingsView<MemorySettingsCache>(api, memorySettingsCacheKey(sessionId));
	const [settings, setSettings] = useState<MemorySettingsView | null>(cachedSettings?.view ?? null);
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

	const sessionsState = useMemorySessions(api, serverReady);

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
	const { closeNote, draft: noteDraft, noteBusy, noteDirty, reloadNotes } = notesModel;

	useEffect(() => {
		if (notice === null) return;
		const timer = setTimeout(() => setNotice(null), 2_500);
		return () => clearTimeout(timer);
	}, [notice]);

	useResetSettingsScroll(rootRef, `${activePanel}:${noteDraft !== null}`);

	const dreamDraftDirty = Boolean(
		dreamDraft &&
			savedDreamDraft &&
			(dreamDraft.enabled !== savedDreamDraft.enabled ||
				dreamDraft.modelKey !== savedDreamDraft.modelKey ||
				dreamDraft.minHours !== savedDreamDraft.minHours ||
				dreamDraft.minSessions !== savedDreamDraft.minSessions ||
				dreamDraft.maxUnusedDays !== savedDreamDraft.maxUnusedDays),
	);
	const advancedDirty = Boolean(
		activePanel === "advanced" &&
			dreamDraft &&
			advancedBaseline &&
			JSON.stringify(dreamDraft) !== JSON.stringify(advancedBaseline),
	);
	const dreamParse = dreamDraft ? parseDreamDraft(dreamDraft) : null;
	const dirty = (activePanel === "advanced" && dreamDraftDirty) || noteDirty;
	useEffect(() => {
		onDirtyChange?.(dirty);
	}, [dirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	const requestCloseNote = useCallback(() => {
		if (noteBusy !== null) return;
		if (noteDirty) setConfirmDiscardTarget("note");
		else {
			setError(null);
			closeNote();
		}
	}, [closeNote, noteBusy, noteDirty]);

	const requestCloseAdvanced = useCallback(() => {
		if (busy) return;
		if (advancedDirty) setConfirmDiscardTarget("advanced");
		else {
			setError(null);
			setActivePanel("overview");
		}
	}, [advancedDirty, busy]);

	const handleSubViewEscape = useCallback(() => {
		if (activePanel === "notes" && noteDraft !== null) {
			requestCloseNote();
			return;
		}
		if (activePanel === "advanced") {
			requestCloseAdvanced();
			return;
		}
		if (activePanel !== "overview") {
			setError(null);
			setActivePanel("overview");
		}
	}, [activePanel, noteDraft, requestCloseAdvanced, requestCloseNote]);

	useSubViewEscape(
		activePanel !== "overview",
		handleSubViewEscape,
		confirmDiscardTarget !== null || busy || noteBusy !== null,
	);

	/** Refresh run state/history/notes after a dream run; unsaved Dream drafts survive. */
	const reloadAfterDream = async () => {
		const [view, recent] = await Promise.all([
			api.getMemorySettings(sessionId === undefined ? undefined : { sessionId }),
			api.listMemoryHistory({ limit: HISTORY_LIMIT }),
		]);
		rememberSettingsView<MemorySettingsCache>(api, memorySettingsCacheKey(sessionId), {
			view,
			history: recent.entries,
		});
		setHistory([...recent.entries]);
		setSettings(view);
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

	const persist = async (
		nextEnabled: boolean,
		nextActiveContext: boolean,
		nextDreamDraft: DreamSettingsDraft | null,
	): Promise<boolean> => {
		if (!settings || !serverReady || busy) return false;
		const parsed = nextDreamDraft ? parseDreamDraft(nextDreamDraft) : null;
		if (parsed && !parsed.ok) {
			setError(t(parsed.message));
			return false;
		}
		const previousSettings = settings;
		const previousDreamDraft = dreamDraft;
		setSettings({
			...settings,
			enabled: nextEnabled,
			activeContext: nextActiveContext,
			dream: nextDreamDraft ? { ...settings.dream, enabled: nextDreamDraft.enabled } : settings.dream,
		});
		if (nextDreamDraft) setDreamDraft(nextDreamDraft);
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const next = await api.updateMemorySettings({
				...(sessionId === undefined ? {} : { sessionId }),
				enabled: nextEnabled,
				activeContext: nextActiveContext,
				...(parsed ? { dream: parsed.value } : {}),
			});
			setSettings(next);
			if (nextDreamDraft) setSavedDreamDraft(nextDreamDraft);
			if (history) {
				rememberSettingsView<MemorySettingsCache>(api, memorySettingsCacheKey(sessionId), {
					view: next,
					history,
				});
			}
			setNotice(t("Saved"));
			return true;
		} catch (cause) {
			setSettings(previousSettings);
			setDreamDraft(previousDreamDraft);
			setError(cause instanceof Error ? cause.message : t("Couldn’t save memory settings."));
			return false;
		} finally {
			setBusy(false);
		}
	};

	const toggleImmediate = (patch: {
		readonly enabled?: boolean;
		readonly activeContext?: boolean;
		readonly dreamEnabled?: boolean;
	}) => {
		if (!settings || !serverReady || busy) return;
		const baseDream = savedDreamDraft ?? dreamDraft;
		const nextDream =
			baseDream && patch.dreamEnabled !== undefined ? { ...baseDream, enabled: patch.dreamEnabled } : baseDream;
		void persist(patch.enabled ?? settings.enabled, patch.activeContext ?? settings.activeContext, nextDream);
	};

	const showLoadingPlaceholder = useDelayedLoading(settings === null);
	if (!settings) {
		if (!error) {
			if (!showLoadingPlaceholder) return null;
			return <output aria-label={t("Memory settings")} className="status-block settings-loading" />;
		}
		return (
			<div className="settings-page memory-page" data-settings-layout="form">
				<SettingsSection
					className="memory-settings-section"
					id="memory-preferences"
					title={t("Memory preferences")}
				>
					<SettingsCard className="memory-settings-card">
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
					</SettingsCard>
				</SettingsSection>
			</div>
		);
	}

	const dreamLastRun = settings.dream.lastRun;
	const projectScopeAvailable = settings.vault.projectDir !== undefined;
	const dreamEnabled = dreamDraft?.enabled ?? settings.dream.enabled;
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

	const openPanel = (panel: Exclude<MemorySubView, "overview">) => {
		setError(null);
		setNotice(null);
		setActivePanel(panel);
	};

	const subViewFeedback = (
		<>
			{error ? (
				<p className="settings-action-message error" role="alert">
					<XCircle aria-hidden="true" size={iconSize.lg} />
					{error}
				</p>
			) : null}
		</>
	);

	return (
		<div className="memory-settings-root" ref={rootRef}>
			{activePanel === "notes" ? (
				<MemoryNotesView
					feedback={subViewFeedback}
					notesModel={notesModel}
					onBack={() => {
						setError(null);
						setActivePanel("overview");
					}}
					onRequestCloseNote={requestCloseNote}
					projectRoot={settings.vault.projectRoot}
					projectScopeAvailable={projectScopeAvailable}
					serverReady={serverReady}
				/>
			) : activePanel === "sessions" ? (
				<MemorySessionsView
					currentSessionId={sessionId}
					onBack={() => {
						setError(null);
						setActivePanel("overview");
					}}
					serverReady={serverReady}
					state={sessionsState}
				/>
			) : activePanel === "history" ? (
				<MemoryHistoryView
					api={api}
					dreamBusy={dreamBusy}
					feedback={subViewFeedback}
					history={history}
					onBack={() => {
						setError(null);
						setActivePanel("overview");
					}}
					onError={setError}
					reloadHistory={reloadHistory}
					reloadNotes={reloadNotes}
					serverReady={serverReady}
					theme={theme}
				/>
			) : activePanel === "advanced" && dreamDraft ? (
				<div
					className="settings-page memory-page model-subview"
					data-memory-view="advanced"
					data-settings-layout="form"
				>
					<SettingsSubViewHeader
						backAriaLabel={t("Back to memory")}
						backLabel={t("Memory")}
						busy={busy}
						onBack={requestCloseAdvanced}
						title={t("Advanced settings")}
					/>
					<SettingsCard className="memory-advanced-card">
						<form
							className="memory-advanced-form"
							onSubmit={(event) => {
								event.preventDefault();
								void persist(settings.enabled, settings.activeContext, dreamDraft).then((saved) => {
									if (saved) setActivePanel("overview");
								});
							}}
						>
							<MemoryDreamSettings
								disabled={!serverReady || busy}
								draft={dreamDraft}
								modelOptions={dreamModelOptions}
								onChange={setDreamDraft}
							/>
							{dreamFieldError ? (
								<p className="settings-action-message error" role="alert">
									{t(dreamFieldError)}
								</p>
							) : null}
							{subViewFeedback}
							<footer className="model-subview-footer">
								<div className="model-subview-footer-actions">
									<button
										className="settings-secondary-button"
										disabled={busy}
										onClick={requestCloseAdvanced}
										type="button"
									>
										{advancedDirty ? t("Cancel") : t("Close")}
									</button>
									<button
										className="settings-primary-button"
										disabled={!serverReady || busy || Boolean(dreamParse && !dreamParse.ok)}
										type="submit"
									>
										{t(busy ? "Saving…" : "Save settings")}
									</button>
								</div>
							</footer>
						</form>
					</SettingsCard>
				</div>
			) : (
				<div className="settings-page memory-page" data-memory-view="overview" data-settings-layout="form">
					{error ? (
						<p className="settings-action-message error" role="alert">
							<XCircle aria-hidden="true" size={iconSize.lg} />
							{error}
						</p>
					) : null}

					<SettingsSection
						className="memory-settings-section"
						id="memory-preferences"
						title={t("Memory preferences")}
					>
						<SettingsCard className="memory-settings-card">
							<SettingsRow
								control={
									<SettingsSwitch
										checked={settings.enabled}
										disabled={!serverReady || busy}
										id="memory-enabled"
										label={t("Enable long-term memory")}
										onChange={(enabled) => toggleImmediate({ enabled })}
									/>
								}
								id="memory-enabled"
								label={t("Enable long-term memory")}
							/>
							<SettingsRow
								control={
									<SettingsSwitch
										checked={settings.activeContext}
										disabled={!serverReady || busy}
										id="memory-active-context"
										label={t("Remember project progress")}
										onChange={(activeContext) => toggleImmediate({ activeContext })}
									/>
								}
								id="memory-active-context"
								label={t("Remember project progress")}
								muted={!settings.enabled}
							/>
						</SettingsCard>
					</SettingsSection>

					<SettingsSection id="memory-management" title={t("Manage memory")}>
						<SettingsCard className="memory-management-card">
							<SettingsNavRow
								ariaLabel={t("Manage saved memories")}
								className="memory-manage-row"
								icon={<Database size={iconSize.lg} />}
								id="memory-notes"
								onClick={() => openPanel("notes")}
								title={t("Saved memories")}
							/>
							<SettingsNavRow
								ariaLabel={t("Conversation memory")}
								className="memory-manage-row"
								icon={<ChatCircle size={iconSize.lg} />}
								id="memory-sessions"
								meta={
									sessionsState.sessions
										? t("{{count}} with exceptions", { count: sessionsState.excludedCount })
										: t("Loading…")
								}
								onClick={() => openPanel("sessions")}
								title={t("Conversation memory")}
							/>
							<SettingsNavRow
								ariaLabel={t("Recent changes")}
								className="memory-manage-row"
								icon={<ArrowCounterClockwise size={iconSize.lg} />}
								id="memory-history"
								meta={history ? String(history.length) : undefined}
								onClick={() => openPanel("history")}
								title={t("Recent changes")}
							/>
						</SettingsCard>
					</SettingsSection>

					<SettingsSection id="memory-consolidation" title={t("Automatic consolidation")}>
						<SettingsCard>
							<SettingsRow
								control={
									<SettingsSwitch
										checked={dreamEnabled}
										disabled={!serverReady || busy}
										id="memory-dream-enabled"
										label={t("Consolidate memory while idle")}
										onChange={(enabled) => toggleImmediate({ dreamEnabled: enabled })}
									/>
								}
								id="memory-dream-enabled"
								label={t("Consolidate memory while idle")}
							/>
							<SettingsNavRow
								ariaLabel={t("Advanced settings")}
								className="memory-manage-row"
								id="memory-dream-advanced"
								onClick={() => {
									setAdvancedBaseline(dreamDraft);
									openPanel("advanced");
								}}
								title={t("Advanced settings")}
							/>
							{modelChoicesError ? (
								<div className="memory-info-banner" role="alert">
									<XCircle aria-hidden="true" size={iconSize.lg} />
									<span>{t("Couldn’t load memory model choices.")}</span>
								</div>
							) : null}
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
							{settings.dream.modelAvailable === false ? (
								<div className="memory-info-banner">
									<Info aria-hidden="true" size={iconSize.lg} />
									<span>{t("No credentialed model is available for dreaming.")}</span>
								</div>
							) : null}
							<div className="memory-dream-actions">
								<button
									aria-label={t("Run memory consolidation now")}
									className="settings-secondary-button"
									disabled={!serverReady || dreamBusy !== null || settings.dream.modelAvailable === false}
									onClick={() => void runDreamNow()}
									type="button"
								>
									<Moon aria-hidden="true" size={iconSize.md} />
									{dreamBusy === "run" ? t("Running…") : t("Run now")}
								</button>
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
						</SettingsCard>
					</SettingsSection>
				</div>
			)}

			<SettingsDiscardDialog
				copy={t("Your changes have not been saved. Keep editing to save them, or discard them to leave.")}
				discardLabel={t("Discard changes")}
				keepLabel={t("Keep editing")}
				onDiscard={() => {
					const target = confirmDiscardTarget;
					setConfirmDiscardTarget(null);
					setError(null);
					if (target === "advanced") {
						if (advancedBaseline) setDreamDraft(advancedBaseline);
						setActivePanel("overview");
					} else if (target === "note") {
						closeNote();
					}
				}}
				onKeep={() => setConfirmDiscardTarget(null)}
				open={confirmDiscardTarget !== null}
				title={t("Discard unsaved changes?")}
			/>

			{notice ? <FloatingSystemNotice onDismiss={() => setNotice(null)} title={notice} tone="success" /> : null}
		</div>
	);
}
