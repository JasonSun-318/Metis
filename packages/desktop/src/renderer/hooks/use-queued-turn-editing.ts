import type { QueuedTurnView } from "@metis/app-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import type { ComposerPrefillRequest } from "../components/Composer.tsx";
import { type ConversationSubmission, composerPayload } from "../composer-submission.ts";
import { queuedTurnActionError } from "../session-view-utils.ts";

interface QueuedTurnEdit {
	readonly turn: QueuedTurnView;
	readonly originalRevision: string;
	readonly wasPaused: boolean;
}

export function useQueuedTurnEditing({
	api,
	sessionId,
	turns,
	ready,
	blocked,
	hasDraft,
	submit,
	prefill,
	onClearError,
	onError,
	onNotice,
}: {
	readonly api: MetisDesktopApi;
	readonly sessionId: string;
	readonly turns: readonly QueuedTurnView[];
	readonly ready: boolean;
	readonly blocked: boolean;
	readonly hasDraft: boolean;
	readonly submit: (input: ConversationSubmission) => Promise<void>;
	readonly prefill: (request: Omit<ComposerPrefillRequest, "id">) => void;
	readonly onClearError: () => void;
	readonly onError: (error: unknown) => void;
	readonly onNotice: (message: string | null) => void;
}) {
	const [editing, setEditing] = useState<QueuedTurnEdit>();
	const [busy, setBusy] = useState(false);
	const mutating = useRef(false);

	useEffect(() => {
		if (!editing || !ready || busy) return;
		const current = turns.find((turn) => turn.queueItemId === editing.turn.queueItemId);
		if (
			current &&
			current.state !== "sending" &&
			(current.revision === editing.turn.revision || current.revision === editing.originalRevision)
		)
			return;
		setEditing(undefined);
		prefill({ text: "", attachments: [] });
		onNotice(
			"The queued message changed elsewhere. Your text is kept as a new draft; add its attachments again if needed.",
		);
	}, [busy, editing, onNotice, prefill, ready, turns]);

	const edit = useCallback(
		async (turn: QueuedTurnView) => {
			if (!ready || blocked || mutating.current || editing) return;
			if (hasDraft) {
				onNotice("Send or clear the current draft before editing a queued message.");
				return;
			}
			mutating.current = true;
			setBusy(true);
			onClearError();
			try {
				const { queuedTurn } = await api.updateQueuedTurn({
					sessionId,
					requestId: crypto.randomUUID(),
					queueItemId: turn.queueItemId,
					expectedRevision: turn.revision,
					text: turn.text,
					paused: true,
				});
				setEditing({ turn: queuedTurn, originalRevision: turn.revision, wasPaused: turn.state === "paused" });
				prefill({
					text: queuedTurn.text,
					replace: true,
					attachments: queuedTurn.attachments.map((attachment, queuedTurnIndex) => ({
						name: attachment.name,
						queuedTurnIndex,
					})),
				});
			} catch (cause) {
				const error = queuedTurnActionError(cause);
				onError(error);
				throw error;
			} finally {
				mutating.current = false;
				setBusy(false);
			}
		},
		[api, blocked, editing, hasDraft, onClearError, onError, onNotice, prefill, ready, sessionId],
	);

	const cancel = useCallback(async () => {
		if (!editing || !ready || blocked || mutating.current) return;
		mutating.current = true;
		setBusy(true);
		onClearError();
		try {
			await api.updateQueuedTurn({
				sessionId,
				requestId: crypto.randomUUID(),
				queueItemId: editing.turn.queueItemId,
				expectedRevision: editing.turn.revision,
				text: editing.turn.text,
				paused: editing.wasPaused,
			});
			setEditing(undefined);
			prefill({ text: "", replace: true, attachments: [] });
		} catch (cause) {
			const error = queuedTurnActionError(cause);
			onError(error);
			throw error;
		} finally {
			mutating.current = false;
			setBusy(false);
		}
	}, [api, blocked, editing, onClearError, onError, prefill, ready, sessionId]);

	const submitComposer = useCallback(
		async (input: ConversationSubmission) => {
			if (!editing) return submit(input);
			if (!ready || blocked || mutating.current) throw new Error("Queued message is not ready to save");
			mutating.current = true;
			setBusy(true);
			onClearError();
			try {
				await api.updateQueuedTurn({
					sessionId,
					requestId: crypto.randomUUID(),
					queueItemId: editing.turn.queueItemId,
					expectedRevision: editing.turn.revision,
					...composerPayload(input),
					paused: editing.wasPaused,
					retainedAttachmentIndexes: [
						...(input.queuedTurnAttachmentIndexes ?? editing.turn.attachments.map((_, index) => index)),
					],
				});
				setEditing(undefined);
			} catch (cause) {
				const error = queuedTurnActionError(cause);
				onError(error);
				throw error;
			} finally {
				mutating.current = false;
				setBusy(false);
			}
		},
		[api, blocked, editing, onClearError, onError, ready, sessionId, submit],
	);

	return { editing: editing !== undefined, busy, edit, cancel, submitComposer };
}
