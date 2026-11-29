import type { BotGroupView, BotView } from "@metis/app-protocol";
import type { CSSProperties } from "react";
import { ChatCircleDots } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";

export function BotGroupAvatar({
	bots,
	group,
	size = 46,
}: {
	readonly bots?: ReadonlyMap<string, BotView>;
	readonly group: BotGroupView;
	readonly size?: number;
}) {
	const members = group.memberIds.flatMap((id) => {
		const bot = bots?.get(id);
		return bot ? [bot] : [];
	});
	const shown = members.slice(0, members.length > 4 ? 3 : 4);
	const hidden = members.length - shown.length;
	const cellCount = shown.length + (hidden > 0 ? 1 : 0);
	const scale = cellCount === 1 ? 0.72 : cellCount === 2 ? 0.56 : 0.46;
	const faceSize = Math.max(10, Math.round(size * scale));
	return (
		<span
			aria-hidden="true"
			className="bot-group-avatar"
			data-count={cellCount}
			style={{ width: size, height: size, "--group-avatar-size": `${size}px` } as CSSProperties}
		>
			{shown.map((bot) => (
				<BotIdentityAvatar bot={bot} key={bot.botId} paused size={faceSize} />
			))}
			{hidden > 0 && <span className="bot-group-avatar-count">+{hidden}</span>}
			{members.length === 0 && <ChatCircleDots size={Math.max(iconSize.sm, Math.round(size * 0.44))} />}
		</span>
	);
}
