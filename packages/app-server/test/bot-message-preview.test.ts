import { describe, expect, it } from "vitest";
import { botMessagePreviewEntry, latestBotMessagePreview } from "../src/bot-message-preview.ts";

function assistant(text: string, thinking = false) {
	return {
		type: "message",
		message: {
			role: "assistant",
			content: [...(thinking ? [{ type: "thinking", text: "Private reasoning" }] : []), { type: "text", text }],
		},
	};
}

describe("Bot message previews", () => {
	it("uses visible assistant text and removes presentation markup", () => {
		expect(
			botMessagePreviewEntry(assistant("**Goal**\n\nRead [the plan](https://example.com) and `ship it`.", true)),
		).toBe("Goal Read the plan and ship it.");
	});

	it("ignores users, tools, and hidden host events", () => {
		expect(
			botMessagePreviewEntry({
				type: "message",
				message: { role: "user", content: [{ type: "text", text: "User" }] },
			}),
		).toBeUndefined();
		expect(botMessagePreviewEntry({ type: "custom_message", customType: "bot_initialization" })).toBeUndefined();
		expect(
			latestBotMessagePreview([
				assistant("Earlier"),
				{ type: "message", message: { role: "assistant", content: [{ type: "toolCall", name: "read" }] } },
			]),
		).toBe("Earlier");
	});
});
