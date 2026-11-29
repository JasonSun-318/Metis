import { type BotAppearance, DEFAULT_BOT_APPEARANCE } from "@metis/app-protocol";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { BotAppearancePicker, BotAppearanceStage, randomBotAppearance } from "./BotAppearancePicker.tsx";

export interface BotCreateSubmission {
	readonly name: string;
	readonly appearance: BotAppearance;
	readonly requestId: string;
}

export function BotCreateDialog({
	onClose,
	onCreate,
}: {
	readonly onClose: () => void;
	readonly onCreate: (input: BotCreateSubmission) => Promise<void>;
}) {
	const { t } = useTranslation();
	const dialog = useRef<HTMLDialogElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const request = useRef<BotCreateSubmission | null>(null);
	const [name, setName] = useState("");
	const [appearance, setAppearance] = useState<BotAppearance>(DEFAULT_BOT_APPEARANCE);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		dialog.current?.showModal?.();
		input.current?.focus();
		return () => dialog.current?.close?.();
	}, []);

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		const normalized = name.trim();
		if (!normalized || busy) return;
		setBusy(true);
		setError(null);
		const previous = request.current;
		const submission =
			previous?.name === normalized && JSON.stringify(previous.appearance) === JSON.stringify(appearance)
				? previous
				: { name: normalized, appearance, requestId: crypto.randomUUID() };
		request.current = submission;
		try {
			await onCreate(submission);
			request.current = null;
			onClose();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Could not create the bot."));
		} finally {
			setBusy(false);
		}
	};

	return (
		<dialog
			aria-labelledby="bot-create-title"
			className="project-dialog bot-create-dialog"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onClose();
			}}
			onMouseDown={(event) => {
				if (event.target === event.currentTarget && !busy) onClose();
			}}
			ref={dialog}
		>
			<form onSubmit={(event) => void submit(event)}>
				<header className="bot-modal-header">
					<div>
						<h2 id="bot-create-title">{t("New bot")}</h2>
						<p>{t("Give your bot a name. It will introduce itself and learn what you need.")}</p>
					</div>
					<button aria-label={t("Close")} disabled={busy} onClick={onClose} type="button">
						<X aria-hidden="true" size={iconSize.md} />
					</button>
				</header>
				<div className="bot-modal-body bot-create-body">
					<BotAppearanceStage
						appearance={appearance}
						disabled={busy}
						name={name}
						onRandomize={() => setAppearance((current) => randomBotAppearance(current))}
					/>
					<label className="bot-modal-field bot-create-name-field">
						<span>{t("Bot name")}</span>
						<input
							maxLength={256}
							onChange={(event) => setName(event.target.value)}
							placeholder={t("What would you like to call it?")}
							ref={input}
							required
							value={name}
						/>
					</label>
					<BotAppearancePicker
						appearance={appearance}
						disabled={busy}
						hidePreview
						onShapeChange={(shape) => setAppearance((current) => ({ ...current, shape }))}
						onColorChange={(color) => setAppearance((current) => ({ ...current, color }))}
					/>
					{error && (
						<p className="bot-modal-error bot-create-error" role="alert">
							{error}
						</p>
					)}
				</div>
				<footer className="project-dialog-actions bot-modal-footer">
					<button className="button-secondary" disabled={busy} onClick={onClose} type="button">
						{t("Cancel")}
					</button>
					<button disabled={busy || !name.trim()} type="submit">
						{busy ? t("Creating…") : t("Create bot")}
					</button>
				</footer>
			</form>
		</dialog>
	);
}
