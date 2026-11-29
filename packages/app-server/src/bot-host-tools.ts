import { BotListParamsSchema, BotPersonaChangesSchema } from "@metis/app-protocol";
import {
	fileReadPermissionClaim,
	permissionClaim,
	permissionDescriptor,
	type ToolDefinition,
} from "@metis/coding-agent/host";
import { SendBotMessageSchema } from "./bot-message.ts";
import type { BotMessaging } from "./bot-messaging.ts";
import type { BotService } from "./bot-service.ts";
import { AppServerError } from "./session-runtime-host.ts";

const localPermission = permissionDescriptor(() => permissionClaim());

export function createBotHostTools(botId: string, bots: BotService, messaging?: BotMessaging): ToolDefinition[] {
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
		permission: localPermission,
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
	if (!messaging) return [updateProfile];
	const listBots: ToolDefinition<typeof BotListParamsSchema> = {
		name: "list_bots",
		label: "List bots",
		description:
			"Discover fellow persistent Metis bots by ID, name and role. Use nextAfterBotId to continue listing.",
		promptSnippet: "Discover a suitable Bot proactively when its role can help with the user's task.",
		parameters: BotListParamsSchema,
		permission: localPermission,
		async execute(_id, input) {
			const { bots: profiles, nextAfterBotId } = bots.list({ ...input, limit: input.limit ?? 50 });
			const peers = profiles
				.filter((bot) => bot.botId !== botId)
				.map(({ botId, name, description }) => ({ botId, name, description }));
			return { content: [{ type: "text", text: JSON.stringify({ bots: peers, nextAfterBotId }) }], details: null };
		},
	};
	const sendMessage: ToolDefinition<typeof SendBotMessageSchema> = {
		name: "send_bot_message",
		label: "Send bot message",
		description:
			"Send a self-contained message and optional local files to one or more Bot IDs. Each receives a private copy. Requests receive independent asynchronous replies. Set expectsReply to false for one-way notifications. Reply to a request with replyToMessageId and its sole sender.",
		promptSnippet: "Contact the Bot or Bots suited to the task, without waiting for the user to name them.",
		promptGuidelines: [
			"Share only the text and files each recipient needs. After sending, continue what you can do and let Metis deliver replies. The receipt confirms queueing only.",
		],
		parameters: SendBotMessageSchema,
		executionMode: "sequential",
		permission: permissionDescriptor(({ paths = [] }, context) =>
			permissionClaim({
				readPaths: paths,
				effects: [...new Set(paths.flatMap((path) => fileReadPermissionClaim(path, context).effects))],
			}),
		),
		async execute(callId, input, _signal, _update, ctx) {
			// Some providers reuse call IDs across turns. Bind a retry to the persisted assistant tool call as well.
			const call = ctx.sessionManager
				.getBranch()
				.reverse()
				.find(
					(entry) =>
						entry.type === "message" &&
						entry.message.role === "assistant" &&
						entry.message.content.some((block) => block.type === "toolCall" && block.id === callId),
				);
			const deliveries = await messaging.send(botId, JSON.stringify([call?.id, callId]), input);
			return { content: [{ type: "text", text: JSON.stringify({ status: "queued", deliveries }) }], details: null };
		},
	};
	return [updateProfile, listBots, sendMessage];
}
