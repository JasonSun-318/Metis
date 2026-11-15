import type { ImageContent, TextContent } from "@metis/ai";
import { createHash } from "crypto";
import {
	closeSync,
	copyFileSync,
	fchmodSync,
	constants as fsConstants,
	fstatSync,
	fsyncSync,
	lstatSync,
	openSync,
	readSync,
} from "fs";
import { basename, dirname, join, resolve } from "path";
import { assertContextRewriteBatch, CONTEXT_REWRITE_CUSTOM_TYPE, getContextSourceDigest } from "./context-view.ts";
import { createFileAtomicallySync, ensureRealDirectoryDurablySync, syncDirectorySync } from "./durable-file.ts";
import { isRuntimeControlEntryType } from "./runtime-recovery.ts";
import { isSessionControlEntryType } from "./session-control.ts";
import { getSessionAssetDirFromStoragePath } from "./session-file-paths.ts";
import type { FileEntry, SessionMessageEntry } from "./session-manager.ts";

interface ImageReference {
	type: "image_ref";
	hash: string;
	mimeType: string;
	size?: number;
}

// Legacy transcripts may contain larger refs than the app prompt contract.
// Keep one bounded compatibility budget; larger attachments need a streaming seam.
export const MAX_SESSION_IMAGE_BLOB_BYTES = 64 * 1024 * 1024;

export interface ImageReadBudget {
	used: number;
	readonly limit: number;
}

export function imageExtension(mimeType: string): string | undefined {
	switch (mimeType) {
		case "image/png":
			return "png";
		case "image/jpeg":
			return "jpg";
		case "image/webp":
			return "webp";
		case "image/gif":
			return "gif";
	}
}

function isImageContent(value: unknown): value is ImageContent {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as { type?: unknown }).type === "image" &&
		typeof (value as { data?: unknown }).data === "string" &&
		typeof (value as { mimeType?: unknown }).mimeType === "string"
	);
}

export function containsExternalizableImage(value: unknown): boolean {
	let found = false;
	JSON.stringify(value, (_key, candidate) => {
		if (found || !isImageContent(candidate) || !imageExtension(candidate.mimeType)) return candidate;
		try {
			const size = Buffer.from(candidate.data, "base64").byteLength;
			found = size > 0 && size <= MAX_SESSION_IMAGE_BLOB_BYTES;
		} catch {
			// The serializer will keep invalid image data inline.
		}
		return candidate;
	});
	return found;
}

export function isImageReference(value: unknown): value is ImageReference {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as { type?: unknown }).type === "image_ref" &&
		typeof (value as { hash?: unknown }).hash === "string" &&
		typeof (value as { mimeType?: unknown }).mimeType === "string" &&
		((value as { size?: unknown }).size === undefined ||
			(typeof (value as { size?: unknown }).size === "number" &&
				Number.isSafeInteger((value as { size: number }).size) &&
				(value as { size: number }).size > 0))
	);
}

function hasImageReferenceTag(value: unknown): value is { type: "image_ref" } {
	return typeof value === "object" && value !== null && (value as { type?: unknown }).type === "image_ref";
}

export function readOwnedRegularFile(
	filePath: string,
	options: { expectedSize?: number; maxBytes?: number; budget?: ImageReadBudget } = {},
): Buffer {
	const before = lstatSync(filePath);
	if (!before.isFile() || before.nlink !== 1) throw new Error("unsafe image asset");
	const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
	const nonBlock = typeof fsConstants.O_NONBLOCK === "number" ? fsConstants.O_NONBLOCK : 0;
	const fd = openSync(filePath, fsConstants.O_RDONLY | noFollow | nonBlock);
	try {
		const opened = fstatSync(fd);
		const current = lstatSync(filePath);
		if (
			!opened.isFile() ||
			opened.nlink !== 1 ||
			!current.isFile() ||
			current.nlink !== 1 ||
			opened.dev !== current.dev ||
			opened.ino !== current.ino
		) {
			throw new Error("unsafe image asset");
		}
		if (options.maxBytes !== undefined && opened.size > options.maxBytes) {
			throw new Error("image asset exceeds its read limit");
		}
		if (options.expectedSize !== undefined && opened.size !== options.expectedSize) {
			throw new Error("image asset size mismatch");
		}
		if (options.budget) {
			if (options.budget.used + opened.size > options.budget.limit) {
				throw new Error("image assets exceed their cumulative read limit");
			}
			options.budget.used += opened.size;
		}
		const bytes = Buffer.alloc(opened.size);
		let offset = 0;
		while (offset < bytes.length) {
			const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
			if (count === 0) throw new Error("image asset was truncated while reading");
			offset += count;
		}
		const afterOpened = fstatSync(fd);
		const afterPath = lstatSync(filePath);
		if (
			!afterOpened.isFile() ||
			afterOpened.nlink !== 1 ||
			!afterPath.isFile() ||
			afterPath.nlink !== 1 ||
			afterOpened.dev !== opened.dev ||
			afterOpened.ino !== opened.ino ||
			afterOpened.size !== opened.size ||
			afterPath.dev !== opened.dev ||
			afterPath.ino !== opened.ino ||
			afterPath.size !== opened.size
		) {
			throw new Error("image asset changed while reading");
		}
		return bytes;
	} finally {
		closeSync(fd);
	}
}

