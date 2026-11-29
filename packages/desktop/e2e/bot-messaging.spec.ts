import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";
import { launchPermissionApp } from "./fixtures/permission-app.ts";

test("follows independent broadcast replies and previews a received file in the Bot conversation", async () => {
	test.setTimeout(90_000);
	let recipients: string[] = [];
	const app = await launchPermissionApp({
		seed: async ({ projectDir }) => writeFile(join(projectDir, "brief.txt"), "Original Bot attachment"),
		tools: (text) =>
			text.includes("case-send-to-reviewers")
				? {
						name: "send_bot_message",
						arguments: { recipientBotIds: recipients, text: "Review attached brief", paths: ["brief.txt"] },
					}
				: undefined,
	});
	const { page } = app;
	try {
		const names = ["Coordinator", "Reviewer", "Editor"];
		const bots = await page.evaluate(
			async ({ cwd, names }) => {
				const api = (globalThis as unknown as { metis: MetisDesktopApi }).metis;
				const ids = [];
				for (const name of names) {
					const { bot } = await api.createBot({
						requestId: crypto.randomUUID(),
						cwd,
						name,
						appearance: { shape: "hex", color: "#efefff" },
						greeting: "Ready",
					});
					ids.push(bot.botId);
				}
				return ids;
			},
			{ cwd: app.projectDir, names },
		);
		recipients = bots.slice(1);
		await page.getByRole("button", { name: "Bot", exact: true }).click();
		const open = (name: string) =>
			page.locator(".bot-session-row").getByRole("button", { name, exact: true }).click();
		await open("Coordinator");
		await app.submit("case-send-to-reviewers");
		const userBubble = page
			.locator(".bot-transcript-turn .message-user:visible")
			.filter({ hasText: "case-send-to-reviewers" });
		const initialBackground = await userBubble.evaluate((el) => getComputedStyle(el).backgroundColor);
		await page.evaluate(
			async (botId) =>
				(globalThis as unknown as { metis: MetisDesktopApi }).metis.updateBot({
					requestId: crypto.randomUUID(),
					botId,
					changes: { color: { expected: "#efefff", value: "#352a70" } },
				}),
			bots[0]!,
		);
		await expect
			.poll(() => userBubble.evaluate((el) => getComputedStyle(el).backgroundColor))
			.not.toBe(initialBackground);
		const notices = page.locator(".bot-peer-notice:visible");
		await expect(notices).toHaveCount(2, { timeout: 45_000 });
		const dialog = page.getByRole("dialog");
		for (const name of names.slice(1)) {
			await notices.filter({ hasText: "Exchanged 2 messages" }).filter({ hasText: name }).click();
			await expect(dialog).toHaveAccessibleName(`Coordinator · ${name}`);
			await expect(dialog.locator(".bot-peer-history-scroll > article")).toHaveCount(2);
			await expect(dialog.locator("article[data-selected]")).toContainText("In reply to Review attached brief");
			await expect(
				dialog.locator(".bot-peer-history-scroll > article").first().getByTitle("brief.txt"),
			).toBeVisible();
			await expect(dialog.getByText(name === "Editor" ? "Reviewer" : "Editor", { exact: true })).toHaveCount(0);
			await page.keyboard.press("Escape");
		}
		await open("Reviewer");
		await expect(notices).toHaveCount(2);
		await notices.filter({ hasText: "Message from" }).click();
		await dialog.getByRole("button", { name: "Preview", exact: true }).click();
		await expect(page.getByRole("heading", { name: "File preview", exact: true })).toBeVisible();
		await expect(page.locator(".universal-previewer:visible")).toContainText("Original Bot attachment");
		await page.getByRole("button", { name: "Back to Bot profile" }).click();
		await expect(page.getByRole("navigation", { name: "Bot settings" })).toBeVisible();
	} finally {
		await app.close();
	}
});
