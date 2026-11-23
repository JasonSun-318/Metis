import { BotPersonaChangesSchema } from "@metis/app-protocol";
import type { ToolDefinition } from "@metis/coding-agent/host";
import type { BotService } from "./bot-service.ts";
import { AppServerError } from "./session-runtime-host.ts";

export function createBotHostTools(botId: string, bots: BotService): ToolDefinition[] {
	const updateProfile: ToolDefinition<typeof BotPersonaChangesSchema> = {
		name: "update_bot_profile",
		label: "Update bot profile",
		description:
			"Edit only the profile fields that need changing. For each, supply its exact current text in expected (empty string for an unset field) and the replacement text in value.",
		promptSnippet:
			"After learning the user's needs, use update_bot_profile once to establish a useful description and system prompt when they are still empty.",
		promptGuidelines: [
			"Do not call update_bot_profile before the user describes what they want the bot to do.",
			"Keep the user-provided bot name unchanged. Only write the description and systemPrompt fields.",
			"Do not repeatedly rewrite an established profile unless the user asks to change the bot's role.",
			"If a profile edit conflicts, tell the user and ask which change to keep before retrying.",
		],
		parameters: BotPersonaChangesSchema,
		permission: Object.freeze({
			version: 1,
			describe: () => ({ readPaths: [], writePaths: [], networkEndpoints: [], effects: [] }),
		}),
		executionMode: "sequential",
		async execute(_toolCallId, { description, systemPrompt }) {
			try {
				const { bot } = await bots.updateProfile({ botId, changes: { description, systemPrompt } });
				return {
					content: [
						{
							type: "text",
							text: `Profile edit completed for ${bot.name}. Any updated instructions apply from the next turn.`,
						},
					],
					details: null,
				};
			} catch (cause) {
				if (cause instanceof AppServerError && cause.code === "CONFLICT") {
					throw new Error(
						"The bot profile changed since you read it. No changes were saved. Ask the user which edit to keep.",
						{ cause },
					);
				}
				throw cause;
			}
		},
	};
	return [updateProfile];
}
