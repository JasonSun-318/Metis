import { spawn } from "node:child_process";
import { once } from "node:events";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function launchDesktopUpdate(installer: string, version: string, log: number): Promise<void> {
	const pid = String(process.pid);
	if (process.platform === "darwin") {
		const helper = spawn(
			join(process.resourcesPath, "metis-update-helper"),
			[pid, resolve(dirname(process.execPath), "../.."), installer, version, ...process.argv.slice(1)],
			{ detached: true, stdio: ["ignore", log, log] },
		);
		await once(helper, "spawn");
		helper.unref();
		return;
	}

	const child = spawn(installer, ["/S", "--updated", "--force-run", `--metis-parent=${pid}`], {
		detached: true,
		stdio: ["ignore", "pipe", log],
		windowsHide: true,
	});
	const stdout = child.stdout!;
	const wait = new AbortController();
	const options = { signal: wait.signal };
	try {
		const [ready] = await Promise.race([
			once(stdout, "data", options),
			once(child, "exit", options).then(([code]) => {
				if (code === 2) throw new Error("The Windows installer could not find the current Metis installation.");
				if (code === 3) throw new Error("The Windows installer could not prepare the update files.");
				throw new Error(`Windows installer exited before accepting the update (${code ?? "terminated"})`);
			}),
			delay(180_000, undefined, options).then(() => {
				throw new Error("The Windows installer did not finish preparing the update");
			}),
		]);
		if (!Buffer.isBuffer(ready) || ready[0] !== 1) {
			throw new Error("The Windows installer did not accept the update");
		}
		child.unref();
	} catch (error) {
		child.kill();
		throw error;
	} finally {
		wait.abort();
		stdout.destroy();
	}
}
