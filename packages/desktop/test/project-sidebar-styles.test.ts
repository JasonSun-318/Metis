// @vitest-environment jsdom
/// <reference lib="dom" />

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readAppStyles } from "./read-app-styles.ts";

const css = readAppStyles();
const tokens = readFileSync(path.join(process.cwd(), "src/renderer/styles/tokens.css"), "utf8");

let cachedRules: CSSStyleRule[] | null = null;
function getRules(): CSSStyleRule[] {
	if (cachedRules) return cachedRules;
	const style = document.createElement("style");
	style.textContent = css;
	document.head.replaceChildren(style);
	cachedRules = Array.from(style.sheet?.cssRules ?? []) as CSSStyleRule[];
	return cachedRules;
}

function rule(selector: string): CSSStyleDeclaration {
	const match = getRules().find((candidate) => candidate.selectorText === selector);
	if (!match) throw new Error(`Missing CSS rule: ${selector}`);
	return match.style;
}

describe("Project sidebar motion", () => {
	it("routes Chat and Code prose fonts and reduced motion through root preferences", () => {
		expect(css).toContain("font-family: var(--chat-prose-font)");
		expect(css).toContain("font-family: var(--code-prose-font)");
		expect(css).toContain(':root[data-motion="reduced"]');
		expect(css).not.toContain(".turn-answer { color: var(--text-27); font-family: ui-serif");
	});

	it("uses neutral hover states and token-driven depth on selected items", () => {
		const hover = rule(
			".session-row:hover > .session-button:not(:disabled), .session-row:focus-within > .session-button:not(:disabled)",
		);
		expect(hover.background).toBe("var(--panel-hover)");
		expect(hover.boxShadow).toBe("");
		const active = rule('.session-button[aria-current="page"]');
		expect(active.background).toBe("var(--panel-selected)");
		expect(active.boxShadow).toBe("var(--sidebar-selected-shadow)");
		const activeInteraction = rule(
			'.session-row:hover > .session-button[aria-current="page"], .session-row:focus-within > .session-button[aria-current="page"]',
		);
		expect(activeInteraction.background).toBe("var(--panel-selected)");
		expect(activeInteraction.boxShadow).toBe("var(--sidebar-selected-shadow)");
		const action = rule(
			'.session-actions > button:hover:not(:disabled), .session-actions > button[aria-expanded="true"]',
		);
		expect(action.background).toBe("var(--surface-18)");
		expect(action.boxShadow).toBe("");
		expect(rule(".composer-add-menu, .composer-skill-menu, .session-action-menu").boxShadow).toBe(
			"var(--overlay-shadow)",
		);
		expect(rule(".mode-switch").boxShadow).toBe("var(--mode-switch-track-shadow)");
		expect(rule(".mode-switch-indicator").background).toBe("var(--mode-switch-active)");
		expect(rule(".mode-switch-indicator").boxShadow).toBe("var(--mode-switch-shadow)");
		expect(rule(".new-task-button, .sidebar-nav-button").height).toBe("32px");
		expect(rule(".session-button").height).toBe("32px");
		expect(rule(".project-heading").height).toBe("32px");
		expect(rule('.session-sidebar[data-space="work"] .session-motion-item + .session-motion-item').marginTop).toBe(
			"2px",
		);
		expect(css).toContain('.project-list[data-scroll-fade="true"]');
		const indicator = rule(".sidebar-selection-indicator");
		expect(indicator.background).toBe("var(--panel-selected)");
		expect(indicator.boxShadow).toBe("var(--sidebar-selected-shadow)");
		expect(indicator.transition).toContain("transform");
		expect(css).toContain(':root[data-motion="reduced"] .sidebar-selection-indicator { transition: none; }');
		expect(tokens).toContain("--shadow: 0 1px 3px rgb(0 0 0 / 12%);");
	});

	it("routes visible shadows through the shared surface or overlay theme tokens", () => {
		const values = [...css.matchAll(/box-shadow:\s*([^;}]+)/g)].map((match) => match[1].trim());
		expect(
			values.every(
				(value) =>
					value === "none" ||
					value === "var(--shadow)" ||
					value === "var(--shadow-float)" ||
					value === "var(--overlay-shadow)" ||
					value === "var(--mode-switch-shadow)" ||
					value === "var(--mode-switch-track-shadow)" ||
					value === "var(--sidebar-selected-shadow)",
			),
		).toBe(true);
		expect(tokens).toContain("--overlay-shadow: 0 10px 24px rgb(0 0 0 / 28%), 0 1px 4px rgb(0 0 0 / 18%);");
	});

	it("keeps flat navigation and titlebar hover states shadow-free", () => {
		for (const selector of [
			".new-task-button:hover:not(:disabled), .sidebar-nav-button:hover:not(:disabled)",
			".project-heading:hover:not(:disabled)",
			".session-row:hover > .session-button:not(:disabled)",
			".workspace-titlebar .sessions-sidebar-toggle-fixed:hover, .workspace-titlebar .tool-add-trigger:hover, .workspace-titlebar .session-add-trigger:hover",
		]) {
			const start = css.indexOf(selector);
			const hoverRule = css.slice(start, css.indexOf("}", start) + 1);
			expect(hoverRule).not.toContain("box-shadow");
			expect(hoverRule).not.toContain("translateY");
		}
	});

	it("matches the nested session grouping menu geometry and neutral palette", () => {
		expect(rule(".session-grouping-label").top).toBe("10px");
		expect(rule(".session-grouping-label").left).toBe("10px");
		expect(rule(".session-grouping-label").height).toBe("28px");
		expect(rule(".session-grouping-control").top).toBe("10px");
		expect(rule(".session-grouping-control").right).toBe("2px");
		expect(rule(".session-grouping-trigger").width).toBe("28px");
		expect(rule(".session-grouping-trigger").height).toBe("28px");
		expect(rule(".session-grouping-menu").background).toBe("var(--menu-bg)");
		expect(rule(".session-grouping-menu").boxShadow).toBe("var(--overlay-shadow)");
		expect(rule(".session-grouping-menu").display).toBe("grid");
		expect(rule(".session-grouping-menu > div > button").minHeight).toBe("var(--menu-item-height)");
		expect(rule(".session-grouping-menu-last").borderTop).toContain("var(--surface-12)");
		const taskHeading = rule(".loose-tasks h2");
		const scheduledHeading = rule(".scheduled-task-quick-list h2");
		expect(rule(".scheduled-task-quick-list").marginTop).toBe("20px");
		expect(rule(".scheduled-task-quick-open > i").minWidth).toBe("15px");
		expect(rule(".session-button-title i").width).toBe("6px");
		expect(rule(".session-button-title i").height).toBe("6px");
		const runningDot = rule(".session-button-title i.running");
		expect(runningDot.background).toBe("var(--run-running)");
		expect(runningDot.animation).toBe("session-running-pulse 1.4s ease-in-out infinite");
		for (const [state, background] of [
			["completed", "var(--success-dot)"],
			["failed", "var(--run-failed)"],
			["attention", "var(--attention)"],
		] as const) {
			const dot = rule(`.session-button-title i.${state}`);
			expect(dot.background).toBe(background);
			expect(dot.animation).toBe("session-running-pulse 1.4s ease-in-out infinite");
		}
		expect(css).toContain(
			':root[data-motion="reduced"] .session-button-title i.running, :root[data-motion="reduced"] .session-button-title i.completed, :root[data-motion="reduced"] .session-button-title i.failed, :root[data-motion="reduced"] .session-button-title i.attention { animation: none; opacity: 1; transform: none; }',
		);
		expect(scheduledHeading.margin).toBe(taskHeading.margin);
		expect(scheduledHeading.color).toBe(taskHeading.color);
		expect(scheduledHeading.fontSize).toBe(taskHeading.fontSize);
		expect(scheduledHeading.fontWeight).toBe(taskHeading.fontWeight);
	});

	it("draws a keyboard focus ring without replacing ordinary borders", () => {
		const button = rule("button:focus-visible, summary:focus-visible");
		const field = rule("input:focus-visible, textarea:focus-visible, select:focus-visible");
		const target = rule('a:focus-visible, [tabindex]:focus-visible, [contenteditable="true"]:focus-visible');
		for (const focus of [button, target]) {
			expect(focus.outline).toBe("2px solid var(--focus)");
			expect(focus.outlineOffset).toBe("2px");
		}
		expect(field.outline).toBe("1px solid var(--focus)");
		expect(field.outlineOffset).toBe("-1px");
		expect(
			rule(
				".session-button:focus-visible, .project-heading:focus-visible, .session-section-heading:focus-visible, .session-actions > button:focus-visible, .project-action-buttons > button:focus-visible",
			).outlineOffset,
		).toBe("-2px");
		expect(
			rule(".tool-tab-select:focus-visible, .tool-tab-close:focus-visible, .tool-tab-group-label:focus-visible")
				.outlineOffset,
		).toBe("-2px");
		expect(rule(".file-tree-row-select:focus-visible, .file-tree-name-input:focus-visible").outlineOffset).toBe(
			"-2px",
		);
		expect(rule(".file-search-field input:focus-visible").outlineOffset).toBe("-1px");
		expect(rule(".composer textarea:focus-visible, .composer .composer-editable-input:focus-visible").outline).toBe(
			"none",
		);
		expect(css).toContain(':root[data-focus-modality="keyboard"] .composer textarea:focus-visible');
		expect(rule(".file-search-field").border).toBe("1px solid var(--control-border)");
		expect(rule(".browser-address-field").border).toBe("1px solid var(--control-border)");
		expect(rule(".plugins-search").border).toBe("1px solid var(--control-border)");
		expect(rule(".composer").border).toBe("1px solid var(--border-strong)");
		expect(rule(".file-tree-empty").color).toBe("var(--text-muted)");
		expect(rule(".profile-eyebrow").color).toBe("var(--text-muted)");
		expect(rule(".profile-identity p").color).toBe("var(--text-muted)");
		expect(rule(".profile-heatmap-week > small").color).toBe("var(--text-muted)");
		expect(rule(".file-tree-menu button:disabled").color).toBe("var(--text-03)");
		expect(rule(".file-breadcrumbs span + span::before").color).toBe("var(--text-03)");
		expect(tokens).toContain("--text-03: #646464;");
		expect(tokens).toContain("--text-03: #949494;");
	});

	it("anchors the unified account menu to the full footer width", () => {
		expect(rule(".sidebar-footer").position).toBe("relative");
		expect(rule(".sidebar-footer .account-menu").position).toBe("static");
		const menu = rule(".account-menu-popover");
		expect(menu.position).toBe("absolute");
		expect(menu.left).toBe("0px");
		expect(menu.right).toBe("0px");
		expect(menu.width).toBe("auto");
		expect(menu.bottom).toBe("calc(100% + 8px)");
		expect(rule(".account-menu-item").height).toBe("var(--menu-item-height)");
	});

	it("shows profile avatars and matches the session action menu surface", () => {
		expect(rule(".account-mark").overflow).toBe("hidden");
		expect(rule(".account-mark img").objectFit).toBe("cover");
		expect(rule(".account-menu-name").textOverflow).toBe("ellipsis");
		const accountMenu = rule(".account-menu-popover");
		expect(accountMenu.background).toBe("var(--menu-bg)");
		expect(accountMenu.border).toContain("var(--border-strong)");
		expect(accountMenu.borderRadius).toBe("var(--radius-control)");
		expect(accountMenu.boxShadow).toBe("var(--overlay-shadow)");
		const hover = rule(".account-menu-item:hover, .account-menu-item:focus-visible");
		expect(hover.background).toBe("var(--menu-hover)");
		expect(hover.boxShadow).toBe("");
		expect(hover.outline).toBe("");
	});

	it("keeps the titlebar interactive controls outside the window drag region", () => {
		expect(css).toMatch(/\.workspace-titlebar\s*\{[^}]*-webkit-app-region:\s*drag/u);
		expect(css).toMatch(
			/\.workspace-titlebar \.tool-add-trigger, \.workspace-titlebar \.session-add-trigger\s*\{[^}]*-webkit-app-region:\s*no-drag/u,
		);
	});

	it("reveals row actions on interaction and slides sessions into a collapsed drawer", () => {
		expect(rule(".project-action-buttons").opacity).toBe("0");
		expect(rule(".project-action-buttons").pointerEvents).toBe("none");
		expect(rule(".project-actions").top).toBe("4px");
		expect(rule(".project-actions").right).toBe("4px");
		expect(rule(".project-action-buttons").height).toBe("24px");
		expect(rule(".project-action-buttons").gap).toBe("2px");
		expect(rule(".project-action-buttons > button").width).toBe("24px");
		expect(rule(".project-action-buttons > button").height).toBe("24px");
		expect(rule(".project-action-buttons > button").borderRadius).toBe("var(--radius-compact)");
		const projectAction = rule(
			'.project-action-buttons > button:hover:not(:disabled), .project-action-buttons > button[aria-expanded="true"]',
		);
		expect(projectAction.background).toBe("var(--surface-18)");
		expect(projectAction.boxShadow).toBe("");
		expect(
			rule(
				".project-heading:hover:not(:disabled), .project-heading:has(+ .project-actions:hover):not(:disabled), .project-heading:has(+ .project-actions:focus-within):not(:disabled)",
			).background,
		).toBe("var(--panel-hover)");
		expect(rule(".project-group:hover > .project-actions, .project-actions:focus-within").pointerEvents).toBe("auto");
		expect(
			rule(
				".project-heading:hover + .project-actions .project-action-buttons, .project-actions:hover .project-action-buttons, .project-actions:focus-within .project-action-buttons",
			).opacity,
		).toBe("1");
		expect(rule(".project-drawer").transition).toContain("grid-template-rows");
		expect(rule('.project-group[data-open="false"] > .project-drawer').gridTemplateRows).toBe("0fr");
		expect(rule('.project-group[data-open="false"] > .project-drawer > .project-sessions').transform).toContain(
			"translateY(-9px)",
		);
		expect(rule(".session-actions > button").opacity).toBe("0");
		expect(rule(".session-actions").pointerEvents).toBe("none");
		expect(rule(".session-actions > button").pointerEvents).toBe("auto");
		expect(rule(".session-actions").top).toBe("2px");
		expect(rule(".session-actions").right).toBe("2px");
		expect(rule(".session-actions > button").width).toBe("28px");
		expect(rule(".session-actions > button").height).toBe("28px");
		expect(rule(".session-actions > button").borderRadius).toBe("var(--radius-compact)");
		expect(
			rule(
				'.session-row:hover > .session-actions, .session-row:focus-within > .session-actions, .session-row:has(> .session-button[aria-current="page"]) > .session-actions, .session-actions:focus-within',
			).pointerEvents,
		).toBe("auto");
		const visibleAction = rule(
			'.session-row:hover > .session-actions > button, .session-row:focus-within > .session-actions > button, .session-row:has(> .session-button[aria-current="page"]) > .session-actions > button, .session-actions:focus-within > button',
		);
		expect(visibleAction.opacity).toBe("1");
		expect(visibleAction.transform).toBe("none");
		expect(rule(".session-action-menu").position).toBe("fixed");
		expect(rule(".project-action-menu").position).toBe("fixed");
		expect(rule('.session-actions[data-open="true"] > button').opacity).toBe("1");
		expect(rule('.project-actions[data-open="true"] .project-action-buttons').opacity).toBe("1");
	});

	it("uses token-driven pressed and busy feedback without moving or shadowing buttons", () => {
		const pressed = rule('button:not([aria-expanded="true"]):active:not(:disabled)');
		expect(pressed.background).toBe("var(--button-active-bg, var(--button-hover-bg))");
		expect(pressed.transform).toBe("");
		expect(pressed.boxShadow).toBe("");
		expect(rule('button[aria-busy="true"]').cursor).toBe("progress");
		expect(rule(".settings-primary-button").getPropertyValue("--button-active-bg")).toBe(
			"var(--button-primary-bg-active)",
		);
		expect(rule(".button-secondary").getPropertyValue("--button-active-bg")).toBe(
			"var(--button-secondary-bg-active)",
		);
		expect(tokens).toContain("--button-primary-bg-active: #d9d9d9;");
		expect(tokens).toContain("--button-primary-bg-active: #525252;");
		expect(tokens.match(/--button-secondary-bg-active: var\(--surface-10\);/g)).toHaveLength(1);
	});

	it("keeps settings surfaces quiet and their entry transitions consistent", () => {
		expect(rule(".settings-card").border).toBe("1px solid var(--border-weak)");
		expect(rule(".settings-page-scroll .profile-activity").border).toBe("1px solid var(--border-weak)");
		expect(rule(".settings-page-scroll .profile-details > section").borderWidth).toBe("0px");
		expect(rule(".settings-page-scroll .profile-details > section + section").borderLeft).toBe(
			"1px solid var(--border-weak)",
		);
		expect(rule(".profile-activity-view, .profile-usage-view").animation).toBe(
			"profile-tab-enter var(--motion-duration-control) var(--motion-ease-out) both",
		);
		expect(css).not.toContain(".account-menu-popover:not([hidden])");
	});
});
