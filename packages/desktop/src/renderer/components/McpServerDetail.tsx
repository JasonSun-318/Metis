import type {
	McpCatalogEntryView,
	McpCatalogItemDetailView,
	McpCatalogItemKindView,
	McpServerDetailView,
	McpServerSummaryView,
} from "@metis/app-protocol";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { localeForIntl } from "../i18n.ts";
import { ArrowsClockwise, CaretRight, Key, PencilSimple, Trash } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { sourceLabel } from "./extension-source-label.ts";
import { stateLabel } from "./mcp-state-label.ts";

function message(cause: unknown): string {
	return cause instanceof Error ? cause.message : "The operation could not be completed.";
}
function prettyJson(value: string): string {
	try {
		return JSON.stringify(JSON.parse(value), null, 2);
	} catch {
		return value;
	}
}

function CatalogItemDetail({ item }: { readonly item: McpCatalogItemDetailView }) {
	const { t } = useTranslation();
	return (
		<div className="mcp-catalog-item-detail">
			{item.description && <p>{item.description}</p>}
			{item.kind === "tool" && (
				<>
					<h4>{t("Input schema")}</h4>
					<pre>
						<code>{prettyJson(item.inputSchema)}</code>
					</pre>
					{item.outputSchema && (
						<>
							<h4>{t("Output schema")}</h4>
							<pre>
								<code>{prettyJson(item.outputSchema)}</code>
							</pre>
						</>
					)}
					{item.annotations && (
						<>
							<h4>{t("Annotations")}</h4>
							<pre>
								<code>{prettyJson(item.annotations)}</code>
							</pre>
						</>
					)}
				</>
			)}
			{item.kind === "prompt" &&
				(item.arguments.length === 0 ? (
					<p>{t("No arguments")}</p>
				) : (
					<dl>
						{item.arguments.map((argument) => (
							<div key={argument.name}>
								<dt>{argument.name}</dt>
								<dd>{argument.description ?? t(argument.required ? "Required" : "Optional")}</dd>
							</div>
						))}
					</dl>
				))}
			{item.kind === "resource" && (
				<dl>
					<div>
						<dt>{t("URI")}</dt>
						<dd>
							<code>{item.uri}</code>
						</dd>
					</div>
					{item.mimeType && (
						<div>
							<dt>{t("MIME type")}</dt>
							<dd>{item.mimeType}</dd>
						</div>
					)}
					{item.size !== undefined && (
						<div>
							<dt>{t("Size")}</dt>
							<dd>{item.size}</dd>
						</div>
					)}
				</dl>
			)}
			{item.kind === "resourceTemplate" && (
				<dl>
					<div>
						<dt>{t("URI template")}</dt>
						<dd>
							<code>{item.uriTemplate}</code>
						</dd>
					</div>
					{item.mimeType && (
						<div>
							<dt>{t("MIME type")}</dt>
							<dd>{item.mimeType}</dd>
						</div>
					)}
				</dl>
			)}
		</div>
	);
}

function DetailList({
	active,
	busy,
	kind,
	label,
	onSelect,
	values,
}: {
	readonly active: McpCatalogItemDetailView | null;
	readonly busy: boolean;
	readonly kind: McpCatalogItemKindView;
	readonly label: string;
	readonly onSelect: (kind: McpCatalogItemKindView, id: string) => void;
	readonly values: readonly McpCatalogEntryView[];
}) {
	if (values.length === 0) return null;
	return (
		<section className="plugins-detail-list">
			<h3>{label}</h3>
			<ul>
				{values.map((value) => {
					const selected = active?.kind === kind && active.id === value.id;
					return (
						<li key={value.id}>
							<button
								aria-expanded={selected}
								aria-label={value.name}
								disabled={busy}
								onClick={() => onSelect(kind, value.id)}
								type="button"
							>
								<span>
									<strong>{value.name}</strong>
									{value.description && <small>{value.description}</small>}
								</span>
								<CaretRight aria-hidden="true" size={iconSize.md} />
							</button>
							{selected && <CatalogItemDetail item={active} />}
						</li>
					);
				})}
			</ul>
		</section>
	);
}

