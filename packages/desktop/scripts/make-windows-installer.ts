import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { MakerBase, type MakerOptions } from "@electron-forge/maker-base";
import type { ForgePlatform } from "@electron-forge/shared-types";

interface WindowsInstallerConfig {
	signing?: {
		certificateFile: string;
		certificatePassword: string;
	};
}

const desktopRoot = resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

export class MakerWindowsInstaller extends MakerBase<WindowsInstallerConfig> {
	name = "nsis";
	defaultPlatforms: ForgePlatform[] = ["win32"];

	isSupportedOnCurrentPlatform(): boolean {
		return process.platform === "win32";
	}

	async make({ dir, makeDir, packageJSON, targetArch }: MakerOptions): Promise<string[]> {
		const output = join(makeDir, "nsis.windows", targetArch);
		await this.ensureDirectory(output);
		const signing = this.config.signing;
		const args = [
			require.resolve("electron-builder/out/cli/cli.js"),
			"--win",
			"nsis",
			`--${targetArch}`,
			"--prepackaged",
			dir,
			"--config",
			join(desktopRoot, "installer", "windows", "electron-builder.cjs"),
			`--config.directories.output=${output}`,
			"--publish",
			"never",
		];
		await new Promise<void>((resolve, reject) => {
			const child = spawn(process.execPath, args, {
				cwd: desktopRoot,
				env: {
					...process.env,
					...(signing && {
						WIN_CSC_LINK: signing.certificateFile,
						WIN_CSC_KEY_PASSWORD: signing.certificatePassword,
					}),
				},
				stdio: "inherit",
			});
			child.once("error", reject);
			child.once("exit", (code, signal) => {
				if (code === 0) resolve();
				else reject(new Error(`Windows installer build failed (${signal ?? `exit ${code}`})`));
			});
		});

		const installer = join(output, `Metis-${packageJSON.version} Setup.exe`);
		await access(installer);
		return [installer];
	}
}
