import type { MemoryChangelogEntryView } from "@metis/app-protocol";
import { PatchDiff, type WorkerInitializationRenderOptions, WorkerPoolContextProvider } from "@pierre/diffs/react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { ArrowCounterClockwise, CaretRight, Database, Info } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { SettingsCard, SettingsSubViewHeader } from "./SettingsPrimitives.tsx";

/** Ops that leave an undoable snapshot in the vault changelog. */
const UNDOABLE_OPS = new Set(["create", "append", "replace", "str_replace", "rename", "delete"]);
const DIFF_OPTIONS: NonNullable<React.ComponentProps<typeof PatchDiff>["options"]> = {
	diffStyle: "unified",
	disableFileHeader: true,
	hunkSeparators: "line-info-basic",
	lineDiffType: "word-alt",
	overflow: "scroll",
};

const DIFF_WORKER_POOL = {
	poolSize: 2,
	totalASTLRUCacheSize: 24,
	workerFactory: () => new Worker(new URL("../workers/diff-worker.ts", import.meta.url), { type: "module" }),
};

const DIFF_HIGHLIGHTER: Record<"dark" | "light", WorkerInitializationRenderOptions> = {
	dark: { theme: "pierre-dark", lineDiffType: "word-alt", langs: ["markdown"] },
	light: { theme: "pierre-light", lineDiffType: "word-alt", langs: ["markdown"] },
};

function changeTarget(entry: MemoryChangelogEntryView): string {
	return "slug" in entry.target ? entry.target.slug : `_${entry.target.block}`;
}

function changeSummary(entry: MemoryChangelogEntryView, translate: (key: string) => string): string {
	const operations: Record<MemoryChangelogEntryView["op"], string> = {
		create: "Memory created",
		append: "Memory updated",
		replace: "Memory updated",
		str_replace: "Memory updated",
		rename: "Memory renamed",
		delete: "Memory deleted",
		migrate: "Memory imported",
		undo: "Memory restored",
	};
	const actors: Record<MemoryChangelogEntryView["actor"]["kind"], string> = {
		user: "You",
		agent: "Metis",
		dream: "Consolidation",
		migrate: "Import",
	};
	return `${translate(operations[entry.op])} · ${translate(entry.scope === "global" ? "Global" : "Project")} · ${translate(actors[entry.actor.kind])}`;
}

function changeTimestamp(entry: MemoryChangelogEntryView): string {
	const parsed = Date.parse(entry.ts);
	return Number.isNaN(parsed) ? entry.ts : new Date(parsed).toLocaleString();
}

type DiffState =
	| { readonly kind: "loading" }
	| { readonly kind: "error" }
	| { readonly kind: "loaded"; readonly patch?: string };

