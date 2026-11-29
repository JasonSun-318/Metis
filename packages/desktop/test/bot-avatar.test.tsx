// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BotAvatar from "../src/renderer/components/BotAvatar.tsx";

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	vi.stubGlobal(
		"requestAnimationFrame",
		vi.fn(() => 1),
	);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
});

afterEach(() => {
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

describe("BotAvatar", () => {
	it("updates state and honors the explicit reduced-motion preference", async () => {
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		await act(async () => root.render(<BotAvatar state="thinking" reducedMotion />));
		await vi.waitFor(() => expect(container.querySelector("metis-bot")).not.toBeNull());
		const bot = container.querySelector("metis-bot");
		const host = container.querySelector<HTMLSpanElement>(".turn-runtime-bot");
		expect(host?.style.width).toBe("28px");
		expect(host?.style.height).toBe("28px");
		expect(bot?.getAttribute("state")).toBe("thinking");
		expect(bot?.hasAttribute("paused")).toBe(true);
		expect(bot?.getAttribute("thumbnail")).toBe("");
		expect(bot?.getAttribute("color")).toBe("#ffffff");

		await act(async () => root.render(<BotAvatar state="searching" size={88} reducedMotion={false} settling />));
		expect(host?.style.width).toBe("88px");
		expect(host?.style.height).toBe("88px");
		expect(bot?.getAttribute("size")).toBe("88");
		expect(bot?.getAttribute("state")).toBe("searching");
		expect(bot?.hasAttribute("paused")).toBe(false);
		expect(bot?.hasAttribute("settling")).toBe(true);
		await act(async () => root.unmount());
		expect(container.querySelector("metis-bot")).toBeNull();
	});
});
