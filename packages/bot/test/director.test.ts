import { describe, expect, it } from "vitest";
import type { BotActivity, BotActivityInput, BotCompletionReaction, BotTurnState } from "../src/index.ts";
import { BotDirector, selectBotReaction } from "../src/index.ts";

const durations = {
	waking: 60,
	happy: 100,
	excited: 120,
	proud: 140,
	celebrate: 200,
	playful: 220,
	confused: 80,
	sad: 160,
	surprised: 180,
	angry: 240,
};
const successStates = ["happy", "excited", "proud", "celebrate", "playful"] as const;
const failureStates = ["confused", "sad", "surprised"] as const;

function director() {
	return new BotDirector({ durations, transitionMs: 20, sleepAfterMs: 10_000 });
}

function input(activity: BotActivity = "working", overrides: Partial<BotActivityInput> = {}): BotActivityInput {
	return { running: true, activity, interaction: "inactive", ...overrides };
}

function turn(outcome?: BotTurnState["outcome"], successReaction?: BotCompletionReaction): BotTurnState {
	return { id: "turn-1", ...(outcome ? { outcome } : {}), ...(successReaction ? { successReaction } : {}) };
}

function finishEpisode(bot: BotDirector, startedAt: number): number {
	const finishedAt = startedAt + durations[bot.snapshot().state as keyof typeof durations];
	bot.advance(finishedAt);
	return finishedAt;
}

