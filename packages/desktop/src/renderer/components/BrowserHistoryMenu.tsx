import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { DesktopHistoryEntry } from "../../shared/desktop-api.ts";
import { ClockCounterClockwise } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { AnimatedMenu } from "./AnimatedMenu.tsx";

function formatHistoryTime(visitedAt: number): string {
	return new Date(visitedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function BrowserHistoryMenu({
	history,
	historyStatus,
	historyRef,
	historyOpen,
	previewBusy,
	toggleHistory,
	retryHistoryRead,
	clearBrowserHistoryEntries,
	openHistoryEntry,
}: {
	readonly history: readonly DesktopHistoryEntry[];
	readonly historyStatus: "loading" | "ready" | "error";
	readonly historyRef: RefObject<HTMLDivElement | null>;
	readonly historyOpen: boolean;
	readonly previewBusy: boolean;
	readonly toggleHistory: () => void;
	readonly retryHistoryRead: () => void;
	readonly clearBrowserHistoryEntries: () => void;
	readonly openHistoryEntry: (url: string) => void;
}) {
	const { t } = useTranslation();
	return (
		<div className="browser-history" ref={historyRef}>
			<button
				aria-busy={previewBusy}
				aria-expanded={historyOpen}
				aria-label={t("History")}
				className="browser-toolbar-button"
				disabled={previewBusy}
				onClick={toggleHistory}
				type="button"
			>
				<ClockCounterClockwise aria-hidden="true" size={iconSize.md} />
			</button>
			<AnimatedMenu open={historyOpen} aria-label={t("History")} className="browser-downloads-menu" role="menu">
				<div className="browser-downloads-header">
					<span>{t("History")}</span>
					<button
						className="browser-history-clear"
						disabled={history.length === 0}
						onClick={clearBrowserHistoryEntries}
						role="menuitem"
						type="button"
					>
						{t("Clear history")}
					</button>
				</div>
				{historyStatus === "loading" && history.length === 0 && (
					<p className="browser-downloads-empty">{t("Loading browsing history…")}</p>
				)}
				{historyStatus === "error" && (
					<div className="browser-downloads-error" role="alert">
						<span>{t("History could not be loaded")}</span>
						<button className="browser-history-clear" onClick={retryHistoryRead} type="button">
							{t("Retry")}
						</button>
					</div>
				)}
				{history.length === 0
					? historyStatus === "ready" && <p className="browser-downloads-empty">{t("No history yet")}</p>
					: history.map((entry) => (
							<button
								className="browser-history-row"
								key={entry.entryId}
								onClick={() => openHistoryEntry(entry.url)}
								role="menuitem"
								title={entry.url}
								type="button"
							>
								<span className="browser-download-name">{entry.title}</span>
								<span className="browser-download-meta">
									{formatHistoryTime(entry.visitedAt)} · {entry.url}
								</span>
							</button>
						))}
			</AnimatedMenu>
		</div>
	);
}
