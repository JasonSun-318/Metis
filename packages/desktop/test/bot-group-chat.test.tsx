// @vitest-environment jsdom

import type { BotGroupMessageView, BotGroupView, BotView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotGroupWorkspace } from "../src/renderer/components/BotGroupChat.tsx";
import { setLocale } from "../src/renderer/i18n.ts";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";

function makeBot(id: string, name: string, description = ""): BotView {
	return {
		botId: id,
		name,
		description,
		systemPrompt: "",
		appearance: { shape: "hex", color: "#5b8def" },
		mainSessionId: `session-${id}`,
		createdAt: "2026-11-20T10:00:00.000Z",
		updatedAt: "2026-11-26T10:00:00.000Z",
	};
}

function makeGroup(id: string, name: string, memberIds: readonly string[]): BotGroupView {
	return {
		groupId: id,
		name,
		memberIds: [...memberIds],
		createdAt: "2026-11-25T10:00:00.000Z",
		lastMessageAt: "2026-11-26T09:00:00.000Z",
	};
}

function createMockApi(initialMessages: BotGroupMessageView[] = []) {
	const sendBotGroupMessage = vi.fn(
		async (input: { groupId: string; requestId: string; text: string; mentionIds?: string[] }) => ({
			message: {
				messageId: `msg-${input.requestId}`,
				sequence: initialMessages.length + 1,
				author: { kind: "user" as const },
				text: input.text,
				...(input.mentionIds?.length
					? {
							mentions: input.mentionIds.map((botId) => ({ botId, name: botId === "alpha" ? "Alpha" : "Beta" })),
						}
					: {}),
				createdAt: "2026-11-26T10:05:00.000Z",
			} satisfies BotGroupMessageView,
		}),
	);
	const api = {
		readBotGroupHistory: vi.fn(async () => ({ messages: initialMessages })),
		sendBotGroupMessage,
		subscribe: vi.fn(() => () => undefined),
	} as unknown as MetisDesktopApi;
	return { api, sendBotGroupMessage };
}

describe("BotGroupWorkspace", () => {
	const roots: ReturnType<typeof createRoot>[] = [];

	beforeEach(async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		await setLocale("en");
	});

	afterEach(async () => {
		for (const root of roots.splice(0)) {
			await act(async () => root.unmount());
		}
		document.body.replaceChildren();
	});

	it("renders empty group state, lets users pick a mention via the @ button, and sends a message", async () => {
		const alpha = makeBot("alpha", "Alpha", "Product planner");
		const beta = makeBot("beta", "Beta", "Code reviewer");
		const bots = new Map([
			[alpha.botId, alpha],
			[beta.botId, beta],
		]);
		const group = makeGroup("group-1", "Core Team", [alpha.botId, beta.botId]);
		const { api, sendBotGroupMessage } = createMockApi();
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(<BotGroupWorkspace api={api} bots={bots} epoch="epoch-1" group={group} onAdd={vi.fn()} />);
		});

		expect(host.querySelector(".bot-group-header h2")?.textContent).toBe("Core Team");
		expect(host.querySelector(".bot-group-empty strong")?.textContent).toBe("Core Team");
		expect(host.querySelector(".bot-group-member-count")?.textContent).toBe("2 members");

		const mentionTrigger = host.querySelector<HTMLButtonElement>(".bot-group-mention-trigger");
		expect(mentionTrigger).not.toBeNull();
		await act(async () => {
			mentionTrigger!.click();
		});

		const options = [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')];
		expect(options.map((el) => el.querySelector(".bot-group-choice-name")?.textContent)).toEqual(["Alpha", "Beta"]);

		await act(async () => {
			options[0]!.click();
		});

		const mentionPill = host.querySelector<HTMLButtonElement>('button[aria-label="@Alpha"]');
		expect(mentionPill).not.toBeNull();

		const sendButton = host.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
		expect(sendButton?.disabled).toBe(false);
		await act(async () => {
			sendButton!.click();
		});

		expect(sendBotGroupMessage).toHaveBeenCalledWith(
			expect.objectContaining({
				groupId: "group-1",
				text: "",
				mentionIds: ["alpha"],
			}),
		);
		expect(host.querySelector(".bot-group-empty")).toBeNull();
		expect(host.querySelectorAll('article[data-author="user"]')).toHaveLength(1);
	});

	it("renders bot and user IM bubbles with reply quotes and supports hideHeader", async () => {
		const alpha = makeBot("alpha", "Alpha");
		const beta = makeBot("beta", "Beta");
		const bots = new Map([
			[alpha.botId, alpha],
			[beta.botId, beta],
		]);
		const group = makeGroup("group-2", "Design Sync", [alpha.botId, beta.botId]);
		const messages: BotGroupMessageView[] = [
			{
				messageId: "m-1",
				sequence: 1,
				author: { kind: "user" },
				text: "Please check the spacing",
				mentions: [{ botId: alpha.botId, name: alpha.name }],
				createdAt: "2026-11-26T10:00:00.000Z",
			},
			{
				messageId: "m-2",
				sequence: 2,
				author: { kind: "bot", botId: alpha.botId, name: alpha.name },
				text: "Spacing looks balanced now.",
				replyToMessageId: "m-1",
				createdAt: "2026-11-26T10:01:00.000Z",
			},
		];
		const { api } = createMockApi(messages);
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(
				<BotGroupWorkspace api={api} bots={bots} epoch="epoch-1" group={group} hideHeader onAdd={vi.fn()} />,
			);
		});

		expect(host.querySelector(".bot-group-header")).toBeNull();
		const userBubble = host.querySelector('article[data-author="user"] .bot-group-user-bubble');
		expect(userBubble?.textContent).toBe("Please check the spacing");
		const botArticle = host.querySelector('article[data-author="bot"]');
		expect(botArticle?.querySelector(".bot-group-reply")?.textContent).toContain("Please check the spacing");
		expect(botArticle?.querySelector(".bot-group-bubble")?.textContent).toContain("Spacing looks balanced now.");
		expect(botArticle?.querySelector("header > time")).not.toBeNull();
	});
});
