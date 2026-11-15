// @vitest-environment jsdom
/// <reference lib="dom" />

import { describe, expect, it } from "vitest";
import { readAppStyles } from "./read-app-styles.ts";

const css = readAppStyles();
const style = document.createElement("style");
style.textContent = css;
document.head.append(style);
const rules = Array.from(style.sheet?.cssRules ?? []) as CSSStyleRule[];

function rule(selector: string): CSSStyleDeclaration {
	const match = rules.find((candidate) => candidate.selectorText === selector);
	if (!match) throw new Error(`Missing CSS rule: ${selector}`);
	return match.style;
}

describe("Plugin Center visual contract", () => {
	it("matches the scheduled-task content width and density", () => {
		expect(css).toContain(
			"input:focus-visible, textarea:focus-visible, select:focus-visible { outline: 1px solid var(--focus); outline-offset: -1px; }",
		);
		expect(rule(".plugins-catalog-page").overflowY).toBe("auto");
		expect(rule(".plugins-full-list").overflowY).toBe("auto");
		expect(rule(".plugins-full-list:has(.plugins-catalog-message)").borderColor).toBe("transparent");
		expect(rule(".plugins-detail-page").overflowY).toBe("auto");
		expect(css).toContain(
			".plugins-page-header, .plugins-section-switch-row, .plugins-list-controls, .plugins-full-list { width: min(var(--collection-width), 100%);",
		);
		expect(rule(".plugins-detail-grid").gridTemplateColumns).toBe("minmax(0, 1fr) 320px");
		expect(rule(".plugins-page-header h1").fontSize).toBe(rule(".scheduled-tasks-header h1").fontSize);
		expect(rule(".plugins-new-trigger, .plugins-new-btn").height).toBe("var(--control-height)");
		expect(rule(".plugins-new-trigger, .plugins-new-btn").minWidth).toBe("112px");
		expect(rule(".plugins-reload").height).toBe("var(--control-height)");
		expect(rule(".plugins-reload").display).toBe("inline-flex");
		expect(rule(".plugins-section-switch").height).toBe("var(--control-height)");
		expect(rule(".plugins-search").height).toBe("var(--control-height)");
		expect(rule(".plugins-list-row").minHeight).toBe("64px");
		expect(rule(".plugins-row-icon").width).toBe("36px");
		expect(rule(".plugins-detail-actions button").minHeight).toBe("var(--control-height)");
		expect(rule(".plugins-detail-document").fontSize).toBe("var(--font-size-sm)");
		expect(rule(".plugins-detail-document pre").overflowX).toBe("auto");
		expect(rule(".scheduled-tasks-empty").minHeight).toBe("240px");
		expect(rule(".scheduled-tasks-empty-icon").width).toBe("64px");
		expect(rule(".scheduled-task-loading").minHeight).toBe("240px");
		expect(rule(".plugins-catalog-message").minHeight).toBe("240px");
		expect(rule(".plugins-detail-loading, .plugins-detail-load-error").minHeight).toBe("240px");
		expect(rule(".plugins-detail-page > *").width).toBe("min(var(--collection-detail-width), 100%)");
		expect(rule(".plugins-detail-note").width).toBe("min(var(--collection-detail-width), 100%)");
		expect(rule(".plugins-detail-error").width).toBe("min(var(--collection-detail-width), 100%)");
		expect(css).toContain(
			".mcp-dialog { position: relative; width: min(var(--dialog-width-large), calc(100vw - 48px));",
		);
		expect(rule(".mcp-dialog").borderRadius).toBe("var(--radius-dialog)");
		expect(rule(".mcp-dialog").background).toBe("var(--panel-raised)");
		expect(rule(".mcp-dialog h2").fontSize).toBe("var(--dialog-title-size)");
		expect(rule(".mcp-dialog label").fontSize).toBe("var(--font-size-xs)");
		expect(rule('.mcp-dialog input:not([type="checkbox"]), .mcp-dialog select, .mcp-dialog textarea').fontSize).toBe(
			"var(--control-font-size)",
		);
		expect(rule('.mcp-dialog input:not([type="checkbox"]), .mcp-dialog select').height).toBe("var(--control-height)");
		expect(rule(".skill-create-methods > button").minHeight).toBe("72px");
		expect(rule(".skill-create-methods strong").fontSize).toBe("var(--font-size-sm)");
		expect(rule(".skill-create-methods small").fontSize).toBe("var(--font-size-xs)");
		expect(rule(".skill-create-github").gridTemplateColumns).toBe("");
		expect(rule(".skill-create-folder").height).toBe("var(--control-height)");
		expect(rule(".skill-upload-dropzone").minHeight).toBe("174px");
		expect(css).toContain("@media (max-width: 920px)");
		expect(css).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(css).not.toContain("green");
	});

	it("ensures checkbox styles in partial notice override mcp-dialog label", () => {
		expect(rule(".mcp-dialog .plugins-partial-checkbox").display).toBe("flex");
		expect(rule(".mcp-dialog .plugins-partial-checkbox").alignItems).toBe("center");
		expect(rule('.mcp-dialog .plugins-partial-checkbox input[type="checkbox"]').flex).toMatch(/(none|0 0 auto)/);
		expect(rule('.mcp-dialog .plugins-partial-checkbox input[type="checkbox"]').width).toBe("var(--choice-size)");
		expect(rule('.mcp-dialog .plugins-partial-checkbox input[type="checkbox"]').height).toBe("var(--choice-size)");
		expect(rule(".plugins-partial-checkbox span").minWidth).toBe("0px");
	});
});
