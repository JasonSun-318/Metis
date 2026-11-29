export const BOT_SIDEBAR_LAYOUT_STORAGE_KEY = "metis.bot-sidebar-layout.v1";

const MAX_SECTION_NAME_CODE_POINTS = 40;

export type BotSidebarItemKey = `bot:${string}` | `group:${string}`;

export interface BotSidebarSection {
	readonly id: string;
	readonly name: string;
	readonly itemIds: readonly BotSidebarItemKey[];
	readonly collapsed: boolean;
}

export interface BotSidebarLayout {
	readonly version: 1;
	readonly pinnedIds: readonly BotSidebarItemKey[];
	readonly sections: readonly BotSidebarSection[];
}

export const DEFAULT_BOT_SIDEBAR_LAYOUT: BotSidebarLayout = {
	version: 1,
	pinnedIds: [],
	sections: [],
};

export function botSidebarItemKey(kind: "bot" | "group", id: string): BotSidebarItemKey {
	return `${kind}:${id}`;
}

export function isBotSidebarItemKey(value: unknown): value is BotSidebarItemKey {
	return (
		typeof value === "string" &&
		((value.startsWith("bot:") && value.length > 4) || (value.startsWith("group:") && value.length > 6))
	);
}

function normalizeSectionName(name: string): string {
	return [...name.trim()].slice(0, MAX_SECTION_NAME_CODE_POINTS).join("");
}

function parseSection(value: unknown, seenItems: Set<BotSidebarItemKey>): BotSidebarSection | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const record = value as Record<string, unknown>;
	if (typeof record.id !== "string" || !record.id.trim()) return undefined;
	if (typeof record.name !== "string") return undefined;
	const name = normalizeSectionName(record.name);
	if (!name) return undefined;
	if (!Array.isArray(record.itemIds)) return undefined;
	const itemIds: BotSidebarItemKey[] = [];
	for (const candidate of record.itemIds) {
		if (!isBotSidebarItemKey(candidate) || seenItems.has(candidate)) continue;
		seenItems.add(candidate);
		itemIds.push(candidate);
	}
	return {
		id: record.id,
		name,
		itemIds,
		collapsed: typeof record.collapsed === "boolean" ? record.collapsed : false,
	};
}

export function loadBotSidebarLayout(storage: Pick<Storage, "getItem">): BotSidebarLayout {
	try {
		const raw = storage.getItem(BOT_SIDEBAR_LAYOUT_STORAGE_KEY);
		if (!raw) return DEFAULT_BOT_SIDEBAR_LAYOUT;
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_BOT_SIDEBAR_LAYOUT;
		const record = parsed as Record<string, unknown>;
		if (record.version !== 1) return DEFAULT_BOT_SIDEBAR_LAYOUT;

		const pinnedIds: BotSidebarItemKey[] = [];
		const seenPinned = new Set<BotSidebarItemKey>();
		if (Array.isArray(record.pinnedIds)) {
			for (const candidate of record.pinnedIds) {
				if (!isBotSidebarItemKey(candidate) || seenPinned.has(candidate)) continue;
				seenPinned.add(candidate);
				pinnedIds.push(candidate);
			}
		}

		const sections: BotSidebarSection[] = [];
		const seenSectionIds = new Set<string>();
		const seenSectionItems = new Set<BotSidebarItemKey>();
		if (Array.isArray(record.sections)) {
			for (const candidate of record.sections) {
				const section = parseSection(candidate, seenSectionItems);
				if (!section || seenSectionIds.has(section.id)) continue;
				seenSectionIds.add(section.id);
				sections.push(section);
			}
		}

		return { version: 1, pinnedIds, sections };
	} catch {
		return DEFAULT_BOT_SIDEBAR_LAYOUT;
	}
}

