// @vitest-environment jsdom

import type { BotView, ItemView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotCreateDialog } from "../src/renderer/components/BotCreateDialog.tsx";
import { BotDirectoryContext } from "../src/renderer/components/BotDirectoryContext.tsx";
import { BotPeerHistory } from "../src/renderer/components/BotPeerHistory.tsx";
import { setLocale } from "../src/renderer/i18n.ts";

function makeBot(id: string, name: string, color: string, shape: BotView["appearance"]["shape"] = "pebble"): BotView {
	return {
		botId: id,
		name,
		description: "",
		systemPrompt: "",
		appearance: { shape, color },
		mainSessionId: `session-${id}`,
		createdAt: "2026-11-20T10:00:00.000Z",
		updatedAt: "2026-11-26T10:00:00.000Z",
	};
}

describe("BotCreateDialog & BotPeerHistory", () => {
	const roots: ReturnType<typeof createRoot>[] = [];

	beforeEach(async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn(() => 1),
		);
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
		await setLocale("en");
	});

	afterEach(async () => {
		for (const root of roots.splice(0)) {
			await act(async () => root.unmount());
		}
		document.body.replaceChildren();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("renders a centered Hero avatar stage, updates live preview, and keeps a single name input", async () => {
		const onCreate = vi.fn().mockResolvedValue(undefined);
		const onClose = vi.fn();
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(<BotCreateDialog onClose={onClose} onCreate={onCreate} />);
		});

		const dialog = host.querySelector(".bot-create-dialog");
		expect(dialog).not.toBeNull();
		expect(dialog!.querySelectorAll("input")).toHaveLength(1);
		expect(dialog!.querySelectorAll("textarea")).toHaveLength(0);

		const stageAvatar = dialog!.querySelector<HTMLSpanElement>(".bot-appearance-stage .turn-runtime-bot");
		expect(stageAvatar).not.toBeNull();
		expect(stageAvatar!.style.width).toBe("84px");
		expect(stageAvatar!.style.height).toBe("84px");

		const shapeTileAvatars = dialog!.querySelectorAll<HTMLSpanElement>(".bot-shape-options .turn-runtime-bot");
		expect(shapeTileAvatars).toHaveLength(18);
		expect(shapeTileAvatars[0]!.style.width).toBe("30px");
		expect(shapeTileAvatars[0]!.style.height).toBe("30px");

		const input = dialog!.querySelector<HTMLInputElement>("input")!;
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
			setter.call(input, "Design Mate");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		expect(dialog!.querySelector(".bot-appearance-stage-meta strong")?.textContent).toBe("Design Mate");

		const hexButton = dialog!.querySelector<HTMLButtonElement>('button[aria-label="Hexagon"]')!;
		const mintButton = dialog!.querySelector<HTMLButtonElement>('button[aria-label="Mint"]')!;
		await act(async () => {
			hexButton.click();
			mintButton.click();
		});
		expect(dialog!.querySelector(".bot-appearance-stage-meta span")?.textContent).toBe("Hexagon · Mint");

		const randomizeBtn = dialog!.querySelector<HTMLButtonElement>(".bot-appearance-randomize")!;
		await act(async () => {
			randomizeBtn.click();
		});
		expect(dialog!.querySelector(".bot-appearance-stage-meta span")?.textContent).not.toBe("Hexagon · Mint");
	});

	it("renders BotPeerHistory with left/right sides, 32px avatars, Markdown content, and reply quote", async () => {
		const selfBot = makeBot("bot-self", "test", "#705cff", "blob");
		const peerBot = makeBot("bot-peer", "popcorn", "#ffffff", "hex");
		const incoming: ItemView = {
			itemId: "item-1",
			sessionId: selfBot.mainSessionId,
			role: "system",
			state: "completed",
			content: [{ type: "text", text: "Please check **link** with `ping`" }],
			createdAt: "2026-11-23T11:33:00.000Z",
			completedAt: "2026-11-23T11:33:00.000Z",
			botMessage: {
				messageId: "msg-1",
				kind: "request",
				sender: { botId: peerBot.botId, name: peerBot.name },
				recipient: { botId: selfBot.botId, name: selfBot.name },
			},
		};
		const outgoing: ItemView = {
			itemId: "item-2",
			sessionId: selfBot.mainSessionId,
			role: "system",
			state: "completed",
			content: [{ type: "text", text: "Received `pong`" }],
			createdAt: "2026-11-23T11:34:00.000Z",
			completedAt: "2026-11-23T11:34:00.000Z",
			botMessage: {
				messageId: "msg-2",
				kind: "reply",
				sender: { botId: selfBot.botId, name: selfBot.name },
				recipient: { botId: peerBot.botId, name: peerBot.name },
				replyTo: { messageId: "msg-1", excerpt: "Please check link" },
			},
		};
		const readHistory = vi.fn().mockResolvedValue({ items: [incoming, outgoing] });
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		roots.push(root);

		await act(async () => {
			root.render(
				<BotDirectoryContext.Provider
					value={{
						botsById: new Map([
							[selfBot.botId, selfBot],
							[peerBot.botId, peerBot],
						]),
						onOpenProfile: vi.fn(),
						onUpdateBot: vi.fn(),
					}}
				>
					<BotPeerHistory
						anchor="item-2"
						bot={selfBot}
						liveItems={new Map()}
						onClose={vi.fn()}
						peer={{ botId: peerBot.botId, name: peerBot.name }}
						readHistory={readHistory}
					/>
				</BotDirectoryContext.Provider>,
			);
		});
		await vi.waitFor(() => expect(document.querySelectorAll(".bot-peer-history-scroll > article")).toHaveLength(2));

		const dialog = document.querySelector(".bot-peer-history")!;
		expect(dialog.querySelector("#bot-peer-history-title")?.textContent).toBe("test · popcorn");
		expect(dialog.querySelector(".bot-peer-history-count")?.textContent).toBe("2 messages");
		expect(dialog.querySelectorAll(".bot-peer-history-day")).toHaveLength(1);

		const articles = dialog.querySelectorAll<HTMLElement>(".bot-peer-history-scroll > article");
		expect(articles[0]!.dataset.side).toBe("incoming");
		expect(articles[1]!.dataset.side).toBe("outgoing");
		expect(articles[1]!.dataset.selected).toBe("true");

		expect(
			articles[0]!.querySelector<HTMLSpanElement>(".bot-peer-history-avatar .bot-identity-avatar")?.style.width,
		).toBe("32px");
		expect(articles[0]!.querySelector(".bot-peer-history-markdown strong")?.textContent).toBe("link");
		expect(articles[0]!.querySelector(".bot-peer-history-markdown code")?.textContent).toBe("ping");
		expect(articles[1]!.querySelector(".bot-peer-history-reply")?.textContent).toContain(
			"In reply to Please check link",
		);
		expect(articles[1]!.querySelector(".bot-peer-history-markdown code")?.textContent).toBe("pong");
	});
});
