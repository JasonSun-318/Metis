import type { DeclarativeHookView, McpServerSummaryView, SkillDetailView } from "@metis/app-protocol";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { X } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { DialogFrame } from "./DialogFrame.tsx";

export function RemoveHookDialog({
	error,
	hook,
	onCancel,
	onRemove,
	pending,
}: {
	readonly error: string | null;
	readonly hook: DeclarativeHookView;
	readonly onCancel: () => void;
	readonly onRemove: () => void;
	readonly pending: boolean;
}) {
	const { t } = useTranslation();
	const cancel = useRef<HTMLButtonElement>(null);
	return (
		<DialogFrame
			cancellable={!pending}
			className="mcp-dialog hook-remove-dialog"
			descriptionId="hook-remove-description"
			initialFocus={cancel}
			onCancel={onCancel}
			titleId="hook-remove-title"
		>
			<button
				aria-label={t("Close")}
				className="mcp-dialog-close"
				disabled={pending}
				onClick={onCancel}
				type="button"
			>
				<X aria-hidden="true" size={iconSize.xl} />
			</button>
			<h2 id="hook-remove-title">{t("Remove Hook?")}</h2>
			<p id="hook-remove-description">
				{t("Remove {{name}}? This will stop it from running automatically.", { name: hook.name })}
			</p>
			{error && (
				<p className="mcp-dialog-error" role="alert">
					{error}
				</p>
			)}
			<div className="mcp-dialog-actions">
				<button className="button-secondary" disabled={pending} onClick={onCancel} ref={cancel} type="button">
					{t("Cancel")}
				</button>
				<button className="mcp-danger" disabled={pending} onClick={onRemove} type="button">
					{t(pending ? "Removing…" : "Remove")}
				</button>
			</div>
		</DialogFrame>
	);
}

export function RemoveMcpDialog({
	error,
	onCancel,
	onRemove,
	pending,
	server,
}: {
	readonly error: string | null;
	readonly onCancel: () => void;
	readonly onRemove: () => void;
	readonly pending: boolean;
	readonly server: McpServerSummaryView;
}) {
	const { t } = useTranslation();
	const cancel = useRef<HTMLButtonElement>(null);
	return (
		<DialogFrame
			cancellable={!pending}
			className="mcp-dialog mcp-remove-dialog"
			descriptionId="mcp-remove-description"
			initialFocus={cancel}
			onCancel={onCancel}
			titleId="mcp-remove-title"
		>
			<button
				aria-label={t("Close")}
				className="mcp-dialog-close"
				disabled={pending}
				onClick={onCancel}
				type="button"
			>
				<X aria-hidden="true" size={iconSize.xl} />
			</button>
			<h2 id="mcp-remove-title">{t("Remove MCP server?")}</h2>
			<p id="mcp-remove-description">
				{t("Remove {{name}} from the {{scope}} scope?", {
					name: server.name,
					scope: t(server.scope === "user" ? "User" : "Project"),
				})}
			</p>
			{error && (
				<p className="mcp-dialog-error" role="alert">
					{error}
				</p>
			)}
			<div className="mcp-dialog-actions">
				<button className="button-secondary" disabled={pending} onClick={onCancel} ref={cancel} type="button">
					{t("Cancel")}
				</button>
				<button className="mcp-danger" disabled={pending} onClick={onRemove} type="button">
					{t(pending ? "Removing…" : "Remove")}
				</button>
			</div>
		</DialogFrame>
	);
}

export function RemoveSkillDialog({
	error,
	onCancel,
	onRemove,
	pending,
	skill,
}: {
	readonly error: string | null;
	readonly onCancel: () => void;
	readonly onRemove: () => void;
	readonly pending: boolean;
	readonly skill: SkillDetailView;
}) {
	const { t } = useTranslation();
	const cancel = useRef<HTMLButtonElement>(null);
	return (
		<DialogFrame
			cancellable={!pending}
			className="mcp-dialog skill-remove-dialog"
			descriptionId="skill-remove-description"
			initialFocus={cancel}
			onCancel={onCancel}
			titleId="skill-remove-title"
		>
			<button
				aria-label={t("Close")}
				className="mcp-dialog-close"
				disabled={pending}
				onClick={onCancel}
				type="button"
			>
				<X aria-hidden="true" size={iconSize.xl} />
			</button>
			<h2 id="skill-remove-title">{t("Move Skill to Trash?")}</h2>
			<p id="skill-remove-description">
				{t("Move {{name}} to Trash? You can recover it from the Skill trash folder.", { name: skill.name })}
			</p>
			{error && (
				<p className="mcp-dialog-error" role="alert">
					{error}
				</p>
			)}
			<div className="mcp-dialog-actions">
				<button className="button-secondary" disabled={pending} onClick={onCancel} ref={cancel} type="button">
					{t("Cancel")}
				</button>
				<button className="mcp-danger" disabled={pending} onClick={onRemove} type="button">
					{t(pending ? "Moving…" : "Move to Trash")}
				</button>
			</div>
		</DialogFrame>
	);
}
