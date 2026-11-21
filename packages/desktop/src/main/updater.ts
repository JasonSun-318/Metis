import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { DESKTOP_RELEASE_NOTES_MAX_CHARACTERS, type DesktopUpdateState } from "../shared/desktop-api.ts";
import { trustedBaseUrl } from "./trusted-base-url.ts";

interface UpdateArtifact {
	readonly url: string;
	readonly size: number;
	readonly sha256: string;
}

interface UpdateManifest {
	readonly version: string;
	readonly releaseNotes: string;
	readonly artifact: UpdateArtifact;
}

interface UpdateTarget {
	readonly manifestPath: string;
	readonly manifestKey: "dmg" | "exe";
	readonly extension: ".dmg" | ".exe";
	fileName(version: string): string;
}

function updateTarget(platform: NodeJS.Platform, arch: string): UpdateTarget | undefined {
	if (platform === "darwin" && (arch === "arm64" || arch === "x64")) {
		return {
			manifestPath: `darwin/${arch}/latest.json`,
			manifestKey: "dmg",
			extension: ".dmg",
			fileName: (version) => `Metis-${version}-darwin-${arch}.dmg`,
		};
	}
	if (platform === "win32" && arch === "x64") {
		return {
			manifestPath: "win32/x64/latest.json",
			manifestKey: "exe",
			extension: ".exe",
			fileName: (version) => `Metis-${version}-win32-x64-Setup.exe`,
		};
	}
	return undefined;
}

export interface DesktopUpdaterOptions {
	readonly baseUrl?: string | null;
	readonly currentVersion: string;
	readonly arch: string;
	readonly downloadsDirectory: string;
	readonly isPackaged: boolean;
	readonly openInstaller?: boolean;
	readonly platform: NodeJS.Platform;
	readonly fetch: (input: string, init?: RequestInit) => Promise<Response>;
	readonly install: (path: string, version: string) => Promise<void>;
	readonly onState?: (state: DesktopUpdateState) => void;
	readonly onDiagnostic?: (message: string) => void;
	readonly checkIntervalMs?: number;
}

const MAX_UPDATE_BYTES = 4 * 1024 * 1024 * 1024;
const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const DEFAULT_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

function versionParts(value: string): readonly [number, number, number] | undefined {
	const match = STABLE_VERSION.exec(value);
	if (!match) return undefined;
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareStableVersions(left: string, right: string): number {
	const leftParts = versionParts(left);
	const rightParts = versionParts(right);
	if (!leftParts || !rightParts) throw new Error("Invalid stable desktop version");
	for (let index = 0; index < leftParts.length; index++) {
		const difference = leftParts[index]! - rightParts[index]!;
		if (difference !== 0) return difference;
	}
	return 0;
}

function parseManifest(value: unknown, baseUrl: URL, target: UpdateTarget): UpdateManifest {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid update manifest");
	const record = value as Record<string, unknown>;
	if (record.schemaVersion !== 1 || typeof record.version !== "string" || !STABLE_VERSION.test(record.version)) {
		throw new Error("Invalid update manifest");
	}
	let releaseNotes = "";
	if (record.releaseNotes !== undefined) {
		if (typeof record.releaseNotes !== "string") throw new Error("Invalid update manifest");
		releaseNotes = record.releaseNotes.trim();
		if (!releaseNotes || releaseNotes.length > DESKTOP_RELEASE_NOTES_MAX_CHARACTERS) {
			throw new Error("Invalid update manifest");
		}
	}
	if (
		typeof record[target.manifestKey] !== "object" ||
		record[target.manifestKey] === null ||
		Array.isArray(record[target.manifestKey])
	) {
		throw new Error("Invalid update manifest");
	}
	const declared = record[target.manifestKey] as Record<string, unknown>;
	if (
		typeof declared.url !== "string" ||
		!Number.isSafeInteger(declared.size) ||
		Number(declared.size) < 1 ||
		Number(declared.size) > MAX_UPDATE_BYTES ||
		typeof declared.sha256 !== "string" ||
		!SHA256.test(declared.sha256)
	) {
		throw new Error("Invalid update manifest");
	}
	const url = new URL(declared.url);
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.origin !== baseUrl.origin ||
		!url.pathname.startsWith(baseUrl.pathname) ||
		!url.pathname.endsWith(target.extension) ||
		url.search ||
		url.hash
	) {
		throw new Error("Invalid update manifest");
	}
	return {
		version: record.version,
		releaseNotes,
		artifact: { url: url.href, size: Number(declared.size), sha256: declared.sha256 },
	};
}

async function fileSha256(path: string): Promise<string> {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(path)) hash.update(chunk);
	return hash.digest("hex");
}

