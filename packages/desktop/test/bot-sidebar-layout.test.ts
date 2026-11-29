// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import {
	BOT_SIDEBAR_LAYOUT_STORAGE_KEY,
	botSidebarItemKey,
	createBotSidebarSection,
	DEFAULT_BOT_SIDEBAR_LAYOUT,
	deleteBotSidebarSection,
	loadBotSidebarLayout,
	moveBotSidebarItemToSection,
	pinBotSidebarItem,
	renameBotSidebarSection,
	reorderBotSidebarSections,
	reorderPinnedBotSidebarItems,
	saveBotSidebarLayout,
	sectionIdForBotSidebarItem,
	toggleBotSidebarSectionCollapsed,
	unpinBotSidebarItem,
} from "../src/renderer/store/bot-sidebar-layout.ts";

describe("bot sidebar layout store", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it("returns the default layout for missing or malformed storage", () => {
		expect(loadBotSidebarLayout(localStorage)).toEqual(DEFAULT_BOT_SIDEBAR_LAYOUT);
		localStorage.setItem(BOT_SIDEBAR_LAYOUT_STORAGE_KEY, "{broken");
		expect(loadBotSidebarLayout(localStorage)).toEqual(DEFAULT_BOT_SIDEBAR_LAYOUT);
		localStorage.setItem(BOT_SIDEBAR_LAYOUT_STORAGE_KEY, JSON.stringify({ version: 99, pinnedIds: ["bot:a"] }));
		expect(loadBotSidebarLayout(localStorage)).toEqual(DEFAULT_BOT_SIDEBAR_LAYOUT);
	});

	it("sanitizes invalid entries, duplicates, and cross-section duplicates on load", () => {
		localStorage.setItem(
			BOT_SIDEBAR_LAYOUT_STORAGE_KEY,
			JSON.stringify({
				version: 1,
				pinnedIds: ["bot:a", "bot:a", "invalid", "group:g1", "bot:"],
				sections: [
					{ id: "s1", name: "  Product  ", itemIds: ["bot:b", "bot:b", "bad"], collapsed: true },
					{ id: "s1", name: "Duplicate id", itemIds: ["bot:c"], collapsed: false },
					{ id: "s2", name: "Eng", itemIds: ["bot:b", "group:g2"], collapsed: "nope" },
					{ id: "s3", name: "   ", itemIds: [] },
				],
			}),
		);
		expect(loadBotSidebarLayout(localStorage)).toEqual({
			version: 1,
			pinnedIds: ["bot:a", "group:g1"],
			sections: [
				{ id: "s1", name: "Product", itemIds: ["bot:b"], collapsed: true },
				{ id: "s2", name: "Eng", itemIds: ["group:g2"], collapsed: false },
			],
		});
	});

	it("pins, reorders, and unpins items while preserving remembered section membership", () => {
		const botA = botSidebarItemKey("bot", "a");
		const botB = botSidebarItemKey("bot", "b");
		const group1 = botSidebarItemKey("group", "g1");
		const created = createBotSidebarSection(DEFAULT_BOT_SIDEBAR_LAYOUT, "Research", "sec-1");
		let layout = moveBotSidebarItemToSection(created.layout, botA, created.sectionId);
		layout = pinBotSidebarItem(layout, botA);
		layout = pinBotSidebarItem(layout, botB);
		layout = pinBotSidebarItem(layout, group1);
		expect(layout.pinnedIds).toEqual([botA, botB, group1]);
		expect(sectionIdForBotSidebarItem(layout, botA)).toBe("sec-1");

		layout = reorderPinnedBotSidebarItems(layout, group1, botA);
		expect(layout.pinnedIds).toEqual([group1, botA, botB]);

		layout = reorderPinnedBotSidebarItems(layout, group1, botB);
		expect(layout.pinnedIds).toEqual([botA, botB, group1]);

		layout = unpinBotSidebarItem(layout, botA);
		expect(layout.pinnedIds).toEqual([botB, group1]);
		expect(sectionIdForBotSidebarItem(layout, botA)).toBe("sec-1");
	});

	it("manages custom sections, moving items across sections, collapsing, reordering, and persistence", () => {
		const botA = botSidebarItemKey("bot", "a");
		const botB = botSidebarItemKey("bot", "b");
		const first = createBotSidebarSection(DEFAULT_BOT_SIDEBAR_LAYOUT, "Design", "sec-a");
		const second = createBotSidebarSection(first.layout, "Engineering", "sec-b");
		let layout = pinBotSidebarItem(second.layout, botA);
		layout = moveBotSidebarItemToSection(layout, botA, first.sectionId);
		expect(layout.pinnedIds).toEqual([]);
		expect(sectionIdForBotSidebarItem(layout, botA)).toBe("sec-a");

		layout = moveBotSidebarItemToSection(layout, botA, second.sectionId);
		expect(layout.sections[0]?.itemIds).toEqual([]);
		expect(layout.sections[1]?.itemIds).toEqual([botA]);

		layout = moveBotSidebarItemToSection(layout, botB, first.sectionId);
		layout = renameBotSidebarSection(layout, first.sectionId, "Design Ops");
		layout = toggleBotSidebarSectionCollapsed(layout, first.sectionId);
		layout = reorderBotSidebarSections(layout, second.sectionId, first.sectionId);
		expect(layout.sections.map((section) => [section.id, section.name, section.collapsed])).toEqual([
			["sec-b", "Engineering", false],
			["sec-a", "Design Ops", true],
		]);

		saveBotSidebarLayout(localStorage, layout);
		expect(loadBotSidebarLayout(localStorage)).toEqual(layout);

		layout = moveBotSidebarItemToSection(layout, botA, null);
		expect(sectionIdForBotSidebarItem(layout, botA)).toBeNull();

		layout = deleteBotSidebarSection(layout, first.sectionId);
		expect(layout.sections.map((section) => section.id)).toEqual(["sec-b"]);
	});
});
