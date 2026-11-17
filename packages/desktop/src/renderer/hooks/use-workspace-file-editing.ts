import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import type { WorkspaceFileDraft } from "../components/FilePanel.tsx";
import { loadStoredFiles, saveStoredFiles } from "../workspace-files.ts";
import type { SessionWorkspace } from "../workspace-tabs.ts";
import { mapTabs, type WorkspaceTab, workspaceTabs } from "../workspace-tabs.ts";

interface PendingFileClose {
	readonly sessionId: string;
	readonly tabId: string;
	readonly name: string;
}

interface WorkspaceFileEditing {
	readonly fileDrafts: ReadonlyMap<string, WorkspaceFileDraft>;
	readonly setFileDrafts: Dispatch<SetStateAction<ReadonlyMap<string, WorkspaceFileDraft>>>;
	readonly savingFileTabIds: ReadonlySet<string>;
	readonly setSavingFileTabIds: Dispatch<SetStateAction<ReadonlySet<string>>>;
	readonly pendingFileClose: PendingFileClose | null;
	readonly setPendingFileClose: Dispatch<SetStateAction<PendingFileClose | null>>;
	readonly pendingCloseCancelRef: RefObject<HTMLButtonElement | null>;
	readonly loadFileDraft: (tabId: string, file: WorkspaceFileDraft["file"]) => void;
	readonly updateFileDraft: (ownerSessionId: string, tabId: string, text: string) => void;
	readonly saveFileTab: (ownerSessionId: string, tabId: string) => Promise<void>;
	readonly closeTab: (id: string) => void;
	readonly discardPendingFile: () => void;
	readonly saveAndClosePendingFile: () => Promise<void>;
}

