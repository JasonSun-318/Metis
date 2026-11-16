// @vitest-environment jsdom

import type { ItemContentBlockView, ItemView, TurnView } from "@metis/app-protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionBotPresence } from "../src/renderer/components/SessionBotPresence.tsx";

function assistant(itemId: string, content: ItemContentBlockView[]): ItemView {
	return {
		itemId,
		sessionId: "session-1",
		turnId: "turn-1",
		role: "assistant",
		state: "streaming",
		content,
		createdAt: "2026-08-08T00:00:00.000Z",
	};
}

function runtimeTurn(state: TurnView["state"] = "running"): TurnView {
	return {
		turnId: "turn-1",
		sessionId: "session-1",
		operationIds: ["operation-1"],
		state,
		startedAt: "2026-08-08T00:00:00.000Z",
		...(state === "interrupted" ? { error: { name: "MODEL_FAILED", retryable: true } } : {}),
	};
}

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	vi.stubGlobal(
		"requestAnimationFrame",
		vi.fn(() => 1),
	);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

async function mount(): Promise<{ container: HTMLDivElement; root: Root }> {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => root.render(<SessionBotPresence items={[]} running={false} interaction="inactive" />));
	return { container, root };
}

describe("SessionBotPresence", () => {
	it("stays present while idle, wakes on focus, and listens to drafts", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-08-08T00:00:00.000Z"));
		const { container, root } = await mount();
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("idle");

		await act(async () => root.render(<SessionBotPresence items={[]} running={false} interaction="focused" />));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("waking");
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("waking");
		await act(async () => root.render(<SessionBotPresence items={[]} running={false} interaction="typing" />));
		await act(async () => vi.advanceTimersByTimeAsync(3299));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("waking");
		await act(async () => vi.advanceTimersByTimeAsync(1));
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("listening");
		await act(async () => root.unmount());
	});

	it("finishes a tool reaction before showing the next activity", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-08-08T00:00:00.000Z"));
		const { container, root } = await mount();
		const read: ItemContentBlockView = { type: "tool_call", toolCallId: "read-1", name: "read", state: "running" };
		const result: ItemContentBlockView = {
			type: "tool_result",
			toolCallId: "read-1",
			name: "read",
			isError: false,
			output: "done",
		};
		const search: ItemContentBlockView = {
			type: "tool_call",
			toolCallId: "search-1",
			name: "web_search",
			state: "running",
		};
		await act(async () =>
			root.render(
				<SessionBotPresence
					items={[assistant("read", [read])]}
					running
					interaction="inactive"
					turn={runtimeTurn()}
				/>,
			),
		);
		await act(async () =>
			root.render(
				<SessionBotPresence
					items={[assistant("read", [read, result])]}
					running
					interaction="inactive"
					turn={runtimeTurn()}
				/>,
			),
		);
		expect(["happy", "excited", "proud", "celebrate", "playful"]).toContain(
			container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state"),
		);
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(["happy", "excited", "proud", "celebrate", "playful"]).toContain(
			container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state"),
		);

		await act(async () =>
			root.render(
				<SessionBotPresence
					items={[assistant("read", [read, result]), assistant("search", [search])]}
					running
					interaction="inactive"
					turn={runtimeTurn()}
				/>,
			),
		);
		expect(["happy", "excited", "proud", "celebrate", "playful"]).toContain(
			container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state"),
		);
		await act(async () => vi.advanceTimersByTimeAsync(3300));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-settling")).toBe("true");
		await act(async () => vi.advanceTimersByTimeAsync(50));
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("searching");
		await act(async () => root.unmount());
	});

	it("keeps the avatar after completion, plays a reaction, and returns to idle", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-08-08T00:00:00.000Z"));
		const { container, root } = await mount();
		await act(async () =>
			root.render(<SessionBotPresence items={[]} running interaction="inactive" turn={runtimeTurn()} />),
		);
		await act(async () =>
			root.render(
				<SessionBotPresence items={[]} running={false} interaction="inactive" turn={runtimeTurn("completed")} />,
			),
		);
		expect(["happy", "excited", "proud", "celebrate", "playful"]).toContain(
			container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state"),
		);
		expect(container.querySelector(".turn-runtime-status")).toBeNull();
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(["happy", "excited", "proud", "celebrate", "playful"]).toContain(
			container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state"),
		);
		await act(async () => vi.advanceTimersByTimeAsync(3299));
		await act(async () => vi.advanceTimersByTimeAsync(1));
		await act(async () => vi.advanceTimersByTimeAsync(50));
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("idle");
		expect(container.querySelector(".session-bot-presence")).not.toBeNull();
		await act(async () => root.unmount());
	});

	it("shows sadness for failure, settles cancellation, and ignores historical completion", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-08-08T00:00:00.000Z"));
		const { container, root } = await mount();
		await act(async () =>
			root.render(<SessionBotPresence items={[]} running interaction="inactive" turn={runtimeTurn()} />),
		);
		await act(async () =>
			root.render(
				<SessionBotPresence items={[]} running={false} interaction="inactive" turn={runtimeTurn("interrupted")} />,
			),
		);
		expect(["sad", "confused", "angry"]).toContain(
			container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state"),
		);
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(["sad", "confused", "angry"]).toContain(
			container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state"),
		);
		await act(async () => vi.advanceTimersByTimeAsync(3300));
		await act(async () => vi.advanceTimersByTimeAsync(50));
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("idle");

		const cancelled = { ...runtimeTurn("interrupted"), turnId: "turn-2", error: undefined };
		await act(async () =>
			root.render(
				<SessionBotPresence
					items={[]}
					running
					interaction="inactive"
					turn={{ ...runtimeTurn(), turnId: "turn-2" }}
				/>,
			),
		);
		await act(async () =>
			root.render(<SessionBotPresence items={[]} running={false} interaction="inactive" turn={cancelled} />),
		);
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("idle");
		await act(async () => vi.advanceTimersByTimeAsync(0));
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("idle");

		await act(async () =>
			root.render(
				<SessionBotPresence items={[]} running={false} interaction="inactive" turn={runtimeTurn("completed")} />,
			),
		);
		expect(container.querySelector(".session-bot-presence")?.getAttribute("data-bot-state")).toBe("idle");
		await act(async () => root.unmount());
	});
});