describe("BotDirector", () => {
	it("stays idle without work and smoothly enters sleep after inactivity", () => {
		const bot = new BotDirector({ durations, transitionMs: 20, sleepAfterMs: 200 });
		bot.update(input("idle", { running: false }), 0);
		bot.advance(199);
		expect(bot.snapshot().state).toBe("idle");
		bot.advance(200);
		expect(bot.snapshot()).toMatchObject({ state: "idle", nextTransitionAt: 220 });
		bot.advance(220);
		expect(bot.snapshot().state).toBe("sleeping");
	});

	it("plays waking fully, then applies the latest composer interaction", () => {
		const bot = director();
		bot.update(input("idle", { running: false }), 0);
		bot.update(input("idle", { running: false, interaction: "focused" }), 10);
		expect(bot.snapshot()).toMatchObject({ state: "idle", nextTransitionAt: 30 });
		bot.update(input("idle", { running: false, interaction: "typing" }), 20);
		bot.advance(29);
		expect(bot.snapshot().state).toBe("idle");
		bot.advance(30);
		expect(bot.snapshot()).toMatchObject({ state: "waking", phase: "interaction", nextTransitionAt: 90 });
		bot.advance(90);
		expect(bot.snapshot()).toMatchObject({ state: "waking", nextTransitionAt: 110 });
		bot.advance(110);
		expect(bot.snapshot()).toMatchObject({ state: "listening", phase: "activity" });
	});

	it("uses the standard waking, reaction, and celebration dwell times by default", () => {
		const bot = new BotDirector();
		bot.update(input("idle", { running: false }), 0);
		bot.update(input("idle", { running: false, interaction: "focused" }), 10);
		expect(bot.snapshot()).toMatchObject({ state: "waking", nextTransitionAt: 3_310 });

		const completion = new BotDirector();
		completion.update(input("working", { turn: turn() }), 0);
		completion.update(input("working", { running: false, turn: turn("completed", "celebrate") }), 0);
		completion.advance(0);
		expect(completion.snapshot()).toMatchObject({ state: "celebrate", nextTransitionAt: 6_800 });
	});

	it("uses a transition window for every activity change", () => {
		const bot = director();
		bot.update(input("working"), 0);
		bot.update(input("searching"), 5);
		expect(bot.snapshot()).toMatchObject({ state: "working", nextTransitionAt: 25 });
		bot.advance(24);
		expect(bot.snapshot().state).toBe("working");
		bot.advance(25);
		expect(bot.snapshot().state).toBe("searching");
	});

	it("transitions from listening to thinking through the standard activity window", () => {
		const bot = director();
		bot.update(input("idle", { running: false }), 0);
		bot.update(input("idle", { running: false, interaction: "typing" }), 5);
		bot.advance(25);
		bot.advance(85);
		bot.advance(105);
		expect(bot.snapshot().state).toBe("listening");
		bot.update(input("thinking", { interaction: "typing" }), 110);
		expect(bot.snapshot()).toMatchObject({ state: "listening", nextTransitionAt: 130 });
		bot.advance(130);
		expect(bot.snapshot().state).toBe("thinking");
	});

	it("alternates thinking and working during long reasoning", () => {
		const bot = director();
		bot.update(input("thinking"), 0);
		expect(bot.snapshot()).toMatchObject({ state: "thinking", nextTransitionAt: 3_300 });
		bot.advance(3_300);
		expect(bot.snapshot()).toMatchObject({ state: "thinking", nextTransitionAt: 3_320 });
		bot.advance(3_320);
		expect(bot.snapshot()).toMatchObject({ state: "working", nextTransitionAt: 6_620 });
		bot.update(input("thinking"), 5_000);
		expect(bot.snapshot()).toMatchObject({ state: "working", nextTransitionAt: 6_620 });
		bot.advance(6_620);
		bot.advance(6_640);
		expect(bot.snapshot().state).toBe("thinking");
	});

	it("lets real tool activity replace the ambient rotation without a hard cut", () => {
		const bot = director();
		bot.update(input("thinking"), 0);
		bot.advance(3_300);
		bot.update(input("searching"), 3_305);
		expect(bot.snapshot()).toMatchObject({ state: "thinking", activity: "searching", nextTransitionAt: 3_320 });
		bot.advance(3_320);
		expect(bot.snapshot().state).toBe("searching");
	});

	it("finishes a tool reaction before applying a newer activity", () => {
		const bot = director();
		bot.update(input("working", { turn: turn() }), 0);
		bot.update(input("working", { turn: turn(), reactions: [{ id: "read-1", kind: "success" }] }), 5);
		bot.advance(25);
		expect(successStates).toContain(bot.snapshot().state);
		bot.update(input("searching", { turn: turn() }), 30);
		const finishedAt = finishEpisode(bot, 25);
		expect(successStates).toContain(bot.snapshot().state);
		bot.advance(finishedAt + 20);
		expect(bot.snapshot()).toMatchObject({ state: "searching", phase: "activity" });
	});

	it("drains active gestures before entering and leaving a reaction", () => {
		const bot = director();
		bot.update(input("working", { turn: turn(), motionActive: true }), 0);
		bot.update(
			input("working", { turn: turn(), motionActive: true, reactions: [{ id: "read-1", kind: "success" }] }),
			5,
		);
		bot.advance(25);
		expect(bot.snapshot()).toMatchObject({ state: "working", settling: true, nextTransitionAt: undefined });
		bot.update(input("searching", { turn: turn(), motionActive: false }), 110);
		expect(successStates).toContain(bot.snapshot().state);
		const finishedAt = finishEpisode(bot, 110);
		bot.advance(finishedAt + 50);
		bot.advance(finishedAt + 70);
		expect(bot.snapshot()).toMatchObject({ state: "searching", phase: "activity", settling: false });
	});

	it("coalesces repeated successes and gives a queued failure priority", () => {
		const bot = director();
		bot.update(input("working", { turn: turn() }), 0);
		bot.update(input("working", { turn: turn(), reactions: [{ id: "tool-1", kind: "success" }] }), 0);
		bot.advance(20);
		expect(successStates).toContain(bot.snapshot().state);
		bot.update(input("working", { turn: turn(), reactions: [{ id: "tool-3", kind: "failure" }] }), 21);
		const firstFinishedAt = finishEpisode(bot, 20);
		bot.advance(firstFinishedAt + 20);
		expect(failureStates).toContain(bot.snapshot().state);
		const secondFinishedAt = finishEpisode(bot, firstFinishedAt + 20);
		bot.advance(secondFinishedAt + 20);
		expect(bot.snapshot().state).toBe("working");
	});

	it("plays the completion reaction after the current tool reaction and remains present", () => {
		const bot = director();
		bot.update(input("working", { turn: turn() }), 0);
		bot.update(input("working", { turn: turn(), reactions: [{ id: "tool-1", kind: "success" }] }), 0);
		bot.update(input("working", { running: false, turn: turn("completed", "happy") }), 10);
		bot.advance(20);
		expect(successStates).toContain(bot.snapshot().state);
		const toolFinishedAt = finishEpisode(bot, 20);
		bot.advance(toolFinishedAt + 20);
		expect(bot.snapshot()).toMatchObject({
			state: "happy",
			phase: "reaction",
			nextTransitionAt: toolFinishedAt + 120,
		});
		bot.advance(toolFinishedAt + 120);
		bot.advance(toolFinishedAt + 140);
		expect(bot.snapshot()).toMatchObject({ state: "idle", phase: "activity" });
	});

	it.each(["happy", "excited", "proud", "celebrate", "playful"] as const)(
		"supports the %s completion reaction",
		(reaction) => {
			const bot = director();
			bot.update(input("working", { turn: turn() }), 0);
			bot.update(input("working", { running: false, turn: turn("completed", reaction) }), 0);
			bot.advance(20);
			expect(bot.snapshot().state).toBe(reaction);
			bot.advance(20 + durations[reaction]);
			bot.advance(40 + durations[reaction]);
			expect(bot.snapshot().state).toBe("idle");
		},
	);

	it("varies terminal failures and settles cancellation through a transition", () => {
		const failed = director();
		failed.update(input("working", { turn: turn() }), 0);
		failed.update(input("working", { running: false, turn: turn("failed") }), 0);
		failed.advance(20);
		expect(["sad", "confused", "angry"]).toContain(failed.snapshot().state);
		const failedAt = finishEpisode(failed, 20);
		failed.advance(failedAt + 20);
		expect(failed.snapshot().state).toBe("idle");

		const cancelled = director();
		cancelled.update(input("working", { turn: turn() }), 0);
		cancelled.update(input("working", { turn: turn(), reactions: [{ id: "tool-1", kind: "success" }] }), 0);
		cancelled.update(input("working", { running: false, turn: turn("cancelled") }), 0);
		expect(cancelled.snapshot()).toMatchObject({ state: "working", nextTransitionAt: 20 });
		cancelled.advance(20);
		expect(cancelled.snapshot()).toMatchObject({ state: "idle", phase: "activity" });
	});

	it("does not replay historical reactions or terminal outcomes", () => {
		const bot = director();
		bot.update(
			input("working", {
				running: false,
				turn: turn("completed"),
				reactions: [{ id: "old-tool", kind: "success" }],
			}),
			0,
		);
		expect(bot.snapshot()).toMatchObject({ state: "idle", phase: "activity" });
	});

	it("does not cut off the current reaction when a new turn starts", () => {
		const bot = director();
		bot.update(input("working", { turn: turn() }), 0);
		bot.update(input("working", { turn: turn(), reactions: [{ id: "tool-1", kind: "success" }] }), 0);
		bot.update(input("working", { turn: { id: "turn-2" } }), 10);
		bot.advance(20);
		expect(successStates).toContain(bot.snapshot().state);
		const finishedAt = finishEpisode(bot, 20);
		bot.advance(finishedAt + 20);
		expect(bot.snapshot()).toMatchObject({ state: "working", activity: "working" });
	});

	it("returns to listening after completion when a draft is still present", () => {
		const bot = director();
		bot.update(input("working", { turn: turn(), interaction: "typing" }), 0);
		bot.update(input("working", { running: false, turn: turn("completed", "happy"), interaction: "typing" }), 0);
		bot.advance(20);
		bot.advance(120);
		bot.advance(140);
		expect(bot.snapshot().state).toBe("listening");
	});

	it("selects reactions deterministically with variety across event ids", () => {
		const selected = new Set(
			Array.from({ length: 24 }, (_, index) => selectBotReaction(`tool-${index}`, successStates)),
		);
		expect(selected.size).toBeGreaterThan(2);
		expect(selectBotReaction("stable-tool", successStates)).toBe(selectBotReaction("stable-tool", successStates));
		const first = selectBotReaction("stable-tool", successStates);
		expect(selectBotReaction("stable-tool", successStates, first)).not.toBe(first);
		expect(selectBotReaction("stable-tool", successStates, first)).toBe(
			selectBotReaction("stable-tool", successStates, first),
		);
	});

	it("avoids repeating the same completion emotion on consecutive turns", () => {
		const bot = director();
		bot.update(input("working", { turn: turn() }), 0);
		bot.update(input("working", { running: false, turn: turn("completed", "happy") }), 0);
		bot.advance(20);
		expect(bot.snapshot().state).toBe("happy");
		bot.advance(120);
		bot.advance(140);
		bot.update(input("working", { turn: { id: "turn-2" } }), 140);
		bot.update(
			input("working", {
				running: false,
				turn: { id: "turn-2", outcome: "completed", successReaction: "happy" },
			}),
			140,
		);
		bot.advance(160);
		expect(bot.snapshot().state).not.toBe("happy");
		expect(successStates).toContain(bot.snapshot().state);
	});
});
