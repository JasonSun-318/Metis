import type { CustomAgentTypeView } from "@metis/app-protocol";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { localeForIntl } from "../i18n.ts";
import { CheckCircle, Copy, PencilSimple, Plus, Robot, Trash } from "../icons.tsx";
import { cachedSettingsView, rememberSettingsView, useDelayedLoading } from "../settings-async.ts";
import { iconSize } from "../ui/icon-size.ts";
import { MenuSelect } from "./MenuSelect.tsx";
import {
	deriveSlugId,
	SettingsCard,
	SettingsDiscardDialog,
	SettingsSearchField,
	SettingsSubViewHeader,
	SettingsSwitch,
	useSubViewEscape,
} from "./SettingsPrimitives.tsx";

const AGENT_TYPES_CACHE_KEY = "agentTypes";
const AGENT_TYPE_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
const MAX_SYSTEM_PROMPT_BYTES = 8 * 1024;

interface AgentTypeCatalogCache {
	readonly types: readonly CustomAgentTypeView[];
	readonly availableTools: readonly string[];
}

interface AgentTypeDraft {
	readonly id: string;
	readonly displayName: string;
	readonly description: string;
	readonly allowedTools: readonly string[];
	readonly systemPrompt: string;
	readonly writePolicy: "inherit" | "deny";
	readonly mayDelegate: boolean;
}

const EMPTY_DRAFT: AgentTypeDraft = {
	id: "",
	displayName: "",
	description: "",
	allowedTools: [],
	systemPrompt: "",
	writePolicy: "inherit",
	mayDelegate: false,
};

function draftFromType(view: CustomAgentTypeView): AgentTypeDraft {
	return {
		id: view.id,
		displayName: view.displayName,
		description: view.description,
		allowedTools: [...view.allowedTools],
		systemPrompt: view.systemPrompt,
		writePolicy: view.writePolicy,
		mayDelegate: view.mayDelegate,
	};
}

