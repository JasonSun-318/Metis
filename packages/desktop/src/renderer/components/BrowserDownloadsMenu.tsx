import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { DesktopDownloadControlType, DesktopDownloadItem } from "../../shared/desktop-api.ts";
import { DownloadSimple, Folder } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { AnimatedMenu } from "./AnimatedMenu.tsx";
import { BrowserDownloadActions } from "./BrowserDownloadActions.tsx";
import { browserDownloadPresentation } from "./browser-download-presentation.ts";

function BrowserDownloadRow({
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
		<div className="browser-download-row" data-download-state={download.state}>
			<div className="browser-download-main">
				<div className="browser-download-info">
					<span className="browser-download-name" title={download.filename}>
						{download.filename}
					</span>
					<span className="browser-download-meta">
						{size} · {stateLabel}
						{showProgressPercent ? ` · ${percent}%` : ""}
					</span>
				</div>
				<BrowserDownloadActions
					actions={actions}
					className="browser-download-actions"
					downloadId={download.downloadId}
					iconSize={iconSize.sm}
					menuItem
					onAction={onAction}
					revealIcon={Folder}
				/>
			</div>
			{showProgress && (
				<div aria-hidden="true" className="browser-download-progress">
					<i style={{ width: `${percent ?? 0}%` }} />
				</div>
			)}
		</div>
	);
}

export function BrowserDownloadsMenu({
	downloads,
	downloadsStatus,
	downloadsRef,
	downloadsOpen,
	previewBusy,
	toggleDownloads,
	retryDownloadsRead,
	runDownloadAction,
}: {
	readonly downloads: readonly DesktopDownloadItem[];
	readonly downloadsStatus: "loading" | "ready" | "error";
	readonly downloadsRef: RefObject<HTMLDivElement | null>;
	readonly downloadsOpen: boolean;
	readonly previewBusy: boolean;
	readonly toggleDownloads: () => void;
	readonly retryDownloadsRead: () => void;
	readonly runDownloadAction: (type: DesktopDownloadControlType, downloadId: string) => void;
}) {
	const { t } = useTranslation();
	return (
		<div className="browser-downloads" ref={downloadsRef}>
			<button
				aria-busy={previewBusy}
				aria-expanded={downloadsOpen}
				aria-label={t("Downloads")}
				className="browser-toolbar-button browser-downloads-button"
				disabled={previewBusy}
				onClick={toggleDownloads}
				type="button"
			>
				<DownloadSimple aria-hidden="true" size={iconSize.md} />
				{downloads.some((download) => download.state === "progressing" || download.state === "paused") && (
					<span aria-hidden="true" className="browser-download-badge" />
				)}
			</button>
			<AnimatedMenu open={downloadsOpen} aria-label={t("Downloads")} className="browser-downloads-menu" role="menu">
				<div className="browser-downloads-header">{t("Downloads")}</div>
				{downloadsStatus === "loading" && downloads.length === 0 && (
					<p className="browser-downloads-empty">{t("Loading downloads…")}</p>
				)}
				{downloadsStatus === "error" && (
					<div className="browser-downloads-error" role="alert">
						<span>{t("Downloads could not be loaded")}</span>
						<button className="browser-history-clear" onClick={retryDownloadsRead} type="button">
							{t("Retry")}
						</button>
					</div>
				)}
				{downloads.length === 0
					? downloadsStatus === "ready" && <p className="browser-downloads-empty">{t("No downloads yet")}</p>
					: downloads.map((download) => (
							<BrowserDownloadRow download={download} key={download.downloadId} onAction={runDownloadAction} />
						))}
			</AnimatedMenu>
		</div>
	);
}
