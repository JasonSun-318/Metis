// @vitest-environment jsdom

import type { BotGroupView, BotView, SessionSummary } from "@metis/app-protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotGlobalSearchDialog } from "../src/renderer/components/BotGlobalSearchDialog.tsx";

const date = "2026-11-25T02:00:00.000Z";
const bots: BotView[] = ["Alpha", "Beta"].map((name, index) => ({
	botId: `bot-${index}`,
	name,
	description: `${name} description`,
	systemPrompt: "",
	appearance: { shape: "pebble", color: "#705cff" },
	mainSessionId: `bot-main-${index}`,
	createdAt: date,
	updatedAt: date,
}));
const sessions: SessionSummary[] = [
	{
		sessionId: "bot-main-0",
		cwd: "/work/bot",
		cwdOrigin: "user-selected",
		name: "Alpha",
		createdAt: date,
		updatedAt: date,
		state: "idle",
		archived: false,
		unread: false,
		useMemory: false,
		contributeMemory: false,
		bot: { botId: "bot-0", kind: "main" },
		botMessagePreview: "Alpha reply",
	},
	{
		sessionId: "session-work",
		cwd: "/work/project",
		cwdOrigin: "user-selected",
		name: "Work task",
		createdAt: date,
		updatedAt: date,
		state: "idle",
		archived: false,
		unread: false,
		useMemory: true,
		contributeMemory: true,
	},
];
const groups: BotGroupView[] = [
	{
		groupId: "group-planning",
		name: "Planning group",
		memberIds: bots.map((bot) => bot.botId),
		createdAt: date,
		lastMessageAt: date,
	},
];
let roots: Root[] = [];

async function mountDialog(scope?: "all" | "bot" | "work") {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	roots.push(root);
	const props = {
		onClose: vi.fn(),
		onOpenGroup: vi.fn(),
		onOpenSession: vi.fn(),
	};
	await act(async () =>
		root.render(
			<BotGlobalSearchDialog
				bots={new Map(bots.map((bot) => [bot.botId, bot]))}
				formatTime={() => "now"}
				groups={groups}
				{...props}
				scope={scope}
				sessions={sessions}
				sessionTitle={(session) => session.name ?? "Task"}
			/>,
		),
	);
	return props;
}

async function search(value: string) {
	const input = document.body.querySelector<HTMLInputElement>(".bot-global-search-input input")!;
	const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
	await act(async () => {
		setter.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
	});
	return input;
}

const options = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')];

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
	for (const root of roots) await act(async () => root.unmount());
	roots = [];
	document.body.replaceChildren();
});

describe("BotGlobalSearchDialog", () => {
	it("filters across groups and opens the selected group", async () => {
		const props = await mountDialog();
		expect(options()).toHaveLength(3);
		await search("Planning");
		expect(options()).toHaveLength(1);
		expect(options()[0]!.textContent).toContain("Planning group");
		await act(async () => options()[0]!.click());
		expect(props.onOpenGroup).toHaveBeenCalledWith("group-planning");
		expect(props.onClose).toHaveBeenCalledTimes(1);
	});

	it("opens a Work conversation with Enter", async () => {
		const props = await mountDialog();
		const input = await search("Work task");
		expect(options()).toHaveLength(1);
		await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
		expect(props.onOpenSession).toHaveBeenCalledWith("session-work");
		expect(props.onClose).toHaveBeenCalledTimes(1);
	});

	it("limits results to the selected category", async () => {
		await mountDialog();
		const tab = [...document.body.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
			(button) => button.textContent === "Group chats",
		)!;
		await act(async () => tab.click());
		expect(options()).toHaveLength(1);
		expect(options()[0]!.textContent).toContain("Planning group");
	});

	it("separates Bot search and Work search scopes without mixing sessions", async () => {
		await mountDialog("bot");
		expect(options()).toHaveLength(2);
		expect(
			options()
				.map((el) => el.textContent)
				.join("\n"),
		).not.toContain("Work task");
		const botTabs = [...document.body.querySelectorAll<HTMLButtonElement>('[role="tab"]')].map(
			(button) => button.textContent,
		);
		expect(botTabs).toEqual(["All", "Bots", "Group chats"]);

		await act(async () => roots.pop()?.unmount());
		await mountDialog("work");
		expect(options()).toHaveLength(1);
		expect(options()[0]!.textContent).toContain("Work task");
		expect(document.body.querySelectorAll('[role="tab"]')).toHaveLength(0);
	});
});
