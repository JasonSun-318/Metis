import { expect, test } from "@playwright/test";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";
import { launchPermissionApp } from "./fixtures/permission-app.ts";

test("creates a group and wakes only the chosen members of a shared conversation", async () => {
	test.setTimeout(90_000);
	const app = await launchPermissionApp({
		tools: (message) =>
			message.includes("case-group-question")
				? {
						name: "ask_user",
						arguments: {
							questions: [
								{
									question: "Which clause?",
									multiple: false,
									options: [{ label: "Seven" }, { label: "Eight" }],
								},
							],
						},
					}
				: undefined,
	});
	const { page } = app;
	try {
		await page.evaluate(async (cwd) => {
			const api = (globalThis as unknown as { metis: MetisDesktopApi }).metis;
			for (const name of ["Legal", "Finance", "Editor"])
				await api.createBot({
					requestId: crypto.randomUUID(),
					cwd,
					name,
					...(name === "Legal" ? { description: "Reviews contract terms. ".repeat(20) } : {}),
					greeting: "Ready",
				});
		}, app.projectDir);
		await page.getByRole("button", { name: "Bot", exact: true }).click();
		const sidebar = page.locator(".session-sidebar");
		const searchDialog = page.getByRole("dialog", { name: "Search conversations", exact: true });
		const search = async (query: string) => {
			await sidebar.getByRole("button", { name: "Search conversations", exact: true }).click();
			await searchDialog.getByRole("combobox", { name: "Search conversations", exact: true }).fill(query);
		};
		await search("fin");
		await expect(searchDialog.getByRole("option")).toHaveCount(1);
		await expect(searchDialog.getByRole("option").first()).toContainText("Finance");
		await page.keyboard.press("Escape");
		await sidebar.getByRole("button", { name: "Filter conversations", exact: true }).click();
		await page.getByRole("menuitemradio", { name: "Bots" }).click();
		await expect(sidebar.locator(".bot-session-row")).toHaveCount(3);
		await sidebar.getByRole("button", { name: "Filter conversations", exact: true }).click();
		await page.getByRole("menuitemradio", { name: "All conversations" }).click();
		await sidebar.getByRole("button", { name: "Create", exact: true }).click();
		await page.getByRole("menuitem", { name: "New group chat" }).click();
		const dialog = page.getByRole("dialog");
		const checkbox = dialog.getByRole("checkbox", { name: /Legal/ });
		await expect(checkbox).toHaveCSS("width", "16px");
		await dialog.getByText("Legal", { exact: true }).click();
		await expect(checkbox).toBeChecked();
		await expect(dialog.getByRole("button", { name: "Create group" })).toBeDisabled();
		await dialog.getByText("Finance", { exact: true }).click();
		await expect(dialog.getByRole("button", { name: "Create group" })).toBeEnabled();
		await dialog.getByRole("button", { name: "Create group" }).click();
		const chat = page.getByRole("region", { name: "Group chat", exact: true });
		await search("legal、");
		await expect(searchDialog.getByRole("option")).toHaveCount(1);
		await expect(searchDialog.getByRole("option").first()).toContainText("Legal、Finance");
		await page.keyboard.press("Escape");
		await expect(sidebar.locator(".bot-group-row").getByRole("button", { name: "Legal、Finance" })).toBeVisible();
		const compose = chat.getByRole("textbox", { name: "Group message", exact: true });
		const replies = chat.locator("article[data-author=bot]");
		await compose.fill("@Le");
		await chat.getByRole("option", { name: "Legal" }).click();
		await compose.fill("Review the clause");
		await compose.press("Enter");
		await expect(replies).toHaveCount(1, { timeout: 30_000 });
		await expect(replies.first().getByText("Legal", { exact: true })).toBeVisible();
		await chat.getByRole("button", { name: "Add members" }).click();
		await dialog.getByRole("checkbox", { name: "Editor" }).check();
		await dialog.getByRole("button", { name: "Add members" }).click();
		await compose.fill("Everyone give an opinion");
		await chat.getByRole("button", { name: "Send message" }).click();
		await expect(replies).toHaveCount(4, { timeout: 45_000 });
		await expect(replies.getByText("Finance", { exact: true })).toHaveCount(1);
		await expect(replies.getByText("Editor", { exact: true })).toHaveCount(1);
		await compose.fill("@Fin");
		await chat.getByRole("option", { name: "Finance" }).click();
		await compose.fill("Unsent follow-up");
		await page.locator(".bot-session-row").getByRole("button", { name: "Legal", exact: true }).click();
		await expect(chat).toHaveCount(0);
		await page.getByRole("button", { name: "Legal、Finance", exact: true }).click();
		await expect(replies).toHaveCount(4);
		await expect(chat.getByText("Review the clause", { exact: true })).toBeVisible();
		await expect(compose).toHaveValue("Unsent follow-up");
		await expect(chat.getByRole("button", { name: "@Finance" })).toBeVisible();
		await compose.fill("case-group-question");
		await compose.press("Enter");
		await chat.getByRole("radio", { name: "Seven" }).click();
		await chat.getByRole("button", { name: "Confirm and continue" }).click();
		await expect(replies).toHaveCount(5);
		await page.reload();
		await page.getByRole("button", { name: "Bot", exact: true }).click();
		await page.getByRole("button", { name: "Legal、Finance", exact: true }).click();
		await expect(replies).toHaveCount(5);
		await expect(page.getByRole("alert")).toHaveCount(0);
	} finally {
		await app.close();
	}
});
