import { type BotView, DEFAULT_BOT_APPEARANCE } from "@metis/app-protocol";
import type { BotVisualState } from "@metis/bot";
import BotAvatar from "./BotAvatar.tsx";

export function BotIdentityAvatar({
	bot,
	state = "idle",
	size = 28,
	paused = false,
	followPointer = false,
	className = "",
}: {
	readonly bot?: BotView;
	readonly state?: BotVisualState;
	readonly size?: number;
	readonly paused?: boolean;
	readonly followPointer?: boolean;
	readonly className?: string;
}) {
	return (
		<span
			aria-hidden="true"
			className={`bot-identity-avatar ${className}`.trim()}
			style={{ width: size, height: size }}
		>
			<BotAvatar
				appearance={bot?.appearance ?? DEFAULT_BOT_APPEARANCE}
				followPointer={followPointer}
				paused={paused}
				size={size}
				state={state}
			/>
		</span>
	);
}