export function MemoryHistoryView({
	api,
	dreamBusy,
	feedback,
	history,
	onBack,
	onError: setError,
	reloadHistory,
	reloadNotes,
	serverReady,
	theme,
}: {
	readonly api: Pick<MetisDesktopApi, "undoMemoryChange" | "readMemoryHistory">;
	readonly dreamBusy: "run" | "undo" | null;
	readonly feedback: ReactNode;
	readonly history: readonly MemoryChangelogEntryView[] | null;
	readonly onBack: () => void;
	readonly onError: (error: string | null) => void;
	readonly reloadHistory: () => Promise<void>;
	readonly reloadNotes: () => Promise<void>;
	readonly serverReady: boolean;
	readonly theme: "dark" | "light";
}) {
	const { t } = useTranslation();
	const [undoBusy, setUndoBusy] = useState<string | null>(null);
	const [expandedChange, setExpandedChange] = useState<string | null>(null);
	const [diffs, setDiffs] = useState<Record<string, DiffState>>({});

	const undo = async (entry: MemoryChangelogEntryView) => {
		setUndoBusy(entry.id);
		setError(null);
		try {
			const result = await api.undoMemoryChange({ changeId: entry.id });
			if (!result.ok) {
				setError(result.error ?? t("Couldn’t undo the memory change."));
				return;
			}
			await reloadHistory();
			setDiffs((current) => {
				if (!(entry.id in current)) return current;
				const next = { ...current };
				delete next[entry.id];
				return next;
			});
			void reloadNotes().catch(() => undefined);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t undo the memory change."));
		} finally {
			setUndoBusy(null);
		}
	};

	const toggleChangeDiff = async (entry: MemoryChangelogEntryView) => {
		if (expandedChange === entry.id) {
			setExpandedChange(null);
			return;
		}
		setExpandedChange(entry.id);
		if (diffs[entry.id]) return;
		setDiffs((current) => ({ ...current, [entry.id]: { kind: "loading" } }));
		try {
			const detail = await api.readMemoryHistory({ changeId: entry.id });
			setDiffs((current) => ({ ...current, [entry.id]: { kind: "loaded", patch: detail.patch } }));
		} catch {
			setDiffs((current) => ({ ...current, [entry.id]: { kind: "error" } }));
		}
	};

	return (
		<div className="settings-page memory-page model-subview" data-memory-view="history" data-settings-layout="wide">
			<SettingsSubViewHeader
				backAriaLabel={t("Back to memory")}
				backLabel={t("Memory")}
				busy={undoBusy !== null || dreamBusy !== null}
				onBack={onBack}
				title={t("Recent changes")}
				trailing={history ? <span className="settings-status-pill">{history.length}</span> : null}
			/>

			{feedback}

			{history === null ? (
				<output className="status-block memory-info-banner">
					<Info aria-hidden="true" size={iconSize.lg} />
					<span>{t("Loading…")}</span>
				</output>
			) : history.length === 0 ? (
				<SettingsCard className="memory-empty-state">
					<Database aria-hidden="true" size={iconSize.xl} />
					<strong>{t("No memory changes yet.")}</strong>
				</SettingsCard>
			) : (
				<SettingsCard>
					<ul className="memory-history-list">
						{history.map((entry) => {
							const undoable = UNDOABLE_OPS.has(entry.op) && entry.undoneBy === undefined;
							const diff = diffs[entry.id];
							const expanded = expandedChange === entry.id;
							return (
								<li
									className={`memory-history-row memory-history-row-expandable ${expanded ? "is-expanded" : ""}`}
									data-expanded={expanded ? "true" : "false"}
									key={entry.id}
								>
									<div className="memory-history-main">
										<button
											aria-expanded={expanded}
											className="memory-note-open"
											onClick={() => void toggleChangeDiff(entry)}
											type="button"
										>
											<CaretRight aria-hidden="true" className="memory-history-caret" size={iconSize.md} />
											<span className="memory-note-open-copy">
												<strong className="memory-history-target">{changeTarget(entry)}</strong>
												<span className="memory-history-meta">
													{changeSummary(entry, t)} · {changeTimestamp(entry)}
												</span>
											</span>
										</button>
										{undoable ? (
											<button
												aria-label={t("Undo memory change")}
												className="settings-secondary-button memory-history-undo"
												disabled={!serverReady || undoBusy !== null}
												onClick={() => void undo(entry)}
												type="button"
											>
												<ArrowCounterClockwise aria-hidden="true" size={iconSize.md} />
												{undoBusy === entry.id ? t("Undoing…") : t("Undo")}
											</button>
										) : null}
									</div>
									{expanded ? (
										<div className="memory-history-diff-inline">
											{diff === undefined || diff.kind === "loading" ? (
												<p className="memory-history-meta">{t("Loading diff…")}</p>
											) : diff.kind === "error" ? (
												<p className="memory-history-meta" role="alert">
													{t("Unable to load this change.")}
												</p>
											) : diff.patch === undefined ? (
												<p className="memory-history-meta">
													{t("No content changes remain for this entry.")}
												</p>
											) : (
												<>
													<p className="memory-history-meta">
														{t("Before this change → current version")}
													</p>
													<WorkerPoolContextProvider
														highlighterOptions={DIFF_HIGHLIGHTER[theme]}
														key={theme}
														poolOptions={DIFF_WORKER_POOL}
													>
														<PatchDiff options={DIFF_OPTIONS} patch={diff.patch} />
													</WorkerPoolContextProvider>
												</>
											)}
										</div>
									) : null}
								</li>
							);
						})}
					</ul>
				</SettingsCard>
			)}
		</div>
	);
}
