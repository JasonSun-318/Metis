import { useCallback, useRef, useState } from "react";
import type { DesktopAttachmentSelection } from "../../shared/desktop-api.ts";

const MAX_COMPOSER_ATTACHMENTS = 16;

interface ComposerAttachment extends DesktopAttachmentSelection {
	readonly queuedTurnIndex?: number;
}

export function useComposerAttachments({
	onResolveDroppedFiles,
	onPickFiles,
	onHasInput: setHasInput,
}: {
	readonly onResolveDroppedFiles?: (files: readonly File[]) => readonly DesktopAttachmentSelection[];
	readonly onPickFiles?: () => Promise<readonly DesktopAttachmentSelection[]>;
	readonly onHasInput: (hasInput: boolean) => void;
}) {
	const [attachments, setAttachments] = useState<readonly ComposerAttachment[]>([]);
	const [attachmentOverflow, setAttachmentOverflow] = useState(false);
	const attachmentsRef = useRef<readonly ComposerAttachment[]>([]);
	const mergeAttachments = useCallback(
		(incoming: readonly ComposerAttachment[]) => {
			if (incoming.length === 0) return;
			const current = attachmentsRef.current;
			const byPath = new Map(current.map((attachment) => [attachment.path, attachment]));
			let added = 0;
			let omitted = 0;
			for (const attachment of incoming) {
				if (byPath.has(attachment.path)) {
					byPath.set(attachment.path, attachment);
					continue;
				}
				if (byPath.size >= MAX_COMPOSER_ATTACHMENTS) {
					omitted += 1;
					continue;
				}
				byPath.set(attachment.path, attachment);
				added += 1;
			}
			const next = [...byPath.values()];
			attachmentsRef.current = next;
			setAttachments(next);
			if (omitted > 0) setAttachmentOverflow(true);
			else if (added > 0) setAttachmentOverflow(false);
			if (next.length > 0) setHasInput(true);
		},
		[setHasInput],
	);

	const processFiles = useCallback(
		async (files: readonly File[]) => {
			if (files.length === 0) return;
			const incoming: DesktopAttachmentSelection[] = [];
			for (const file of files) {
				const resolved = onResolveDroppedFiles ? onResolveDroppedFiles([file])[0] : undefined;
				const filePath = resolved?.path || (file as unknown as { path?: string }).path || "";
				if (file.type.startsWith("image/")) {
					const previewDataUrl = await new Promise<string>((resolve) => {
						const reader = new FileReader();
						reader.onload = () => resolve(reader.result as string);
						reader.onerror = () => resolve("");
						reader.readAsDataURL(file);
					});
					incoming.push({
						path: filePath || `clipboard-${Date.now()}-${file.name}`,
						name: file.name || "pasted-image.png",
						previewDataUrl: previewDataUrl || undefined,
					});
				} else if (filePath) {
					incoming.push({
						path: filePath,
						name: file.name,
					});
				}
			}

			if (incoming.length > 0) mergeAttachments(incoming);
		},
		[mergeAttachments, onResolveDroppedFiles],
	);

	const addFiles = async () => {
		if (!onPickFiles) return;
		const selected = await onPickFiles();
		mergeAttachments(selected);
	};

	const applyPrefillAttachments = useCallback(
		(incoming: readonly { readonly name: string; readonly queuedTurnIndex: number }[], replace?: boolean) => {
			const localAttachments = replace
				? []
				: attachmentsRef.current.filter((attachment) => attachment.queuedTurnIndex === undefined);
			attachmentsRef.current = localAttachments;
			setAttachments(localAttachments);
			setAttachmentOverflow(false);
			mergeAttachments(
				incoming.map((attachment) => ({
					path: `queued-turn:${attachment.queuedTurnIndex}`,
					name: attachment.name,
					queuedTurnIndex: attachment.queuedTurnIndex,
				})),
			);
		},
		[mergeAttachments],
	);
	const removeAttachment = (path: string) => {
		const next = attachmentsRef.current.filter((attachment) => attachment.path !== path);
		attachmentsRef.current = next;
		setAttachments(next);
		setAttachmentOverflow(false);
		return next;
	};
	const clearAttachments = () => {
		attachmentsRef.current = [];
		setAttachments([]);
		setAttachmentOverflow(false);
	};
	return {
		attachments,
		attachmentsRef,
		attachmentOverflow,
		setAttachmentOverflow,
		applyPrefillAttachments,
		processFiles,
		addFiles,
		removeAttachment,
		clearAttachments,
	};
}