export function AgentTypesSettingsPanel({
	api,
	onDirtyChange,
	serverReady,
}: {
	readonly api: Pick<MetisDesktopApi, "listAgentTypes" | "upsertAgentType" | "removeAgentType">;
	readonly onDirtyChange?: (dirty: boolean) => void;
	readonly serverReady: boolean;
}) {
	const { t, i18n } = useTranslation();
	const fieldId = useId();
	const locale = localeForIntl(i18n.resolvedLanguage);
	const rootRef = useRef<HTMLDivElement>(null);
	const displayNameRef = useRef<HTMLInputElement>(null);
	const cachedCatalog = cachedSettingsView<AgentTypeCatalogCache>(api, AGENT_TYPES_CACHE_KEY);
	const [types, setTypes] = useState<readonly CustomAgentTypeView[]>(cachedCatalog?.types ?? []);
	const [availableTools, setAvailableTools] = useState<readonly string[]>(cachedCatalog?.availableTools ?? []);
	const [loading, setLoading] = useState(cachedCatalog === undefined);
	const [loadError, setLoadError] = useState(false);
	const [request, setRequest] = useState(0);
	const [draft, setDraft] = useState<AgentTypeDraft | null>(null);
	const [baseline, setBaseline] = useState<AgentTypeDraft | null>(null);
	const [idLocked, setIdLocked] = useState(false);
	const [slugTouched, setSlugTouched] = useState(false);
	const [confirmDiscard, setConfirmDiscard] = useState(false);
	const [pendingDelete, setPendingDelete] = useState<CustomAgentTypeView | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [filter, setFilter] = useState("");

	const reload = useCallback(() => setRequest((value) => value + 1), []);

	// biome-ignore lint/correctness/useExhaustiveDependencies(request): Retry requests explicitly reload the agent type catalog.
	useEffect(() => {
		if (!serverReady) return;
		let current = true;
		setLoading(cachedSettingsView<AgentTypeCatalogCache>(api, AGENT_TYPES_CACHE_KEY) === undefined);
		setLoadError(false);
		void api.listAgentTypes().then(
			(result) => {
				if (!current) return;
				rememberSettingsView<AgentTypeCatalogCache>(api, AGENT_TYPES_CACHE_KEY, {
					types: result.types,
					availableTools: result.availableTools ?? [],
				});
				setTypes(result.types);
				setAvailableTools(result.availableTools ?? []);
				setLoading(false);
			},
			() => {
				if (!current) return;
				setLoadError(true);
				setLoading(false);
			},
		);
		return () => {
			current = false;
		};
	}, [api, request, serverReady]);

	const editorDirty = Boolean(draft && baseline && JSON.stringify(draft) !== JSON.stringify(baseline));
	useEffect(() => {
		onDirtyChange?.(editorDirty);
	}, [editorDirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	const isEditing = draft !== null;
	useEffect(() => {
		const scroller = rootRef.current?.closest<HTMLElement>(".settings-page-scroll");
		if (scroller) scroller.scrollTop = 0;
		if (isEditing && !idLocked) displayNameRef.current?.focus();
	}, [isEditing, idLocked]);

	const builtIn = useMemo(() => types.filter((type) => type.builtIn && matchesFilter(type, filter)), [filter, types]);
	const custom = useMemo(() => types.filter((type) => !type.builtIn && matchesFilter(type, filter)), [filter, types]);
	const toolPalette = useMemo(
		() =>
			[
				...new Set([
					...availableTools,
					...types.flatMap((type) => type.allowedTools),
					...(draft?.allowedTools ?? []),
				]),
			].sort(),
		[availableTools, types, draft],
	);
	const promptBytes = useMemo(() => (draft ? new TextEncoder().encode(draft.systemPrompt).byteLength : 0), [draft]);

	const discardAndClose = useCallback(() => {
		setDraft(null);
		setBaseline(null);
		setConfirmDiscard(false);
		setFormError(null);
	}, []);

	const requestCloseEditor = useCallback(() => {
		if (saving) return;
		if (editorDirty) setConfirmDiscard(true);
		else discardAndClose();
	}, [discardAndClose, editorDirty, saving]);

	useSubViewEscape(isEditing, requestCloseEditor, confirmDiscard || saving);

	const startCreate = () => {
		const initial = { ...EMPTY_DRAFT };
		setDraft(initial);
		setBaseline(initial);
		setIdLocked(false);
		setSlugTouched(false);
		setPendingDelete(null);
		setFormError(null);
	};
	const startDuplicate = (source: CustomAgentTypeView) => {
		const initial = { ...draftFromType(source), id: "" };
		setDraft(initial);
		setBaseline(initial);
		setIdLocked(false);
		setSlugTouched(false);
		setPendingDelete(null);
		setFormError(null);
	};
	const startEdit = (source: CustomAgentTypeView) => {
		const initial = draftFromType(source);
		setDraft(initial);
		setBaseline(initial);
		setIdLocked(true);
		setSlugTouched(true);
		setPendingDelete(null);
		setFormError(null);
	};

	const save = async () => {
		if (!draft || saving) return;
		if (!AGENT_TYPE_ID_PATTERN.test(draft.id)) {
			setFormError(t("Type id must be lowercase letters, digits, or dashes."));
			return;
		}
		if (draft.displayName.trim().length === 0) {
			setFormError(t("Display name is required."));
			return;
		}
		if (promptBytes > MAX_SYSTEM_PROMPT_BYTES) {
			setFormError(t("System prompt is too large."));
			return;
		}
		setSaving(true);
		setFormError(null);
		try {
			await api.upsertAgentType({
				requestId: crypto.randomUUID(),
				type: {
					id: draft.id,
					displayName: draft.displayName.trim(),
					description: draft.description.trim(),
					allowedTools: [...draft.allowedTools],
					systemPrompt: draft.systemPrompt,
					writePolicy: draft.writePolicy,
					mayDelegate: draft.mayDelegate,
				},
			});
			setDraft(null);
			setBaseline(null);
			reload();
		} catch {
			setFormError(t("Couldn’t save the agent type."));
		} finally {
			setSaving(false);
		}
	};

	const confirmRemove = async (view: CustomAgentTypeView) => {
		if (deleting) return;
		setDeleting(true);
		setFormError(null);
		try {
			await api.removeAgentType({ requestId: crypto.randomUUID(), id: view.id });
			setPendingDelete(null);
			if (draft?.id === view.id) {
				setDraft(null);
				setBaseline(null);
			}
			reload();
		} catch {
			setPendingDelete(null);
			setFormError(t("Couldn’t delete the agent type."));
		} finally {
			setDeleting(false);
		}
	};

	const showLoadingPlaceholder = useDelayedLoading(loading);
	if (loading) {
		if (!showLoadingPlaceholder) return null;
		return (
			<output aria-label={t("Agent types")} className="status-block settings-loading">
				{t("Loading agent types…")}
			</output>
		);
	}
	if (loadError) {
		return (
			<div className="settings-page agent-types-page" data-settings-layout="wide">
				<div className="agent-types-load-error settings-inline-error" role="alert">
					<p>{t("Couldn’t load agent types.")}</p>
					<button className="settings-secondary-button" disabled={!serverReady} onClick={reload} type="button">
						{t("Retry")}
					</button>
				</div>
			</div>
		);
	}

	return (
		<div className="agent-types-root" ref={rootRef}>
			{draft ? (
				<div
					className="settings-page agent-types-page model-subview"
					data-agent-types-view="editor"
					data-settings-layout="wide"
				>
					<SettingsSubViewHeader
						backAriaLabel={t("Back to agent types")}
						backLabel={t("Agent types")}
						busy={saving}
						onBack={requestCloseEditor}
						title={idLocked ? t("Edit agent type") : t("New agent type")}
					/>
					<SettingsCard className="agent-types-editor-card">
						<form
							aria-label={t("Agent types")}
							className="agent-types-editor"
							onKeyDown={(event) => {
								if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
									event.preventDefault();
									if (serverReady && !saving) void save();
								}
							}}
							onSubmit={(event) => {
								event.preventDefault();
								void save();
							}}
						>
							{formError ? (
								<p className="agent-types-form-error settings-inline-error" role="alert">
									{formError}
								</p>
							) : null}
							<div className="agent-types-row">
								<label className="agent-types-field">
									<span>{t("Display name")}</span>
									<input
										disabled={!serverReady || saving}
										maxLength={128}
										onChange={(event) => {
											const displayName = event.target.value;
											setDraft({
												...draft,
												displayName,
												...(!idLocked && !slugTouched ? { id: deriveSlugId(displayName) } : {}),
											});
										}}
										placeholder={t("e.g. Code Reviewer")}
										ref={displayNameRef}
										type="text"
										value={draft.displayName}
									/>
								</label>
								<label className="agent-types-field">
									<span>{t("Type id")}</span>
									<input
										disabled={!serverReady || saving || idLocked}
										onChange={(event) => {
											setSlugTouched(true);
											setDraft({ ...draft, id: event.target.value });
										}}
										placeholder="code-reviewer"
										type="text"
										value={draft.id}
									/>
								</label>
							</div>
							<label className="agent-types-field">
								<span>{t("Description")}</span>
								<input
									disabled={!serverReady || saving}
									maxLength={512}
									onChange={(event) => setDraft({ ...draft, description: event.target.value })}
									type="text"
									value={draft.description}
								/>
							</label>
							<div className="agent-types-field">
								<div className="agent-types-tools-header">
									<div className="agent-types-tools-title">
										<span>{t("Allowed tools")}</span>
										<strong className="agent-types-hint">
											{t(
												draft.allowedTools.length === 0
													? "Inherits all parent delegatable tools"
													: "Uses selected tools within parent permissions",
											)}
										</strong>
									</div>
									{toolPalette.length > 0 ? (
										<div className="agent-types-tools-actions">
											{draft.allowedTools.length < toolPalette.length ? (
												<button
													className="model-reasoning-preset-chip"
													disabled={!serverReady || saving}
													onClick={() => setDraft({ ...draft, allowedTools: [...toolPalette] })}
													type="button"
												>
													{t("Select all")}
												</button>
											) : null}
											{draft.allowedTools.length > 0 ? (
												<button
													className="model-reasoning-preset-chip"
													disabled={!serverReady || saving}
													onClick={() => setDraft({ ...draft, allowedTools: [] })}
													type="button"
												>
													{t("Clear selection")}
												</button>
											) : null}
										</div>
									) : null}
								</div>
								<div className="agent-types-tools">
									{toolPalette.map((tool) => {
										const checked = draft.allowedTools.includes(tool);
										return (
											<label className={`agent-types-tool ${checked ? "is-selected" : ""}`} key={tool}>
												<input
													checked={checked}
													disabled={!serverReady || saving}
													onChange={(event) => {
														setDraft({
															...draft,
															allowedTools: event.target.checked
																? [...draft.allowedTools, tool]
																: draft.allowedTools.filter((name) => name !== tool),
														});
													}}
													type="checkbox"
												/>
												<span>{tool}</span>
											</label>
										);
									})}
								</div>
							</div>
							<div className="agent-types-row agent-types-policy-row">
								<div className="agent-types-field">
									<label htmlFor={`${fieldId}-write-policy`}>
										<span>{t("Write policy")}</span>
									</label>
									<MenuSelect
										ariaLabel={t("Write policy")}
										disabled={!serverReady || saving}
										id={`${fieldId}-write-policy`}
										onChange={(value) =>
											setDraft({ ...draft, writePolicy: value as AgentTypeDraft["writePolicy"] })
										}
										options={[
											{ label: t("Inherit"), value: "inherit" },
											{ label: t("Deny writes"), value: "deny" },
										]}
										value={draft.writePolicy}
									/>
								</div>
								<div className="agent-types-delegate-row">
									<span>{t("May delegate")}</span>
									<SettingsSwitch
										checked={draft.mayDelegate}
										disabled={!serverReady || saving}
										id="agent-type-may-delegate"
										label={t("May delegate")}
										onChange={(mayDelegate) => setDraft({ ...draft, mayDelegate })}
									/>
								</div>
							</div>
							<label className="agent-types-field">
								<div className="agent-types-prompt-heading">
									<span>{t("System prompt")}</span>
									{promptBytes > 0 ? (
										<span className="agent-types-hint">
											{t("{{used}} / {{max}} UTF-8 bytes", {
												used: promptBytes.toLocaleString(locale),
												max: MAX_SYSTEM_PROMPT_BYTES.toLocaleString(locale),
											})}
										</span>
									) : null}
								</div>
								<textarea
									disabled={!serverReady || saving}
									onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
									rows={6}
									value={draft.systemPrompt}
								/>
							</label>
							<div className="agent-types-actions">
								<button
									className="settings-secondary-button"
									disabled={saving}
									onClick={requestCloseEditor}
									type="button"
								>
									{t("Cancel")}
								</button>
								<button className="settings-primary-button" disabled={!serverReady || saving} type="submit">
									{saving ? t("Saving…") : t("Save")}
								</button>
							</div>
						</form>
					</SettingsCard>
				</div>
			) : (
				<div
					className="settings-page agent-types-page"
					data-agent-types-view="overview"
					data-settings-layout="wide"
				>
					<div className="agent-types-toolbar">
						<SettingsSearchField
							ariaLabel={t("Search agent types")}
							clearLabel={t("Clear search")}
							onChange={setFilter}
							placeholder={t("Search agent types")}
							value={filter}
						/>
						<button
							className="settings-primary-button"
							disabled={!serverReady}
							onClick={startCreate}
							type="button"
						>
							<Plus aria-hidden="true" size={iconSize.md} />
							{t("New agent type")}
						</button>
					</div>
					{formError ? (
						<p className="agent-types-form-error settings-inline-error" role="alert">
							{formError}
						</p>
					) : null}
					{pendingDelete ? (
						<div className="model-removal-confirm" role="alert">
							<p>
								{t("Delete agent type {{id}}? Existing agents keep their type name.", { id: pendingDelete.id })}
							</p>
							<button
								className="settings-secondary-button"
								disabled={deleting}
								onClick={() => setPendingDelete(null)}
								type="button"
							>
								{t("Cancel")}
							</button>
							<button
								className="settings-danger-button"
								disabled={deleting || !serverReady}
								onClick={() => void confirmRemove(pendingDelete)}
								type="button"
							>
								{deleting ? t("Deleting…") : t("Confirm delete")}
							</button>
						</div>
					) : null}
					<section
						aria-label={t("Built-in agent types")}
						className="settings-section"
						data-section-id="builtin-agents"
					>
						<h2 className="agent-types-heading">{t("Built-in agent types")}</h2>
						<div className="agent-types-builtin-grid">
							{builtIn.map((view) => (
								<article
									className="agent-types-card agent-types-builtin-card"
									data-builtin="true"
									key={view.id}
								>
									<div className="agent-types-builtin-header">
										<span aria-hidden="true" className="agent-types-card-icon">
											<Robot size={iconSize.lg} />
										</span>
										<strong>{view.displayName}</strong>
										<span className="agent-types-tools-badge">
											{view.allowedTools.length > 0
												? t("{{count}} tools", { count: view.allowedTools.length })
												: t("All tools")}
										</span>
										<button
											aria-label={t("Duplicate {{name}}", { name: view.displayName })}
											className="agent-types-icon-button"
											disabled={!serverReady}
											onClick={() => startDuplicate(view)}
											title={t("Duplicate")}
											type="button"
										>
											<Copy aria-hidden="true" size={iconSize.md} />
										</button>
									</div>
									<p className="agent-types-builtin-desc">{t(view.description)}</p>
								</article>
							))}
						</div>
					</section>
					<section
						aria-label={t("Custom agent types")}
						className="settings-section"
						data-section-id="custom-agents"
					>
						<h2 className="agent-types-heading">
							{t("Custom agent types")}
							<span className="agent-types-count">{custom.length}</span>
						</h2>
						{custom.length === 0 ? (
							<div className="agent-types-empty">
								<p>
									{t(
										filter.trim()
											? "No matching custom agent types."
											: "No custom agent types yet. Duplicate a built-in or create a new one.",
									)}
								</p>
							</div>
						) : (
							<div className="settings-card agent-types-list">
								{custom.map((view) => (
									<article
										className="agent-types-card agent-types-custom-row"
										data-builtin="false"
										key={view.id}
									>
										<span aria-hidden="true" className="agent-types-card-icon">
											<CheckCircle size={iconSize.lg} />
										</span>
										<div className="agent-types-card-main">
											<strong>{view.displayName}</strong>
											<p>{view.description || view.id}</p>
										</div>
										<span className="agent-types-tools-badge">
											{view.allowedTools.length > 0
												? t("{{count}} tools", { count: view.allowedTools.length })
												: t("All tools")}
										</span>
										<div className="agent-types-row-actions">
											<button
												aria-label={t("Edit {{name}}", { name: view.displayName })}
												className="agent-types-icon-button"
												disabled={!serverReady}
												onClick={() => startEdit(view)}
												title={t("Edit")}
												type="button"
											>
												<PencilSimple aria-hidden="true" size={iconSize.md} />
											</button>
											<button
												aria-label={t("Delete {{name}}", { name: view.displayName })}
												className="agent-types-icon-button danger"
												disabled={!serverReady}
												onClick={() => {
													setFormError(null);
													setPendingDelete(view);
												}}
												title={t("Delete")}
												type="button"
											>
												<Trash aria-hidden="true" size={iconSize.md} />
											</button>
										</div>
									</article>
								))}
							</div>
						)}
					</section>
				</div>
			)}

			<SettingsDiscardDialog
				copy={t("Your changes have not been saved. Keep editing to save them, or discard them to leave.")}
				discardLabel={t("Discard changes")}
				keepLabel={t("Keep editing")}
				onDiscard={discardAndClose}
				onKeep={() => setConfirmDiscard(false)}
				open={confirmDiscard}
				title={t("Unsaved changes")}
			/>
		</div>
	);
}

function matchesFilter(view: CustomAgentTypeView, filter: string): boolean {
	const needle = filter.trim().toLowerCase();
	if (!needle) return true;
	return (
		view.id.toLowerCase().includes(needle) ||
		view.displayName.toLowerCase().includes(needle) ||
		view.description.toLowerCase().includes(needle)
	);
}
