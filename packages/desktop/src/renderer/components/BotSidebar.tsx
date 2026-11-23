import { type BotView, botProfileFieldState, type ClientParams, type ClientResult } from "@metis/app-protocol";
import { type FormEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CaretRight, FileText, Globe, Sparkles, User } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { BotAppearancePicker } from "./BotAppearancePicker.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";

export type BotSidebarPage = "overview" | "profile" | "appearance" | "prompt" | "browser";

const pageTitles = {
	overview: "Bot profile",
	profile: "Profile details",
	appearance: "Bot appearance",
	prompt: "System prompt",
	browser: "Browser",
} as const;

type ProfileChanges = ClientParams<"bot/update">["changes"];
type ProfileField = keyof ProfileChanges;
const fieldLabels = {
	name: "Bot name",
	description: "Description",
	systemPrompt: "System prompt",
	shape: "Shape",
	color: "Color",
} as const;

export function BotSidebar({
	bot,
	page,
	headerSlot,
	onNavigate,
	onSave,
}: {
	readonly bot: BotView;
	readonly page: BotSidebarPage;
	readonly headerSlot?: HTMLElement | null;
	readonly onNavigate: (page: BotSidebarPage) => void;
	readonly onSave: (input: ClientParams<"bot/update">) => Promise<ClientResult<"bot/update">>;
}) {
	const { t } = useTranslation();
	const [edits, setEdits] = useState<ProfileChanges>({});
	const pendingRequest = useRef<{ key: string; id: string } | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [saved, setSaved] = useState(false);
	const fields = { ...bot, ...bot.appearance };
	const name = edits.name?.value ?? bot.name;
	const changes = { ...edits };
	const conflicting: ProfileField[] = [];
	for (const key of Object.keys(edits) as ProfileField[]) {
		const { expected, value } = edits[key]!;
		const state = botProfileFieldState(fields[key], expected, value.trim());
		if (state === "unchanged") delete changes[key];
		if (state === "conflict") conflicting.push(key);
	}
	const dirty = Object.keys(changes).length > 0;

	function edit<K extends ProfileField>(key: K, value: (typeof fields)[K]) {
		setEdits((current) => {
			const expected = current[key]?.expected ?? fields[key];
			if (botProfileFieldState(fields[key], expected, value) === "unchanged") {
				const next = { ...current };
				delete next[key];
				return next;
			}
			return { ...current, [key]: { expected, value } };
		});
		setSaved(false);
		setError(null);
	}

	function resolveConflicts(keepEdits: boolean) {
		let next = { ...edits };
		for (const key of conflicting) {
			if (keepEdits) next = { ...next, [key]: { expected: fields[key], value: edits[key]!.value } };
			else delete next[key];
		}
		setEdits(next);
		setError(null);
	}

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (!name.trim() || !dirty || busy || conflicting.length > 0) return;
		setBusy(true);
		setError(null);
		setSaved(false);
		try {
			const input = { botId: bot.botId, changes };
			const key = JSON.stringify(input);
			if (pendingRequest.current?.key !== key) pendingRequest.current = { key, id: crypto.randomUUID() };
			await onSave({ ...input, requestId: pendingRequest.current.id });
			pendingRequest.current = null;
			setEdits({});
			setSaved(true);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Could not save the bot profile."));
		} finally {
			setBusy(false);
		}
	};

	const feedback = (
		<>
			{conflicting.length > 0 && (
				<div className="bot-profile-conflict">
					<p className="bot-profile-error" role="alert">
						{t("{{fields}} changed elsewhere while you were editing.", {
							fields: conflicting.map((key) => t(fieldLabels[key])).join(", "),
						})}
					</p>
					<button className="button-secondary" type="button" onClick={() => resolveConflicts(true)}>
						{t("Keep my edits")}
					</button>
					<button className="button-secondary" type="button" onClick={() => resolveConflicts(false)}>
						{t("Use latest values")}
					</button>
				</div>
			)}
			{error && (
				<p className="bot-profile-error" role="alert">
					{error}
				</p>
			)}
			{saved && <output className="bot-profile-saved">{t("Bot profile saved.")}</output>}
		</>
	);
	const saveButton = (
		<button
			className="bot-profile-save"
			disabled={busy || !dirty || !name.trim() || conflicting.length > 0}
			type="submit"
		>
			{busy ? t("Saving…") : t("Save changes")}
		</button>
	);

	const heading = (
		<header className="bot-profile-heading">
			{page !== "overview" && (
				<button
					aria-label={t("Back to Bot profile")}
					className="bot-profile-back"
					disabled={busy}
					onClick={() => onNavigate("overview")}
					type="button"
				>
					<ArrowLeft aria-hidden="true" size={iconSize.md} />
				</button>
			)}
			<h2>{t(pageTitles[page])}</h2>
		</header>
	);

	return (
		<section aria-label={t("Bot profile")} className="bot-profile-panel" data-page={page}>
			{headerSlot ? createPortal(heading, headerSlot) : heading}
			{page === "overview" && (
				<div className="bot-profile-overview">
					<div className="bot-profile-identity">
						<BotIdentityAvatar bot={bot} size={72} />
						<strong>{bot.name}</strong>
					</div>
					<nav aria-label={t("Bot settings")} className="bot-profile-menu">
						{[
							{ id: "profile" as const, label: "Profile details", icon: User },
							{ id: "appearance" as const, label: "Bot appearance", icon: Sparkles },
							{ id: "prompt" as const, label: "System prompt", icon: FileText },
							{ id: "browser" as const, label: "Browser", icon: Globe },
						].map((item) => (
							<button key={item.id} onClick={() => onNavigate(item.id)} type="button">
								<item.icon aria-hidden="true" size={iconSize.lg} />
								<span>{t(item.label)}</span>
								<CaretRight aria-hidden="true" size={iconSize.md} />
							</button>
						))}
					</nav>
				</div>
			)}
			{page === "profile" && (
				<form className="bot-profile-form" onSubmit={(event) => void submit(event)}>
					<label>
						<span>{t("Bot name")}</span>
						<input
							disabled={busy}
							maxLength={256}
							onChange={(event) => {
								edit("name", event.target.value);
							}}
							required
							value={name}
						/>
					</label>
					<label>
						<span>{t("Description")}</span>
						<textarea
							disabled={busy}
							maxLength={4096}
							onChange={(event) => {
								edit("description", event.target.value);
							}}
							rows={8}
							value={edits.description?.value ?? bot.description}
						/>
					</label>
					{feedback}
					<footer>{saveButton}</footer>
				</form>
			)}
			{page === "appearance" && (
				<form className="bot-profile-form" onSubmit={(event) => void submit(event)}>
					<BotAppearancePicker
						appearance={{ shape: edits.shape?.value ?? fields.shape, color: edits.color?.value ?? fields.color }}
						disabled={busy}
						onShapeChange={(shape) => edit("shape", shape)}
						onColorChange={(color) => edit("color", color)}
					/>
					{feedback}
					<footer>{saveButton}</footer>
				</form>
			)}
			{page === "prompt" && (
				<form className="bot-profile-form" onSubmit={(event) => void submit(event)}>
					<label>
						<span>{t("System prompt")}</span>
						<textarea
							className="bot-system-prompt-input"
							disabled={busy}
							maxLength={65536}
							onChange={(event) => {
								edit("systemPrompt", event.target.value);
							}}
							value={edits.systemPrompt?.value ?? bot.systemPrompt}
						/>
						<small>{t("Bot instructions apply from the next turn.")}</small>
					</label>
					{feedback}
					<footer>{saveButton}</footer>
				</form>
			)}
		</section>
	);
}
