import type {
	PluginActivationStatus,
	PluginCatalogEntryView,
	PluginComponentStatus,
	PluginInspectionView,
	PluginInstalledView,
	PluginIssue,
	PluginRecord,
	PluginUpdateInspectionView,
} from "@metis/app-protocol";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ArrowSquareOut,
	CheckCircle,
	Lightning,
	Plug,
	PuzzlePiece,
	Warning,
	WarningCircle,
	X,
	XCircle,
} from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { DelayedPlaceholder } from "./DelayedPlaceholder.tsx";
import { DialogFrame } from "./DialogFrame.tsx";

export function isFatalInspectionIssue(issue: PluginIssue): boolean {
	return issue.code === "CORRUPT_MANIFEST" || issue.code === "INVALID_JSON";
}

export function AddMarketDialog({
	error,
	onCancel,
	onSubmit,
	pending,
}: {
	readonly error: string | null;
	readonly onCancel: () => void;
	readonly onSubmit: (url: string) => Promise<void>;
	readonly pending: boolean;
}) {
	const { t } = useTranslation();
	const [url, setUrl] = useState("");
	const cancelRef = useRef<HTMLButtonElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);

	const handleSubmit = (e: FormEvent) => {
		e.preventDefault();
		const trimmed = url.trim();
		if (trimmed) void onSubmit(trimmed);
	};

	return (
		<DialogFrame
			cancellable={!pending}
			className="mcp-dialog plugins-add-market-dialog"
			descriptionId="add-market-description"
			initialFocus={inputRef}
			onCancel={onCancel}
			titleId="add-market-title"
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
			<h2 id="add-market-title">{t("Add Market")}</h2>
			<p id="add-market-description">{t("Enter GitHub repository URL or owner/repo")}</p>
			<form onSubmit={handleSubmit}>
				<label>
					<span>{t("GitHub Address")}</span>
					<input
						disabled={pending}
						onChange={(e) => setUrl(e.target.value)}
						placeholder="https://github.com/owner/repo"
						ref={inputRef}
						required
						type="text"
						value={url}
					/>
				</label>
				{error && (
					<p className="mcp-dialog-error" role="alert">
						{error}
					</p>
				)}
				<div className="mcp-dialog-actions">
					<button className="button-secondary" disabled={pending} onClick={onCancel} ref={cancelRef} type="button">
						{t("Cancel")}
					</button>
					<button className="button-primary" disabled={pending || !url.trim()} type="submit">
						{t(pending ? "Adding…" : "Add")}
					</button>
				</div>
			</form>
		</DialogFrame>
	);
}

