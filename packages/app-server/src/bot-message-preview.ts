function boundedPreview(value: string): string | undefined {
	const plain = value
		.replace(/!\[([^\]]*)\]\([^)]*\)/gu, "$1")
		.replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
		.replace(/`{1,3}([^`]*)`{1,3}/gu, "$1")
		.replace(/[*_~#>]/gu, "")
		.replace(/\s+/gu, " ")
		.trim();
	if (!plain) return undefined;
	return plain.slice(0, 1024);
}

export function botMessagePreviewEntry(value: unknown): string | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const entry = value as Record<string, unknown>;
	if (entry.type !== "message" || typeof entry.message !== "object" || entry.message === null) return undefined;
	const message = entry.message as Record<string, unknown>;
	if (message.role !== "assistant" || !Array.isArray(message.content)) return undefined;
	const text = message.content.flatMap((block) => {
		if (typeof block !== "object" || block === null) return [];
		const part = block as Record<string, unknown>;
		return part.type === "text" && typeof part.text === "string" ? [part.text] : [];
	});
	return boundedPreview(text.join("\n"));
}

export function latestBotMessagePreview(entries: readonly unknown[]): string | undefined {
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		const preview = botMessagePreviewEntry(entries[index]);
		if (preview) return preview;
	}
	return undefined;
}
