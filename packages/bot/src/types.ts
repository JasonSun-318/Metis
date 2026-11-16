export const BOT_ACTIVITIES = ["idle", "thinking", "searching", "working", "listening"] as const;

export type BotActivity = (typeof BOT_ACTIVITIES)[number];
export type BotComposerInteraction = "inactive" | "focused" | "typing";
export type BotReactionKind = "success" | "failure";
export type BotCompletionReaction = "happy" | "excited" | "proud" | "celebrate" | "playful";
export type BotReaction = BotCompletionReaction | "sad" | "confused" | "surprised" | "angry";
export type BotTerminalOutcome = "completed" | "failed" | "cancelled";
export type BotVisualState =
	| "idle"
	| "sleeping"
	| "waking"
	| "listening"
	| "thinking"
	| "searching"
	| "working"
	| BotReaction;
export type BotScenePhase = "activity" | "interaction" | "reaction";

export interface BotToolReaction {
	readonly id: string;
	readonly kind: BotReactionKind;
}

export interface BotTurnState {
	readonly id: string;
	readonly outcome?: BotTerminalOutcome;
	readonly successReaction?: BotCompletionReaction;
}

export interface BotActivityInput {
	readonly running: boolean;
	readonly activity: BotActivity;
	readonly interaction?: BotComposerInteraction;
	readonly reactions?: readonly BotToolReaction[];
	readonly turn?: BotTurnState;
	readonly motionActive?: boolean;
}

export interface BotScene {
	readonly activity: BotActivity;
	readonly interaction: BotComposerInteraction;
	readonly state: BotVisualState;
	readonly phase: BotScenePhase;
	readonly settling: boolean;
	readonly revision: number;
	readonly nextTransitionAt?: number;
}

export type BotStateDurations = Readonly<Record<"waking" | BotReaction, number>>;

export interface BotDirectorOptions {
	readonly durations?: Partial<BotStateDurations>;
	readonly transitionMs?: number;
	readonly sleepAfterMs?: number;
}
