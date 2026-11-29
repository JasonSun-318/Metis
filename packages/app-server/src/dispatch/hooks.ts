import type { ClientRpcRequest } from "@metis/app-protocol";
import type { HooksService } from "../hooks.ts";

export interface HooksDispatchContext {
	hooksFor(botId?: string): HooksService;
	replayMutation(request: ClientRpcRequest, run: () => Promise<unknown>): Promise<unknown>;
}

export function isHooksRequest(request: ClientRpcRequest): boolean {
	return request.method.startsWith("hooks/");
}

export async function dispatchHooksRequest(request: ClientRpcRequest, context: HooksDispatchContext): Promise<unknown> {
	switch (request.method) {
		case "hooks/list":
			return context.hooksFor(request.params.botId).view();
		case "hooks/upsert":
			return await context.replayMutation(request, async () =>
				context.hooksFor(request.params.botId).upsert(request.params),
			);
		case "hooks/delete":
			return await context.replayMutation(request, async () =>
				context.hooksFor(request.params.botId).delete(request.params),
			);
		default:
			throw new Error(`Unhandled hooks request: ${request.method}`);
	}
}
