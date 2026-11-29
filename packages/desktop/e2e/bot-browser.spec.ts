import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";
import { launchPermissionApp } from "./fixtures/permission-app.ts";
import { listen } from "./packaged-app-harness.ts";

test("opens the same Bot browser from a preview and returns without losing the page or chat draft", async () => {
	test.setTimeout(90_000);
	const app = await launchPermissionApp({ tools: () => undefined });
	const { page } = app;
	const site = createServer((_request, response) => {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end('<title>Browser notebook</title><input aria-label="Note">');
	});
	try {
		const url = `http://127.0.0.1:${await listen(site)}/notebook`;
		await page
			.context()
			.route("https://www.google.com/**", (route) =>
				route.fulfill({ contentType: "text/html", body: "<title>Google</title><main>Google</main>" }),
			);
		await page.evaluate(async (cwd) => {
			const api = (globalThis as unknown as { metis: MetisDesktopApi }).metis;
			await api.createBot({ requestId: crypto.randomUUID(), cwd, name: "Navigator", greeting: "Hello" });
		}, app.projectDir);
		await page.getByRole("button", { name: "Bot", exact: true }).click();
		await page.locator(".bot-session-row").getByRole("button", { name: "Navigator", exact: true }).click();
		const composer = page.locator("#composer-input:visible");
		await composer.fill("Keep my draft");
		await page.getByRole("button", { name: "Open Navigator bot profile" }).click();
		const profile = page.locator(".bot-profile-panel:visible");
		await profile.getByRole("button", { name: "Browser", exact: true }).click();
		const card = profile.locator(".bot-browser-preview");
		await expect(card).toHaveCount(1);
		await expect(page.getByRole("textbox", { name: "Browser address" })).toHaveCount(0);
		await card.click();
		const expanded = page.getByRole("dialog");
		const address = expanded.getByRole("textbox", { name: "Browser address" });
		await expect(address).toHaveValue(/^https:\/\/www\.google\.com\//);
		await address.fill(url);
		await address.press("Enter");
		const nativePages = () =>
			page
				.context()
				.browser()!
				.contexts()
				.flatMap((context) => context.pages())
				.filter((candidate) => candidate.url() === url);
		await expect.poll(() => nativePages().length).toBe(1);
		const native = nativePages()[0]!;
		await native.getByRole("textbox", { name: "Note" }).fill("Keep this page");
		await expanded.getByRole("button", { name: "Back to browser previews" }).focus();
		await page.keyboard.press("Escape");
		await expect(expanded).toHaveCount(0);
		await expect(card).toHaveText("Browser notebook");
		await expect(card.locator("img")).toBeVisible();
		expect(await card.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
		await card.click();
		await expect(expanded).toBeVisible();
		const back = expanded.getByRole("button", { name: "Back to browser previews" });
		const headerBounds = await back.boundingBox();
		const pageBounds = await expanded.locator(".browser-view-anchor").boundingBox();
		expect(pageBounds!.y).toBeGreaterThanOrEqual(headerBounds!.y + headerBounds!.height);
		await expect(native.getByRole("textbox", { name: "Note" })).toHaveValue("Keep this page");
		expect(nativePages()).toHaveLength(1);
		await expanded.getByRole("button", { name: "Back to browser previews" }).click();
		await page.getByRole("button", { name: "Back to Bot profile" }).click();
		await expect(profile.getByRole("navigation", { name: "Bot settings" })).toBeVisible();
		await profile.getByRole("button", { name: "Browser", exact: true }).click();
		await expect(card).toHaveText("Browser notebook");
		await page.getByRole("button", { name: "Hide tools sidebar" }).click();
		await expect(profile).toHaveCount(0);
		await expect(composer).toHaveText("Keep my draft");
	} finally {
		site.closeAllConnections();
		site.close();
		await app.close();
	}
});
