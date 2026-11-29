// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/svg.ts";
import type { MetisBotElement } from "../src/svg.ts";

beforeEach(() => {
	vi.stubGlobal(
		"requestAnimationFrame",
		vi.fn(() => 1),
	);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
});

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("MetisBotElement", () => {
	it("paints paused state changes once and resumes only one animation loop", () => {
		const callbacks = new Map<number, FrameRequestCallback>();
		let frameId = 0;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn((callback: FrameRequestCallback) => {
				callbacks.set(++frameId, callback);
				return frameId;
			}),
		);
		vi.stubGlobal(
			"cancelAnimationFrame",
			vi.fn((id: number) => callbacks.delete(id)),
		);
		const flush = (time: number) => {
			const pending = [...callbacks.values()];
			callbacks.clear();
			for (const callback of pending) callback(time);
		};
		const bot = document.createElement("metis-bot") as MetisBotElement;
		bot.setAttribute("thumbnail", "");
		bot.paused = true;
		document.body.append(bot);
		expect(callbacks.size).toBe(1);
		flush(performance.now());
		expect(bot.snapshot()?.paused).toBe(true);
		expect(callbacks.size).toBe(0);

		bot.setState("thinking");
		expect(callbacks.size).toBe(1);
		flush(performance.now() + 16);
		expect(bot.snapshot()?.state).toBe("thinking");
		expect(callbacks.size).toBe(0);

		bot.play();
		expect(callbacks.size).toBe(1);
		flush(performance.now() + 32);
		expect(bot.snapshot()?.paused).toBe(false);
		expect(callbacks.size).toBe(1);
		bot.pause();
		expect(callbacks.size).toBe(0);

		bot.setState("searching");
		bot.play();
		expect(callbacks.size).toBe(1);
		flush(performance.now() + 48);
		expect(callbacks.size).toBe(1);
		bot.remove();
		expect(callbacks.size).toBe(0);
	});

	it("renders the SVG, changes state, and cleans up on removal", () => {
		const bot = document.createElement("metis-bot") as MetisBotElement;
		bot.size = 28;
		bot.setAttribute("decorative", "");
		bot.setAttribute("thumbnail", "");
		document.body.append(bot);

		expect(bot.shadowRoot?.querySelector("svg")).not.toBeNull();
		expect(bot.getAttribute("aria-hidden")).toBe("true");
		expect(bot.style.getPropertyValue("--metis-bot-size")).toBe("28px");

		bot.setState("searching");
		expect(bot.state).toBe("searching");
		expect(bot.snapshot()).toMatchObject({ state: "searching" });
		bot.pause();
		expect(bot.hasAttribute("paused")).toBe(true);

		bot.remove();
		expect(bot.snapshot()).toBeUndefined();
	});

	it("uses native frame timing and drains an active gesture while settling", () => {
		let callback: FrameRequestCallback | undefined;
		let now = performance.now();
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn((next: FrameRequestCallback) => {
				callback = next;
				return 1;
			}),
		);
		vi.spyOn(Math, "random").mockReturnValue(0);
		const changes: boolean[] = [];
		const bot = document.createElement("metis-bot") as MetisBotElement;
		bot.setAttribute("thumbnail", "");
		bot.onMotionActiveChange = (active) => changes.push(active);
		document.body.append(bot);
		bot.setState("excited");
		expect(bot.snapshot()?.transitionProgress).toBe(0);
		const layoutRead = vi.spyOn(bot.shadowRoot!.querySelector("svg")!, "getBoundingClientRect");
		now = performance.now();
		const frame = (milliseconds: number) => {
			now += milliseconds;
			callback?.(now);
		};

		frame(8);
		const elapsed = bot.snapshot()?.elapsed;
		expect(bot.snapshot()?.transitionProgress).toBeGreaterThan(0);
		expect(bot.snapshot()?.transitionProgress).toBeLessThan(1);
		frame(8);
		expect(bot.snapshot()?.elapsed).toBeGreaterThan(elapsed!);
		for (let index = 0; index < 40; index += 1) frame(16);
		expect(bot.snapshot()?.motionActive).toBe(true);
		expect(layoutRead).not.toHaveBeenCalled();

		bot.settling = true;
		for (let index = 0; index < 240 && bot.snapshot()?.motionActive; index += 1) frame(16);
		expect(bot.snapshot()?.motionActive).toBe(false);
		for (let index = 0; index < 220; index += 1) frame(16);
		expect(bot.snapshot()?.motionActive).toBe(false);
		expect(changes).toEqual([true, false]);
		bot.setState("thinking");
		frame(16);
		const layers = () =>
			[...(bot.shadowRoot?.querySelectorAll<SVGGElement>(".morph-effect-layer") ?? [])].map(
				(layer) => (layer as SVGGElement & { hidden: boolean }).hidden,
			);
		expect(layers()).toContain(false);
		bot.setState("idle");
		for (let index = 0; index < 240; index += 1) frame(16);
		expect(bot.snapshot()).toMatchObject({ morphEffect: null, morphPhase: "IDLE" });
		expect(layers().every(Boolean)).toBe(true);
		bot.remove();
	});

	it("rechecks a paused virtualized avatar when scrolling it into view", () => {
		let intersection: IntersectionObserverCallback | undefined;
		vi.stubGlobal(
			"IntersectionObserver",
			class {
				constructor(callback: IntersectionObserverCallback) {
					intersection = callback;
				}
				observe() {}
				disconnect() {}
			},
		);
		const callbacks = new Map<number, FrameRequestCallback>();
		let frameId = 0;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn((callback: FrameRequestCallback) => {
				callbacks.set(++frameId, callback);
				return frameId;
			}),
		);
		vi.stubGlobal(
			"cancelAnimationFrame",
			vi.fn((id: number) => callbacks.delete(id)),
		);
		const flush = (time: number) => {
			const pending = [...callbacks.values()];
			callbacks.clear();
			for (const callback of pending) callback(time);
		};
		const bot = document.createElement("metis-bot") as MetisBotElement;
		document.body.append(bot);
		intersection?.([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
		flush(performance.now());
		expect(bot.snapshot()?.paused).toBe(true);

		vi.spyOn(bot, "getBoundingClientRect").mockReturnValue({
			width: 28,
			height: 28,
			top: 100,
			right: 128,
			bottom: 128,
			left: 100,
		} as DOMRect);
		document.dispatchEvent(new Event("scroll"));
		flush(performance.now() + 16);
		expect(bot.snapshot()?.paused).toBe(false);
		bot.remove();
	});

	it("repaints shape and color changes immediately while paused", () => {
		const callbacks = new Map<number, FrameRequestCallback>();
		let frameId = 0;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn((callback: FrameRequestCallback) => {
				callbacks.set(++frameId, callback);
				return frameId;
			}),
		);
		vi.stubGlobal(
			"cancelAnimationFrame",
			vi.fn((id: number) => callbacks.delete(id)),
		);
		const flush = () => {
			const pending = [...callbacks.values()];
			callbacks.clear();
			for (const callback of pending) callback(performance.now());
		};
		const bot = document.createElement("metis-bot") as MetisBotElement;
		bot.setAttribute("thumbnail", "");
		bot.setAttribute("shape", "hex");
		bot.paused = true;
		document.body.append(bot);
		flush();
		const hexPath = bot.shadowRoot?.querySelector("#head-path")?.getAttribute("d");

		const freshBlob = document.createElement("metis-bot") as MetisBotElement;
		freshBlob.setAttribute("thumbnail", "");
		freshBlob.setAttribute("shape", "blob");
		freshBlob.paused = true;
		document.body.append(freshBlob);
		flush();
		const expectedBlobPath = freshBlob.shadowRoot?.querySelector("#head-path")?.getAttribute("d");
		expect(expectedBlobPath).not.toBe(hexPath);

		bot.shape = "blob";
		bot.setAttribute("color", "#705cff");
		flush();
		expect(bot.shadowRoot?.querySelector("#head-path")?.getAttribute("d")).toBe(expectedBlobPath);
		expect(bot.shadowRoot?.querySelector("svg")?.style.getPropertyValue("--fg")).toBe("#705cff");
		expect(bot.snapshot()?.motionActive).toBe(false);
		expect(callbacks.size).toBe(0);
		bot.remove();
		freshBlob.remove();
	});

	it("tracks only local pointer movement while a followed avatar is paused", () => {
		const callbacks = new Map<number, FrameRequestCallback>();
		let frameId = 0;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn((callback: FrameRequestCallback) => {
				callbacks.set(++frameId, callback);
				return frameId;
			}),
		);
		vi.stubGlobal(
			"cancelAnimationFrame",
			vi.fn((id: number) => callbacks.delete(id)),
		);
		const bot = document.createElement("metis-bot") as MetisBotElement;
		bot.setAttribute("thumbnail", "");
		bot.setAttribute("follow-pointer", "");
		bot.paused = true;
		document.body.append(bot);
		vi.spyOn(bot.shadowRoot!.querySelector("svg")!, "getBoundingClientRect").mockReturnValue({
			width: 100,
			height: 100,
			top: 0,
			right: 100,
			bottom: 100,
			left: 0,
		} as DOMRect);
		const flush = () => {
			const pending = [...callbacks.values()];
			callbacks.clear();
			for (const callback of pending) callback(performance.now());
		};
		flush();
		const eye = bot.shadowRoot!.querySelector(".eye-path")!;
		const initial = eye.getAttribute("transform");
		window.dispatchEvent(new MouseEvent("pointermove", { clientX: 95, clientY: 20 }));
		expect(callbacks.size).toBe(0);
		expect(eye.getAttribute("transform")).toBe(initial);

		bot.dispatchEvent(new MouseEvent("pointermove", { clientX: 95, clientY: 20 }));
		flush();
		expect(eye.getAttribute("transform")).not.toBe(initial);
		expect(bot.snapshot()?.paused).toBe(true);
		expect(callbacks.size).toBe(0);
		bot.dispatchEvent(new MouseEvent("pointerleave"));
		flush();
		expect(bot.snapshot()?.paused).toBe(true);
		bot.remove();
	});

	it("rejects unknown states without replacing the current state", () => {
		const bot = document.createElement("metis-bot") as MetisBotElement;
		document.body.append(bot);
		bot.setState("thinking");
		expect(() => bot.setState("not-a-state" as never)).toThrow(RangeError);
		expect(bot.state).toBe("thinking");
		bot.remove();
	});
});
