import type { ClientParams } from "@metis/app-protocol";
import {
	type DurablePromptInput,
	formatSessionAttachments,
	formatSessionFileSelections,
	importSessionAttachments,
	removeSessionAttachment,
} from "@metis/coding-agent/host";
import { type FileSelectionContext, resolveFileSelections } from "./file-selection-context.ts";

export async function prepareSessionMessage(
	message: Pick<ClientParams<"turn/start">, "text" | "images" | "fileSelections" | "attachments">,
	target: FileSelectionContext & { agentDir: string; sessionId: string; requestId: string },
) {
	const selections = await resolveFileSelections(message.fileSelections ?? [], target);
	const text = formatSessionFileSelections(message.text, selections);
	const created: string[] = [];
	const attachments = importSessionAttachments({
		agentDir: target.agentDir,
		sessionId: target.sessionId,
		cwd: target.cwd,
		attachments: message.attachments ?? [],
		key: target.requestId,
		onFileCreated: (path) => created.push(path),
	});
	const input: DurablePromptInput = {
		text: formatSessionAttachments(text, attachments),
		...(message.images && {
			images: message.images.map((image) => ({
				type: "image_ref" as const,
				hash: image.hash,
				mimeType: image.mediaType,
				size: image.byteLength,
			})),
		}),
	};
	return {
		input,
		text,
		attachments,
		rollback() {
			for (const path of created) removeSessionAttachment(target.agentDir, target.sessionId, path);
		},
	};
}