function McpConfiguration({ server }: { readonly server: McpServerSummaryView }) {
	const { t } = useTranslation();
	const headers = Object.entries(server.envHttpHeaders ?? {}).map(([header, variable]) => `${header}=${variable}`);
	return (
		<dl className="plugins-detail-fields">
			<dt>{t("Transport")}</dt>
			<dd>{t(server.transport === "stdio" ? "Local command" : "Remote HTTP")}</dd>
			{server.command && (
				<>
					<dt>{t("Command")}</dt>
					<dd>
						<code>{server.command}</code>
					</dd>
				</>
			)}
			{server.args?.length ? (
				<>
					<dt>{t("Arguments")}</dt>
					<dd>{server.args.join(" · ")}</dd>
				</>
			) : null}
			{server.envVars?.length ? (
				<>
					<dt>{t("Forwarded variables")}</dt>
					<dd>{server.envVars.join(", ")}</dd>
				</>
			) : null}
			{server.inlineEnvKeys?.length ? (
				<>
					<dt>{t("Configured legacy variables")}</dt>
					<dd>{server.inlineEnvKeys.join(", ")}</dd>
				</>
			) : null}
			{server.cwd && (
				<>
					<dt>{t("Working directory")}</dt>
					<dd>
						<code>{server.cwd}</code>
					</dd>
				</>
			)}
			{server.url && (
				<>
					<dt>{t("URL")}</dt>
					<dd>
						<code>{server.url}</code>
					</dd>
				</>
			)}
			{server.bearerTokenEnvVar && (
				<>
					<dt>{t("Bearer token environment variable")}</dt>
					<dd>{server.bearerTokenEnvVar}</dd>
				</>
			)}
			{headers.length ? (
				<>
					<dt>{t("HTTP headers")}</dt>
					<dd>{headers.join(", ")}</dd>
				</>
			) : null}
			{server.startupTimeoutSec !== undefined && (
				<>
					<dt>{t("Startup timeout (seconds)")}</dt>
					<dd>{server.startupTimeoutSec}</dd>
				</>
			)}
			{server.toolTimeoutSec !== undefined && (
				<>
					<dt>{t("Tool timeout (seconds)")}</dt>
					<dd>{server.toolTimeoutSec}</dd>
				</>
			)}
			{server.enabledTools?.length ? (
				<>
					<dt>{t("Enabled tools")}</dt>
					<dd>{server.enabledTools.join(", ")}</dd>
				</>
			) : null}
			{server.disabledTools.length ? (
				<>
					<dt>{t("Disabled tools")}</dt>
					<dd>{server.disabledTools.join(", ")}</dd>
				</>
			) : null}
			<dt>{t("Enabled")}</dt>
			<dd>{t(server.enabled ? "Yes" : "No")}</dd>
			<dt>{t("Required")}</dt>
			<dd>{t(server.required ? "Yes" : "No")}</dd>
		</dl>
	);
}

