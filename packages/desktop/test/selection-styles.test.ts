// @vitest-environment jsdom
/// <reference lib="dom" />

import { describe, expect, it } from "vitest";
import { readAppStyles } from "./read-app-styles.ts";

const css = readAppStyles();

function getRules(): CSSStyleRule[] {
	const style = document.createElement("style");
	style.textContent = css;
	document.head.replaceChildren(style);
	return Array.from(style.sheet?.cssRules ?? []).filter(
		(candidate): candidate is CSSStyleRule => candidate instanceof CSSStyleRule,
	);
}

function rule(selector: string): CSSStyleDeclaration {
	const match = getRules().find((candidate) => candidate.selectorText === selector);
	if (!match) throw new Error(`Missing CSS rule: ${selector}`);
	return match.style;
}

describe("App text selection", () => {
	it("disables selection in chrome and keeps it for editors and errors", () => {
		expect(rule("html, body, #root").userSelect).toBe("none");
		const selectable = getRules().find(
			(candidate) => candidate.style.userSelect === "text" && candidate.selectorText.includes('[role="alert"]'),
		);
		expect(selectable?.selectorText).toContain("input");
		expect(selectable?.selectorText).toContain('[contenteditable="true"]');
		expect(selectable?.selectorText).toContain(".cm-content");
		expect(selectable?.selectorText).toContain(".system-notice-copy");
		expect(selectable?.selectorText).toContain(".error-copy");
		expect(selectable?.selectorText).toContain(".file-empty-state.is-error");
		expect(selectable?.selectorText).toContain(".preview-error-state");
	});
});
