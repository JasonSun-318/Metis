import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopUpdateState, MetisDesktopApi } from "../../shared/desktop-api.ts";
import type { SystemNoticeTone } from "../components/SystemNotice.tsx";

interface TransientSystemNotice {
	readonly tone: SystemNoticeTone;
	readonly title: string;
	readonly message?: string;
}

export interface DesktopUpdateControls {
	readonly state: DesktopUpdateState;
	readonly checking: boolean;
	check(): Promise<DesktopUpdateState | "unsupported">;
	run(): Promise<void>;
}

export function useDesktopUpdate(
	api: Pick<MetisDesktopApi, "subscribeUpdate" | "getUpdateState" | "checkForUpdate" | "startUpdate" | "applyUpdate">,
	reportError: (cause: unknown) => void,
) {
	const [updateNotice, setUpdateNotice] = useState<TransientSystemNotice | null>(null);

	const [checkingUpdate, setCheckingUpdate] = useState(false);

	const updateCheckTask = useRef<ReturnType<DesktopUpdateControls["check"]> | null>(null);

	const [updateState, setUpdateState] = useState<DesktopUpdateState>({ status: "unavailable" });

	useEffect(() => {
		let readingInitialState = true;
		const unsubscribe = api.subscribeUpdate((state) => {
			readingInitialState = false;
			setUpdateState(state);
		});
		void api
			.getUpdateState()
			.then((state) => {
				if (readingInitialState) setUpdateState(state);
			})
			.catch(() => undefined);
		return () => {
			readingInitialState = false;
			unsubscribe();
		};
	}, [api]);

	const check = useCallback(() => {
		if (updateCheckTask.current) return updateCheckTask.current;
		setCheckingUpdate(true);
		const task = api
			.checkForUpdate()
			.catch((error: unknown): "unsupported" => {
				const message = error instanceof Error ? error.message : String(error);
				if (message.includes("unavailable in this build") || message.includes("not supported in this build")) {
					return "unsupported";
				}
				throw error;
			})
			.finally(() => {
				updateCheckTask.current = null;
				setCheckingUpdate(false);
			});
		updateCheckTask.current = task;
		return task;
	}, [api]);

	const checkDesktopUpdate = useCallback(async () => {
		setUpdateNotice(null);
		try {
			const next = await check();
			if (next === "unsupported") {
				setUpdateNotice({ tone: "info", title: "Update checks are not supported in this build" });
			} else if (next.status === "unavailable") {
				setUpdateNotice({ tone: "success", title: "Metis is up to date" });
			} else if (next.status === "available") {
				void api.startUpdate().catch(reportError);
			}
		} catch {
			setUpdateNotice({
				tone: "error",
				title: "Update check failed",
				message: "Could not check for updates. Check your connection and try again.",
			});
		}
	}, [api, check, reportError]);

	const runDesktopUpdate = useCallback(
		() => (updateState.status === "ready" ? api.applyUpdate() : api.startUpdate()),
		[api, updateState.status],
	);
	const startDesktopUpdate = useCallback(() => {
		void runDesktopUpdate().catch(reportError);
	}, [reportError, runDesktopUpdate]);
	const desktopUpdate: DesktopUpdateControls = {
		state: updateState,
		checking: checkingUpdate,
		check,
		run: runDesktopUpdate,
	};
	return { updateNotice, setUpdateNotice, desktopUpdate, checkDesktopUpdate, startDesktopUpdate };
}