async function verifiedFile(path: string, manifest: UpdateManifest): Promise<boolean> {
	try {
		const file = await stat(path);
		return (
			file.isFile() && file.size === manifest.artifact.size && (await fileSha256(path)) === manifest.artifact.sha256
		);
	} catch {
		return false;
	}
}

/** Checks a static release manifest and caches verified platform installers until the user requests installation. */
export class DesktopUpdater {
	private readonly options: DesktopUpdaterOptions;
	private readonly baseUrl?: URL;
	private readonly target?: UpdateTarget;
	private state: DesktopUpdateState = { status: "unavailable" };
	private manifest?: UpdateManifest;
	private downloadedPath?: string;
	private downloadTask?: Promise<void>;
	private applyTask?: Promise<void>;
	private checkTask?: Promise<void>;
	private started = false;
	private checkTimer?: ReturnType<typeof setInterval>;

	constructor(options: DesktopUpdaterOptions) {
		this.options = options;
		this.baseUrl = trustedBaseUrl(options.baseUrl);
		this.target = updateTarget(options.platform, options.arch);
	}

	isSupported(): boolean {
		return Boolean(
			this.options.isPackaged && this.target && this.baseUrl && versionParts(this.options.currentVersion),
		);
	}

	start(): boolean {
		if (this.started) return true;
		if (!this.isSupported()) return false;
		this.started = true;
		void this.checkForUpdates().catch(() => undefined);
		const interval = this.options.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS;
		if (interval > 0) {
			this.checkTimer = setInterval(() => void this.checkForUpdates().catch(() => undefined), interval);
			this.checkTimer.unref?.();
		}
		return true;
	}

	stop(): void {
		if (!this.checkTimer) return;
		clearInterval(this.checkTimer);
		this.checkTimer = undefined;
	}

	view(): DesktopUpdateState {
		return this.state;
	}

	async downloadUpdate(): Promise<void> {
		if (this.downloadTask) return await this.downloadTask;
		if (this.state.status !== "available" || !this.manifest) throw new Error("No desktop update is available");
		this.downloadTask = this.downloadAvailable(this.manifest);
		try {
			await this.downloadTask;
		} finally {
			this.downloadTask = undefined;
		}
	}

	async applyUpdate(): Promise<void> {
		if (this.applyTask) return await this.applyTask;
		if (this.state.status !== "ready" || !this.manifest || !this.downloadedPath) {
			throw new Error("No downloaded desktop update is ready");
		}
		const { manifest, downloadedPath } = this;
		this.applyTask = this.applyVerifiedUpdate(manifest, downloadedPath);
		try {
			await this.applyTask;
		} finally {
			this.applyTask = undefined;
		}
	}

	private async applyVerifiedUpdate(manifest: UpdateManifest, path: string): Promise<void> {
		const { version, releaseNotes } = manifest;
		this.setState({ status: "applying", version, releaseNotes });
		if (!(await verifiedFile(path, manifest))) {
			this.downloadedPath = undefined;
			this.setState({ status: "available", version, releaseNotes });
			throw new Error("Downloaded update failed verification");
		}
		try {
			await this.options.install(path, version);
		} finally {
			this.setReady(manifest);
		}
	}

	async checkForUpdate(): Promise<DesktopUpdateState> {
		if (!this.isSupported()) throw new Error("Update checks are unavailable in this build");
		await this.checkForUpdates();
		return this.view();
	}

	private async checkForUpdates(): Promise<void> {
		if (this.downloadTask || this.applyTask) return;
		if (this.checkTask) return await this.checkTask;
		if (this.state.status === "unavailable") this.setState({ status: "checking" });
		const task = this.performCheck().finally(() => this.removeInstalledDownloads());
		this.checkTask = task;
		try {
			await task;
		} finally {
			if (this.checkTask === task) this.checkTask = undefined;
		}
	}