export function InspectPluginDialog({
	entry,
	error,
	inspection,
	installPending,
	installResult,
	loading,
	onClose,
	onInstall,
}: {
	readonly entry: PluginCatalogEntryView;
	readonly error: string | null;
	readonly inspection: PluginInspectionView | null;
	readonly installPending: boolean;
	readonly installResult: {
		readonly activation: PluginActivationStatus;
		readonly name: string;
	} | null;
	readonly loading: boolean;
	readonly onClose: () => void;
	readonly onInstall: (allowPartial: boolean) => Promise<void>;
}) {
	const { t } = useTranslation();
	const closeRef = useRef<HTMLButtonElement>(null);
	const [allowPartial, setAllowPartial] = useState(false);

	// Capability evaluation
	const components = inspection?.components ?? [];
	const unsupportedComponents = components.filter((c) => c.status === "unsupported" || c.kind === "unsupported");
	const supportedComponents = components.filter((c) => c.status !== "unsupported" && c.kind !== "unsupported");
	const hasUnsupported = unsupportedComponents.length > 0;
	const allUnsupported = supportedComponents.length === 0;
	const blockedByInspection = Boolean(inspection?.issues.some(isFatalInspectionIssue));

	return (
		<DialogFrame
			cancellable={!installPending}
			className="mcp-dialog plugins-inspect-dialog"
			descriptionId="inspect-plugin-description"
			initialFocus={closeRef}
			onCancel={onClose}
			titleId="inspect-plugin-title"
		>
			<button
				aria-label={t("Close")}
				className="mcp-dialog-close"
				disabled={installPending}
				onClick={onClose}
				type="button"
			>
				<X aria-hidden="true" size={iconSize.xl} />
			</button>
			<h2 id="inspect-plugin-title">{inspection?.plugin.displayName || entry.name}</h2>
			<p id="inspect-plugin-description">{inspection?.plugin.description || entry.description}</p>

			{loading ? (
				<DelayedPlaceholder>
					<output className="status-paragraph plugins-detail-loading">{t("Loading plugin details…")}</output>
				</DelayedPlaceholder>
			) : error ? (
				<p className="mcp-dialog-error" role="alert">
					{error}
				</p>
			) : installResult ? (
				/* biome-ignore lint/a11y/useSemanticElements: This status banner groups block content and actions; output only accepts phrasing content. */
				<div className="plugins-install-success-banner" role="status">
					<CheckCircle aria-hidden="true" color="var(--success-action)" size={iconSize.xl} />
					<div>
						<strong>{t("Plugin installed", { name: installResult.name })}</strong>
						<p>
							{installResult.activation === "next-turn"
								? t(
										"Current task turn will continue using original capabilities. Changes will take effect on next turn.",
									)
								: t("Plugin is now active.")}
						</p>
					</div>
					<div className="mcp-dialog-actions">
						<button className="button-primary" onClick={onClose} ref={closeRef} type="button">
							{t("Done")}
						</button>
					</div>
				</div>
			) : (
				<div className="plugins-inspect-body">
					{/* Meta info */}
					<div className="plugins-inspect-meta-row">
						<span>
							<strong>{t("Format")}:</strong> {inspection?.plugin.format}
						</span>
						{inspection?.plugin.version && (
							<span>
								<strong>{t("Version")}:</strong> {inspection.plugin.version}
							</span>
						)}
						{inspection?.sourceCommit && (
							<span>
								<strong>{t("Commit")}:</strong> {inspection.sourceCommit.slice(0, 7)}
							</span>
						)}
						{inspection?.plugin.repository && (
							<a
								className="plugins-external-link"
								href={inspection.plugin.repository}
								rel="noreferrer"
								target="_blank"
							>
								{t("Repository")}
								<ArrowSquareOut aria-hidden="true" size={iconSize.md} />
							</a>
						)}
					</div>

					{/* Components summary */}
					<div className="plugins-inspect-section">
						<h3>
							{t("Components")} ({components.length})
						</h3>
						{components.length === 0 ? (
							<p className="plugins-empty-hint">{t("No components declared.")}</p>
						) : (
							<ul className="plugins-component-list">
								{components.map((c) => (
									<li className="plugins-component-item" key={c.componentId}>
										<div className="plugins-component-icon">
											{c.kind === "skill" ? (
												<PuzzlePiece aria-hidden="true" size={iconSize.lg} />
											) : c.kind === "mcp" ? (
												<Plug aria-hidden="true" size={iconSize.lg} />
											) : c.kind === "hook" ? (
												<Lightning aria-hidden="true" size={iconSize.lg} />
											) : (
												<WarningCircle aria-hidden="true" size={iconSize.lg} />
											)}
										</div>
										<div className="plugins-component-copy">
											<div className="plugins-component-title">
												<strong>{c.displayName || c.originalName}</strong>
												<span className="plugins-component-kind">{c.kind}</span>
												<ComponentStatusBadge status={c.status} />
											</div>
											{c.reason && <small>{c.reason}</small>}
										</div>
									</li>
								))}
							</ul>
						)}
					</div>

					{/* Issues */}
					{inspection?.issues && inspection.issues.length > 0 && (
						<div className="plugins-inspect-section">
							<h3>{t("Issues and limitations")}</h3>
							<ul className="plugins-issues-list">
								{inspection.issues.map((issue, idx) => (
									/* biome-ignore lint/suspicious/noArrayIndexKey: Issues belong to one immutable inspection snapshot and have no unique issue IDs or local row state. */
									<li className={`plugins-issue-item status-${issue.status}`} key={idx}>
										<Warning aria-hidden="true" size={iconSize.lg} />
										<span>{issue.message}</span>
									</li>
								))}
							</ul>
						</div>
					)}

					{/* Unsupported warning / allowPartial */}
					{hasUnsupported && !allUnsupported && (
						<div className="plugins-partial-notice">
							<Warning aria-hidden="true" size={iconSize.xl} />
							<div>
								<p>{t("This plugin contains unsupported components which will be skipped.")}</p>
								<label className="plugins-partial-checkbox">
									<input
										checked={allowPartial}
										disabled={installPending}
										onChange={(e) => setAllowPartial(e.target.checked)}
										type="checkbox"
									/>
									<span>{t("Install Compatible Components")}</span>
								</label>
							</div>
						</div>
					)}

					{allUnsupported && (
						<div className="plugins-unsupported-banner" role="alert">
							<XCircle aria-hidden="true" size={iconSize.xl} />
							<p>{t("No compatible components can be installed from this plugin.")}</p>
						</div>
					)}

					{/* Actions */}
					<div className="mcp-dialog-actions">
						<button
							className="button-secondary"
							disabled={installPending}
							onClick={onClose}
							ref={closeRef}
							type="button"
						>
							{t("Cancel")}
						</button>
						{allUnsupported || blockedByInspection ? (
							<button className="button-primary" disabled type="button">
								{t("Cannot Install")}
							</button>
						) : (
							<button
								className="button-primary"
								disabled={installPending || blockedByInspection || (hasUnsupported && !allowPartial)}
								onClick={() => onInstall(allowPartial)}
								type="button"
							>
								{t(installPending ? "Installing…" : "Install")}
							</button>
						)}
					</div>
				</div>
			)}
		</DialogFrame>
	);
}

