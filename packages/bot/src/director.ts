import { selectBotReaction } from "./reactions.ts";
import type {
	BotActivityInput,
	BotCompletionReaction,
	BotDirectorOptions,
	BotReaction,
	BotScene,
	BotStateDurations,
	BotTerminalOutcome,
	BotToolReaction,
	BotVisualState,
} from "./types.ts";

const DEFAULT_DURATIONS: BotStateDurations = {
	waking: 3_300,
	happy: 3_300,
	excited: 3_300,
	proud: 3_300,
	celebrate: 6_800,
	playful: 3_300,
	confused: 3_300,
	sad: 3_300,
	surprised: 3_300,
	angry: 3_300,
};

const ACTIVITY_DWELL_MS = 3_300;
const SETTLING_GRACE_MS = 50;
const TOOL_SUCCESS_REACTIONS = ["happy", "excited", "proud", "celebrate", "playful"] as const;
const TOOL_FAILURE_REACTIONS = ["confused", "sad", "surprised"] as const;
const TERMINAL_FAILURE_REACTIONS = ["sad", "confused", "angry"] as const;
const COMPLETION_REACTIONS = ["happy", "excited", "proud", "celebrate", "playful"] as const;

interface Episode {
	readonly state: "waking" | BotReaction;
	readonly phase: "interaction" | "reaction";
	readonly terminal: boolean;
	readonly settling?: boolean;
	readonly endsAt: number;
}

type PendingEpisode = Omit<Episode, "endsAt">;

interface Transition {
	readonly at: number;
	readonly episode?: PendingEpisode;
}

export class BotDirector {
	private readonly durations: BotStateDurations;
	private readonly transitionMs: number;
	private readonly sleepAfterMs: number;
	private readonly listeners = new Set<(scene: BotScene) => void>();
	private readonly seenReactions = new Set<string>();
	private scene: BotScene = {
		activity: "idle",
		interaction: "inactive",
		state: "idle",
		phase: "activity",
		settling: false,
		revision: 0,
	};
	private input: BotActivityInput = { running: false, activity: "idle", interaction: "inactive" };
	private initialized = false;
	private skipReactions = true;
	private engaged = false;
	private turnId?: string;
	private handledTerminalId?: string;
	private episode?: Episode;
	private pendingEpisode?: PendingEpisode;
	private transition?: Transition;
	private activityStartedAt = 0;
	private lastInteractionAt = 0;
	private lastReaction?: BotReaction;

	constructor(options: BotDirectorOptions = {}) {
		this.durations = { ...DEFAULT_DURATIONS, ...options.durations };
		this.transitionMs = options.transitionMs ?? 0;
		this.sleepAfterMs = options.sleepAfterMs ?? 120_000;
	}

	snapshot(): BotScene {
		return this.scene;
	}