export function useWorkspaceFileEditing({
	api,
	workspace,
	mutateWorkspace,
	expandedBySession,
	removeTabInternal,
	onError,
}: {
	readonly api: Pick<MetisDesktopApi, "writeWorkspaceFile">;
	readonly workspace: SessionWorkspace;
	readonly mutateWorkspace: (update: (current: SessionWorkspace) => SessionWorkspace) => void;
	readonly expandedBySession: ReadonlyMap<string, readonly string[]>;
	readonly removeTabInternal: (id: string) => void;
	readonly onError: (cause: unknown) => void;
}): WorkspaceFileEditing {
	const [fileDrafts, setFileDrafts] = useState<ReadonlyMap<string, WorkspaceFileDraft>>(new Map());

	const [savingFileTabIds, setSavingFileTabIds] = useState<ReadonlySet<string>>(new Set());

	const [pendingFileClose, updatePendingFileClose] = useState<PendingFileClose | null>(null);
	const pendingFileCloseRef = useRef<PendingFileClose | null>(null);
	const saveAndCloseRef = useRef<{ readonly tabId: string } | null>(null);
	const setPendingFileClose = useCallback<Dispatch<SetStateAction<PendingFileClose | null>>>((update) => {
		// Invalidate the old close before React commits a cancellation or replacement.
		const next = typeof update === "function" ? update(pendingFileCloseRef.current) : update;
		if (next !== pendingFileCloseRef.current) saveAndCloseRef.current = null;
		pendingFileCloseRef.current = next;
		updatePendingFileClose(next);
	}, []);

	const pendingCloseCancelRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!pendingFileClose) return;
		const cancel = (event: KeyboardEvent) => {
			if (event.key === "Escape") setPendingFileClose(null);
		};
		document.addEventListener("keydown", cancel);
		return () => document.removeEventListener("keydown", cancel);
	}, [pendingFileClose, setPendingFileClose]);

	const loadFileDraft = (tabId: string, file: WorkspaceFileDraft["file"]) => {
		setFileDrafts((current) => {
			const existing = current.get(tabId);
			if (
				existing?.file.relativePath === file.relativePath &&
				(existing.text !== existing.savedText || existing.file.revision === file.revision)
			)
				return current;
			return new Map(current).set(tabId, { file, savedText: file.text, text: file.text });
		});
	};

	const updateFileDraft = (ownerSessionId: string, tabId: string, text: string) => {
		if (saveAndCloseRef.current?.tabId === tabId) saveAndCloseRef.current = null;
		setFileDrafts((current) => {
			const draft = current.get(tabId);
			if (!draft) return current;
			return new Map(current).set(tabId, { ...draft, text });
		});
		mutateWorkspace((workspace) => {
			const fileTab = workspaceTabs(workspace).find(
				(tab): tab is Extract<WorkspaceTab, { kind: "file" }> => tab.kind === "file" && tab.id === tabId,
			);
			if (!fileTab || fileTab.fixed) return workspace;
			const next = mapTabs(workspace, (tab) => (tab.id === tabId ? { ...fileTab, fixed: true } : tab));
			saveStoredFiles(
				ownerSessionId,
				fileTab.cwd,
				workspaceTabs(next),
				expandedBySession.get(ownerSessionId) ?? loadStoredFiles(ownerSessionId, fileTab.cwd).expandedPaths,
			);
			return next;
		});
	};

	const saveFileTab = async (ownerSessionId: string, tabId: string): Promise<void> => {
		const tab = workspaceTabs(workspace).find((candidate) => candidate.id === tabId);
		const draft = fileDrafts.get(tabId);
		if (
			!tab ||
			tab.kind !== "file" ||
			!tab.relativePath ||
			!draft ||
			draft.text === draft.savedText ||
			savingFileTabIds.has(tabId)
		)
			return;
		const textToSave = draft.text;
		setSavingFileTabIds((current) => new Set(current).add(tabId));
		try {
			const result = await api.writeWorkspaceFile({
				sessionId: ownerSessionId,
				relativePath: tab.relativePath,
				text: textToSave,
				expectedRevision: draft.file.revision,
			});
			setFileDrafts((current) => {
				const latest = current.get(tabId);
				if (!latest) return current;
				return new Map(current).set(tabId, {
					file: {
						...latest.file,
						text: textToSave,
						revision: result.revision,
						byteLength: result.byteLength,
					},
					savedText: textToSave,
					text: latest.text,
				});
			});
		} catch (cause) {
			const message = cause instanceof Error ? cause.message : String(cause);
			for (const expected of ["Workspace file changed on disk", "Workspace file is too large to save"]) {
				if (message.includes(expected)) throw new Error(expected);
			}
			throw cause;
		} finally {
			setSavingFileTabIds((current) => {
				const next = new Set(current);
				next.delete(tabId);
				return next;
			});
		}
	};

	const closeTab = (id: string) => {
		const closing = workspaceTabs(workspace).find((tab) => tab.id === id);
		if (!closing || savingFileTabIds.has(id)) return;
		if (closing.kind === "file") {
			const draft = fileDrafts.get(id);
			if (draft && draft.text !== draft.savedText) {
				setPendingFileClose({ sessionId: closing.sessionId, tabId: id, name: closing.title });
				return;
			}
		}
		removeTabInternal(id);
	};

	useEffect(() => {
		if (pendingFileClose?.tabId) pendingCloseCancelRef.current?.focus();
	}, [pendingFileClose?.tabId]);

	const discardPendingFile = () => {
		if (!pendingFileClose) return;
		removeTabInternal(pendingFileClose.tabId);
		setPendingFileClose(null);
	};

	const saveAndClosePendingFile = async () => {
		if (!pendingFileClose || savingFileTabIds.has(pendingFileClose.tabId)) return;
		const request = { tabId: pendingFileClose.tabId };
		saveAndCloseRef.current = request;
		try {
			await saveFileTab(pendingFileClose.sessionId, pendingFileClose.tabId);
			if (saveAndCloseRef.current !== request) return;
			removeTabInternal(pendingFileClose.tabId);
			setPendingFileClose(null);
		} catch (cause) {
			onError(cause);
		}
	};
	return {
		fileDrafts,
		setFileDrafts,
		savingFileTabIds,
		setSavingFileTabIds,
		pendingFileClose,
		setPendingFileClose,
		pendingCloseCancelRef,
		loadFileDraft,
		updateFileDraft,
		saveFileTab,
		closeTab,
		discardPendingFile,
		saveAndClosePendingFile,
	};
}