export function InstalledPluginDetailDialog({
	detail,
	error,
	loading,
	onCheckUpdate,
	onClose,
	onOpenHook,
	onOpenMcp,
	onOpenSkill,
	onToggleEnabled,
	onUninstall,
	pending,
	updateError,
	updateMessage,
}: {
	readonly detail: PluginInstalledView | null;
	readonly error: string | null;
	readonly loading: boolean;
	readonly onCheckUpdate: () => void;
	readonly onClose: () => void;
	readonly onOpenHook?: (id: string) => void;
	readonly onOpenMcp?: (name: string) => void;
	readonly onOpenSkill?: (name: string) => void;
	readonly onToggleEnabled: () => void;
	readonly onUninstall: () => void;
	readonly pending: boolean;
	readonly updateError?: string | null;
	readonly updateMessage?: string | null;
}) {
	const { t } = useTranslation();
	const closeRef = useRef<HTMLButtonElement>(null);

	return (
		<DialogFrame
			cancellable={!pending}
			className="mcp-dialog plugins-detail-dialog"
			descriptionId="installed-detail-description"
			initialFocus={closeRef}
			onCancel={onClose}
			titleId="installed-detail-title"
		>
			<button
				aria-label={t("Close")}
				className="mcp-dialog-close"
				disabled={pending}
				onClick={onClose}
				type="button"
			>
				<X aria-hidden="true" size={iconSize.xl} />
			</button>
			<h2 id="installed-detail-title">{detail?.plugin.displayName || detail?.plugin.name || t("Plugin Details")}</h2>
			<p id="installed-detail-description">{detail?.plugin.repository || ""}</p>

			{loading ? (
				<DelayedPlaceholder>
					<output className="status-paragraph plugins-detail-loading">{t("Loading plugin details…")}</output>
				</DelayedPlaceholder>
			) : error ? (
				<p className="mcp-dialog-error" role="alert">
					{error}
				</p>
			) : detail ? (
				<div className="plugins-installed-detail-body">
					{updateError && (
						<p className="mcp-dialog-error" role="alert">
							{updateError}
						</p>
					)}
					{updateMessage && <output className="status-paragraph plugins-update-status">{updateMessage}</output>}
					{/* Status overview */}
					<div className="plugins-status-card">
						<div className="plugins-status-card-row">
							<span>{t("Configuration")}:</span>
							<span className={`plugins-badge ${detail.plugin.enabled ? "badge-enabled" : "badge-disabled"}`}>
								{t(detail.plugin.enabled ? "Enabled" : "Disabled")}
							</span>
						</div>
						<div className="plugins-status-card-row">
							<span>{t("Runtime Status")}:</span>
							<span
								className={`plugins-badge badge-${detail.activation}`}
								title={
									detail.activation === "next-turn"
										? t(
												"Current task turn will continue using original capabilities. Changes will take effect on next turn.",
											)
										: undefined
								}
							>
								{t(
									detail.activation === "applied"
										? "Active"
										: detail.activation === "next-turn"
											? "Pending Turn"
											: detail.activation === "not-running"
												? "Not Running"
												: "Failed",
								)}
							</span>
						</div>
						<div className="plugins-status-card-row">
							<span>{t("Installed Commit")}:</span>
							<code>{detail.plugin.commit.slice(0, 7)}</code>
						</div>
						<div className="plugins-status-card-row">
							<span>{t("Installed At")}:</span>
							<small>{new Date(detail.plugin.installedAt).toLocaleString()}</small>
						</div>
					</div>

					{detail.runtimeErrors.length > 0 && (
						<div className="plugins-inspect-section" role="alert">
							<h3>{t("Runtime Errors")}</h3>
							<ul className="plugins-component-list">
								{detail.runtimeErrors.map((runtimeError, index) => (
									<li className="plugins-component-item" key={`${runtimeError.componentId}-${index}`}>
										<div className="plugins-component-icon">
											<WarningCircle aria-hidden="true" size={iconSize.lg} />
										</div>
										<div className="plugins-component-copy">
											<strong>
												{t("Affected session/component")}: <code>{runtimeError.componentId}</code>
											</strong>
											<small>{runtimeError.message}</small>
										</div>
									</li>
								))}
							</ul>
						</div>
					)}

					{/* Components */}
					<div className="plugins-inspect-section">
						<h3>
							{t("Components")} ({detail.components.length})
						</h3>
						<ul className="plugins-component-list">
							{detail.components.map((c) => (
								<li className="plugins-component-item" key={c.componentId}>
									<div className="plugins-component-icon">
										{c.kind === "skill" ? (
											<PuzzlePiece aria-hidden="true" size={iconSize.lg} />
										) : c.kind === "mcp" ? (
											<Plug aria-hidden="true" size={iconSize.lg} />
										) : c.kind === "hook" ? (
											<Lightning aria-hidden="true" size={iconSize.lg} />
										) : (
											<WarningCircle aria-hidden="true" size={iconSize.lg} />
										)}
									</div>
									<div className="plugins-component-copy">
										<div className="plugins-component-title">
											<strong>{c.displayName || c.originalName}</strong>
											<span className="plugins-component-kind">{c.kind}</span>
											<ComponentStatusBadge status={c.status} />
										</div>
										{c.reason && <small>{c.reason}</small>}
									</div>
									<div className="plugins-component-nav">
										{c.kind === "skill" && onOpenSkill && (
											<button
												className="plugins-link-btn"
												onClick={() => {
													onClose();
													onOpenSkill(c.originalName);
												}}
												type="button"
											>
												{t("View in Skills")}
											</button>
										)}
										{c.kind === "mcp" && onOpenMcp && (
											<button
												className="plugins-link-btn"
												onClick={() => {
													onClose();
													onOpenMcp(c.displayName || c.originalName);
												}}
												type="button"
											>
												{t("View in MCP")}
											</button>
										)}
										{c.kind === "hook" && onOpenHook && (
											<button
												className="plugins-link-btn"
												onClick={() => {
													onClose();
													onOpenHook(c.componentId);
												}}
												type="button"
											>
												{t("View in Hooks")}
											</button>
										)}
									</div>
								</li>
							))}
						</ul>
					</div>

					{/* Actions */}
					<div className="mcp-dialog-actions plugins-installed-actions">
						<button className="button-secondary" disabled={pending} onClick={onToggleEnabled} type="button">
							{detail.plugin.enabled ? t("Disable") : t("Enable")}
						</button>
						<button className="button-secondary" disabled={pending} onClick={onCheckUpdate} type="button">
							{t("Check for Updates")}
						</button>
						<button className="mcp-danger" disabled={pending} onClick={onUninstall} type="button">
							{t("Uninstall")}
						</button>
						<button
							className="button-secondary"
							disabled={pending}
							onClick={onClose}
							ref={closeRef}
							type="button"
						>
							{t("Close")}
						</button>
					</div>
				</div>
			) : null}
		</DialogFrame>
	);
}

