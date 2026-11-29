// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MenuSelect } from "../src/renderer/components/MenuSelect.tsx";

let root: Root;
let container: HTMLDivElement;
let scrollIntoView: ReturnType<typeof vi.fn>;
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	// These tests cover keyboard behavior; animated-menu.test.tsx covers visual timing separately.
	document.documentElement.dataset.motion = "reduced";
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	scrollIntoView = vi.fn();
	Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	document.documentElement.removeAttribute("data-motion");
	vi.restoreAllMocks();
	if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScrollIntoView);
	else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

async function press(target: Element, key: string) {
	await act(async () => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
}

describe("MenuSelect", () => {
	it("reveals the selected item when a long menu opens without changing its value", async () => {
		const onChange = vi.fn();
		await act(async () =>
			root.render(
				<MenuSelect
					ariaLabel="Models"
					onChange={onChange}
					options={Array.from({ length: 40 }, (_, i) => ({ value: String(i), label: `Model ${i}` }))}
					value="39"
				/>,
			),
		);
		await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
		expect(document.activeElement?.textContent).toBe("Model 39");
		expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
		expect(scrollIntoView.mock.instances[0]).toBe(document.activeElement);
		expect(onChange).not.toHaveBeenCalled();
	});

	it("skips disabled choices with the keyboard and restores the trigger on Escape", async () => {
		const onChange = vi.fn();
		await act(async () =>
			root.render(
				<MenuSelect
					ariaLabel="Models"
					onChange={onChange}
					options={[
						{ value: "a", label: "A" },
						{ value: "b", label: "B", disabled: true },
						{ value: "c", label: "C" },
					]}
					value="a"
				/>,
			),
		);
		const trigger = container.querySelector<HTMLButtonElement>("button")!;
		await act(async () => trigger.click());
		await press(document.activeElement!, "ArrowDown");
		expect(document.activeElement?.textContent).toBe("C");
		await press(document.activeElement!, "Home");
		expect(document.activeElement?.textContent).toBe("A");
		await press(document.activeElement!, "Escape");
		expect(document.querySelector('[role="listbox"]')).toBeNull();
		expect(document.activeElement).toBe(trigger);
		expect(onChange).not.toHaveBeenCalled();
	});

	it("closes on Tab and Shift+Tab without preventing native focus traversal", async () => {
		const onChange = vi.fn();
		await act(async () =>
			root.render(
				<MenuSelect
					ariaLabel="Models"
					onChange={onChange}
					options={Array.from({ length: 40 }, (_, i) => ({ value: String(i), label: `Model ${i}` }))}
					value="0"
				/>,
			),
		);
		const trigger = container.querySelector<HTMLButtonElement>("button")!;
		await act(async () => trigger.click());
		expect(document.querySelectorAll('[role="option"]')).toHaveLength(40);
		expect(
			[...document.querySelectorAll('[role="option"]')].every((option) => option.getAttribute("tabindex") === "-1"),
		).toBe(true);
		const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
		await act(async () => document.activeElement!.dispatchEvent(tab));
		expect(tab.defaultPrevented).toBe(false);
		expect(document.querySelector('[role="listbox"]')).toBeNull();
		expect(document.activeElement).toBe(trigger);
		expect(onChange).not.toHaveBeenCalled();

		await act(async () => trigger.click());
		expect(document.activeElement?.textContent).toBe("Model 0");
		const shiftTab = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
		await act(async () => document.activeElement!.dispatchEvent(shiftTab));
		expect(shiftTab.defaultPrevented).toBe(false);
		expect(document.querySelector('[role="listbox"]')).toBeNull();
		expect(document.activeElement).toBe(trigger);
	});

	it("keeps the stable field name and describes the current value or placeholder", async () => {
		await act(async () =>
			root.render(
				<MenuSelect
					ariaLabel="Models"
					onChange={vi.fn()}
					options={[
						{ value: "a", label: "Model A" },
						{ value: "b", label: "Model B" },
					]}
					value="a"
				/>,
			),
		);
		const trigger = container.querySelector<HTMLButtonElement>("button")!;
		expect(trigger.getAttribute("aria-label")).toBe("Models");
		const descriptionId = trigger.getAttribute("aria-describedby");
		expect(descriptionId).toBeTruthy();
		expect(document.getElementById(descriptionId!)?.textContent).toBe("Model A");

		await act(async () =>
			root.render(
				<MenuSelect ariaLabel="Models" onChange={vi.fn()} options={[]} placeholder="Choose model" value="" />,
			),
		);
		const placeholderTrigger = container.querySelector<HTMLButtonElement>("button")!;
		expect(placeholderTrigger.getAttribute("aria-label")).toBe("Models");
		expect(document.getElementById(placeholderTrigger.getAttribute("aria-describedby")!)?.textContent).toBe(
			"Choose model",
		);
	});

	it("keeps keyboard focus on the navigated option when parent re-renders with a fresh onOpenChange", async () => {
		let open = false;
		const renderControlled = async (onOpenChange: (next: boolean) => void) => {
			await act(async () =>
				root.render(
					<MenuSelect
						ariaLabel="Profile"
						onChange={vi.fn()}
						onOpenChange={onOpenChange}
						open={open}
						options={[
							{ value: "default", label: "Default" },
							{ value: "work", label: "Work" },
							{ value: "personal", label: "Personal" },
						]}
						value="default"
					/>,
				),
			);
		};
		await renderControlled((next) => {
			open = next;
		});
		const trigger = container.querySelector<HTMLButtonElement>("button")!;
		await act(async () => trigger.click());
		await renderControlled((next) => {
			open = next;
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(document.activeElement?.textContent).toBe("Default");

		await press(document.activeElement!, "ArrowDown");
		expect(document.activeElement?.textContent).toBe("Work");

		// Parent re-renders with a brand new unmemoized callback; focus must remain on "Work".
		await renderControlled((next) => {
			open = next;
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(document.activeElement?.textContent).toBe("Work");
	});
});
