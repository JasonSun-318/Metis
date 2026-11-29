import type { BotView } from "@metis/app-protocol";
import { useTranslation } from "react-i18next";
import { useBotDirectory } from "./BotDirectoryContext.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";

export function BotConversationHeader({ bot }: { readonly bot: BotView }) {
	const { t } = useTranslation();
	const directory = useBotDirectory();
	return (
		<button
			aria-label={t("Open {{name}} bot profile", { name: bot.name })}
			className="bot-conversation-header"
			onClick={() => directory?.onOpenProfile()}
			title={t("Bot profile")}
			type="button"
		>
			<BotIdentityAvatar bot={bot} size={24} />
			<span className="bot-conversation-header-name">{bot.name}</span>
		</button>
	);
}
