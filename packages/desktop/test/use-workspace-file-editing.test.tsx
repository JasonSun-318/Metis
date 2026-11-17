// @vitest-environment jsdom

import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceFileEditing } from "../src/renderer/hooks/use-workspace-file-editing.ts";
import type { FileTab, SessionWorkspace } from "../src/renderer/workspace-tabs.ts";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";

const roots: Root[] = [];
type Editing = ReturnType<typeof useWorkspaceFileEditing>;
type WriteResult = Awaited<ReturnType<MetisDesktopApi["writeWorkspaceFile"]>>;

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (cause: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

async function mount() {
	const write = deferred<WriteResult>();
	const writeWorkspaceFile = vi.fn<MetisDesktopApi["writeWorkspaceFile"]>().mockReturnValue(write.promise);
	const removeTabInternal = vi.fn();
	const onError = vi.fn();
	const tabs: FileTab[] = ["first", "second"].map((id) => ({
		kind: "file",
		id,
		sessionId: "session-1",
		cwd: "/workspace",
		title: `${id}.txt`,
		relativePath: `${id}.txt`,
		fixed: true,
	}));
	const workspace: SessionWorkspace = {
		panes: [],
		activePaneId: "pane-1",
		nextNumber: 1,
		tools: new Map([["session-1", { tabs, activeId: "first" }]]),
	};
	let current!: Editing;
	function Harness() {
		current = useWorkspaceFileEditing({
			api: { writeWorkspaceFile },
			workspace,
			mutateWorkspace: vi.fn(),
			expandedBySession: new Map(),
			removeTabInternal,
			onError,
		});
		return null;
	}
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	roots.push(root);
	await act(async () =>
		root.render(
			<StrictMode>
				<Harness />
			</StrictMode>,
		),
	);
	await act(async () => {
		for (const tab of tabs) {
			current.loadFileDraft(tab.id, {
				kind: "text",
				relativePath: tab.relativePath!,
				absolutePath: `/workspace/${tab.relativePath}`,
				text: "original",
				revision: "r1",
				byteLength: 8,
			});
			current.updateFileDraft(tab.sessionId, tab.id, "first edit");
		}
	});
	// Closing reads committed draft state, just as the tab's click handler does.
	await act(async () => current.closeTab("first"));
	return {
		get state() {
			return current;
		},
		write,
		writeWorkspaceFile,
		removeTabInternal,
		onError,
		async change(action: (state: Editing) => void) {
			await act(async () => action(current));
		},
		async startSave() {
			let saving!: Promise<void>;
			await act(async () => {
				saving = current.saveAndClosePendingFile();
			});
			return { saving };
		},
	};
}

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(async () => {
	await act(async () => {
		for (const root of roots.splice(0)) root.unmount();
	});
	document.body.replaceChildren();
});

describe("useWorkspaceFileEditing", () => {
	it("closes the saved tab when its close intent and draft are unchanged", async () => {
		const result = await mount();
		const { saving } = await result.startSave();
		expect(result.state.savingFileTabIds.has("first")).toBe(true);
		expect(result.removeTabInternal).not.toHaveBeenCalled();
		await act(async () => {
			result.write.resolve({ revision: "r2", byteLength: 10 });
			await saving;
		});
		expect(result.writeWorkspaceFile).toHaveBeenCalledExactlyOnceWith({
			sessionId: "session-1",
			relativePath: "first.txt",
			text: "first edit",
			expectedRevision: "r1",
		});
		expect(result.removeTabInternal).toHaveBeenCalledExactlyOnceWith("first");
		expect(result.state.pendingFileClose).toBeNull();
		expect(result.state.savingFileTabIds.size).toBe(0);
	});

	it("preserves a newer draft after canceling an in-flight save-and-close", async () => {
		const result = await mount();
		const { saving } = await result.startSave();
		await result.change((state) => {
			state.setPendingFileClose(null);
			state.updateFileDraft("session-1", "first", "newer unsaved edit");
		});
		await act(async () => {
			result.write.resolve({ revision: "r2", byteLength: 10 });
			await saving;
		});
		expect(result.removeTabInternal).not.toHaveBeenCalled();
		expect(result.state.fileDrafts.get("first")).toMatchObject({
			savedText: "first edit",
			text: "newer unsaved edit",
		});
		expect(result.state.pendingFileClose).toBeNull();
	});

	it("preserves the close intent when a workspace cleanup leaves it unchanged", async () => {
		const result = await mount();
		const { saving } = await result.startSave();
		await result.change((state) => state.setPendingFileClose((current) => current));
		await act(async () => {
			result.write.resolve({ revision: "r2", byteLength: 10 });
			await saving;
		});
		expect(result.removeTabInternal).toHaveBeenCalledExactlyOnceWith("first");
		expect(result.state.pendingFileClose).toBeNull();
	});

	it("honors a cancellation made immediately before the write settles", async () => {
		const result = await mount();
		const { saving } = await result.startSave();
		await act(async () => {
			result.state.setPendingFileClose(null);
			result.write.resolve({ revision: "r2", byteLength: 10 });
			await saving;
		});
		expect(result.removeTabInternal).not.toHaveBeenCalled();
	});

	it.each(["committed", "batched"] as const)(
		"keeps %s edits made during a write and saves them before closing",
		async (timing) => {
			const result = await mount();
			const { saving } = await result.startSave();
			if (timing === "committed") {
				await result.change((state) => state.updateFileDraft("session-1", "first", "newer unsaved edit"));
			}
			await act(async () => {
				if (timing === "batched") result.state.updateFileDraft("session-1", "first", "newer unsaved edit");
				result.write.resolve({ revision: "r2", byteLength: 10 });
				await saving;
			});
			expect(result.removeTabInternal).not.toHaveBeenCalled();
			expect(result.state.pendingFileClose?.tabId).toBe("first");
			expect(result.state.fileDrafts.get("first")).toMatchObject({
				savedText: "first edit",
				text: "newer unsaved edit",
			});
			result.writeWorkspaceFile.mockResolvedValueOnce({ revision: "r3", byteLength: 18 });
			await act(async () => result.state.saveAndClosePendingFile());
			expect(result.writeWorkspaceFile).toHaveBeenLastCalledWith({
				sessionId: "session-1",
				relativePath: "first.txt",
				text: "newer unsaved edit",
				expectedRevision: "r2",
			});
			expect(result.removeTabInternal).toHaveBeenCalledExactlyOnceWith("first");
		},
	);

	it("does not close a tab or clear a different pending close intent after an older save", async () => {
		const result = await mount();
		const { saving } = await result.startSave();
		await result.change((state) => {
			state.setPendingFileClose(null);
			state.closeTab("second");
		});
		await act(async () => {
			result.write.resolve({ revision: "r2", byteLength: 10 });
			await saving;
		});
		expect(result.removeTabInternal).not.toHaveBeenCalled();
		expect(result.state.pendingFileClose?.tabId).toBe("second");
	});

	it("keeps the tab and dirty draft available when the write fails", async () => {
		const result = await mount();
		const { saving } = await result.startSave();
		const failure = new Error("write failed");
		await act(async () => {
			result.write.reject(failure);
			await saving;
		});
		expect(result.removeTabInternal).not.toHaveBeenCalled();
		expect(result.state.pendingFileClose?.tabId).toBe("first");
		expect(result.state.fileDrafts.get("first")).toMatchObject({ savedText: "original", text: "first edit" });
		expect(result.state.savingFileTabIds.size).toBe(0);
		expect(result.onError).toHaveBeenCalledExactlyOnceWith(failure);
	});
});
