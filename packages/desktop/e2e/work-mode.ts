import type { Page } from "@playwright/test";

export async function selectWorkMode(page: Page, mode: "chat" | "code"): Promise<void> {
	await page.locator(".account-menu-trigger").click();
	await page.locator(".account-menu-popover .account-menu-item").first().click();
	await page.locator('[data-settings-page="general"]').click();
	await page
		.locator(".work-mode-segmented button")
		.nth(mode === "chat" ? 0 : 1)
		.click();
	await page.locator(".settings-close-button").click();
}