export function McpDetail({
	hideScope,
	actionsEnabled,
	detail,
	detailError,
	headingRef,
	onCatalogItem,
	onClear,
	onCredential,
	onEdit,
	onManagePlugin,
	onRemove,
	onRestart,
	pendingAction,
	refreshedAt,
}: {
	readonly hideScope?: boolean;
	readonly actionsEnabled: boolean;
	readonly detail: McpServerDetailView;
	readonly detailError: string | null;
	readonly headingRef: RefObject<HTMLHeadingElement | null>;
	readonly onCatalogItem: (kind: McpCatalogItemKindView, id: string) => Promise<McpCatalogItemDetailView>;
	readonly onClear: (server: McpServerSummaryView) => void;
	readonly onCredential: (server: McpServerSummaryView, trigger: HTMLButtonElement) => void;
	readonly onEdit: (server: McpServerSummaryView, trigger: HTMLButtonElement) => void;
	readonly onManagePlugin?: (pluginId: string) => void;
	readonly onRemove: (server: McpServerSummaryView, trigger: HTMLButtonElement) => void;
	readonly onRestart: (server: McpServerSummaryView) => void;
	readonly pendingAction: string | null;
	readonly refreshedAt: string | null;
}) {
	const { t } = useTranslation();
	const server = detail.server;
	const busy = pendingAction !== null;
	const [catalogItem, setCatalogItem] = useState<McpCatalogItemDetailView | null>(null);
	const [catalogBusy, setCatalogBusy] = useState(false);
	const [catalogError, setCatalogError] = useState<string | null>(null);
	const catalogGeneration = useRef(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies(server.revision): Server configuration changes invalidate the selected catalog item.
	// biome-ignore lint/correctness/useExhaustiveDependencies(server.name): Switching MCP servers invalidates the selected catalog item.
	useEffect(() => {
		catalogGeneration.current += 1;
		setCatalogItem(null);
		setCatalogBusy(false);
		setCatalogError(null);
		return () => {
			catalogGeneration.current += 1;
		};
	}, [server.name, server.revision]);
	const loadCatalogItem = async (kind: McpCatalogItemKindView, id: string) => {
		if (catalogBusy) return;
		if (catalogItem?.kind === kind && catalogItem.id === id) {
			catalogGeneration.current += 1;
			setCatalogItem(null);
			setCatalogError(null);
			return;
		}
		setCatalogBusy(true);
		setCatalogError(null);
		const generation = ++catalogGeneration.current;
		try {
			const item = await onCatalogItem(kind, id);
			if (generation === catalogGeneration.current) setCatalogItem(item);
		} catch (cause) {
			if (generation === catalogGeneration.current) {
				setCatalogItem(null);
				setCatalogError(message(cause));
			}
		} finally {
			if (generation === catalogGeneration.current) setCatalogBusy(false);
		}
	};
	return (
		<>
			<header className="plugins-detail-header">
				<div>
					<h1 id="plugins-title" ref={headingRef} tabIndex={-1}>
						{server.name}
					</h1>
					<p>{server.transport === "http" ? server.url : server.command}</p>
					<span>
						{!hideScope && `${t(sourceLabel(server.scope))} · `}
						{t(stateLabel(server.state))}
					</span>
				</div>
				<div className="plugins-detail-actions">
					{server.pluginOwner ? (
						<>
							{onManagePlugin && (
								<button onClick={() => onManagePlugin(server.pluginOwner!.pluginId)} type="button">
									{t("Manage Plugin")}
								</button>
							)}
							{actionsEnabled && server.effective && (
								<>
									<button disabled={busy} onClick={() => onRestart(server)} type="button">
										<ArrowsClockwise aria-hidden="true" size={iconSize.xl} />
										{t(pendingAction === "restart" ? "Restarting…" : "Restart")}
									</button>
									<button
										disabled={busy}
										onClick={(event) => onCredential(server, event.currentTarget)}
										type="button"
									>
										<Key aria-hidden="true" size={iconSize.xl} />
										{t("Authentication")}
									</button>
									{server.credentialConfigured && (
										<button disabled={busy} onClick={() => onClear(server)} type="button">
											{t(pendingAction === "clear" ? "Clearing…" : "Clear authentication")}
										</button>
									)}
								</>
							)}
						</>
					) : (
						<>
							<button
								aria-label={t("Edit MCP server")}
								disabled={busy}
								onClick={(event) => onEdit(server, event.currentTarget)}
								type="button"
							>
								<PencilSimple aria-hidden="true" size={iconSize.xl} />
								{t("Edit")}
							</button>
							{actionsEnabled && server.effective && (
								<>
									<button disabled={busy} onClick={() => onRestart(server)} type="button">
										<ArrowsClockwise aria-hidden="true" size={iconSize.xl} />
										{t(pendingAction === "restart" ? "Restarting…" : "Restart")}
									</button>
									<button
										disabled={busy}
										onClick={(event) => onCredential(server, event.currentTarget)}
										type="button"
									>
										<Key aria-hidden="true" size={iconSize.xl} />
										{t("Authentication")}
									</button>
									{server.credentialConfigured && (
										<button disabled={busy} onClick={() => onClear(server)} type="button">
											{t(pendingAction === "clear" ? "Clearing…" : "Clear authentication")}
										</button>
									)}
								</>
							)}
							<button
								className="plugins-danger-action"
								disabled={busy}
								onClick={(event) => onRemove(server, event.currentTarget)}
								type="button"
							>
								<Trash aria-hidden="true" size={iconSize.xl} />
								{t("Delete")}
							</button>
						</>
					)}
				</div>
			</header>
			{!actionsEnabled && (
				<p className="plugins-detail-note">
					{t("Open a task in this project to view live status, restart, or change authentication.")}
				</p>
			)}
			{detailError && (
				<p className="plugins-detail-error" role="alert">
					{detailError}
				</p>
			)}
			{server.lastError && (
				<p className="plugins-detail-error" role="alert">
					{server.lastError}
				</p>
			)}
			<div className="plugins-detail-grid">
				<article className="plugins-detail-document">
					<h2>{t("Connection configuration")}</h2>
					<McpConfiguration server={server} />
					{catalogError && (
						<p className="mcp-catalog-item-error" role="alert">
							{catalogError}
						</p>
					)}
					<DetailList
						active={catalogItem}
						busy={catalogBusy}
						kind="tool"
						label={t("Tools")}
						onSelect={(kind, id) => void loadCatalogItem(kind, id)}
						values={detail.tools}
					/>
					<DetailList
						active={catalogItem}
						busy={catalogBusy}
						kind="prompt"
						label={t("Prompts")}
						onSelect={(kind, id) => void loadCatalogItem(kind, id)}
						values={detail.prompts}
					/>
					{(detail.resources.length > 0 || detail.resourceTemplates.length > 0) && (
						<h2 className="plugins-secondary-heading">{t("Additional information")}</h2>
					)}
					<DetailList
						active={catalogItem}
						busy={catalogBusy}
						kind="resource"
						label={t("Resources")}
						onSelect={(kind, id) => void loadCatalogItem(kind, id)}
						values={detail.resources}
					/>
					<DetailList
						active={catalogItem}
						busy={catalogBusy}
						kind="resourceTemplate"
						label={t("Resource templates")}
						onSelect={(kind, id) => void loadCatalogItem(kind, id)}
						values={detail.resourceTemplates}
					/>
				</article>
				<aside className="plugins-detail-meta">
					<dl>
						{!hideScope && (
							<>
								<dt>{t("Scope")}</dt>
								<dd>{t(sourceLabel(server.scope))}</dd>
							</>
						)}
						{server.pluginOwner && (
							<>
								<dt>{t("Plugin")}</dt>
								<dd>
									{onManagePlugin ? (
										<button
											className="plugins-link-btn"
											onClick={() => onManagePlugin(server.pluginOwner!.pluginId)}
											type="button"
										>
											{server.pluginOwner.displayName}
										</button>
									) : (
										server.pluginOwner.displayName
									)}
								</dd>
							</>
						)}
						<dt>{t("Status")}</dt>
						<dd>{t(stateLabel(server.state))}</dd>
						<dt>{t("Authentication")}</dt>
						<dd>{t(server.credentialConfigured ? "Configured" : "Not configured")}</dd>
						<dt>{t("Tools")}</dt>
						<dd>{server.toolCount}</dd>
						<dt>{t("Prompts")}</dt>
						<dd>{server.promptCount}</dd>
						<dt>{t("Resources")}</dt>
						<dd>{server.resourceCount}</dd>
						<dt>{t("Last refreshed")}</dt>
						<dd>{refreshedAt ? new Date(refreshedAt).toLocaleString(localeForIntl()) : "—"}</dd>
					</dl>
				</aside>
			</div>
		</>
	);
}
