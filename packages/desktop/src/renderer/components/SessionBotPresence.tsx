import type { BotView, ItemView, RetryStatusView, TurnView } from "@metis/app-protocol";
import type { BotComposerInteraction } from "@metis/bot";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBotActivity } from "../hooks/use-bot-activity.ts";
import BotAvatar from "./BotAvatar.tsx";
import { TurnRuntimeStatus } from "./TurnRuntimeStatus.tsx";
import {
	activeTurnTools,
	botActivityFor,
	botReactions,
	botSuccessReaction,
	botTurnState,
} from "./turn-bot-activity.ts";

export function SessionBotPresence({
	bot,
	items,
	running,
	interaction,
	startedAt,
	waitingForAnswer = false,
	retry,
	runId,
	turn,
}: {
	readonly bot?: BotView;
	readonly items: readonly ItemView[];
	readonly running: boolean;
	readonly interaction: BotComposerInteraction;
	readonly startedAt?: string;
	readonly waitingForAnswer?: boolean;
	readonly retry?: RetryStatusView;
	readonly runId?: string;
	readonly turn?: TurnView;
}) {
	const { t } = useTranslation();
	const tools = useMemo(() => activeTurnTools(items), [items]);
	const activity = useMemo(() => botActivityFor(tools, { waitingForAnswer }), [tools, waitingForAnswer]);
	const reactions = useMemo(() => botReactions(items, retry), [items, retry]);
	const successReaction = useMemo(() => botSuccessReaction(items), [items]);
	const turnState = useMemo(() => botTurnState(turn, successReaction), [successReaction, turn]);
	const [motionActive, setMotionActive] = useState(false);
	const input = useMemo(
		() => ({ running, activity, interaction, reactions, turn: turnState, motionActive }),
		[activity, interaction, motionActive, reactions, running, turnState],
	);
	const scene = useBotActivity(input);
	const state = scene.revision === 0 && running ? activity : scene.state;

	return (
		<div
			className={`session-bot-presence${bot ? " is-bot-conversation" : ""}`}
			data-bot-phase={scene.phase}
			data-bot-settling={scene.settling || undefined}
			data-bot-state={state}
		>
			<span aria-hidden="true" className="session-bot-avatar">
				<BotAvatar
					appearance={bot?.appearance}
					state={state}
					settling={scene.settling}
					onMotionActiveChange={setMotionActive}
				/>
			</span>
			{running && bot ? (
				<output className="bot-typing-bubble">
					<span className="sr-only">{t("Bot is responding")}</span>
					<i aria-hidden="true" />
					<i aria-hidden="true" />
					<i aria-hidden="true" />
				</output>
			) : (
				running && (
					<TurnRuntimeStatus
						items={items}
						running={running}
						retry={retry}
						startedAt={startedAt}
						runId={runId}
						waitingForAnswer={waitingForAnswer}
					/>
				)
			)}
		</div>
	);
}
