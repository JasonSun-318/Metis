import { type BotView, botProfileFieldState, type ClientParams, type ClientResult } from "@metis/app-protocol";
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
	ArrowLeft,
	CaretRight,
	FileText,
	Globe,
	Lightning,
	PencilSimple,
	Plug,
	PuzzlePiece,
	Sparkles,
	User,
} from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { BotAppearancePicker, randomBotAppearance } from "./BotAppearancePicker.tsx";
import { BotIdentityAvatar } from "./BotIdentityAvatar.tsx";

export type BotExtensionPage = "skills" | "mcp" | "hooks";
export type BotSidebarPage =
	| BotExtensionPage
	| "overview"
	| "profile"
	| "appearance"
	| "prompt"
	| "browser"
	| "preview";

export interface BotExtensionCounts {
	readonly skills?: number;
	readonly mcp?: number;
	readonly hooks?: number;
}

const pageTitles = {
	overview: "Bot profile",
	skills: "Skill",
	mcp: "MCP",
	hooks: "Hook",
	profile: "Profile details",
	appearance: "Bot appearance",
	prompt: "System prompt",
	browser: "Browser",
	preview: "File preview",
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
	browserActive = false,
	browserCount,
	children,
	extensionCounts,
	hasFilePreview = false,
	page,
	headerSlot,
	onNavigate,
	onSave,
}: {
	readonly bot: BotView;
	readonly browserActive?: boolean;
	readonly browserCount?: number;
	readonly children?: ReactNode;
	readonly extensionCounts?: BotExtensionCounts;
	readonly hasFilePreview?: boolean;
	readonly page: BotSidebarPage;
	readonly headerSlot?: HTMLElement | null;
	readonly onNavigate: (page: BotSidebarPage) => void;
	readonly onSave: (input: ClientParams<"bot/update">) => Promise<ClientResult<"bot/update">>;
}) {
	const { t } = useTranslation();
	const [edits, setEdits] = useState<ProfileChanges>({});
	const [quickAppearanceOpen, setQuickAppearanceOpen] = useState(false);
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
	const appearanceDirty = changes.shape !== undefined || changes.color !== undefined;

	useEffect(() => {
		if (page === "overview") return;
		setQuickAppearanceOpen(false);
		setEdits((current) => {
			if (current.shape === undefined && current.color === undefined) return current;
			const next = { ...current };
			delete next.shape;
			delete next.color;
			return next;
		});
	}, [page]);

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

	function discardAppearanceDraft() {
		setEdits((current) => {
			if (current.shape === undefined && current.color === undefined) return current;
			const next = { ...current };
			delete next.shape;
			delete next.color;
			return next;
		});
		setError(null);
	}

	function closeQuickAppearance() {
		discardAppearanceDraft();
		setQuickAppearanceOpen(false);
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
			setQuickAppearanceOpen(false);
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
					<div className="bot-profile-conflict-actions">
						<button className="button-secondary" type="button" onClick={() => resolveConflicts(true)}>
							{t("Keep my edits")}
						</button>
						<button className="button-secondary" type="button" onClick={() => resolveConflicts(false)}>
							{t("Use latest values")}
						</button>
					</div>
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

	const showTopTabs = page === "overview" || page === "browser" || page === "preview";
	const previewBot: BotView = quickAppearanceOpen
		? {
				...bot,
				appearance: {
					shape: edits.shape?.value ?? fields.shape,
					color: edits.color?.value ?? fields.color,
				},
			}
		: bot;
	const descriptionText = bot.description.trim();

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
			{showTopTabs && (
				<nav className="bot-sidebar-tabs" aria-label={t("Bot panel views")}>
					<button
						aria-label={t("Profile")}
						aria-pressed={page === "overview"}
						className={`bot-sidebar-tab${page === "overview" ? " is-active" : ""}`}
						onClick={() => onNavigate("overview")}
						type="button"
					>
						<User aria-hidden="true" size={iconSize.sm} />
						<span>{t("Profile")}</span>
					</button>
					<button
						aria-label={t("Browser")}
						aria-pressed={page === "browser"}
						className={`bot-sidebar-tab${page === "browser" ? " is-active" : ""}`}
						onClick={() => onNavigate("browser")}
						type="button"
					>
						<Globe aria-hidden="true" size={iconSize.sm} />
						<span>{t("Browser")}</span>
						{browserActive && <i className="bot-sidebar-tab-live" aria-hidden="true" />}
						{browserCount !== undefined && browserCount > 0 && (
							<small className="bot-sidebar-tab-count" aria-hidden="true">
								{browserCount}
							</small>
						)}
					</button>
					{(hasFilePreview || page === "preview") && (
						<button
							aria-label={t("File preview")}
							aria-pressed={page === "preview"}
							className={`bot-sidebar-tab${page === "preview" ? " is-active" : ""}`}
							onClick={() => onNavigate("preview")}
							type="button"
						>
							<FileText aria-hidden="true" size={iconSize.sm} />
							<span>{t("File preview")}</span>
						</button>
					)}
				</nav>
			)}
			{children}
			{page === "overview" && (
				<div className="bot-profile-overview">
					<div
						className="bot-profile-identity"
						style={{ "--bot-profile-color": previewBot.appearance.color } as CSSProperties}
					>
						<button
							aria-expanded={quickAppearanceOpen}
							aria-label={t("Quick edit appearance")}
							className="bot-profile-avatar-trigger"
							onClick={() => {
								if (quickAppearanceOpen) closeQuickAppearance();
								else setQuickAppearanceOpen(true);
							}}
							title={t("Quick edit appearance")}
							type="button"
						>
							<BotIdentityAvatar bot={previewBot} size={72} />
							<span className="bot-profile-avatar-edit" aria-hidden="true">
								<PencilSimple size={iconSize.sm} />
							</span>
						</button>
						<strong>{bot.name}</strong>
						{descriptionText && <p className="bot-profile-bio">{descriptionText}</p>}
					</div>
					{quickAppearanceOpen && (
						<form
							className="bot-quick-appearance-popover"
							onKeyDown={(event) => {
								if (event.key === "Escape") {
									event.preventDefault();
									closeQuickAppearance();
								}
							}}
							onSubmit={(event) => void submit(event)}
						>
							<BotAppearancePicker
								appearance={{
									shape: edits.shape?.value ?? fields.shape,
									color: edits.color?.value ?? fields.color,
								}}
								compact
								disabled={busy}
								onShapeChange={(shape) => edit("shape", shape)}
								onColorChange={(color) => edit("color", color)}
							/>
							{feedback}
							<footer>
								<button
									className="button-secondary"
									disabled={busy}
									onClick={closeQuickAppearance}
									type="button"
								>
									{t("Cancel")}
								</button>
								<button
									className="bot-profile-save"
									disabled={busy || !name.trim() || !appearanceDirty || conflicting.length > 0}
									type="submit"
								>
									{busy ? t("Saving…") : t("Save changes")}
								</button>
							</footer>
						</form>
					)}
					<nav aria-label={t("Bot settings")} className="bot-profile-menu">
						<div className="bot-profile-menu-card">
							{[
								{ id: "profile" as const, label: "Profile details", icon: User },
								{ id: "appearance" as const, label: "Bot appearance", icon: Sparkles },
								{ id: "prompt" as const, label: "System prompt", icon: FileText },
							].map((item) => (
								<button
									aria-label={t(item.label)}
									key={item.id}
									onClick={() => onNavigate(item.id)}
									type="button"
								>
									<span className="bot-profile-menu-icon" aria-hidden="true">
										<item.icon size={iconSize.md} />
									</span>
									<span className="bot-profile-menu-copy">
										<span>{t(item.label)}</span>
									</span>
									<CaretRight aria-hidden="true" className="bot-profile-menu-caret" size={iconSize.sm} />
								</button>
							))}
						</div>
						<div className="bot-profile-menu-section">
							<span className="bot-profile-menu-label" aria-hidden="true">
								{t("Capabilities")}
							</span>
							<div className="bot-profile-menu-card">
								{[
									{ id: "skills" as const, label: "Skill", icon: PuzzlePiece, count: extensionCounts?.skills },
									{ id: "mcp" as const, label: "MCP", icon: Plug, count: extensionCounts?.mcp },
									{ id: "hooks" as const, label: "Hook", icon: Lightning, count: extensionCounts?.hooks },
								].map((item) => (
									<button
										aria-label={t(item.label)}
										key={item.id}
										onClick={() => onNavigate(item.id)}
										type="button"
									>
										<span className="bot-profile-menu-icon" aria-hidden="true">
											<item.icon size={iconSize.md} />
										</span>
										<span className="bot-profile-menu-copy">
											<span>{t(item.label)}</span>
										</span>
										{item.count !== undefined && (
											<span
												className="bot-profile-menu-count"
												data-empty={item.count === 0 || undefined}
												aria-hidden="true"
											>
												{item.count}
											</span>
										)}
										<CaretRight aria-hidden="true" className="bot-profile-menu-caret" size={iconSize.sm} />
									</button>
								))}
							</div>
						</div>
					</nav>
				</div>
			)}
			{page === "profile" && (
				<form className="bot-profile-form" onSubmit={(event) => void submit(event)}>
					<div className="bot-profile-form-scroll">
						<div className="bot-profile-card">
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
									rows={7}
									value={edits.description?.value ?? bot.description}
								/>
							</label>
						</div>
						{feedback}
					</div>
					<footer className="bot-profile-form-footer">{saveButton}</footer>
				</form>
			)}
			{page === "appearance" && (
				<form className="bot-profile-form" onSubmit={(event) => void submit(event)}>
					<div className="bot-profile-form-scroll">
						<BotAppearancePicker
							appearance={{
								shape: edits.shape?.value ?? fields.shape,
								color: edits.color?.value ?? fields.color,
							}}
							disabled={busy}
							onRandomize={() => {
								const next = randomBotAppearance({
									shape: edits.shape?.value ?? fields.shape,
									color: edits.color?.value ?? fields.color,
								});
								edit("shape", next.shape);
								edit("color", next.color);
							}}
							onShapeChange={(shape) => edit("shape", shape)}
							onColorChange={(color) => edit("color", color)}
						/>
						{feedback}
					</div>
					<footer className="bot-profile-form-footer">{saveButton}</footer>
				</form>
			)}
			{page === "prompt" && (
				<form className="bot-profile-form" onSubmit={(event) => void submit(event)}>
					<div className="bot-profile-form-scroll">
						<div className="bot-profile-card">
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
						</div>
						{feedback}
					</div>
					<footer className="bot-profile-form-footer">{saveButton}</footer>
				</form>
			)}
		</section>
	);
}
