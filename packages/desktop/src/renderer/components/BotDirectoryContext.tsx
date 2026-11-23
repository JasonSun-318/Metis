import type { BotView, ClientParams, ClientResult } from "@metis/app-protocol";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";

export interface BotDirectoryContextValue {
	readonly botsById: ReadonlyMap<string, BotView>;
	readonly onOpenProfile: () => void;
	readonly onUpdateBot: (input: ClientParams<"bot/update">) => Promise<ClientResult<"bot/update">>;
}

export const BotDirectoryContext = createContext<BotDirectoryContextValue | null>(null);

export function useBotDirectory(): BotDirectoryContextValue | null {
	return useContext(BotDirectoryContext);
}

export function useBotProfiles(
	api: MetisDesktopApi,
	serverEpoch: string | null,
	reportError: (cause: unknown) => void,
) {
	const [botsById, setBots] = useState<ReadonlyMap<string, BotView>>(new Map());
	const mergeBots = useCallback((profiles: readonly BotView[]) => {
		setBots((current) => {
			const next = new Map(current);
			for (const bot of profiles) {
				const previous = next.get(bot.botId);
				if (!previous || bot.updatedAt > previous.updatedAt) next.set(bot.botId, bot);
			}
			return next;
		});
	}, []);
	useEffect(() => {
		setBots(new Map());
		if (!serverEpoch) return;
		let active = true;
		const load = async () => {
			let afterBotId: string | undefined;
			do {
				const page: ClientResult<"bot/list"> = await api.listBots(afterBotId ? { afterBotId } : {});
				if (!active) return;
				mergeBots(page.bots);
				afterBotId = page.nextAfterBotId;
			} while (afterBotId);
		};
		void load().catch((cause: unknown) => {
			if (active) reportError(cause);
		});
		return () => {
			active = false;
		};
	}, [api, mergeBots, reportError, serverEpoch]);
	return { botsById, mergeBots };
}
