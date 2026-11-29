// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { readAppStyles } from "./read-app-styles.ts";

const css = readAppStyles();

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

describe("Settings visual states", () => {
	it("centers the settings modal on macOS and below the Windows title strip", () => {
		expect(rule(':root[data-platform="win32"] .settings-backdrop').top).toBe("32px");
		expect(rule(':root[data-platform="win32"] .settings-dialog').maxHeight).toBe("calc(100vh - 64px)");
		expect(css).toMatch(/\.settings-dialog\s*\{[^}]*width:\s*clamp\(680px,\s*84vw,\s*1200px\)/);
		expect(css).toMatch(/\.settings-dialog\s*\{[^}]*height:\s*clamp\(540px,\s*84vh,\s*860px\)/);
		expect(css).toMatch(
			/\.settings-dialog\s*\{[^}]*grid-template-columns:\s*clamp\(192px,\s*20%,\s*232px\)\s+minmax\(0,\s*1fr\)/,
		);
		expect(rule(".settings-dialog").borderRadius).toBe("var(--radius-dialog)");
		expect(rule(".settings-dialog").boxShadow).toBe("var(--shadow-float)");
		expect(rule(".settings-close-button").width).toBe("var(--control-icon-size)");
		expect(rule(".settings-close-button").height).toBe("var(--control-icon-size)");
		expect(css).toContain("@media (max-width: 680px)");
		expect(css).toContain("@container settings-main (min-width: 780px)");
	});

	it("uses dimmed modal backdrop and a flatter content hierarchy", () => {
		expect(rule(".settings-backdrop").background).toBe("var(--overlay-dim)");
		expect(rule(".settings-backdrop").padding).toBe("20px 16px");
		expect(rule(".model-provider-grid").gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
		expect(rule(".usage-detail-card").borderWidth).toBe("0px");
		expect(rule(".usage-detail-card").borderRadius).toBe("0px");
		expect(rule(".usage-detail-card").background).toBe("transparent");
		expect(rule(".usage-detail-card").padding).toBe("var(--space-4) var(--space-16)");
		expect(rule(".model-settings-card small").color).toBe("var(--text-10)");
		expect(rule(".usage-table-wrap table").color).toBe("var(--text-14)");
		expect(rule(".usage-chart-axis").color).toBe("var(--text-10)");
		expect(rule(".usage-chart-axis").fontSize).toBe("var(--font-size-2xs)");
		expect(rule(".usage-detail-card li small").color).toBe("var(--text-09)");
		expect(rule(".memory-history-meta").color).toBe("var(--text-10)");
		expect(rule(".profile-section-heading small").color).toBe("var(--text-09)");
		expect(rule(".profile-section-heading small").fontSize).toBe("var(--font-size-2xs)");
	});

	it("lists Memory history as flat rows inside one shared surface", () => {
		expect(rule(".memory-history-list").listStyle).toBe("none");
		expect(rule(".memory-history-row").borderTop).toBe("1px solid var(--border-weak)");
		expect(rule(".memory-history-row:first-child").borderTop).toBe("0px");
		expect(rule(".memory-history-target").color).toBe("var(--text-26)");
	});

	it("keeps API key text clear of the reveal control", () => {
		const style = document.createElement("style");
		style.textContent = css;
		document.head.append(style);
		const page = document.createElement("div");
		page.className = "settings-page";
		page.innerHTML =
			'<div class="web-search-api-key-field"><input type="text"><button class="web-search-api-key-reveal"></button></div>';
		document.body.append(page);

		const input = page.querySelector("input")!;
		const reveal = page.querySelector("button")!;
		expect(Number.parseFloat(getComputedStyle(input).paddingRight)).toBeGreaterThan(
			Number.parseFloat(getComputedStyle(reveal).width),
		);
		expect(getComputedStyle(reveal).backgroundColor).not.toBe("transparent");
	});

	it("scopes Auto command allowlist styles and avoids global form selectors", () => {
		const style = document.createElement("style");
		style.textContent = css;
		document.head.replaceChildren(style);
		const selectors = Array.from(style.sheet?.cssRules ?? [])
			.filter((candidate): candidate is CSSStyleRule => candidate instanceof CSSStyleRule)
			.map((candidate) => candidate.selectorText);
		expect(selectors.some((selector) => selector.startsWith(".auto-command-allowlist-page"))).toBe(true);
		expect(
			selectors
				.filter((selector) => selector.includes("auto-command-allowlist"))
				.every(
					(selector) =>
						selector.includes(".auto-command-allowlist-page") ||
						selector.includes(".auto-command-allowlist-section"),
				),
		).toBe(true);
	});

	it("renders the Auto command allowlist as one card with switch, chips, and banners", () => {
		expect(
			rule(":is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-form")
				.padding,
		).toBe("var(--space-12) var(--space-16)");
		expect(
			rule(
				':is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-form input[type="text"]',
			).flex,
		).toBe("1 1 0%");
		expect(
			rule(
				":is(.auto-command-allowlist-page, .auto-command-allowlist-section, .permission-auto-approval) .auto-command-allowlist-toggle",
			).display,
		).toBe("inline-flex");
		expect(
			rule(
				":is(.auto-command-allowlist-page, .auto-command-allowlist-section, .permission-auto-approval) .auto-command-allowlist-toggle-track",
			).width,
		).toBe("var(--switch-width)");
		expect(
			rule(
				":is(.auto-command-allowlist-page, .auto-command-allowlist-section, .permission-auto-approval) .auto-command-allowlist-toggle-track",
			).height,
		).toBe("var(--switch-height)");
		expect(
			rule(
				":is(.auto-command-allowlist-page, .auto-command-allowlist-section, .permission-auto-approval) .auto-command-allowlist-toggle input:checked + .auto-command-allowlist-toggle-track",
			).background,
		).toBe("var(--accent)");
		expect(
			rule(":is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-rules")
				.borderTop,
		).toBe("1px solid var(--border-weak)");
		expect(
			rule(":is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-chip")
				.borderRadius,
		).toBe("var(--radius-full)");
		expect(
			rule(
				":is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-chip > button",
			).borderRadius,
		).toBe("var(--radius-full)");
		expect(
			rule(":is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-empty")
				.justifyItems,
		).toBe("center");
		expect(
			rule(":is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-footer")
				.borderTop,
		).toBe("1px solid var(--border-weak)");
		expect(
			rule(":is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-add-all")
				.justifySelf,
		).toBe("start");
		expect(
			rule(":is(.auto-command-allowlist-page, .auto-command-allowlist-section) .auto-command-allowlist-info svg")
				.color,
		).toBe("var(--text-14)");
	});

	it("standardizes settings control heights, grouped cards, and removes negative row margins", () => {
		const settingsPageRule = rule(".settings-page");
		expect(settingsPageRule.getPropertyValue("--settings-control-h").trim()).toBe("32px");
		expect(settingsPageRule.getPropertyValue("--settings-icon-btn").trim()).toBe("28px");

		const settingsCardRule = rule(".settings-card");
		expect(settingsCardRule.border).toBe("1px solid var(--border-weak)");
		expect(settingsCardRule.borderRadius).toBe("var(--radius-card)");
		expect(settingsCardRule.background).toBe("var(--surface-02)");
		expect(css).not.toMatch(/\.settings-page\s+\.settings-card\s*\{[^}]*background:\s*transparent/);

		const browserNavRowRule = rule(".browser-settings-nav-row");
		expect(browserNavRowRule.width).toBe("100%");
		expect(browserNavRowRule.margin).toBe("0px");

		const memoryManageRowRule = rule(".memory-manage-row");
		expect(memoryManageRowRule.width).toBe("100%");
		expect(memoryManageRowRule.margin).toBe("0px");
	});
});
