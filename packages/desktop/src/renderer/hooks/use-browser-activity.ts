import { useCallback, useRef, useState } from "react";
import type { DesktopDownloadItem, DesktopHistoryEntry, MetisDesktopApi } from "../../shared/desktop-api.ts";

/** Snapshot reads and push events share version counters so late reads cannot replace newer events. */
export function useBrowserActivity(
	api: Pick<MetisDesktopApi, "listBrowserDownloads" | "listBrowserHistory">,
	profile: { readonly profileId: string },
) {
	const [downloads, setDownloads] = useState<readonly DesktopDownloadItem[]>([]);
	const [downloadsStatus, setDownloadsStatus] = useState<"loading" | "ready" | "error">("loading");
	const [history, setHistory] = useState<readonly DesktopHistoryEntry[]>([]);
	const [historyStatus, setHistoryStatus] = useState<"loading" | "ready" | "error">("loading");
	const downloadsRef = useRef<HTMLDivElement>(null);
	const historyRef = useRef<HTMLDivElement>(null);
	const downloadsRequestRef = useRef(0);
	const historyRequestRef = useRef(0);
	const downloadsEventVersionRef = useRef(0);
	const historyEventVersionRef = useRef(0);
	const downloadsRetryBusyRef = useRef(false);
	const historyRetryBusyRef = useRef(false);
	const profileIdRef = useRef(profile.profileId);
	const previousProfileIdRef = useRef(profile.profileId);
	profileIdRef.current = profile.profileId;
	const beginDownloadsRead = useCallback(() => {
		const request = ++downloadsRequestRef.current;
		const eventVersion = downloadsEventVersionRef.current;
		setDownloadsStatus("loading");
		void api.listBrowserDownloads().then(
			(listed) => {
				if (request !== downloadsRequestRef.current) return;
				downloadsRetryBusyRef.current = false;
				if (eventVersion === downloadsEventVersionRef.current) setDownloads(listed);
				setDownloadsStatus("ready");
			},
			() => {
				if (request !== downloadsRequestRef.current) return;
				downloadsRetryBusyRef.current = false;
				if (eventVersion === downloadsEventVersionRef.current) setDownloadsStatus("error");
			},
		);
	}, [api]);

	const beginHistoryRead = useCallback(
		(profileId: string) => {
			const request = ++historyRequestRef.current;
			const eventVersion = historyEventVersionRef.current;
			setHistoryStatus("loading");
			void api.listBrowserHistory({ profileId }).then(
				(listed) => {
					if (request !== historyRequestRef.current || profileIdRef.current !== profileId) return;
					historyRetryBusyRef.current = false;
					if (eventVersion === historyEventVersionRef.current) setHistory(listed);
					setHistoryStatus("ready");
				},
				() => {
					if (request !== historyRequestRef.current || profileIdRef.current !== profileId) return;
					historyRetryBusyRef.current = false;
					if (eventVersion === historyEventVersionRef.current) setHistoryStatus("error");
				},
			);
		},
		[api],
	);

	function retryDownloadsRead() {
		if (downloadsRetryBusyRef.current) return;
		downloadsRetryBusyRef.current = true;
		const trigger = downloadsRef.current?.firstElementChild;
		if (trigger instanceof HTMLButtonElement) trigger.focus();
		beginDownloadsRead();
	}

	function retryHistoryRead() {
		if (historyRetryBusyRef.current) return;
		historyRetryBusyRef.current = true;
		const trigger = historyRef.current?.firstElementChild;
		if (trigger instanceof HTMLButtonElement) trigger.focus();
		beginHistoryRead(profileIdRef.current);
	}

	const receiveDownloads = useCallback((downloads: readonly DesktopDownloadItem[]) => {
		downloadsEventVersionRef.current += 1;
		setDownloads(downloads);
		setDownloadsStatus("ready");
	}, []);
	const receiveHistory = useCallback((profileId: string, entries: readonly DesktopHistoryEntry[]) => {
		if (profileId !== profileIdRef.current) return;
		historyEventVersionRef.current += 1;
		setHistory(entries);
		setHistoryStatus("ready");
	}, []);
	const startActivityReads = useCallback(
		(profileId: string) => {
			if (previousProfileIdRef.current !== profileId) {
				previousProfileIdRef.current = profileId;
				setHistory([]);
			}
			downloadsRetryBusyRef.current = false;
			historyRetryBusyRef.current = false;
			beginDownloadsRead();
			beginHistoryRead(profileId);
		},
		[beginDownloadsRead, beginHistoryRead],
	);
	const invalidateActivityReads = useCallback(() => {
		downloadsRequestRef.current += 1;
		historyRequestRef.current += 1;
	}, []);
	return {
		downloads,
		downloadsStatus,
		downloadsRef,
		history,
		historyStatus,
		historyRef,
		retryDownloadsRead,
		retryHistoryRead,
		receiveDownloads,
		receiveHistory,
		startActivityReads,
		invalidateActivityReads,
	};
}
