import { createReadStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";

test.use({ channel: "chrome" });
let directory: string;
let server: Server;
let url: string;
test.beforeAll(async () => {
	directory = await mkdtemp(path.join(tmpdir(), "metis-review-fixes-"));
	await Promise.all([
		build({
			entryPoints: [path.join(__dirname, "review-fixes.fixture.tsx")],
			bundle: true,
			format: "esm",
			jsx: "automatic",
			platform: "browser",
			target: "es2022",
			outfile: path.join(directory, "fixture.js"),
		}),
		build({
			entryPoints: [path.join(__dirname, "../src/renderer/workers/spreadsheet-worker.ts")],
			bundle: true,
			format: "esm",
			platform: "browser",
			target: "es2022",
			outfile: path.join(directory, "worker.js"),
		}),
	]);
	await writeFile(
		path.join(directory, "index.html"),
		'<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
	);
	server = createServer((request, response) => {
		const file = new Map([
			["/", "index.html"],
			["/fixture.js", "fixture.js"],
			["/fixture.css", "fixture.css"],
			["/workers/spreadsheet-worker.ts", "worker.js"],
		]).get(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
		if (!file) {
			response.writeHead(404).end();
			return;
		}
		response.writeHead(200, {
			"content-type": file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html",
		});
		createReadStream(path.join(directory, file)).pipe(response);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Fixture server did not bind");
	url = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
	if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
	if (directory) await rm(directory, { recursive: true, force: true });
});

test("wide spreadsheets parse in a worker and virtualize horizontal scrolling", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.setViewportSize({ width: 1100, height: 760 });
	const workerReady = page.waitForEvent("worker");
	await page.goto(url);
	await workerReady;
	await expect(page.locator(".excel-cell").first()).toBeVisible();
	expect(await page.locator(".excel-col-header").count()).toBeLessThan(30);
	expect(await page.locator(".excel-cell").count()).toBeLessThan(1500);
	const height = await page
		.locator(".excel-cell")
		.first()
		.evaluate((element) => element.getBoundingClientRect().height);
	expect(height).toBeGreaterThan(16);
	await page.locator(".excel-viewport").evaluate((element) => {
		element.scrollLeft = element.scrollWidth;
	});
	await expect(page.locator('.excel-col-header[data-column="1023"]')).toBeVisible();
	expect(await page.locator(".excel-col-header").count()).toBeLessThan(30);
	await page.getByRole("button", { name: "Replace workbook" }).click();
	await expect(page.locator(".excel-cell").filter({ hasText: "Replacement" })).toBeVisible();
	await expect(page.locator(".excel-col-header")).toHaveCount(2);
	expect(errors).toEqual([]);
});

test("queued editing shows save and cancel, pauses delivery, and retains attachments", async ({ page }) => {
	await page.goto(`${url}/?mode=queue`);
	await page.getByRole("button", { name: "Edit queued message", exact: true }).click();
	await expect(page.getByTestId("queue-state")).toHaveText("paused");
	await expect(page.getByRole("button", { name: "Save changes", exact: true })).toBeVisible();
	await expect(page.locator(".composer-file-card")).toContainText("report.pdf");
	await page.getByRole("textbox").fill("Edited message");
	await page.getByRole("button", { name: "Save changes", exact: true }).click();
	await expect(page.getByTestId("saved")).toHaveText("Edited message");
	await expect(page.getByTestId("queue-state")).toHaveText("queued");
	await page.getByRole("button", { name: "Edit queued message", exact: true }).click();
	await page.getByRole("textbox").fill("Discard this change");
	await page.getByRole("button", { name: "Cancel editing", exact: true }).click();
	await expect(page.getByTestId("saved")).toHaveText("Edited message");
	await expect(page.getByRole("textbox")).toHaveText("");
});

test("Chinese page choices fit and focus stays inside the input border", async ({ page }) => {
	await page.setViewportSize({ width: 800, height: 600 });
	await page.goto(`${url}/?mode=controls`);
	const input = page.getByRole("textbox", { name: "Repository URL" });
	await input.focus();
	const outline = await input.evaluate((element) => ({
		width: getComputedStyle(element).outlineWidth,
		offset: getComputedStyle(element).outlineOffset,
	}));
	expect(outline).toEqual({ width: "1px", offset: "-1px" });
	const trigger = page.locator(".menu-select-trigger");
	await trigger.click();
	await page.getByRole("option").last().focus();
	const option = page.getByRole("option").last();
	await expect(option).toContainText("16");
	const fits = await option
		.locator(".menu-select-option-label > span")
		.evaluate((element) => element.scrollWidth <= element.clientWidth);
	expect(fits).toBe(true);
	await option.press("Enter");
	await expect(trigger).toContainText("16");
	await expect(trigger).toBeFocused();
});
