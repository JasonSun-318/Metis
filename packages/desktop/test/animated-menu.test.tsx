// @vitest-environment jsdom

import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnimatedMenu } from "../src/renderer/components/AnimatedMenu.tsx";
import { MENU_EXIT_DURATION_MS } from "../src/renderer/hooks/use-menu-presence.ts";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	vi.useFakeTimers();
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	document.documentElement.removeAttribute("data-motion");
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function render(open: boolean) {
	await act(async () =>
		root.render(
			<AnimatedMenu open={open} aria-label="Actions" role="menu">
				<button type="button">Rename</button>
			</AnimatedMenu>,
		),
	);
}

function menu(): HTMLElement | null {
	return container.querySelector<HTMLElement>('[role="menu"]');
}

function expectState(state: "open" | "closed") {
	expect(menu()?.getAttribute("data-menu-state")).toBe(state);
}

describe("AnimatedMenu", () => {
	it("keeps the surface inert during exit, then unmounts after 110ms", async () => {
		await render(true);
		expectState("open");
		expect(menu()?.hasAttribute("inert")).toBe(false);

		await render(false);
		expectState("closed");
		expect(menu()?.getAttribute("aria-hidden")).toBe("true");
		expect(menu()?.hasAttribute("inert")).toBe(true);

		await act(async () => vi.advanceTimersByTime(MENU_EXIT_DURATION_MS - 1));
		expect(menu()).not.toBeNull();
		await act(async () => vi.advanceTimersByTime(1));
		expect(menu()).toBeNull();
	});

	it("cancels a pending exit when reopened quickly", async () => {
		await render(true);
		await render(false);
		await act(async () => vi.advanceTimersByTime(MENU_EXIT_DURATION_MS - 10));
		await render(true);
		await act(async () => vi.advanceTimersByTime(MENU_EXIT_DURATION_MS * 2));
		expectState("open");
		expect(menu()?.hasAttribute("inert")).toBe(false);
	});

	it("unmounts immediately when reduced motion is requested", async () => {
		document.documentElement.dataset.motion = "reduced";
		await render(true);
		await render(false);
		expect(menu()).toBeNull();
	});

	it("runs actions and restores focus immediately instead of waiting for the exit", async () => {
		const onSelect = vi.fn();
		function Harness() {
			const [open, setOpen] = useState(true);
			const trigger = useRef<HTMLButtonElement>(null);
			return (
				<>
					<button ref={trigger} type="button">
						Actions
					</button>
					<AnimatedMenu open={open} role="menu">
						<button
							onClick={() => {
								onSelect();
								setOpen(false);
								trigger.current?.focus();
							}}
							type="button"
						>
							Rename
						</button>
					</AnimatedMenu>
				</>
			);
		}
		await act(async () => root.render(<Harness />));
		const trigger = container.querySelector<HTMLButtonElement>("button")!;
		await act(async () => container.querySelector<HTMLButtonElement>('[role="menu"] button')!.click());
		expect(onSelect).toHaveBeenCalledTimes(1);
		expect(document.activeElement).toBe(trigger);
		expectState("closed");
		await act(async () => vi.advanceTimersByTime(MENU_EXIT_DURATION_MS));
		expect(menu()).toBeNull();
	});
});
