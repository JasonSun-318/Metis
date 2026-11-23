import type { ClientResult, ClientRpcRequest } from "@metis/app-protocol";
import type { BotService } from "../bot-service.ts";

interface BotsDispatchContext {
	readonly bots: BotService;
	startGreeting(botId: string): Promise<void>;
	replayMutation(request: ClientRpcRequest, run: () => Promise<unknown>): Promise<unknown>;
}

export function isBotsRequest(request: ClientRpcRequest): boolean {
	return request.method.startsWith("bot/");
}

export async function dispatchBotsRequest(request: ClientRpcRequest, context: BotsDispatchContext): Promise<unknown> {
	switch (request.method) {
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
