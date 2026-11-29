import { type BotGroupView, type BotView, MAX_BOT_GROUP_MEMBERS } from "@metis/app-protocol";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";
import { DialogFrame } from "./DialogFrame.tsx";

export function BotGroupDialog({
	api,
	bots,
	group,
	onClose,
	onSaved,
}: {
	readonly api: MetisDesktopApi;
	readonly bots: ReadonlyMap<string, BotView>;
	readonly group?: BotGroupView;
	readonly onClose: () => void;
	readonly onSaved: (group: BotGroupView) => void;
}) {
	const { t } = useTranslation();
	const initial = useRef<HTMLInputElement>(null);
	const retry = useRef<{ key: string; id: string } | null>(null);
	const [name, setName] = useState("");
	const [chosen, setChosen] = useState<string[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const available = [...bots.values()]
		.filter((bot) => !group?.memberIds.includes(bot.botId))
		.sort((a, b) => a.name.localeCompare(b.name));
	const limit = MAX_BOT_GROUP_MEMBERS - (group?.memberIds.length ?? 0);
	const allowed = chosen.length >= (group ? 1 : 2);
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (!allowed || busy) return;
		setBusy(true);
		setError(null);
		const key = JSON.stringify([group?.groupId, name.trim(), chosen]);
		if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
		try {
			const requestId = retry.current.id;
			const result = group
				? await api.addBotGroupMembers({ requestId, groupId: group.groupId, memberIds: chosen })
				: await api.createBotGroup({ requestId, ...(name.trim() ? { name: name.trim() } : {}), memberIds: chosen });
			onSaved(result.group);
			onClose();
		} catch (cause) {
			setError(String(cause));
		} finally {
			setBusy(false);
		}
	};
	return (
		<DialogFrame
			className="project-dialog bot-group-dialog"
			cancellable={!busy}
			titleId="group-dialog-title"
			descriptionId="group-members-label"
			initialFocus={initial}
			onCancel={onClose}
		>
			<form onSubmit={(event) => void submit(event)}>
				<header>
					<h2 id="group-dialog-title">{t(group ? "Add group members" : "New group chat")}</h2>
				</header>
				{!group && (
					<label>
						{t("Group name")}
						<input
							ref={initial}
							autoComplete="off"
							maxLength={256}
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder={t("Use member names")}
						/>
					</label>
				)}
				<fieldset>
					<legend id="group-members-label">{t(group ? "Group members" : "Choose at least two bots")}</legend>
					{available.map((bot, i) => (
						<label className="bot-group-choice" key={bot.botId}>
							<BotIdentityAvatar bot={bot} size={28} paused />
							<span>
								<strong>{bot.name}</strong>
								{bot.description && <small>{bot.description}</small>}
							</span>
							<input
								ref={group && i === 0 ? initial : undefined}
								type="checkbox"
								checked={chosen.includes(bot.botId)}
								disabled={busy || (!chosen.includes(bot.botId) && chosen.length >= limit)}
								onChange={(e) =>
									setChosen(
										e.target.checked ? [...chosen, bot.botId] : chosen.filter((id) => id !== bot.botId),
									)
								}
							/>
						</label>
					))}
				</fieldset>
				{error && <p role="alert">{error}</p>}
				<footer className="project-dialog-actions">
					<button className="button-secondary" disabled={busy} onClick={onClose} type="button">
						{t("Cancel")}
					</button>
					<button type="submit" disabled={!allowed || busy}>
						{t(group ? "Add members" : "Create group")}
					</button>
				</footer>
			</form>
		</DialogFrame>
	);
}
