// @vitest-environment jsdom

import type { QueuedTurnView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useQueuedTurnEditing } from "../src/renderer/hooks/use-queued-turn-editing.ts";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";

const turn: QueuedTurnView = {
	queueItemId: "queue-1",
	revision: "original",
	state: "queued",
	text: "Original",
	attachments: [],
};
afterEach(() => document.body.replaceChildren());

async function harness() {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	const updateQueuedTurn = vi
		.fn()
		.mockResolvedValue({ queuedTurn: { ...turn, state: "paused", revision: "editing" } });
	const prefill = vi.fn(),
		submit = vi.fn(),
		onNotice = vi.fn(),
		onError = vi.fn();
	let controls!: ReturnType<typeof useQueuedTurnEditing>;
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	function View({ turns, hasDraft }: { turns: readonly QueuedTurnView[]; hasDraft: boolean }) {
		controls = useQueuedTurnEditing({
			api: { updateQueuedTurn } as unknown as MetisDesktopApi,
			sessionId: "session-1",
			turns,
			ready: true,
			blocked: false,
			hasDraft,
			submit,
			prefill,
			onClearError: () => undefined,
			onError,
			onNotice,
		});
		return null;
	}
	const render = async (turns: readonly QueuedTurnView[] = [turn], hasDraft = false) => {
		await act(async () => root.render(<View turns={turns} hasDraft={hasDraft} />));
	};
	await render();
	return {
		get controls() {
			return controls;
		},
		updateQueuedTurn,
		prefill,
		submit,
		onNotice,
		onError,
		render,
		close: () => act(async () => root.unmount()),
	};
}

it("pauses before editing and saves references while restoring delivery", async () => {
	const h = await harness();
	await act(async () => h.controls.edit(turn));
	expect(h.updateQueuedTurn).toHaveBeenCalledWith(
		expect.objectContaining({ paused: true, expectedRevision: "original" }),
	);
	expect(h.controls.editing).toBe(true);
	const quotes = [{ sourceItemId: "item-1", sourceRole: "assistant" as const, selectedText: "Quote" }];
	await act(async () => h.controls.submitComposer({ text: "Changed", attachments: [], conversationQuotes: quotes }));
	expect(h.updateQueuedTurn).toHaveBeenLastCalledWith(
		expect.objectContaining({
			paused: false,
			expectedRevision: "editing",
			conversationQuotes: quotes,
			text: "Changed",
		}),
	);
	expect(h.controls.editing).toBe(false);
	await h.close();
});

it("cancels with the original text and does not send a previously paused message", async () => {
	const h = await harness();
	await act(async () => h.controls.edit({ ...turn, state: "paused" }));
	await act(async () => h.controls.cancel());
	expect(h.updateQueuedTurn).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Original", paused: true }));
	expect(h.prefill).toHaveBeenLastCalledWith({ text: "", replace: true, attachments: [] });
	expect(h.controls.editing).toBe(false);
	await h.close();
});

it("preserves an existing composer draft instead of merging it", async () => {
	const h = await harness();
	await h.render([turn], true);
	await act(async () => h.controls.edit(turn));
	expect(h.updateQueuedTurn).not.toHaveBeenCalled();
	expect(h.prefill).not.toHaveBeenCalled();
	expect(h.onNotice).toHaveBeenCalled();
	await h.close();
});

it("exits stale editing when the message is sent or deleted elsewhere", async () => {
	const h = await harness();
	await act(async () => h.controls.edit(turn));
	await h.render([]);
	expect(h.controls.editing).toBe(false);
	expect(h.prefill).toHaveBeenLastCalledWith({ text: "", attachments: [] });
	await act(async () => h.controls.submitComposer({ text: "Recovered", attachments: [] }));
	expect(h.submit).toHaveBeenCalledWith({ text: "Recovered", attachments: [] });
	await h.close();
});

it("recovers a draft when the queue changes while saving is pending", async () => {
	const h = await harness();
	await act(async () => h.controls.edit(turn));
	let rejectSave!: (error: Error) => void;
	h.updateQueuedTurn.mockReturnValueOnce(
		new Promise((_, reject) => {
			rejectSave = reject;
		}),
	);
	let saved!: Promise<void>;
	await act(async () => {
		saved = h.controls.submitComposer({ text: "Unsaved", attachments: [] });
	});
	await h.render([]);
	expect(h.controls.editing).toBe(true);
	await act(async () => {
		rejectSave(new Error("Queued message changed"));
		await expect(saved).rejects.toThrow();
	});
	expect(h.controls.editing).toBe(false);
	expect(h.prefill).toHaveBeenLastCalledWith({ text: "", attachments: [] });
	await h.close();
});

it("keeps editing and the draft when saving fails", async () => {
	const h = await harness();
	await act(async () => h.controls.edit(turn));
	h.updateQueuedTurn.mockRejectedValueOnce(new Error("Connection failed"));
	await act(async () => {
		await expect(h.controls.submitComposer({ text: "Unsaved", attachments: [] })).rejects.toThrow();
	});
	expect(h.controls.editing).toBe(true);
	expect(h.onError).toHaveBeenCalled();
	await h.close();
});