	subscribe(listener: (scene: BotScene) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	update(input: BotActivityInput, now: number): void {
		const turnChanged = input.turn?.id !== this.turnId;
		if (turnChanged) {
			this.turnId = input.turn?.id;
			this.handledTerminalId = undefined;
			this.seenReactions.clear();
			this.skipReactions = true;
			this.engaged = false;
		}
		const interaction = input.interaction ?? "inactive";
		const previousInteraction = this.input.interaction ?? "inactive";
		const reactions = this.takeNewReactions(input.reactions ?? []);
		const firstUpdate = !this.initialized;
		const meaningfulChange =
			firstUpdate ||
			turnChanged ||
			input.running !== this.input.running ||
			input.activity !== this.input.activity ||
			interaction !== previousInteraction ||
			reactions.length > 0;
		if (meaningfulChange) this.lastInteractionAt = now;
		this.input = { ...input, interaction };
		this.initialized = true;
		if (input.running) this.engaged = true;

		const outcome = input.turn?.outcome;
		if (outcome && this.handledTerminalId !== this.turnId) {
			this.handledTerminalId = this.turnId;
			if (this.engaged && !firstUpdate) {
				this.handleTerminal(outcome, input.turn?.successReaction);
				this.continue(now);
				return;
			}
		}

		if (input.running && !firstUpdate && !this.skipReactions) {
			for (const reaction of reactions) this.queueToolReaction(reaction);
		}
		this.skipReactions = false;
		if (
			!input.running &&
			previousInteraction === "inactive" &&
			interaction !== "inactive" &&
			!this.episode &&
			(this.scene.state === "idle" || this.scene.state === "sleeping")
		) {
			this.pendingEpisode = { state: "waking", phase: "interaction", terminal: false };
			this.cancelActivityTransition();
		}
		this.continue(now);
	}

	advance(now: number): void {
		if (this.episode) {
			if (now < this.episode.endsAt) return;
			if (this.episode.phase === "reaction" && this.input.motionActive !== undefined) {
				if (!this.episode.settling) {
					this.episode = { ...this.episode, settling: true };
					this.setScene({ settling: true, nextTransitionAt: now + SETTLING_GRACE_MS });
					return;
				}
				if (this.input.motionActive) {
					this.setScene({ nextTransitionAt: undefined });
					return;
				}
			}
			this.finishEpisode(now);
			return;
		}
		if (this.transition) {
			if (now < this.transition.at) return;
			if (this.input.motionActive) {
				this.setScene({ settling: true, nextTransitionAt: undefined });
				return;
			}
			this.completeTransition(now);
			return;
		}
		if (this.scene.nextTransitionAt !== undefined && now >= this.scene.nextTransitionAt) this.continue(now);
	}

	reset(): void {
		this.input = { running: false, activity: "idle", interaction: "inactive" };
		this.initialized = false;
		this.skipReactions = true;
		this.engaged = false;
		this.turnId = undefined;
		this.handledTerminalId = undefined;
		this.seenReactions.clear();
		this.episode = undefined;
		this.pendingEpisode = undefined;
		this.transition = undefined;
		this.activityStartedAt = 0;
		this.lastInteractionAt = 0;
		this.lastReaction = undefined;
		this.setScene({ activity: "idle", interaction: "inactive", state: "idle", phase: "activity", settling: false });
	}

	private takeNewReactions(reactions: readonly BotToolReaction[]): BotToolReaction[] {
		const added: BotToolReaction[] = [];
		for (const reaction of reactions) {
			if (this.seenReactions.has(reaction.id)) continue;
			this.seenReactions.add(reaction.id);
			added.push(reaction);
		}
		return added;
	}

	private handleTerminal(outcome: BotTerminalOutcome, successReaction: BotCompletionReaction | undefined): void {
		if (outcome === "cancelled") {
			this.episode = undefined;
			this.pendingEpisode = undefined;
			this.transition = undefined;
			this.engaged = false;
			this.setScene({ settling: false, nextTransitionAt: undefined });
			return;
		}
		const preferred = successReaction ?? selectBotReaction(this.turnId ?? "completed", COMPLETION_REACTIONS);
		const state =
			outcome === "completed"
				? preferred === this.lastReaction
					? selectBotReaction(this.turnId ?? "completed", COMPLETION_REACTIONS, this.lastReaction)
					: preferred
				: selectBotReaction(this.turnId ?? "failed", TERMINAL_FAILURE_REACTIONS, this.lastReaction);
		this.pendingEpisode = { state, phase: "reaction", terminal: true };
		if (!this.episode && !this.transition?.episode) this.cancelActivityTransition();
	}

	private queueToolReaction(reaction: BotToolReaction): void {
		if (this.pendingEpisode?.terminal || this.episode?.terminal || this.transition?.episode?.terminal) return;
		const state = selectBotReaction(
			reaction.id,
			reaction.kind === "failure" ? TOOL_FAILURE_REACTIONS : TOOL_SUCCESS_REACTIONS,
			this.lastReaction,
		);
		if (this.transition?.episode) {
			if (reaction.kind === "failure") {
				this.transition = { ...this.transition, episode: { state, phase: "reaction", terminal: false } };
			}
			return;
		}
		if (!this.pendingEpisode || reaction.kind === "failure") {
			this.pendingEpisode = { state, phase: "reaction", terminal: false };
		}
		this.cancelActivityTransition();
	}

	private continue(now: number): void {
		if (this.episode) {
			if (this.episode.settling && this.scene.nextTransitionAt === undefined && !this.input.motionActive) {
				this.finishEpisode(now);
				return;
			}
			this.setScene({});
			return;
		}
		if (this.transition) {
			if (this.scene.settling && !this.input.motionActive) {
				this.completeTransition(now);
				return;
			}
			this.setScene({});
			return;
		}
		if (this.pendingEpisode) {
			this.scheduleTransition(now, this.pendingEpisode);
			return;
		}
		const target = this.desiredState(now);
		if (target === this.scene.state) {
			this.setScene({
				phase: "activity",
				settling: false,
				nextTransitionAt: this.nextActivityDeadline(now, target),
			});
			return;
		}
		if (this.scene.revision === 0) this.commitActivityState(now, target);
		else this.scheduleTransition(now);
	}

	private scheduleTransition(now: number, episode?: PendingEpisode): void {
		if (this.transition) return;
		this.transition = { at: now + this.transitionMs, episode };
		if (episode) this.pendingEpisode = undefined;
		if (!this.input.motionActive && this.transition.at === now) {
			this.completeTransition(now);
			return;
		}
		this.setScene({ settling: false, nextTransitionAt: this.transition.at });
	}

	private completeTransition(now: number): void {
		const transition = this.transition;
		if (!transition) return;
		this.transition = undefined;
		if (transition.episode) {
			this.startEpisode(transition.episode, now);
			return;
		}
		const target = this.desiredState(now);
		if (target === this.scene.state) {
			this.setScene({
				phase: "activity",
				settling: false,
				nextTransitionAt: this.nextActivityDeadline(now, target),
			});
			return;
		}
		this.commitActivityState(now, target);
	}

	private cancelActivityTransition(): void {
		if (!this.transition || this.transition.episode) return;
		this.transition = undefined;
		this.setScene({ nextTransitionAt: undefined });
	}

	private finishEpisode(now: number): void {
		if (!this.episode) return;
		const terminal = this.episode.terminal;
		this.episode = undefined;
		if (terminal) this.engaged = false;
		this.continue(now);
	}

	private startEpisode(episode: PendingEpisode, now: number): void {
		this.episode = { ...episode, endsAt: now + this.durations[episode.state], settling: false };
		if (episode.state !== "waking") this.lastReaction = episode.state;
		this.activityStartedAt = now;
		this.setScene({
			state: episode.state,
			phase: episode.phase,
			settling: false,
			nextTransitionAt: this.episode.endsAt,
		});
	}

	private commitActivityState(now: number, target: BotVisualState): void {
		this.activityStartedAt = now;
		this.setScene({
			state: target,
			phase: "activity",
			settling: false,
			nextTransitionAt: this.nextActivityDeadline(now, target),
		});
	}

	private desiredState(now: number): BotVisualState {
		if (this.input.running) {
			if (
				this.input.activity === "thinking" &&
				(this.scene.state === "thinking" || this.scene.state === "working")
			) {
				if (now - this.activityStartedAt >= ACTIVITY_DWELL_MS) {
					return this.scene.state === "thinking" ? "working" : "thinking";
				}
				return this.scene.state;
			}
			return this.input.activity;
		}
		if (this.input.interaction === "typing") return "listening";
		if (this.input.interaction === "inactive" && now - this.lastInteractionAt >= this.sleepAfterMs) {
			return "sleeping";
		}
		return "idle";
	}

	private nextActivityDeadline(now: number, target: BotVisualState): number | undefined {
		if (this.input.running && this.input.activity === "thinking" && (target === "thinking" || target === "working")) {
			return this.activityStartedAt + ACTIVITY_DWELL_MS;
		}
		if (this.input.running || this.input.interaction !== "inactive" || target === "sleeping") return undefined;
		const deadline = this.lastInteractionAt + this.sleepAfterMs;
		return deadline > now ? deadline : undefined;
	}

	private setScene(patch: Partial<Omit<BotScene, "revision">>): void {
		const next = {
			...this.scene,
			...patch,
			activity: this.input.activity,
			interaction: this.input.interaction ?? "inactive",
		};
		if (
			next.activity === this.scene.activity &&
			next.interaction === this.scene.interaction &&
			next.state === this.scene.state &&
			next.phase === this.scene.phase &&
			next.settling === this.scene.settling &&
			next.nextTransitionAt === this.scene.nextTransitionAt
		) {
			return;
		}
		this.scene = { ...next, revision: this.scene.revision + 1 };
		for (const listener of this.listeners) listener(this.scene);
	}
}
