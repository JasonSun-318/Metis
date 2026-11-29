import { expect, test } from "@playwright/test";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";
import { launchPermissionApp } from "./fixtures/permission-app.ts";

test("configures extensions from the Bot sidebar and keeps bots in the same folder independent", async () => {
	test.setTimeout(120_000);
	const app = await launchPermissionApp({ tools: () => undefined });
	const { page } = app;
	try {
		await page.evaluate(async (cwd) => {
			const api = (globalThis as unknown as { metis: MetisDesktopApi }).metis;
			for (const name of ["Assistant A", "Assistant B"]) {
				await api.createBot({ requestId: crypto.randomUUID(), cwd, name, greeting: "Hello" });
			}
			await api.upsertMcpServer({
				cwd: null,
				scope: "user",
				name: "work-docs",
				server: { transport: "http", url: "http://127.0.0.1/docs", enabled: false },
				expectedRevision: null,
				requestId: crypto.randomUUID(),
			});
			await api.upsertHook({
				hook: {
					id: "work-hook",
					name: "Work reminder",
					enabled: false,
					event: "Stop",
					runMode: "process",
					command: "echo",
				},
			});
		}, app.projectDir);

		await page.getByRole("button", { name: "Bot", exact: true }).click();
		async function openBot(name: string) {
			await page.locator(".bot-session-row").getByRole("button", { name, exact: true }).click();
			await page.getByRole("button", { name: `Open ${name} bot profile`, exact: true }).click();
		}
		const panel = page.locator(".tool-sidebar .bot-profile-panel");
		const back = page.getByRole("button", { name: "Back to Bot profile" });
		async function importFromWork(kind: "Skill" | "MCP" | "Hook", label: string) {
			await panel.getByRole("button", { name: "Import from Work" }).click();
			const dialog = page.getByRole("dialog", { name: "Import from Work" });
			await dialog.getByRole("button", { name: kind, exact: true }).click();
			await page.getByRole("listbox", { name: kind, exact: true }).getByRole("option", { name: label }).click();
			await dialog.getByRole("button", { name: "Import", exact: true }).click();
		}

		await openBot("Assistant A");
		await panel.getByRole("button", { name: "Skill", exact: true }).click();
		await expect(panel.getByText("No Skills configured yet.")).toBeVisible();
		await panel.getByRole("button", { name: "New Skill", exact: true }).first().click();
		await page.getByRole("dialog").getByRole("button", { name: "Custom", exact: true }).click();
		const editor = page.getByRole("dialog");
		await editor.getByLabel("Skill name").fill("private-notes");
		await editor.getByLabel("Description").fill("Assistant A notes");
		await editor.getByLabel("Instructions").fill("Keep notes in a short list.");
		await editor.getByRole("button", { name: "Create", exact: true }).click();
		await expect(panel.getByRole("heading", { name: "private-notes", exact: true })).toBeVisible();
		await panel.getByRole("button", { name: "Disable", exact: true }).click();
		await expect(panel.getByRole("button", { name: "Enable", exact: true })).toBeVisible();
		await panel.getByRole("button", { name: "Back to Skills", exact: true }).click();
		await importFromWork("Skill", "metis-markdown");
		await expect(panel.getByRole("option", { name: "metis-markdown", exact: true })).toBeVisible();

		await back.click();
		await panel.getByRole("button", { name: "Hook", exact: true }).click();
		await expect(panel.getByText("No Hooks configured yet.")).toBeVisible();
		await panel.getByRole("button", { name: "New Hook", exact: true }).first().click();
		const hookEditor = page.getByRole("dialog", { name: "New Hook", exact: true });
		await page.setViewportSize({ width: 720, height: 620 });
		const event = hookEditor.getByRole("button", { name: "Event", exact: true });
		await expect(event).toBeInViewport({ ratio: 1 });
		await event.click();
		await expect(page.getByRole("listbox", { name: "Event" })).toBeInViewport({ ratio: 1 });
		await page.keyboard.press("Escape");
		await hookEditor.getByLabel("Hook name", { exact: true }).fill("Private reminder");
		await hookEditor.getByLabel("Command", { exact: true }).fill("echo");
		await hookEditor.getByRole("button", { name: "Create", exact: true }).click();
		await page.setViewportSize({ width: 1200, height: 800 });
		await expect(panel.getByText("Private reminder", { exact: true })).toBeVisible();
		await importFromWork("Hook", "Work reminder");
		await expect(panel.getByText("Work reminder", { exact: true })).toBeVisible();

		await back.click();
		await panel.getByRole("button", { name: "MCP", exact: true }).click();
		await expect(panel.getByText("No MCP servers configured yet.")).toBeVisible();
		await importFromWork("MCP", "work-docs");
		await panel.getByRole("option", { name: "work-docs", exact: true }).click();
		await expect(panel.getByRole("heading", { name: "work-docs", exact: true })).toBeVisible();
		await expect(panel.locator("header").getByText("http://127.0.0.1/docs", { exact: true })).toBeVisible();

		await openBot("Assistant B");
		await panel.getByRole("button", { name: "Hook", exact: true }).click();
		await expect(panel.getByText("No Hooks configured yet.")).toBeVisible();
		await back.click();
		await panel.getByRole("button", { name: "Skill", exact: true }).click();
		await expect(panel.getByText("No Skills configured yet.")).toBeVisible();
		await back.click();
		await panel.getByRole("button", { name: "MCP", exact: true }).click();
		await expect(panel.getByText("No MCP servers configured yet.")).toBeVisible();
		await expect(panel.getByRole("button", { name: "MCP scopes" })).toHaveCount(0);
	} catch (error) {
		await test
			.info()
			.attach("bot-sidebar", { body: await page.locator("body").ariaSnapshot(), contentType: "text/plain" });
		throw error;
	} finally {
		await app.close();
	}
});
