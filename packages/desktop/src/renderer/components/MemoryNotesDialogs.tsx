import type { MemoryNoteTypeView } from "@metis/app-protocol";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { useMemoryNotes } from "../hooks/use-memory-notes.ts";
import { Database, FilePlus, Info, MagnifyingGlass, Trash, XCircle } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { MemoryDialog } from "./MemoryDialog.tsx";

const NOTE_TYPES: readonly MemoryNoteTypeView[] = ["user", "feedback", "project", "reference", "decision"];
const NOTE_TYPE_LABELS: Record<MemoryNoteTypeView, string> = {
	user: "About you",
	feedback: "Preferences",
	project: "Project context",
	reference: "Reference",
	decision: "Decision",
};

export function MemoryNotesDialogs({
	notesModel,
	open,
	onClose,
	projectScopeAvailable,
	projectRoot,
	serverReady,
	feedback: dialogFeedback,
}: {
	readonly notesModel: ReturnType<typeof useMemoryNotes>;
	readonly open: boolean;
	readonly onClose: () => void;
	readonly projectScopeAvailable: boolean;
	readonly projectRoot?: string;
	readonly serverReady: boolean;
	readonly feedback: ReactNode;
}) {
	const { t } = useTranslation();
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
		noteDirty,
		openNote,
		newNote,
		saveNote,
		deleteNote,
		closeNote,
	} = notesModel;
	return (
		<>
			{open && (
				<MemoryDialog
					title={t("Saved memories")}
					description={
						projectScopeAvailable
							? t("Project: {{path}}", { path: projectRoot })
							: t("Global memories apply across conversations.")
					}
					onClose={onClose}
					busy={noteBusy !== null}
				>
					<div className="memory-notes-toolbar">
						<fieldset aria-label={t("Memory scope")} className="control-group memory-scope-tabs">
							<button
								aria-pressed={notesScope === "global"}
								className={notesScope === "global" ? "is-active" : ""}
								onClick={() => setNotesScope("global")}
								type="button"
							>
								{t("Global")}
							</button>
							{projectScopeAvailable ? (
								<button
									aria-pressed={notesScope === "project"}
									className={notesScope === "project" ? "is-active" : ""}
									onClick={() => setNotesScope("project")}
									type="button"
								>
									{t("Project")}
								</button>
							) : null}
						</fieldset>
						<label className="memory-notes-search">
							<MagnifyingGlass aria-hidden="true" size={iconSize.md} />
							<span className="sr-only">{t("Search memory notes")}</span>
							<input
								aria-label={t("Search memory notes")}
								onChange={(event) => setNotesQuery(event.target.value)}
								placeholder={t("Search notes…")}
								type="search"
								value={notesQuery}
							/>
						</label>
						<button
							aria-label={t("New memory note")}
							className="settings-secondary-button"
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
						<div className="memory-empty-state">
							<Database aria-hidden="true" size={iconSize.xl} />
							<strong>{notesQuery.trim() ? t("No matching memories") : t("No memories yet")}</strong>
							<p>
								{notesQuery.trim()
									? t("Try another search, or clear it to see all notes.")
									: t("Tell Metis what to remember, or add a note yourself.")}
							</p>
						</div>
					) : (
						<ul className="memory-history-list">
							{notes.map((note) => (
								<li className="memory-note-row" key={`${note.scope}/${note.slug}`}>
									<button
										className="memory-note-open"
										disabled={noteBusy !== null}
										onClick={() => void openNote(note)}
										type="button"
									>
										<strong className="memory-note-target">{note.name}</strong>
										<span className="memory-history-meta">
											{note.slug} · {t(NOTE_TYPE_LABELS[note.type])}
											{note.description ? ` · ${note.description}` : ""}
										</span>
									</button>
								</li>
							))}
						</ul>
					)}
					{dialogFeedback}
				</MemoryDialog>
			)}
			{draft && (
				<MemoryDialog
					title={t(draft.originalSlug === null ? "New memory note" : "Edit memory note")}
					description={t(draft.scope === "global" ? "Global" : "Project")}
					onClose={closeNote}
					busy={noteBusy !== null}
					dirty={noteDirty}
					className="memory-editor-dialog"
				>
					<div className="memory-note-editor">
						<div className="memory-note-editor-grid">
							<label>
								<span>{t("Note ID")}</span>
								<input
									aria-label={t("Note ID")}
									onChange={(event) => setDraft({ ...draft, slug: event.target.value })}
									placeholder="deploy-freeze"
									type="text"
									value={draft.slug}
								/>
							</label>
							<label>
								<span>{t("Type")}</span>
								<select
									aria-label={t("Note type")}
									onChange={(event) => setDraft({ ...draft, type: event.target.value as MemoryNoteTypeView })}
									value={draft.type}
								>
									{NOTE_TYPES.map((type) => (
										<option key={type} value={type}>
											{t(NOTE_TYPE_LABELS[type])}
										</option>
									))}
								</select>
							</label>
							<label>
								<span>{t("Name")}</span>
								<input
									aria-label={t("Note name")}
									onChange={(event) => setDraft({ ...draft, name: event.target.value })}
									type="text"
									value={draft.name}
								/>
							</label>
							<label>
								<span>{t("Description")}</span>
								<input
									aria-label={t("Note description")}
									onChange={(event) => setDraft({ ...draft, description: event.target.value })}
									type="text"
									value={draft.description}
								/>
							</label>
						</div>
						<textarea
							aria-label={t("Note content")}
							className="memory-note-body"
							onChange={(event) => setDraft({ ...draft, body: event.target.value })}
							rows={10}
							value={draft.body}
						/>
						<div className="memory-note-editor-actions">
							{draft.originalSlug !== null ? (
								<button
									aria-label={t("Delete memory note")}
									className="settings-secondary-button memory-note-delete"
									disabled={!serverReady || noteBusy !== null}
									onClick={() => void deleteNote()}
									type="button"
								>
									<Trash aria-hidden="true" size={iconSize.md} />
									{noteBusy === "delete" ? t("Deleting…") : t("Delete")}
								</button>
							) : null}
							<button
								className="settings-primary-button"
								disabled={!serverReady || noteBusy !== null}
								onClick={() => void saveNote()}
								type="button"
							>
								{noteBusy === "save" ? t("Saving…") : t("Save note")}
							</button>
						</div>
					</div>
					{dialogFeedback}
				</MemoryDialog>
			)}
		</>
	);
}
