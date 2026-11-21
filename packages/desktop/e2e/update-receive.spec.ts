import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import type { MetisDesktopApi } from "../src/shared/desktop-api.ts";
import {
	connectToApp,
	launchPackagedDesktop,
	packagedExecutable,
	reservePort,
	stopProcess,
	waitForServerReady,
} from "./packaged-app-harness.ts";

const executable =
	process.env.METIS_UPDATE_E2E_APP ?? (existsSync(packagedExecutable()) ? packagedExecutable() : undefined);

function isOlderThanCurrent(appPath?: string): boolean {
	if (!appPath) return false;
	if (process.platform === "darwin") {
		const infoPlist = path.resolve(appPath, "../../Info.plist");
		if (existsSync(infoPlist)) {
			const res = spawnSync("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", infoPlist], {
				encoding: "utf8",
			});
			if (res.status === 0) {
				const ver = res.stdout.trim();
				return ver !== "" && ver < "0.0.5";
			}
		}
	}
	return false;
}

const olderExecutable = process.env.METIS_UPDATE_OLDER_APP ?? (isOlderThanCurrent(executable) ? executable : undefined);

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires destructured fixture arguments even when no fixture is used.
test("packaged older build announces a published update", async ({}, testInfo) => {
	test.skip(!olderExecutable, "Set METIS_UPDATE_OLDER_APP to an older packaged Metis executable (e.g. 0.0.4)");
	test.setTimeout(90_000);
	expect(existsSync(olderExecutable!), `Missing packaged executable: ${olderExecutable}`).toBe(true);

	const tempRoot = await mkdtemp(path.join(tmpdir(), "metis-update-e2e-"));
	const agentDir = path.join(tempRoot, "agent");
	const homeDir = path.join(tempRoot, "home");
	const projectDir = path.join(tempRoot, "project");
	const userDataDir = path.join(tempRoot, "electron");
	await Promise.all([mkdir(agentDir), mkdir(homeDir), mkdir(projectDir), mkdir(userDataDir)]);

	const debuggingPort = await reservePort();
	const diagnostics: string[] = [];
	const app = launchPackagedDesktop({
		agentDir,
		debuggingPort,
		diagnostics,
		executable: olderExecutable!,
		homeDir,
		projectDir,
		userDataDir,
	});

	let browser: Browser | undefined;
	let page: Page | undefined;
	try {
		({ browser, page } = await connectToApp(debuggingPort));
		page.setDefaultTimeout(15_000);
		await waitForServerReady(page);

		await expect
			.poll(
				() =>
					page!.evaluate(async () => {
						const api = (globalThis as unknown as { metis: MetisDesktopApi }).metis;
						return api.getUpdateState();
					}),
				{ timeout: 20_000 },
			)
			.toEqual({ status: "available", version: "0.0.5" });

		const updateButton = page.getByRole("button", { name: /更新新版本|Update to new version/u });
		await expect(updateButton).toBeVisible();
	} catch (error) {
		const logPath = path.join(homeDir, "Library", "Logs", "Metis", "app-server.log");
		const log = existsSync(logPath) ? await readFile(logPath, "utf8") : "";
		await testInfo.attach("diagnostics", { body: diagnostics.join(""), contentType: "text/plain" });
		if (log) await testInfo.attach("app-server.log", { body: log, contentType: "text/plain" });
		throw error;
	} finally {
		await browser?.close().catch(() => undefined);
		await stopProcess(app);
	}
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires destructured fixture arguments even when no fixture is used.
test("packaged build executes manual update check through real IPC", async ({}, testInfo) => {
	test.skip(!executable, "Set METIS_UPDATE_E2E_APP to a packaged Metis executable or run npm run package first");
	test.setTimeout(90_000);
	expect(existsSync(executable!), `Missing packaged executable: ${executable}`).toBe(true);

	const tempRoot = await mkdtemp(path.join(tmpdir(), "metis-update-check-e2e-"));
	const agentDir = path.join(tempRoot, "agent");
	const homeDir = path.join(tempRoot, "home");
	const projectDir = path.join(tempRoot, "project");
	const userDataDir = path.join(tempRoot, "electron");
	await Promise.all([mkdir(agentDir), mkdir(homeDir), mkdir(projectDir), mkdir(userDataDir)]);

	const debuggingPort = await reservePort();
	const diagnostics: string[] = [];
	const app = launchPackagedDesktop({
		agentDir,
		debuggingPort,
		diagnostics,
		executable: executable!,
		homeDir,
		projectDir,
		userDataDir,
	});

	let browser: Browser | undefined;
	let page: Page | undefined;
	try {
		({ browser, page } = await connectToApp(debuggingPort));
		page.setDefaultTimeout(20_000);
		await waitForServerReady(page);

		// 1. Verify preload exposes checkForUpdate function
		const hasCheckForUpdate = await page.evaluate(() => {
			const api = (globalThis as unknown as { metis: MetisDesktopApi }).metis;
			return typeof api?.checkForUpdate === "function";
		});
		expect(hasCheckForUpdate).toBe(true);

		// 2. Open the unified account menu and check for updates from its row.
		const accountTrigger = page.locator(".account-menu-trigger");
		await accountTrigger.click();
		const checkButton = page.locator(".account-update-check");
		await expect(checkButton).toHaveAttribute("role", "menuitem");
		await expect(checkButton).toBeVisible({ timeout: 15_000 });
		await expect(checkButton).toBeEnabled({ timeout: 20_000 });

		const previousUpdateState = await page.evaluate(() =>
			(globalThis as unknown as { metis: MetisDesktopApi }).metis.getUpdateState(),
		);
		test.skip(previousUpdateState.status !== "unavailable", "The account menu already has a pending update.");
		await expect(checkButton).toHaveAttribute("aria-label", /^(获取更新|Get updates)$/u);

		// Observe the complete busy transition, including checks faster than polling.
		await checkButton.evaluate((button) => {
			const observer = new MutationObserver((records) => {
				if (records.some((record) => record.oldValue === "true") || button.getAttribute("aria-busy") === "true") {
					button.dataset.observedBusy = "true";
				}
				if (button.dataset.observedBusy === "true" && button.getAttribute("aria-busy") === "false") {
					observer.disconnect();
				}
			});
			observer.observe(button, { attributes: true, attributeFilter: ["aria-busy"], attributeOldValue: true });
		});
		await checkButton.click();
		await expect(accountTrigger).toHaveAttribute("aria-expanded", "true");
		await expect(checkButton).toHaveAttribute("data-observed-busy", "true");
		await expect(checkButton).toBeEnabled({ timeout: 45_000 });

		// 5. Query and record the real IPC result from main updater
		const updateState = await page.evaluate(async () => {
			const api = (globalThis as unknown as { metis: MetisDesktopApi }).metis;
			return api.getUpdateState();
		});

		await testInfo.attach("manual-update-result", {
			body: JSON.stringify(updateState, null, 2),
			contentType: "application/json",
		});

		// Exercise real IPC without treating CDN reachability as an application
		// invariant: offline checks must preserve state and recover the menu too.
		expect(["available", "ready", "unavailable"]).toContain(updateState.status);
		const toast = page.locator(".system-notice");
		await expect(page.locator(".sidebar-update-notice, .sidebar-update-button")).toHaveCount(0);
		if ((await toast.count()) > 0 && (await toast.getAttribute("data-tone")) === "error") {
			await expect(toast).toHaveAttribute("role", "alert");
			await expect(toast).toHaveText(
				/^(检查更新失败检查更新失败，请检查网络后重试。|Update check failedCould not check for updates\. Check your connection and try again\.)$/u,
			);
			expect(updateState).toEqual(previousUpdateState);
			await expect(checkButton).toBeEnabled();
			await expect(checkButton).toHaveAttribute("aria-busy", "false");
		} else if (updateState.status === "available" || updateState.status === "ready") {
			await expect(checkButton).toBeVisible();
			await expect(checkButton).toContainText(updateState.version);
			await expect(checkButton).toBeEnabled();
			await expect(toast).not.toBeVisible();
		} else if (process.platform === "linux") {
			// updater.updateTarget has no Linux target, so the packaged Linux build
			// intentionally reports an unsupported manual check; assert that exact
			// feedback instead of requiring a successful check.
			await expect(toast).toHaveText(/^(不支持在此构建中检查更新|Update checks are not supported in this build)$/u);
		} else {
			await expect(toast).toHaveText(/^(已是最新版本|Metis is up to date)$/u);
		}
		await testInfo.attach("manual-update-check-outcome", {
			body: JSON.stringify(
				{
					status: updateState.status,
					detail: updateState.status === "unavailable" ? await toast.textContent() : updateState.status,
				},
				null,
				2,
			),
			contentType: "application/json",
		});
	} catch (error) {
		const logPath = path.join(homeDir, "Library", "Logs", "Metis", "app-server.log");
		const log = existsSync(logPath) ? await readFile(logPath, "utf8") : "";
		await testInfo.attach("diagnostics", { body: diagnostics.join(""), contentType: "text/plain" });
		if (log) await testInfo.attach("app-server.log", { body: log, contentType: "text/plain" });
		throw error;
	} finally {
		await browser?.close().catch(() => undefined);
		await stopProcess(app);
	}
});

// Default CI leaves METIS_UPDATE_ONLINE unset: the real-IPC case above accepts an
// offline result so CDN reachability cannot red every run. Set
// METIS_UPDATE_ONLINE=1 in a release/nightly gate to require that the packaged
// build actually reaches the published update service.
// biome-ignore lint/correctness/noEmptyPattern: Playwright requires destructured fixture arguments even when no fixture is used.
test("packaged build reaches the published update service", async ({}, testInfo) => {
	test.skip(process.env.METIS_UPDATE_ONLINE !== "1", "Set METIS_UPDATE_ONLINE=1 to require a live update check");
	test.skip(!executable, "Set METIS_UPDATE_E2E_APP to a packaged Metis executable or run npm run package first");
	test.skip(process.platform === "linux", "The updater has no standalone Linux update target");
	test.setTimeout(90_000);
	expect(existsSync(executable!), `Missing packaged executable: ${executable}`).toBe(true);

	const tempRoot = await mkdtemp(path.join(tmpdir(), "metis-update-online-e2e-"));
	const agentDir = path.join(tempRoot, "agent");
	const homeDir = path.join(tempRoot, "home");
	const projectDir = path.join(tempRoot, "project");
	const userDataDir = path.join(tempRoot, "electron");
	await Promise.all([mkdir(agentDir), mkdir(homeDir), mkdir(projectDir), mkdir(userDataDir)]);

	const debuggingPort = await reservePort();
	const diagnostics: string[] = [];
	const app = launchPackagedDesktop({
		agentDir,
		debuggingPort,
		diagnostics,
		executable: executable!,
		homeDir,
		projectDir,
		userDataDir,
	});

	let browser: Browser | undefined;
	let page: Page | undefined;
	try {
		({ browser, page } = await connectToApp(debuggingPort));
		page.setDefaultTimeout(20_000);
		await waitForServerReady(page);

		// The IPC call only resolves after the manifest was fetched and parsed; a
		// network or manifest failure rejects instead of degrading to "unavailable".
		const updateState = await page.evaluate(async () => {
			const api = (globalThis as unknown as { metis: MetisDesktopApi }).metis;
			return api.checkForUpdate();
		});
		await testInfo.attach("online-update-result", {
			body: JSON.stringify(updateState, null, 2),
			contentType: "application/json",
		});
		expect(["available", "unavailable"]).toContain(updateState.status);
	} catch (error) {
		const logPath = path.join(homeDir, "Library", "Logs", "Metis", "app-server.log");
		const log = existsSync(logPath) ? await readFile(logPath, "utf8") : "";
		await testInfo.attach("diagnostics", { body: diagnostics.join(""), contentType: "text/plain" });
		if (log) await testInfo.attach("app-server.log", { body: log, contentType: "text/plain" });
		throw error;
	} finally {
		await browser?.close().catch(() => undefined);
		await stopProcess(app);
	}
});