function assertSafeSessionAssetRoot(assetDir: string): void {
	const assetRoot = dirname(assetDir);
	try {
		if (!lstatSync(assetRoot).isDirectory()) {
			throw new Error(`Session asset root is not a real directory: ${assetRoot}`);
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}

export function assertSafeSessionAssetDirectory(assetDir: string): void {
	assertSafeSessionAssetRoot(assetDir);
	try {
		if (!lstatSync(assetDir).isDirectory()) {
			throw new Error(`Session asset directory is not a real directory: ${assetDir}`);
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}

function ensureSessionAssetDirectory(assetDir: string): void {
	assertSafeSessionAssetRoot(assetDir);
	ensureRealDirectoryDurablySync(assetDir);
	assertSafeSessionAssetDirectory(assetDir);
}

export interface PersistedSessionImage {
	path: string;
	hash: string;
	mimeType: string;
	size: number;
}

function writeHashedSessionImage(imageDir: string, image: ImageContent): PersistedSessionImage {
	const extension = imageExtension(image.mimeType);
	if (!extension) throw new Error(`Unsupported image mime type: ${image.mimeType}`);
	const bytes = Buffer.from(image.data, "base64");
	if (bytes.length === 0 || bytes.length > MAX_SESSION_IMAGE_BLOB_BYTES) {
		throw new Error("Image blob is empty or exceeds the session image size limit");
	}
	const hash = createHash("sha256").update(bytes).digest("hex");
	ensureSessionAssetDirectory(imageDir);
	const imagePath = join(imageDir, `${hash}.${extension}`);
	try {
		createFileAtomicallySync(imagePath, bytes, { mode: 0o600 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		const storedBytes = readOwnedRegularFile(imagePath, {
			expectedSize: bytes.length,
			maxBytes: MAX_SESSION_IMAGE_BLOB_BYTES,
		});
		if (createHash("sha256").update(storedBytes).digest("hex") !== hash) {
			throw new Error("stored image hash mismatch");
		}
	}
	return { path: imagePath, hash, mimeType: image.mimeType, size: bytes.length };
}

export function externalizeImage(image: ImageContent, imageDir: string): ImageContent | ImageReference {
	try {
		const saved = writeHashedSessionImage(imageDir, image);
		return { type: "image_ref", hash: saved.hash, mimeType: saved.mimeType, size: saved.size };
	} catch {
		return image;
	}
}

function hydrateImage(
	reference: ImageReference,
	imageDir: string,
	budget: ImageReadBudget,
): ImageContent | TextContent {
	const extension = imageExtension(reference.mimeType);
	if (!extension || !/^[a-f0-9]{64}$/.test(reference.hash)) {
		return { type: "text", text: "[Image unavailable: invalid image reference]" };
	}

	try {
		const bytes = readOwnedRegularFile(join(imageDir, `${reference.hash}.${extension}`), {
			expectedSize: reference.size,
			maxBytes: MAX_SESSION_IMAGE_BLOB_BYTES,
			budget,
		});
		if (createHash("sha256").update(bytes).digest("hex") !== reference.hash) throw new Error("hash mismatch");
		return { type: "image", data: bytes.toString("base64"), mimeType: reference.mimeType };
	} catch {
		return { type: "text", text: `[Image unavailable: ${reference.hash}]` };
	}
}

export function visitReferencedImagesStrictly(
	records: readonly FileEntry[],
	storagePath: string,
	visit: (assetKey: string, bytes: Buffer) => void,
): void {
	const imageDir = getSessionAssetDirFromStoragePath(storagePath, "images");
	const visited = new Map<string, number>();
	const imageBudget: ImageReadBudget = { used: 0, limit: MAX_SESSION_IMAGE_BLOB_BYTES };
	const pending: unknown[] = [records];

	while (pending.length > 0) {
		const value = pending.pop();
		if (typeof value !== "object" || value === null) continue;
		if ((value as { type?: unknown }).type !== "image_ref") {
			for (const child of Object.values(value)) pending.push(child);
			continue;
		}
		if (!isImageReference(value)) throw new Error("Invalid image reference");

		const extension = imageExtension(value.mimeType);
		if (!extension || !/^[a-f0-9]{64}$/.test(value.hash)) {
			throw new Error("Invalid image reference");
		}
		const assetKey = `${value.hash}.${extension}`;
		const visitedSize = visited.get(assetKey);
		if (visitedSize !== undefined) {
			if (value.size !== undefined && value.size !== visitedSize) {
				throw new Error(`Image asset size mismatch: ${value.hash}`);
			}
			continue;
		}

		assertSafeSessionAssetDirectory(imageDir);
		const bytes = readOwnedRegularFile(join(imageDir, assetKey), {
			expectedSize: value.size,
			maxBytes: MAX_SESSION_IMAGE_BLOB_BYTES,
			budget: imageBudget,
		});
		if (createHash("sha256").update(bytes).digest("hex") !== value.hash) {
			throw new Error(`Image asset hash mismatch: ${value.hash}`);
		}
		visit(assetKey, bytes);
		visited.set(assetKey, bytes.length);
	}
}

export function copyReferencedImagesStrictly(
	records: readonly FileEntry[],
	sourceStoragePath: string,
	destinationStoragePath: string,
): void {
	const destinationImageDir = getSessionAssetDirFromStoragePath(destinationStoragePath, "images");

	visitReferencedImagesStrictly(records, sourceStoragePath, (assetKey, bytes) => {
		ensureSessionAssetDirectory(destinationImageDir);
		const destinationImagePath = join(destinationImageDir, assetKey);
		try {
			createFileAtomicallySync(destinationImagePath, bytes, { mode: 0o600 });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			const storedBytes = readOwnedRegularFile(destinationImagePath, {
				expectedSize: bytes.length,
				maxBytes: MAX_SESSION_IMAGE_BLOB_BYTES,
			});
			if (!storedBytes.equals(bytes)) {
				throw new Error(`Destination image asset mismatch: ${assetKey}`);
			}
		}
	});
}

function ownedToolOutputPath(path: string, storagePath: string): string | undefined {
	const outputDir = getSessionAssetDirFromStoragePath(storagePath, "tool-results");
	const resolved = resolve(path);
	return dirname(resolved) === resolve(outputDir) ? resolved : undefined;
}

function rewriteToolOutputPath(entry: SessionMessageEntry, sourcePath: string, destinationPath: string): void {
	if (entry.toolOutput?.fullOutputPath === sourcePath) {
		entry.toolOutput = { ...entry.toolOutput, fullOutputPath: destinationPath };
	}
	if (entry.message.role === "toolResult") {
		const details = entry.message.details;
		if (
			typeof details === "object" &&
			details !== null &&
			!Array.isArray(details) &&
			(details as { fullOutputPath?: unknown }).fullOutputPath === sourcePath
		) {
			entry.message.details = { ...details, fullOutputPath: destinationPath };
		}
		entry.message.content = entry.message.content.map((block) =>
			block.type === "text" ? { ...block, text: block.text.split(sourcePath).join(destinationPath) } : block,
		);
	}
	if (entry.message.role === "bashExecution" && entry.message.fullOutputPath === sourcePath) {
		entry.message.fullOutputPath = destinationPath;
	}
}

export function copyReferencedToolOutputsStrictly(
	records: readonly FileEntry[],
	sourceStoragePath: string,
	destinationStoragePath: string,
): FileEntry[] {
	const rewritten = structuredClone(records) as FileEntry[];
	const sourceDir = getSessionAssetDirFromStoragePath(sourceStoragePath, "tool-results");
	const destinationDir = getSessionAssetDirFromStoragePath(destinationStoragePath, "tool-results");
	const copied = new Map<string, string>();

	for (const record of rewritten) {
		const candidates = new Set<string>();
		if (record.type === "custom" && record.customType === CONTEXT_REWRITE_CUSTOM_TYPE) {
			assertContextRewriteBatch(record.data);
			for (const replacement of record.data.replacements)
				candidates.add(join(sourceDir, replacement.artifactRelativePath));
		} else if (record.type === "message") {
			if (record.toolOutput?.fullOutputPath) candidates.add(record.toolOutput.fullOutputPath);
			if (record.message.role === "toolResult") {
				const details = record.message.details;
				if (typeof details === "object" && details !== null && !Array.isArray(details)) {
					const path = (details as { fullOutputPath?: unknown }).fullOutputPath;
					if (typeof path === "string") candidates.add(path);
				}
			}
			if (record.message.role === "bashExecution" && record.message.fullOutputPath) {
				candidates.add(record.message.fullOutputPath);
			}
		} else continue;

		for (const candidate of candidates) {
			const sourcePath = ownedToolOutputPath(candidate, sourceStoragePath);
			if (!sourcePath) continue;
			let destinationPath = copied.get(sourcePath);
			if (!destinationPath) {
				assertSafeSessionAssetDirectory(sourceDir);
				const before = lstatSync(sourcePath);
				if (!before.isFile() || before.nlink !== 1) throw new Error(`Unsafe tool output source: ${sourcePath}`);
				ensureSessionAssetDirectory(destinationDir);
				destinationPath = join(destinationDir, basename(sourcePath));
				copyFileSync(sourcePath, destinationPath, fsConstants.COPYFILE_EXCL | fsConstants.COPYFILE_FICLONE);
				const after = lstatSync(sourcePath);
				const destination = lstatSync(destinationPath);
				if (
					!after.isFile() ||
					after.nlink !== 1 ||
					after.dev !== before.dev ||
					after.ino !== before.ino ||
					after.size !== before.size ||
					!destination.isFile() ||
					destination.nlink !== 1 ||
					destination.size !== before.size
				) {
					throw new Error(`Tool output changed while copying: ${sourcePath}`);
				}
				const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
				const destinationFd = openSync(destinationPath, fsConstants.O_RDWR | noFollow);
				try {
					const opened = fstatSync(destinationFd);
					const current = lstatSync(destinationPath);
					if (
						!opened.isFile() ||
						opened.nlink !== 1 ||
						!current.isFile() ||
						current.nlink !== 1 ||
						opened.dev !== current.dev ||
						opened.ino !== current.ino ||
						opened.size !== before.size
					) {
						throw new Error(`Unsafe copied tool output: ${destinationPath}`);
					}
					fchmodSync(destinationFd, 0o600);
					fsyncSync(destinationFd);
				} finally {
					closeSync(destinationFd);
				}
				assertSafeSessionAssetDirectory(sourceDir);
				assertSafeSessionAssetDirectory(destinationDir);
				syncDirectorySync(destinationDir);
				copied.set(sourcePath, destinationPath);
			}
			if (record.type === "message") rewriteToolOutputPath(record, candidate, destinationPath);
		}
	}

	// Source paths in copied message entries may have changed. Rebind only
	// projections whose source matched before this explicit session migration.
	const originalSources = new Map(
		records.flatMap((record) => (record.type === "message" ? [[record.id, record.message] as const] : [])),
	);
	const copiedSources = new Map(
		rewritten.flatMap((record) => (record.type === "message" ? [[record.id, record.message] as const] : [])),
	);
	for (const record of rewritten) {
		if (record.type !== "custom" || record.customType !== CONTEXT_REWRITE_CUSTOM_TYPE) continue;
		assertContextRewriteBatch(record.data);
		for (const replacement of record.data.replacements) {
			const before = originalSources.get(replacement.sourceEntryId);
			const after = copiedSources.get(replacement.sourceEntryId);
			if (before && after && replacement.sourceDigest === getContextSourceDigest(before))
				replacement.sourceDigest = getContextSourceDigest(after);
		}
	}

	return rewritten;
}

function stringifySessionEntryWithImageDir(entry: unknown, imageDir: string): string {
	return JSON.stringify(entry, (_key, value) => (isImageContent(value) ? externalizeImage(value, imageDir) : value));
}

export function prepareDurableRecord(record: FileEntry, storagePath: string): FileEntry {
	return JSON.parse(
		stringifySessionEntryWithImageDir(record, getSessionAssetDirFromStoragePath(storagePath, "images")),
	) as FileEntry;
}

export function prepareDurableRecords(records: readonly FileEntry[], storagePath: string): FileEntry[] {
	return records.map((record) => prepareDurableRecord(record, storagePath));
}

export function hydrateSessionRecords(
	records: readonly FileEntry[],
	storagePath: string,
	imageBudget: ImageReadBudget = { used: 0, limit: MAX_SESSION_IMAGE_BLOB_BYTES },
): FileEntry[] {
	const imageDir = getSessionAssetDirFromStoragePath(storagePath, "images");
	return records.map((record) => {
		if (isRuntimeControlEntryType(record.type) || isSessionControlEntryType(record.type)) {
			return structuredClone(record);
		}
		return JSON.parse(JSON.stringify(record), (_key, value) => {
			if (!hasImageReferenceTag(value)) return value;
			return isImageReference(value)
				? hydrateImage(value, imageDir, imageBudget)
				: { type: "text", text: "[Image unavailable: invalid image reference]" };
		}) as FileEntry;
	});
}