	private async performCheck(): Promise<void> {
		try {
			const manifestUrl = new URL(this.target!.manifestPath, this.baseUrl!).href;
			const response = await this.options.fetch(manifestUrl, {
				cache: "no-store",
				signal: AbortSignal.timeout(15_000),
			});
			if (this.downloadTask || this.applyTask) return;
			if (response.status === 404) {
				if (this.state.status !== "ready") {
					this.manifest = undefined;
					this.downloadedPath = undefined;
					this.setState({ status: "unavailable" });
				}
				return;
			}
			if (!response.ok) throw new Error(`Update manifest request failed with ${response.status}`);
			const manifest = parseManifest(await response.json(), this.baseUrl!, this.target!);
			if (this.downloadTask || this.applyTask) {
				return;
			}
			if (compareStableVersions(manifest.version, this.options.currentVersion) <= 0) {
				if (this.state.status !== "ready") {
					this.manifest = undefined;
					this.setState({ status: "unavailable" });
				}
				return;
			}
			if (this.state.status === "ready" && this.manifest) {
				const comparison = compareStableVersions(manifest.version, this.manifest.version);
				if (comparison <= 0) return;
			}
			const currentState = this.state;
			const destination = this.destination(manifest);
			const cached = await verifiedFile(destination, manifest);
			if (this.state !== currentState || this.downloadTask || this.applyTask) return;
			this.manifest = manifest;
			this.downloadedPath = cached ? destination : undefined;
			if (cached) this.setReady(manifest);
			else this.setState({ status: "available", version: manifest.version, releaseNotes: manifest.releaseNotes });
		} catch (error) {
			this.options.onDiagnostic?.("Update check failed");
			if (this.state.status === "checking") {
				this.manifest = undefined;
				this.setState({ status: "unavailable" });
			}
			throw error;
		}
	}

	private destination(manifest: UpdateManifest): string {
		return join(this.options.downloadsDirectory, this.target!.fileName(manifest.version));
	}

	private async removeInstalledDownloads(): Promise<void> {
		const { currentVersion, downloadsDirectory, onDiagnostic } = this.options;
		try {
			for (const entry of await readdir(downloadsDirectory, { withFileTypes: true })) {
				const version = entry.name.split("-", 2)[1];
				if (!entry.isFile() || !version || !STABLE_VERSION.test(version)) continue;
				const name = this.target!.fileName(version);
				if (
					(entry.name === name || entry.name === `${name}.part`) &&
					compareStableVersions(version, currentVersion) <= 0
				) {
					await rm(join(downloadsDirectory, entry.name), { force: true });
				}
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT")
				onDiagnostic?.(`Update cache cleanup failed: ${String(error)}`);
		}
	}

	private async downloadAvailable(manifest: UpdateManifest): Promise<void> {
		const destination = this.destination(manifest);
		const partial = `${destination}.part`;
		try {
			await mkdir(this.options.downloadsDirectory, { recursive: true });
			await this.download(manifest, partial);
			await rename(partial, destination);
			this.manifest = manifest;
			this.downloadedPath = destination;
			this.setReady(manifest);
		} catch (error) {
			await rm(partial, { force: true }).catch(() => undefined);
			this.downloadedPath = undefined;
			this.manifest = manifest;
			this.setState({
				status: "available",
				version: manifest.version,
				releaseNotes: manifest.releaseNotes,
			});
			this.options.onDiagnostic?.("Update download failed");
			throw error;
		}
	}

	private setReady({ version, releaseNotes }: UpdateManifest): void {
		this.setState({
			status: "ready",
			version,
			releaseNotes,
			...(this.options.openInstaller && { openInstaller: true }),
		});
	}

	private async download(manifest: UpdateManifest, partial: string): Promise<void> {
		this.setState({
			status: "downloading",
			version: manifest.version,
			releaseNotes: manifest.releaseNotes,
			progress: 0,
		});
		const response = await this.options.fetch(manifest.artifact.url, { cache: "no-store" });
		if (!response.ok || !response.body) throw new Error(`Update download failed with ${response.status}`);
		const contentLength = response.headers.get("content-length");
		if (contentLength !== null && Number(contentLength) !== manifest.artifact.size) {
			throw new Error("Downloaded update size does not match the release manifest");
		}

		const hash = createHash("sha256");
		const file = await open(partial, "w", 0o600);
		let received = 0;
		let lastProgress = 0;
		try {
			for await (const sourceChunk of response.body as unknown as AsyncIterable<Uint8Array>) {
				const chunk = Buffer.from(sourceChunk);
				received += chunk.byteLength;
				if (received > manifest.artifact.size)
					throw new Error("Downloaded update exceeds the release manifest size");
				hash.update(chunk);
				let offset = 0;
				while (offset < chunk.byteLength) {
					const { bytesWritten } = await file.write(chunk, offset, chunk.byteLength - offset, null);
					offset += bytesWritten;
				}
				const progress = Math.floor((received / manifest.artifact.size) * 100);
				if (progress !== lastProgress) {
					lastProgress = progress;
					this.setState({
						status: "downloading",
						version: manifest.version,
						releaseNotes: manifest.releaseNotes,
						progress,
					});
				}
			}
		} finally {
			await file.close();
		}
		if (received !== manifest.artifact.size || hash.digest("hex") !== manifest.artifact.sha256) {
			throw new Error("Downloaded update failed verification");
		}
	}

	private setState(state: DesktopUpdateState): void {
		this.state = state;
		this.options.onState?.(state);
	}
}