export function UpdatePluginDialog({
	error,
	onClose,
	onUpdate,
	pending,
	updateInfo,
}: {
	readonly error: string | null;
	readonly onClose: () => void;
	readonly onUpdate: (allowPartial: boolean) => Promise<void>;
	readonly pending: boolean;
	readonly updateInfo: PluginUpdateInspectionView;
}) {
	const { t } = useTranslation();
	const closeRef = useRef<HTMLButtonElement>(null);
	const [allowPartial, setAllowPartial] = useState(false);

	// biome-ignore lint/correctness/useExhaustiveDependencies(updateInfo.inspection?.inspectionId): Each new inspection resets consent for a partial installation.
	useEffect(() => {
		setAllowPartial(false);
	}, [updateInfo.inspection?.inspectionId]);

	const inspection = updateInfo.inspection;
	const components = inspection?.components ?? [];
	const hasUnsupported = components.some((c) => c.status === "unsupported" || c.kind === "unsupported");
	const allUnsupported =
		Boolean(inspection) && components.every((c) => c.status === "unsupported" || c.kind === "unsupported");
	const blockedByInspection = Boolean(inspection?.issues.some(isFatalInspectionIssue));

	return (
		<DialogFrame
			cancellable={!pending}
			className="mcp-dialog plugins-update-dialog"
			descriptionId="update-plugin-description"
			initialFocus={closeRef}
			onCancel={onClose}
			titleId="update-plugin-title"
		>
			<button
				aria-label={t("Close")}
				className="mcp-dialog-close"
				disabled={pending}
				onClick={onClose}
				type="button"
			>
				<X aria-hidden="true" size={iconSize.xl} />
			</button>
			<h2 id="update-plugin-title">{t("Plugin Update Available")}</h2>
			<p id="update-plugin-description">
				{t("Update commit from {{oldCommit}} to {{newCommit}}", {
					oldCommit: updateInfo.currentCommit.slice(0, 7),
					newCommit: (updateInfo.newCommit ?? "").slice(0, 7),
				})}
			</p>

			{error && (
				<p className="mcp-dialog-error" role="alert">
					{error}
				</p>
			)}

			{!inspection && (
				<p className="mcp-dialog-error" role="alert">
					{t("Failed to inspect plugin update. Update cannot be installed.")}
				</p>
			)}

			{inspection && (
				<div className="plugins-update-body">
					<h3>
						{t("Updated Components")} ({components.length})
					</h3>
					<ul className="plugins-component-list">
						{components.map((c) => (
							<li className="plugins-component-item" key={c.componentId}>
								<div className="plugins-component-icon">
									{c.kind === "skill" ? (
										<PuzzlePiece aria-hidden="true" size={iconSize.lg} />
									) : c.kind === "mcp" ? (
										<Plug aria-hidden="true" size={iconSize.lg} />
									) : (
										<Lightning aria-hidden="true" size={iconSize.lg} />
									)}
								</div>
								<div className="plugins-component-copy">
									<strong>{c.displayName || c.originalName}</strong>
									<span className="plugins-component-kind">{c.kind}</span>
									<ComponentStatusBadge status={c.status} />
									{c.reason && <small>{c.reason}</small>}
								</div>
							</li>
						))}
					</ul>
					{inspection.issues.length > 0 && (
						<div className="plugins-inspect-section">
							<h3>{t("Issues and limitations")}</h3>
							<ul className="plugins-issues-list">
								{inspection.issues.map((issue, index) => (
									/* biome-ignore lint/suspicious/noArrayIndexKey: Issues belong to one immutable inspection snapshot and have no unique issue IDs or local row state. */
									<li className={`plugins-issue-item status-${issue.status}`} key={index}>
										<Warning aria-hidden="true" size={iconSize.lg} />
										<span>{issue.message}</span>
									</li>
								))}
							</ul>
						</div>
					)}
					{hasUnsupported && !allUnsupported && (
						<label className="plugins-partial-checkbox">
							<input
								checked={allowPartial}
								disabled={pending}
								onChange={(e) => setAllowPartial(e.target.checked)}
								type="checkbox"
							/>
							<span>{t("Install Compatible Components")}</span>
						</label>
					)}
					{allUnsupported && (
						<div className="plugins-unsupported-banner" role="alert">
							<XCircle aria-hidden="true" size={iconSize.xl} />
							<p>{t("No compatible components can be installed from this plugin.")}</p>
						</div>
					)}
				</div>
			)}

			<div className="mcp-dialog-actions">
				<button className="button-secondary" disabled={pending} onClick={onClose} ref={closeRef} type="button">
					{t("Cancel")}
				</button>
				{allUnsupported || blockedByInspection ? (
					<button className="button-primary" disabled type="button">
						{t("Cannot Install")}
					</button>
				) : (
					<button
						className="button-primary"
						disabled={pending || !inspection || blockedByInspection || (hasUnsupported && !allowPartial)}
						onClick={() => onUpdate(allowPartial)}
						type="button"
					>
						{t(pending ? "Updating…" : "Update")}
					</button>
				)}
			</div>
		</DialogFrame>
	);
}

