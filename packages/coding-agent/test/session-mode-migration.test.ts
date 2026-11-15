import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as durableFile from "../src/core/durable-file.ts";
import { migrateLegacySessionModes } from "../src/core/session-mode-migration.ts";

const roots: string[] = [];

function agentDir(): string {
	const root = mkdtempSync(join(tmpdir(), "metis-mode-migration-"));
	roots.push(root);
	return root;
}

function journal(
	directory: string,
	relativePath: string,
	header: Record<string, unknown>,
	body: string[] = [],
): string {
	const path = join(directory, relativePath);
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, `${[JSON.stringify(header), ...body].join("\n")}\n`);
	return path;
}

const HEADER = {
	type: "session",
	version: 15,
	id: "11111111-1111-4111-8111-111111111111",
	timestamp: "2026-01-01T00:00:00.000Z",
	cwd: "/work/project",
	cwdOrigin: "user-selected",
	permissionPreset: "auto",
};
const BODY = ['{"type":"message","id":"a"}'];

afterEach(() => {
	vi.restoreAllMocks();
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("migrateLegacySessionModes", () => {
	it("strips the retired mode field from session and agent journals only", () => {
		const directory = agentDir();
		const session = journal(directory, "sessions/--work--/a.jsonl", { ...HEADER, mode: "code" }, BODY);
		const archived = journal(directory, "sessions/.archive/--work--/b.jsonl", { ...HEADER, mode: "chat" }, BODY);
		const agent = journal(directory, "agents/root/c.jsonl", { ...HEADER, mode: "code" }, BODY);
		const untouched = journal(directory, "sessions/--work--/d.jsonl", HEADER, BODY);

		expect(migrateLegacySessionModes(directory)).toEqual({ scanned: 4, migrated: 3, failed: [], diagnostics: [] });

		for (const path of [session, archived, agent]) {
			const header = JSON.parse(readFileSync(path, "utf8").split("\n")[0]!);
			expect(header).not.toHaveProperty("mode");
			expect(header.permissionPreset).toBe("auto");
			expect(readFileSync(path, "utf8")).toContain('{"type":"message","id":"a"}');
		}
		expect(readFileSync(untouched, "utf8")).toBe(`${JSON.stringify(HEADER)}\n${BODY.join("\n")}\n`);
	});

	it("skips directories completed by an earlier migration", () => {
		const directory = agentDir();
		journal(directory, "sessions/--work--/a.jsonl", { ...HEADER, mode: "code" }, BODY);
		journal(directory, "custom/b.jsonl", { ...HEADER, mode: "chat" }, BODY);
		const additionalPaths = [join(directory, "custom")];
		const write = vi.spyOn(durableFile, "replaceFileAtomicallySync");
		expect(migrateLegacySessionModes(directory, additionalPaths).migrated).toBe(2);
		write.mockClear();
		expect(migrateLegacySessionModes(directory, additionalPaths)).toEqual({
			scanned: 0,
			migrated: 0,
			failed: [],
			diagnostics: [],
		});
		expect(write).not.toHaveBeenCalled();
	});

	it("still checks explicit files inside completed directories", () => {
		const directory = agentDir();
		const explicit = journal(directory, "sessions/--work--/a.jsonl", { ...HEADER, mode: "code" }, BODY);
		expect(migrateLegacySessionModes(directory).migrated).toBe(1);
		writeFileSync(explicit, `${JSON.stringify({ ...HEADER, mode: "chat" })}\n${BODY.join("\n")}\n`);

		expect(migrateLegacySessionModes(directory, [explicit])).toMatchObject({ scanned: 1, migrated: 1, failed: [] });
		expect(JSON.parse(readFileSync(explicit, "utf8").split("\n")[0]!)).not.toHaveProperty("mode");
	});

	it("leaves unreadable journals in the failed list instead of throwing", () => {
		const directory = agentDir();
		const broken = journal(directory, "sessions/--work--/broken.jsonl", HEADER, BODY);
		writeFileSync(broken, "{not json\n");
		journal(directory, "sessions/--work--/ok.jsonl", { ...HEADER, mode: "chat" }, BODY);

		const result = migrateLegacySessionModes(directory);
		expect(result.migrated).toBe(1);
		expect(result.failed).toEqual([broken]);
	});

	it("returns an empty result when the agent directory has no journals", () => {
		expect(migrateLegacySessionModes(agentDir())).toEqual({ scanned: 0, migrated: 0, failed: [], diagnostics: [] });
	});
	it("migrates custom directories and explicit files without scanning duplicates", () => {
		const root = agentDir();
		const custom = journal(root, "custom/a.jsonl", { ...HEADER, mode: "chat" }, BODY);
		const explicit = journal(root, "other/b.jsonl", { ...HEADER, mode: "code" }, BODY);
		expect(migrateLegacySessionModes(root, [join(root, "custom"), custom, explicit])).toMatchObject({
			scanned: 2,
			migrated: 2,
			failed: [],
		});
	});

	it("accepts headers larger than the read buffer and retains the body", () => {
		const root = agentDir();
		const file = journal(
			root,
			"sessions/a.jsonl",
			{ ...HEADER, parentSession: "x".repeat(70 * 1024), mode: "chat" },
			BODY,
		);
		expect(migrateLegacySessionModes(root).migrated).toBe(1);
		expect(readFileSync(file, "utf8")).toContain(BODY[0]);
	});

	it("reports write failures without changing the original and retries later", () => {
		const root = agentDir();
		const file = journal(root, "sessions/a.jsonl", { ...HEADER, mode: "chat" }, BODY);
		const original = readFileSync(file, "utf8");
		const write = vi.spyOn(durableFile, "replaceFileAtomicallySync").mockImplementationOnce(() => {
			throw new Error("Disk full");
		});
		const result = migrateLegacySessionModes(root);
		expect(result.diagnostics).toEqual([{ path: file, message: "Disk full" }]);
		expect(readFileSync(file, "utf8")).toBe(original);
		write.mockRestore();
		expect(migrateLegacySessionModes(root).migrated).toBe(1);
	});
});