export function saveBotSidebarLayout(storage: Pick<Storage, "setItem">, layout: BotSidebarLayout): void {
	try {
		storage.setItem(BOT_SIDEBAR_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
	} catch {
		// Layout stays active in memory when persistence is unavailable.
	}
}

export function pinBotSidebarItem(
	layout: BotSidebarLayout,
	itemId: BotSidebarItemKey,
	targetIndex?: number,
): BotSidebarLayout {
	const without = layout.pinnedIds.filter((id) => id !== itemId);
	const clampedIndex = targetIndex === undefined ? without.length : Math.max(0, Math.min(without.length, targetIndex));
	const nextPinned = [...without.slice(0, clampedIndex), itemId, ...without.slice(clampedIndex)];
	return { ...layout, pinnedIds: nextPinned };
}

export function unpinBotSidebarItem(layout: BotSidebarLayout, itemId: BotSidebarItemKey): BotSidebarLayout {
	if (!layout.pinnedIds.includes(itemId)) return layout;
	return { ...layout, pinnedIds: layout.pinnedIds.filter((id) => id !== itemId) };
}

export function reorderPinnedBotSidebarItems(
	layout: BotSidebarLayout,
	sourceId: BotSidebarItemKey,
	targetId: BotSidebarItemKey,
): BotSidebarLayout {
	if (sourceId === targetId) return layout;
	const targetIndex = layout.pinnedIds.indexOf(targetId);
	if (targetIndex < 0) return pinBotSidebarItem(layout, sourceId);
	const without = layout.pinnedIds.filter((id) => id !== sourceId);
	const insertAt = without.indexOf(targetId);
	const sourceWasBefore = layout.pinnedIds.includes(sourceId) && layout.pinnedIds.indexOf(sourceId) < targetIndex;
	const finalIndex = insertAt < 0 ? without.length : sourceWasBefore ? insertAt + 1 : insertAt;
	return {
		...layout,
		pinnedIds: [...without.slice(0, finalIndex), sourceId, ...without.slice(finalIndex)],
	};
}

export function createBotSidebarSection(
	layout: BotSidebarLayout,
	name: string,
	id = `sec-${crypto.randomUUID().slice(0, 8)}`,
): { readonly layout: BotSidebarLayout; readonly sectionId: string } {
	const normalized = normalizeSectionName(name) || "New section";
	const section: BotSidebarSection = {
		id,
		name: normalized,
		itemIds: [],
		collapsed: false,
	};
	return {
		layout: { ...layout, sections: [...layout.sections, section] },
		sectionId: id,
	};
}

export function renameBotSidebarSection(layout: BotSidebarLayout, sectionId: string, name: string): BotSidebarLayout {
	const normalized = normalizeSectionName(name);
	if (!normalized) return layout;
	return {
		...layout,
		sections: layout.sections.map((section) =>
			section.id === sectionId ? { ...section, name: normalized } : section,
		),
	};
}

export function deleteBotSidebarSection(layout: BotSidebarLayout, sectionId: string): BotSidebarLayout {
	if (!layout.sections.some((section) => section.id === sectionId)) return layout;
	return {
		...layout,
		sections: layout.sections.filter((section) => section.id !== sectionId),
	};
}

export function toggleBotSidebarSectionCollapsed(layout: BotSidebarLayout, sectionId: string): BotSidebarLayout {
	return {
		...layout,
		sections: layout.sections.map((section) =>
			section.id === sectionId ? { ...section, collapsed: !section.collapsed } : section,
		),
	};
}

export function moveBotSidebarItemToSection(
	layout: BotSidebarLayout,
	itemId: BotSidebarItemKey,
	sectionId: string | null,
): BotSidebarLayout {
	if (sectionId !== null && !layout.sections.some((section) => section.id === sectionId)) return layout;
	return {
		...layout,
		pinnedIds: layout.pinnedIds.filter((id) => id !== itemId),
		sections: layout.sections.map((section) => {
			const filtered = section.itemIds.filter((id) => id !== itemId);
			if (section.id === sectionId) {
				return { ...section, itemIds: [...filtered, itemId], collapsed: false };
			}
			return filtered.length === section.itemIds.length ? section : { ...section, itemIds: filtered };
		}),
	};
}

export function reorderBotSidebarSections(
	layout: BotSidebarLayout,
	sourceSectionId: string,
	targetSectionId: string,
): BotSidebarLayout {
	if (sourceSectionId === targetSectionId) return layout;
	const sourceIndex = layout.sections.findIndex((section) => section.id === sourceSectionId);
	const targetIndex = layout.sections.findIndex((section) => section.id === targetSectionId);
	if (sourceIndex < 0 || targetIndex < 0) return layout;
	const source = layout.sections[sourceIndex]!;
	const without = layout.sections.filter((section) => section.id !== sourceSectionId);
	const insertAt = without.findIndex((section) => section.id === targetSectionId);
	const finalIndex = sourceIndex < targetIndex ? insertAt + 1 : insertAt;
	return {
		...layout,
		sections: [...without.slice(0, finalIndex), source, ...without.slice(finalIndex)],
	};
}

export function sectionIdForBotSidebarItem(layout: BotSidebarLayout, itemId: BotSidebarItemKey): string | null {
	return layout.sections.find((section) => section.itemIds.includes(itemId))?.id ?? null;
}
