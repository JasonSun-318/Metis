import type { BotView, ItemView, RetryStatusView, SessionDeliveredFileView, TurnView } from "@metis/app-protocol";
import type { BotComposerInteraction } from "@metis/bot";

export interface TranscriptTurnProps {
	readonly bot?: BotView;
	readonly items: readonly ItemView[];
	readonly running?: boolean;
	readonly retry?: RetryStatusView;
	readonly waitingForAnswer?: boolean;
	readonly startedAt?: string;
	readonly runId?: string;
	readonly botActive?: boolean;
	readonly answerActionsVisible?: boolean;
	readonly composerInteraction?: BotComposerInteraction;
	readonly turn?: TurnView;
	readonly onFork?: (entryId: string) => void;
	readonly onCopy?: (text: string) => void;
	readonly onJumpToQuote?: (itemId: string, liveItemId?: string) => void;
	readonly onOpenDeliveredFile?: (fileId: string, action: "default" | "reveal") => void;
	readonly onPreviewDeliveredFile?: (file: SessionDeliveredFileView) => void;
}

export function sameTurnProps(left: TranscriptTurnProps, right: TranscriptTurnProps): boolean {
	return (
		left.bot === right.bot &&
		left.running === right.running &&
		left.retry === right.retry &&
		left.waitingForAnswer === right.waitingForAnswer &&
		left.startedAt === right.startedAt &&
		left.runId === right.runId &&
		left.botActive === right.botActive &&
		left.answerActionsVisible === right.answerActionsVisible &&
		left.composerInteraction === right.composerInteraction &&
		left.turn === right.turn &&
		left.onFork === right.onFork &&
		left.onCopy === right.onCopy &&
		left.onJumpToQuote === right.onJumpToQuote &&
		left.onOpenDeliveredFile === right.onOpenDeliveredFile &&
		left.onPreviewDeliveredFile === right.onPreviewDeliveredFile &&
		left.items.length === right.items.length &&
		left.items.every((item, index) => item === right.items[index])
	);
}
