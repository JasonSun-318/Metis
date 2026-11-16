// @vitest-environment jsdom
/// <reference lib="dom" />

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readAppStyles } from "./read-app-styles.ts";

const css = readAppStyles();
const tokens = readFileSync(path.join(process.cwd(), "src/renderer/styles/tokens.css"), "utf8");

let parsedRules: CSSStyleRule[] | null = null;
function rule(selector: string): CSSStyleDeclaration {
	if (!parsedRules) {
		const style = document.createElement("style");
		style.textContent = css;
		document.head.replaceChildren(style);
		parsedRules = Array.from(style.sheet?.cssRules ?? []) as CSSStyleRule[];
	}
	const match = parsedRules.find((candidate) => candidate.selectorText === selector);
	if (!match) throw new Error(`Missing CSS rule: ${selector}`);
	return match.style;
}

describe("Code transcript visual contract", () => {
	it("keeps the dense Code transcript treatment scoped away from Chat", () => {
		expect(tokens).toContain("--content-font-size: 15px;");
		expect(tokens).toContain("--code-body-size: var(--content-font-size);");
		expect(tokens).toContain("--code-meta-size: calc(var(--content-font-size) - 1px);");
		expect(tokens).toContain("--code-mono-size: calc(var(--content-font-size) - 2px);");
		expect(css).toContain(
			".transcript-code .transcript-scroll { padding: 18px max(24px, calc((100% - var(--conversation-width)) / 2)) 28px; }",
		);
		expect(rule(".transcript-code .code-transcript-turn").width).toBe("100%");
		expect(rule(".transcript-code :is(.code-turn-answer, .code-turn-status)").fontFamily).toBe(
			"var(--code-prose-font)",
		);
		expect(rule(".transcript-code .code-command-output").maxHeight).toBe("310px");
		expect(rule(".transcript-code .code-execution-card").borderRadius).toBe("var(--radius-control)");
	});

	it("uses neutral shared surfaces and separated Code Markdown table cells", () => {
		expect(tokens).toContain("--app-bg: #121212");
		expect(tokens).toContain("--panel: #181818");
		expect(rule(".message-user").background).toBe("var(--surface-06)");
		expect(rule(".transcript-code .code-turn-user > .code-turn-user-bubble").background).toBe("var(--surface-06)");
		expect(rule(".transcript-code :is(.code-turn-answer, .code-turn-status) table").borderCollapse).toBe("separate");
		expect(rule(".transcript-code :is(.code-turn-answer, .code-turn-status) table").borderSpacing).toBe("2px");
		expect(rule(".transcript-code :is(.code-turn-answer, .code-turn-status) :is(th, td)").borderWidth).toBe("0px");
	});

	it("keeps Markdown status headings at the compact Code scale", () => {
		expect(rule(".transcript-code :is(.code-turn-answer, .code-turn-status) h2").fontSize).toBe("1.16em");
	});

	it("slides transcript disclosures from the caret with a height drawer", () => {
		expect(css).toContain("details:has(> .transcript-drawer)::details-content");
		expect(css).toContain("content-visibility: visible");
		expect(rule(".transcript-drawer").display).toBe("grid");
		expect(rule(".transcript-drawer").gridTemplateRows).toBe("0fr");
		expect(rule(".transcript-drawer").transition).toContain("grid-template-rows 280ms");
		expect(rule('.transcript-drawer[data-open="true"]').gridTemplateRows).toBe("1fr");
		expect(rule(".transcript-drawer > *").transform).toBe("translateY(-12px)");
		expect(rule('.transcript-drawer[data-open="true"] > *').transform).toBe("none");
		expect(rule(".thinking-preview").maxHeight).toBe("10.5em");
		expect(rule(".thinking-preview").overflow).toBe("hidden");
		expect(css).not.toContain(".execution-chain-content.is-capped");
	});

	it("slides the latest user bubble in from the right and respects reduced motion", () => {
		expect(
			rule(".turn-user.is-entering .message-user, .transcript-code .code-turn-user.is-entering > div").animation,
		).toBe("user-message-enter 260ms cubic-bezier(.16, 1, .3, 1) both");
		expect(css).toContain(
			"@keyframes user-message-enter { from { opacity: 0; transform: translateX(12px); } to { opacity: 1; transform: none; } }",
		);
		expect(css).toContain(
			':root[data-motion="reduced"] .turn-user.is-entering .message-user, :root[data-motion="reduced"] .transcript-code .code-turn-user.is-entering > div',
		);
	});

	it("scales raw Markdown HTML with the selected content size", () => {
		expect(rule(".markdown-raw-html").fontSize).toBe("var(--code-mono-size)");
	});

	it("keeps plan document scrolling in the side panel", () => {
		const preview = rule(".plan-preview-body");
		expect(preview.minHeight).toBe("0px");
		expect(preview.overflow).toBe("auto");
	});

	it("keeps only the latest answer actions visible before hover", () => {
		expect(rule(".turn-actions").opacity).toBe("0");
		expect(rule(".turn-answer-actions").position).toBe("static");
		expect(rule(".turn-answer-actions.is-latest").opacity).toBe("1");
		expect(rule(".turn-answer-actions.is-latest").pointerEvents).toBe("auto");
		expect(css).toContain(".turn-user:hover .turn-actions, .code-turn-user:hover .turn-actions");
		expect(css).toContain("[data-transcript-answer]:hover ~ .turn-actions");
		expect(css).toContain(".transcript-turn:hover .turn-answer-actions");
		expect(css).toContain(".code-transcript-turn:hover .turn-answer-actions");
		expect(css).toContain(".transcript-turn:focus-within .turn-answer-actions");
		expect(css).toContain(".code-transcript-turn:focus-within .turn-answer-actions");
		expect(css).toContain(".turn-actions:focus-within");
	});

	it("rolls the Code execution title vertically and disables the leave layer under reduced motion", () => {
		expect(rule(".code-execution-title-enter").animation).toBe("code-title-enter 180ms ease");
		expect(rule(".code-execution-title-leave").position).toBe("absolute");
		expect(css).toContain(
			"@keyframes code-title-leave { from { translate: 0 0; opacity: 1; } to { translate: 0 100%; opacity: 0; } }",
		);
		expect(css).toContain(':root[data-motion="reduced"] .code-execution-title-leave { display: none; }');
	});
});