export function RemovePluginDialog({
	error,
	onCancel,
	onConfirm,
	pending,
	plugin,
}: {
	readonly error: string | null;
	readonly onCancel: () => void;
	readonly onConfirm: () => Promise<void>;
	readonly pending: boolean;
	readonly plugin: PluginRecord;
}) {
	const { t } = useTranslation();
	const cancelRef = useRef<HTMLButtonElement>(null);

	return (
		<DialogFrame
			cancellable={!pending}
			className="mcp-dialog plugins-remove-dialog"
			descriptionId="remove-plugin-description"
			initialFocus={cancelRef}
			onCancel={onCancel}
			titleId="remove-plugin-title"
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
			<h2 id="remove-plugin-title">{t("Uninstall Plugin?")}</h2>
			<p id="remove-plugin-description">
				{t("Uninstall {{name}}? Manual configurations and other plugins will not be affected.", {
					name: plugin.displayName || plugin.name,
				})}
			</p>
			{error && (
				<p className="mcp-dialog-error" role="alert">
					{error}
				</p>
			)}
			<div className="mcp-dialog-actions">
				<button className="button-secondary" disabled={pending} onClick={onCancel} ref={cancelRef} type="button">
					{t("Cancel")}
				</button>
				<button className="mcp-danger" disabled={pending} onClick={onConfirm} type="button">
					{t(pending ? "Uninstalling…" : "Uninstall")}
				</button>
			</div>
		</DialogFrame>
	);
}

function ComponentStatusBadge({ status }: { readonly status: PluginComponentStatus }) {
	const { t } = useTranslation();
	const label =
		status === "ready"
			? t("Compatible")
			: status === "needs-configuration"
				? t("Needs configuration")
				: status === "unsupported"
					? t("Unsupported")
					: t("Failed");
	return <span className={`plugins-badge badge-${status}`}>{label}</span>;
}
