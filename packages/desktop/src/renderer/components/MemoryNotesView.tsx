import type { MemoryNoteTypeView } from "@metis/app-protocol";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { useMemoryNotes } from "../hooks/use-memory-notes.ts";
import { CaretRight, Database, FilePlus, Info, Trash, XCircle } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { MenuSelect } from "./MenuSelect.tsx";
import { deriveSlugId, SettingsCard, SettingsSearchField, SettingsSubViewHeader } from "./SettingsPrimitives.tsx";

const NOTE_TYPES: readonly MemoryNoteTypeView[] = ["user", "feedback", "project", "reference", "decision"];
const NOTE_TYPE_LABELS: Record<MemoryNoteTypeView, string> = {
	user: "About you",
	feedback: "Preferences",
	project: "Project context",
	reference: "Reference",
	decision: "Decision",
};

export function MemoryNotesView({
	feedback,
	notesModel,
	onBack,
	onRequestCloseNote,
	projectRoot,
	projectScopeAvailable,
	serverReady,
}: {
	readonly feedback: ReactNode;
	readonly notesModel: ReturnType<typeof useMemoryNotes>;
	readonly onBack: () => void;
	readonly onRequestCloseNote: () => void;
	readonly projectRoot?: string;
	readonly projectScopeAvailable: boolean;
	readonly serverReady: boolean;
}) {
	const { t } = useTranslation();
	const fieldId = useId();
	const nameInputRef = useRef<HTMLInputElement>(null);
	const [slugTouched, setSlugTouched] = useState(false);
	const {
		notesScope,
		setNotesScope,
		notesQuery,
		setNotesQuery,
		notes,
		notesError,
		draft,
		setDraft,
		noteBusy,
		openNote,
		newNote,
		saveNote,
		deleteNote,
	} = notesModel;

	const hasDraft = draft !== null;
	const draftOriginalSlug = draft?.originalSlug ?? null;
	const isNewNote = hasDraft && draftOriginalSlug === null;
	useEffect(() => {
		setSlugTouched(hasDraft && draftOriginalSlug !== null);
		if (hasDraft && draftOriginalSlug === null) {
			nameInputRef.current?.focus();
		}
	}, [hasDraft, draftOriginalSlug]);

	if (draft) {
		return (
			<div
				className="settings-page memory-page model-subview"
				data-memory-view="note-editor"
				data-settings-layout="wide"
			>
				<SettingsSubViewHeader
					backAriaLabel={t("Back to saved memories")}
					backLabel={t("Saved memories")}
					busy={noteBusy !== null}
					onBack={onRequestCloseNote}
					title={t(isNewNote ? "New memory note" : "Edit memory note")}
					trailing={
						<span className="settings-status-pill">{t(draft.scope === "global" ? "Global" : "Project")}</span>
					}
				/>

				<SettingsCard className="memory-note-editor-card">
					<form
						className="memory-note-editor"
						onKeyDown={(event) => {
							if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
								event.preventDefault();
								if (serverReady && noteBusy === null) void saveNote();
							}
						}}
						onSubmit={(event) => {
							event.preventDefault();
							void saveNote();
						}}
					>
						<div className="memory-note-editor-grid">
							<label>
								<span>{t("Name")}</span>
								<input
									aria-label={t("Note name")}
									disabled={!serverReady || noteBusy !== null}
									onChange={(event) => {
										const name = event.target.value;
										setDraft({
											...draft,
											name,
											...(isNewNote && !slugTouched ? { slug: deriveSlugId(name) } : {}),
										});
									}}
									placeholder={t("e.g. Deploy freeze")}
									ref={nameInputRef}
									type="text"
									value={draft.name}
								/>
							</label>
							<label htmlFor={`${fieldId}-note-type`}>
								<span>{t("Type")}</span>
								<MenuSelect<MemoryNoteTypeView>
									ariaLabel={t("Note type")}
									disabled={!serverReady || noteBusy !== null}
									id={`${fieldId}-note-type`}
									onChange={(type) => setDraft({ ...draft, type })}
									options={NOTE_TYPES.map((type) => ({ value: type, label: t(NOTE_TYPE_LABELS[type]) }))}
									value={draft.type}
								/>
							</label>
							<label>
								<span>{t("Note ID")}</span>
								<input
									aria-label={t("Note ID")}
									disabled={!serverReady || noteBusy !== null}
									onChange={(event) => {
										setSlugTouched(true);
										setDraft({ ...draft, slug: event.target.value });
									}}
									placeholder="deploy-freeze"
									type="text"
									value={draft.slug}
								/>
							</label>
							<label>
								<span>{t("Description")}</span>
								<input
									aria-label={t("Note description")}
									disabled={!serverReady || noteBusy !== null}
									onChange={(event) => setDraft({ ...draft, description: event.target.value })}
									type="text"
									value={draft.description}
								/>
							</label>
						</div>

						<label className="memory-note-body-field">
							<span>{t("Content")}</span>
							<textarea
								aria-label={t("Note content")}
								className="memory-note-body"
								disabled={!serverReady || noteBusy !== null}
								onChange={(event) => setDraft({ ...draft, body: event.target.value })}
								rows={10}
								value={draft.body}
							/>
						</label>

						{feedback}

						<div className="memory-note-editor-actions">
							{!isNewNote ? (
								<button
									aria-label={t("Delete memory note")}
									className="settings-danger-button memory-note-delete"
									disabled={!serverReady || noteBusy !== null}
									onClick={() => void deleteNote()}
									type="button"
								>
									<Trash aria-hidden="true" size={iconSize.md} />
									{noteBusy === "delete" ? t("Deleting…") : t("Delete")}
								</button>
							) : null}
							<button
								className="settings-secondary-button"
								disabled={noteBusy !== null}
								onClick={onRequestCloseNote}
								type="button"
							>
								{t("Cancel")}
							</button>
							<button
								className="settings-primary-button"
								disabled={!serverReady || noteBusy !== null}
								type="submit"
							>
								{noteBusy === "save" ? t("Saving…") : t("Save note")}
							</button>
						</div>
					</form>
				</SettingsCard>
			</div>
		);
	}

	return (
		<div className="settings-page memory-page model-subview" data-memory-view="notes" data-settings-layout="wide">
			<SettingsSubViewHeader
				backAriaLabel={t("Back to memory")}
				backLabel={t("Memory")}
				busy={noteBusy !== null}
				onBack={onBack}
				title={t("Saved memories")}
				trailing={
					projectScopeAvailable && notesScope === "project" && projectRoot ? (
						<span className="settings-status-pill" title={projectRoot}>
							{projectRoot}
						</span>
					) : null
				}
			/>

			<div className="memory-notes-toolbar">
				{projectScopeAvailable ? (
					<fieldset aria-label={t("Memory scope")} className="settings-segmented memory-scope-segmented">
						<button aria-pressed={notesScope === "global"} onClick={() => setNotesScope("global")} type="button">
							{t("Global")}
						</button>
						<button
							aria-pressed={notesScope === "project"}
							onClick={() => setNotesScope("project")}
							type="button"
						>
							{t("Project")}
						</button>
					</fieldset>
				) : null}
				<SettingsSearchField
					ariaLabel={t("Search memory notes")}
					clearLabel={t("Clear search")}
					onChange={setNotesQuery}
					placeholder={t("Search notes…")}
					value={notesQuery}
				/>
				<button
					aria-label={t("New memory note")}
					className="settings-primary-button"
					disabled={!serverReady || noteBusy !== null}
					onClick={newNote}
					type="button"
				>
					<FilePlus aria-hidden="true" size={iconSize.md} />
					{t("New note")}
				</button>
			</div>

			{notesError ? (
				<div className="memory-info-banner" role="alert">
					<XCircle aria-hidden="true" size={iconSize.lg} />
					<span>{notesError}</span>
				</div>
			) : notes === null ? (
				<output className="status-block memory-info-banner">
					<Info aria-hidden="true" size={iconSize.lg} />
					<span>{t("Loading…")}</span>
				</output>
			) : notes.length === 0 ? (
				<SettingsCard className="memory-empty-state">
					<Database aria-hidden="true" size={iconSize.xl} />
					<strong>{notesQuery.trim() ? t("No matching memories") : t("No memories yet")}</strong>
				</SettingsCard>
			) : (
				<SettingsCard>
					<ul className="memory-history-list">
						{notes.map((note) => (
							<li className="memory-note-row" key={`${note.scope}/${note.slug}`}>
								<button
									className="memory-note-open"
									disabled={noteBusy !== null}
									onClick={() => void openNote(note)}
									type="button"
								>
									<span className="memory-note-open-copy">
										<strong className="memory-note-target">{note.name}</strong>
										<span className="memory-history-meta">
											{note.slug} · {t(NOTE_TYPE_LABELS[note.type])}
											{note.description ? ` · ${note.description}` : ""}
										</span>
									</span>
									<CaretRight aria-hidden="true" className="settings-nav-row-caret" size={iconSize.md} />
								</button>
							</li>
						))}
					</ul>
				</SettingsCard>
			)}
			{feedback}
		</div>
	);
}
