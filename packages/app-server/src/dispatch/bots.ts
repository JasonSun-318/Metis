import type { BotGroupView, ClientParams, ClientResult, ClientRpcRequest } from "@metis/app-protocol";
import type { BotGroups } from "../bot-groups.ts";
import type { BotMailbox } from "../bot-mailbox.ts";
import type { BotService } from "../bot-service.ts";

interface BotsDispatchContext {
	readonly bots: BotService;
	readonly groups: BotGroups;
	readonly mailbox: BotMailbox;
	groupChanged(group: BotGroupView): void;
	ownInteractions(sessionId: string): void;
	importWorkExtension(input: ClientParams<"bot/extensions/import">): Promise<ClientResult<"bot/extensions/import">>;
	startGreeting(botId: string): Promise<void>;
	replayMutation(request: ClientRpcRequest, run: () => Promise<unknown>): Promise<unknown>;
}

export function isBotsRequest(request: ClientRpcRequest): boolean {
	return request.method.startsWith("bot/");
}

export async function dispatchBotsRequest(request: ClientRpcRequest, context: BotsDispatchContext): Promise<unknown> {
	switch (request.method) {
		case "bot/messages/history":
			return context.mailbox.history(request.params);
		case "bot/group/list":
			return context.groups.store.list(request.params);
		case "bot/group/create":
		case "bot/group/addMembers": {
			const { value: group, replayed } =
				request.method === "bot/group/create"
					? context.groups.store.create(request.params)
					: context.groups.store.addMembers(request.params);
			if (!replayed) context.groupChanged(group);
			return { group };
		}
		case "bot/group/history":
		case "bot/group/send": {
			for (const member of context.groups.store.members(request.params.groupId))
				context.ownInteractions(member.sessionId);
			return request.method === "bot/group/send"
				? { message: context.groups.send(request.params) }
				: context.groups.store.history(request.params);
		}
		case "bot/extensions/import":
			return await context.replayMutation(request, () => context.importWorkExtension(request.params));
		case "bot/skill/setEnabled":
			return await context.replayMutation(request, () =>
				context.bots.extensions(request.params.botId).setSkillEnabled(request.params.name, request.params.enabled),
			);
		case "bot/list":
			return context.bots.list(request.params);
		case "bot/create": {
			const created = (await context.replayMutation(request, () =>
				context.bots.create(request.params),
			)) as ClientResult<"bot/create">;
			void context.startGreeting(created.bot.botId);
			return created;
		}
		case "bot/update":
			return await context.replayMutation(request, () => context.bots.updateProfile(request.params));
		default:
			throw new Error(`Unhandled bot request: ${request.method}`);
	}
}
