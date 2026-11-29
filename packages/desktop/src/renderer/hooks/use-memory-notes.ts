import type { MemoryNoteSummaryView, MemoryNoteTypeView } from "@metis/app-protocol";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";

const NOTES_LIMIT = 100;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

interface NoteDraft {
	readonly scope: "global" | "project";
	/** Persisted slug; null while the note is unsaved/new. */
	readonly originalSlug: string | null;
	slug: string;
	name: string;
	description: string;
	type: MemoryNoteTypeView;
	body: string;
}

function draftFrom(
	scope: "global" | "project",
	note: {
		readonly slug: string;
		readonly name: string;
		readonly description: string;
		readonly type: MemoryNoteTypeView;
		readonly body: string;
	},
): NoteDraft {
	return {
		scope,
		originalSlug: note.slug,
		slug: note.slug,
		name: note.name,
		description: note.description,
		type: note.type,
		body: note.body,
	};
}

function draftDirty(draft: NoteDraft | null, saved: NoteDraft | null): boolean {
	if (!draft) return false;
	if (!saved) {
		return Boolean(draft.slug.trim() || draft.name.trim() || draft.description.trim() || draft.body.trim());
	}
	return (
		draft.slug !== saved.slug ||
		draft.name !== saved.name ||
		draft.description !== saved.description ||
		draft.type !== saved.type ||
		draft.body !== saved.body
	);
}

export function useMemoryNotes({
	api,
	serverReady,
	sessionId,
	onError: setError,
	onNotice: setNotice,
	reloadHistory,
}: {
	readonly api: Pick<MetisDesktopApi, "listMemoryNotes" | "readMemoryNote" | "writeMemoryNote">;
	readonly serverReady: boolean;
	readonly sessionId?: string;
	readonly onError: (error: string | null) => void;
	readonly onNotice: (notice: string | null) => void;
	readonly reloadHistory: () => Promise<void>;
}) {
	const { t } = useTranslation();
	const [notesScope, setNotesScope] = useState<"global" | "project">("global");
	const [notesQuery, setNotesQuery] = useState("");
	const [notes, setNotes] = useState<MemoryNoteSummaryView[] | null>(null);
	const [notesError, setNotesError] = useState<string | null>(null);
	const [draft, setDraft] = useState<NoteDraft | null>(null);
	const [savedDraft, setSavedDraft] = useState<NoteDraft | null>(null);
	const [noteBusy, setNoteBusy] = useState<"load" | "save" | "delete" | null>(null);
	useEffect(() => {
		if (!serverReady) return;
		let current = true;
		const query = notesQuery.trim();
		void api
			.listMemoryNotes({
				...(sessionId === undefined ? {} : { sessionId }),
				scope: notesScope,
				...(query === "" ? {} : { query }),
				limit: NOTES_LIMIT,
			})
			.then(
				(result) => {
					if (current) {
						setNotes([...result.notes]);
						setNotesError(null);
					}
				},
				(cause) => {
					if (current) setNotesError(cause instanceof Error ? cause.message : t("Couldn’t load memory notes."));
				},
			);
		return () => {
			current = false;
		};
	}, [api, serverReady, sessionId, notesScope, notesQuery, t]);

	const reloadNotes = async () => {
		const query = notesQuery.trim();
		const result = await api.listMemoryNotes({
			...(sessionId === undefined ? {} : { sessionId }),
			scope: notesScope,
			...(query === "" ? {} : { query }),
			limit: NOTES_LIMIT,
		});
		setNotes([...result.notes]);
	};
	const openNote = async (summary: MemoryNoteSummaryView) => {
		setNoteBusy("load");
		setError(null);
		try {
			const { note } = await api.readMemoryNote({
				...(sessionId === undefined ? {} : { sessionId }),
				scope: summary.scope,
				slug: summary.slug,
			});
			const next = draftFrom(summary.scope, note);
			setDraft(next);
			setSavedDraft(next);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t read the note."));
		} finally {
			setNoteBusy(null);
		}
	};

	const newNote = () => {
		const next: NoteDraft = {
			scope: notesScope,
			originalSlug: null,
			slug: "",
			name: "",
			description: "",
			type: notesScope === "global" ? "user" : "project",
			body: "",
		};
		setDraft(next);
		setSavedDraft(null);
		setError(null);
	};

	const saveNote = async () => {
		if (!draft) return;
		if (!SLUG_PATTERN.test(draft.slug) || draft.slug.includes("..")) {
			setError(t("Note IDs use lowercase letters, numbers, dots, underscores, and dashes."));
			return;
		}
		setNoteBusy("save");
		setError(null);
		setNotice(null);
		try {
			const frontmatter = {
				name: draft.name.trim() || draft.slug,
				description: draft.description,
				type: draft.type,
			};
			if (draft.originalSlug === null) {
				const result = await api.writeMemoryNote({
					...(sessionId === undefined ? {} : { sessionId }),
					op: "create",
					scope: draft.scope,
					target: { slug: draft.slug },
					frontmatter,
					content: draft.body,
				});
				if (!result.ok) {
					setError(result.error ?? t("Couldn’t save the note."));
					return;
				}
			} else {
				if (draft.slug !== draft.originalSlug) {
					const renamed = await api.writeMemoryNote({
						...(sessionId === undefined ? {} : { sessionId }),
						op: "rename",
						scope: draft.scope,
						target: { slug: draft.originalSlug },
						newSlug: draft.slug,
					});
					if (!renamed.ok) {
						setError(renamed.error ?? t("Couldn’t rename the note."));
						return;
					}
				}
				const result = await api.writeMemoryNote({
					...(sessionId === undefined ? {} : { sessionId }),
					op: "replace",
					scope: draft.scope,
					target: { slug: draft.slug },
					frontmatter,
					content: draft.body,
				});
				if (!result.ok) {
					setError(result.error ?? t("Couldn’t save the note."));
					return;
				}
			}
			const saved = { ...draft, originalSlug: draft.slug };
			setDraft(saved);
			setSavedDraft(saved);
			setNotice(t("Saved"));
			await Promise.all([reloadNotes(), reloadHistory()]);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t save the note."));
		} finally {
			setNoteBusy(null);
		}
	};

	const deleteNote = async () => {
		if (!draft || draft.originalSlug === null) return;
		setNoteBusy("delete");
		setError(null);
		setNotice(null);
		try {
			const result = await api.writeMemoryNote({
				...(sessionId === undefined ? {} : { sessionId }),
				op: "delete",
				scope: draft.scope,
				target: { slug: draft.originalSlug },
			});
			if (!result.ok) {
				setError(result.error ?? t("Couldn’t delete the note."));
				return;
			}
			setDraft(null);
			setSavedDraft(null);
			setNotice(t("Note deleted"));
			await Promise.all([reloadNotes(), reloadHistory()]);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Couldn’t delete the note."));
		} finally {
			setNoteBusy(null);
		}
	};

	const closeNote = () => {
		setDraft(null);
		setSavedDraft(null);
	};
	return {
		notesScope,
		setNotesScope,
		notesQuery,
		setNotesQuery,
		notes,
		notesError,
		draft,
		setDraft,
		noteBusy,
		noteDirty: draftDirty(draft, savedDraft),
		reloadNotes,
		openNote,
		newNote,
		saveNote,
		deleteNote,
		closeNote,
	};
}
