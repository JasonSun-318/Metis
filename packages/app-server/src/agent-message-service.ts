import type { ClientParams } from "@metis/app-protocol";
import {
	assertSessionConversationQuotes,
	type DurablePromptInput,
	type FileEntry,
	formatSessionConversationQuotes,
	parseDeliverFileDetails,
	resolveSessionDeliveredArtifact,
} from "@metis/coding-agent/host";
import { opaqueId } from "./item-projection.ts";
import { prepareSessionMessage } from "./session-message-input.ts";
import { AppServerError } from "./session-runtime-host.ts";

/** Resolve references in the selected child's history; never in an unrelated active chat. */
export async function prepareAgentMessage(
	input: ClientParams<"agent/send">,
	context: { agentDir: string; cwd: string; journal: readonly FileEntry[] },
): Promise<{ input: DurablePromptInput; rollback(): void }> {
	const quotes = input.input.conversationQuotes ?? [];
	assertSessionConversationQuotes(quotes);
	const messages = context.journal.filter((entry) => entry.type === "message");
	for (const quote of quotes) {
		if (
			!messages.some(
				(entry) => opaqueId(entry.id, "item") === quote.sourceItemId && entry.message.role === quote.sourceRole,
			)
		) {
			throw new AppServerError("NOT_FOUND", { sessionId: input.sessionId, requestId: input.requestId });
		}
	}
	const text = formatSessionConversationQuotes(input.input.text, quotes);
	return prepareSessionMessage(
		{ ...input.input, text },
		{
			agentDir: context.agentDir,
			sessionId: input.agentId,
			requestId: input.requestId,
			cwd: context.cwd,
			resolveDelivered: (fileId) => {
				for (let i = messages.length - 1; i >= 0; i -= 1) {
					const message = messages[i]!.message;
					if (message.role !== "toolResult" || message.toolName !== "deliver_file" || message.isError) continue;
					const details = parseDeliverFileDetails(message.details);
					if (details?.fileId !== fileId) continue;
					const path = resolveSessionDeliveredArtifact(context.agentDir, input.agentId, details)?.path;
					return path ? { name: details.name, path } : undefined;
				}
				return undefined;
			},
		},
	);
}
