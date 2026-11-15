import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopUpdateState, MetisDesktopApi } from "../../shared/desktop-api.ts";
import type { SystemNoticeTone } from "../components/SystemNotice.tsx";

interface TransientSystemNotice {
	readonly tone: SystemNoticeTone;
	readonly title: string;
	readonly message?: string;
}

export function useDesktopUpdate(
	api: Pick<MetisDesktopApi, "subscribeUpdate" | "getUpdateState" | "checkForUpdate" | "startUpdate">,
	reportError: (cause: unknown) => void,
) {
	const [updateNotice, setUpdateNotice] = useState<TransientSystemNotice | null>(null);

	const [checkingUpdate, setCheckingUpdate] = useState(false);

	const updateCheckTask = useRef<Promise<void> | null>(null);

	const [updateState, setUpdateState] = useState<DesktopUpdateState>({ status: "unavailable" });

	useEffect(() => {
		let disposed = false;
		let receivedEvent = false;
		const unsubscribe = api.subscribeUpdate((state) => {
			receivedEvent = true;
			if (!disposed) setUpdateState(state);
		});
		void api
			.getUpdateState()
			.then((state) => {
				if (!disposed && !receivedEvent) setUpdateState(state);
			})
			.catch(() => undefined);
		return () => {
			disposed = true;
			unsubscribe();
		};
	}, [api]);

	const checkDesktopUpdate = useCallback(() => {
		if (updateCheckTask.current) return;
		setUpdateNotice(null);
		setCheckingUpdate(true);
		const task = api
			.checkForUpdate()
			.then((next) => {
				setUpdateState((current) => {
					if (current.status === "downloading" || current.status === "ready") return current;
					return next;
				});
				if (next.status === "unavailable") setUpdateNotice({ tone: "success", title: "Metis is up to date" });
			})
			.catch((error: unknown) => {
				const message = error instanceof Error ? error.message : String(error);
				if (message.includes("unavailable in this build") || message.includes("not supported in this build")) {
					setUpdateNotice({ tone: "info", title: "Update checks are not supported in this build" });
				} else {
					setUpdateNotice({
						tone: "error",
						title: "Update check failed",
						message: "Could not check for updates. Check your connection and try again.",
					});
				}
			})
			.finally(() => {
				updateCheckTask.current = null;
				setCheckingUpdate(false);
			});
		updateCheckTask.current = task;
	}, [api]);

	const startDesktopUpdate = useCallback(() => {
		void api.startUpdate().catch(reportError);
	}, [api, reportError]);
	return { updateNotice, setUpdateNotice, checkingUpdate, updateState, checkDesktopUpdate, startDesktopUpdate };
}
