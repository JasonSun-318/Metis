import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SessionManager } from "../src/core/session-manager.ts";
import { validateSessionHeader } from "../src/core/session-record-validation.ts";

const roots: string[] = [];

function root(): string {
	const value = mkdtempSync(join(tmpdir(), "metis-bot-session-"));
	roots.push(value);
	return value;
}

afterEach(() => {
	for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true });
});

describe("bot session format", () => {
	it("round-trips a host-owned bot binding without memory", () => {
		const directory = root();
		const sessionId = "11111111-1111-4111-8111-111111111111";
		const botId = "22222222-2222-4222-8222-222222222222";
		const manager = SessionManager.create(directory, join(directory, "sessions"), {
			id: sessionId,
			bot: { botId, kind: "main" },
			useMemory: false,
			contributeMemory: false,
		});
		const path = manager.getSessionFile()!;
		manager.close();

		const reopened = SessionManager.open(path);
		try {
			expect(reopened.getHeader()?.bot).toEqual({ botId, kind: "main" });
			expect(reopened.getUseMemory()).toBe(false);
			expect(reopened.getContributeMemory()).toBe(false);
			expect(() => reopened.createBranchedSessionManager(null)).toThrow("Bot sessions cannot be forked");
			expect(() => SessionManager.forkFrom(path, directory)).toThrow("Bot sessions cannot be forked");
		} finally {
			reopened.close();
		}
	});

	it("requires bot sessions to opt out of both memory paths", () => {
		const directory = root();
		expect(() =>
			SessionManager.create(directory, join(directory, "sessions"), {
				bot: { botId: "33333333-3333-4333-8333-333333333333", kind: "worker" },
			}),
		).toThrow("Bot sessions must disable memory");
	});

	it.each([undefined, null, 1234])("requires a string bot id in persisted session metadata (%s)", (botId) => {
		expect(() =>
			validateSessionHeader(
				{
					type: "session",
					version: 16,
					id: "test-session",
					timestamp: new Date().toISOString(),
					cwd: "/tmp",
					permissionPreset: "auto",
					bot: { botId, kind: "main" },
				},
				"/tmp/session.jsonl",
			),
		).toThrow("invalid bot id");
	});

	it("rejects bot metadata in legacy session headers", () => {
		expect(() =>
			validateSessionHeader(
				{
					type: "session",
					version: 15,
					id: "44444444-4444-4444-8444-444444444444",
					timestamp: new Date().toISOString(),
					cwd: "/tmp",
					cwdOrigin: "user-selected",
					permissionPreset: "auto",
					bot: { botId: "55555555-5555-4555-8555-555555555555", kind: "main" },
				},
				"/tmp/session.jsonl",
			),
		).toThrow("Bot header fields require a v16 session header");
	});
});
