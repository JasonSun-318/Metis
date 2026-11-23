import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ClientParams,
	DEFAULT_BOT_APPEARANCE,
	validateClientRequest,
	validateResponseFor,
} from "@metis/app-protocol";
import { SessionManager } from "@metis/coding-agent/host";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBotHostTools } from "../src/bot-host-tools.ts";
import { BotService } from "../src/bot-service.ts";
import { SessionCatalog } from "../src/session-catalog.ts";

const roots: string[] = [];

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "metis-bot-service-"));
	roots.push(root);
	const cwd = join(root, "project");
	mkdirSync(cwd, { recursive: true });
	const agentDir = join(root, "agent");
	return { root, cwd, agentDir };
}

function input(requestId: string, cwd: string): ClientParams<"bot/create"> {
	return {
		requestId,
		cwd,
		name: "Research Bot",
		description: "Persistent research assistant",
		systemPrompt: "Use a distinct bot prompt.",
	};
}

async function openService(agentDir: string) {
	const catalog = new SessionCatalog({ agentDir });
	await catalog.refresh();
	return { catalog, service: new BotService({ agentDir, catalog }) };
}

async function profileEditors() {
	const { cwd, agentDir } = fixture();
	const { service, catalog } = await openService(agentDir);
	const { bot } = await service.create(input("77777777-7777-4777-8777-777777777777", cwd));
	const [tool] = createBotHostTools(bot.botId, service);
	type Changes = ClientParams<"bot/update">["changes"];
	return {
		agentDir,
		service,
		catalog,
		bot,
		editInSidebar: (changes: Changes) =>
			service.updateProfile({ requestId: randomUUID(), botId: bot.botId, changes }),
		editWithTool: (changes: Pick<Changes, "description" | "systemPrompt">) =>
			tool!.execute("edit-profile", changes, undefined, undefined, {} as never),
	};
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("BotService", () => {
	it("creates one persistent bot and one memory-isolated main session", async () => {
		const { cwd, agentDir } = fixture();
		const { catalog, service } = await openService(agentDir);
		const request = input("11111111-1111-4111-8111-111111111111", cwd);

		expect(service.list()).toEqual({ bots: [] });
		const created = await service.create(request);
		const retried = await service.create(request);

		expect(retried).toEqual(created);
		expect(created.bot.botId).toBe(request.requestId);
		expect(created.session.sessionId).toBe(created.bot.mainSessionId);
		expect(created.session.bot).toEqual({ botId: created.bot.botId, kind: "main" });
		expect(created.session.useMemory).toBe(false);
		expect(created.session.contributeMemory).toBe(false);
		expect(service.list().bots).toEqual([created.bot]);
		expect(catalog.get(created.bot.mainSessionId).summary).toMatchObject({
			sessionId: created.bot.mainSessionId,
			bot: { botId: created.bot.botId, kind: "main" },
			useMemory: false,
			contributeMemory: false,
		});
	});

	it("counts only Work sessions in a shared project deletion preview", async () => {
		const { cwd, agentDir } = fixture();
		const { service, catalog } = await openService(agentDir);
		const bot = await service.create(input("22222222-2222-4222-8222-222222222222", cwd));
		const work = await catalog.create({ requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", cwd });
		await catalog.refreshProjectStorage(cwd);
		expect(catalog.projectSnapshot(cwd).refs.map((ref) => ref.summary.sessionId)).toEqual([work.sessionId]);
		expect(catalog.get(bot.bot.mainSessionId).summary.bot?.botId).toBe(bot.bot.botId);
	});

	it("restores bots and their main sessions after a restart", async () => {
		const { cwd, agentDir } = fixture();
		const request = input("22222222-2222-4222-8222-222222222222", cwd);
		const first = await openService(agentDir);
		const created = await first.service.create(request);

		const reopened = await openService(agentDir);
		expect(reopened.service.list()).toEqual({ bots: [created.bot] });
		expect(reopened.service.get(created.bot.botId)).toEqual(created.bot);
		await expect(reopened.service.create(request)).resolves.toEqual(created);
	});

	it("rejects request id reuse and ordinary-session binding spoofing", async () => {
		const { cwd, agentDir } = fixture();
		const { catalog, service } = await openService(agentDir);
		const request = input("33333333-3333-4333-8333-333333333333", cwd);
		const created = await service.create(request);

		await expect(service.create({ ...request, systemPrompt: "Changed" })).rejects.toMatchObject({
			code: "REQUEST_ID_REUSED",
		});
		await expect(
			catalog.create({
				requestId: created.bot.mainSessionId,
				cwd,
				name: created.bot.name,
				useMemory: false,
				contributeMemory: false,
			}),
		).rejects.toMatchObject({ code: "REQUEST_ID_REUSED" });
	});

	it("does not leave a profile behind for an invalid working directory", async () => {
		const { root, agentDir } = fixture();
		const { service } = await openService(agentDir);
		const request = input("55555555-5555-4555-8555-555555555555", join(root, "missing"));

		await expect(service.create(request)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
		expect(service.list()).toEqual({ bots: [] });
	});

	it("creates a managed bot with one persistent assistant greeting", async () => {
		const { agentDir } = fixture();
		const { catalog, service } = await openService(agentDir);
		const request = {
			requestId: "66666666-6666-4666-8666-666666666666",
			name: "Named Bot",
			greeting: "Jason，你好！我是 Named Bot。你希望我帮你做什么？",
		};
		const created = await service.create(request);
		expect(created.bot.description).toBe("");
		expect(created.bot.systemPrompt).toBe("");
		expect(created.session.cwdOrigin).toBe("managed");
		expect(created.session.cwd).toContain("workspaces");

		await service.create(request);
		const manager = SessionManager.open(catalog.get(created.bot.mainSessionId).path);
		try {
			const messages = manager.buildSessionContext().messages;
			expect(messages).toHaveLength(1);
			expect(messages[0]).toMatchObject({
				role: "assistant",
				content: [{ type: "text", text: request.greeting }],
			});
		} finally {
			manager.close();
		}
	});

	it.each(["sidebar", "bot"] as const)("merges independent profile edits with the %s writing first", async (first) => {
		const { bot, agentDir, editInSidebar, editWithTool } = await profileEditors();
		const sidebar = () =>
			editInSidebar({ systemPrompt: { expected: bot.systemPrompt, value: "Instructions saved by the user" } });
		const agentEdit = () =>
			editWithTool({ description: { expected: bot.description, value: "A careful review assistant" } });
		if (first === "sidebar") {
			await sidebar();
			await agentEdit();
		} else {
			await agentEdit();
			await sidebar();
		}
		expect((await openService(agentDir)).service.get(bot.botId)).toMatchObject({
			name: bot.name,
			description: "A careful review assistant",
			systemPrompt: "Instructions saved by the user",
		});
	});

	it.each(["sidebar", "bot"] as const)(
		"rejects a conflicting profile edit atomically with the %s writing first",
		async (first) => {
			const { bot, service, catalog, editInSidebar, editWithTool } = await profileEditors();
			const sidebar = () =>
				editInSidebar({
					name: { expected: bot.name, value: "User name" },
					systemPrompt: { expected: bot.systemPrompt, value: "User instructions" },
				});
			const agentEdit = () =>
				editWithTool({
					description: { expected: bot.description, value: "Bot description" },
					systemPrompt: { expected: bot.systemPrompt, value: "Bot instructions" },
				});
			if (first === "sidebar") {
				await sidebar();
				await expect(agentEdit()).rejects.toThrow(/changed/i);
				expect(service.get(bot.botId)).toMatchObject({
					name: "User name",
					description: bot.description,
					systemPrompt: "User instructions",
				});
			} else {
				await agentEdit();
				await expect(sidebar()).rejects.toMatchObject({ code: "CONFLICT" });
				expect(service.get(bot.botId)).toMatchObject({
					name: bot.name,
					description: "Bot description",
					systemPrompt: "Bot instructions",
				});
				expect(catalog.get(bot.mainSessionId).summary.name).toBe(bot.name);
			}
		},
	);

	it("ignores echoed and converged fields without changing the revision, and persists explicit clears", async () => {
		const { bot, agentDir, service, editInSidebar, editWithTool } = await profileEditors();
		const changes = { systemPrompt: { expected: bot.systemPrompt, value: "User instructions" } };
		const { bot: edited } = await editInSidebar(changes);
		await editWithTool(changes);
		await editWithTool({ systemPrompt: { expected: bot.systemPrompt, value: bot.systemPrompt } });
		expect(service.get(bot.botId)).toEqual(edited);
		await editWithTool({ description: { expected: bot.description, value: "" } });
		expect((await openService(agentDir)).service.get(bot.botId)).toMatchObject({
			description: "",
			systemPrompt: "User instructions",
		});
	});

	it("updates a profile and its built-in appearance with conflict protection", async () => {
		const { cwd, agentDir } = fixture();
		const { service } = await openService(agentDir);
		const created = await service.create(input("88888888-8888-4888-8888-888888888888", cwd));
		const appearance = { shape: "hex", color: "#27b98b" } as const;
		const { bot: updated } = await service.updateProfile({
			requestId: "99999999-9999-4999-8999-999999999999",
			botId: created.bot.botId,
			changes: {
				name: { expected: created.bot.name, value: "Product Bot" },
				description: { expected: created.bot.description, value: "Product manager" },
				systemPrompt: { expected: created.bot.systemPrompt, value: "Clarify goals first." },
				shape: { expected: created.bot.appearance.shape, value: appearance.shape },
			},
		});
		expect(updated).toMatchObject({
			name: "Product Bot",
			appearance: { shape: "hex", color: created.bot.appearance.color },
		});
		const { bot: recolored } = await service.updateProfile({
			botId: created.bot.botId,
			requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
			changes: { color: { expected: created.bot.appearance.color, value: appearance.color } },
		});
		expect(recolored.appearance).toEqual(appearance);
		await expect(
			service.updateProfile({
				requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
				botId: created.bot.botId,
				changes: { color: { expected: created.bot.appearance.color, value: "#ffffff" } },
			}),
		).rejects.toMatchObject({ code: "CONFLICT" });

		const reopened = await openService(agentDir);
		expect(reopened.service.get(created.bot.botId)).toEqual(recolored);
	});

	it("restores multiple legacy profiles with independent default appearances and without photo metadata", async () => {
		const { cwd, agentDir } = fixture();
		const { service } = await openService(agentDir);
		const created = await service.create(input("12121212-1212-4121-8121-121212121212", cwd));
		const second = await service.create(input("13131313-1313-4131-8131-131313131313", cwd));
		for (const bot of [created.bot, second.bot]) {
			const path = join(agentDir, "bots", bot.botId, "profile.json");
			const stored = JSON.parse(readFileSync(path, "utf8"));
			delete stored.bot.appearance;
			stored.bot.avatar = { mediaType: "image/png", byteLength: 8 };
			writeFileSync(path, JSON.stringify(stored), "utf8");
		}

		const reopened = await openService(agentDir);
		expect(reopened.service.get(created.bot.botId)).toEqual({
			...created.bot,
			appearance: DEFAULT_BOT_APPEARANCE,
		});
		expect(reopened.service.get(created.bot.botId)).not.toHaveProperty("avatar");
		const result = reopened.service.list();
		expect(result.bots).toHaveLength(2);
		expect(result.bots[0]!.appearance).not.toBe(result.bots[1]!.appearance);
		const request = validateClientRequest({ jsonrpc: "2.0", id: "legacy-bot-list", method: "bot/list", params: {} });
		expect(() => validateResponseFor("client", request, { jsonrpc: "2.0", id: request.id, result })).not.toThrow();
	});

	it("replays the original creation and rename after persona changes and restart", async () => {
		const { cwd, agentDir } = fixture();
		const first = await openService(agentDir);
		const request = input("33333333-3333-4333-8333-333333333333", cwd);
		const { bot } = await first.service.create(request);
		const rename = {
			botId: bot.botId,
			requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
			changes: { name: { expected: bot.name, value: "Renamed Bot" } },
		};
		const { bot: renamed } = await first.service.updateProfile(rename);
		const { bot: persona } = await first.service.updateProfile({
			botId: bot.botId,
			changes: { description: { expected: bot.description, value: "New description" } },
		});
		const reopened = await openService(agentDir);
		expect(await reopened.service.create(request)).toMatchObject({ bot: persona, session: { name: renamed.name } });
		expect(await reopened.service.updateProfile(rename)).toMatchObject({
			bot: persona,
			session: { name: renamed.name },
		});
		await expect(reopened.service.create({ ...request, name: renamed.name })).rejects.toMatchObject({
			code: "REQUEST_ID_REUSED",
		});
	});

	it("keeps the old profile after a rename failure and allows the same request to finish", async () => {
		const { cwd, agentDir } = fixture();
		const { catalog, service } = await openService(agentDir);
		const { bot } = await service.create(input("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", cwd));
		const change = {
			requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
			botId: bot.botId,
			changes: {
				name: { expected: bot.name, value: "Another name" },
				description: { expected: bot.description, value: "New description" },
			},
		};
		vi.spyOn(catalog, "renameClosedSession").mockRejectedValueOnce(new Error("simulated write failure"));
		await expect(service.updateProfile(change)).rejects.toThrow("simulated write failure");
		expect(service.get(bot.botId)).toEqual(bot);
		expect(catalog.get(bot.mainSessionId).summary.name).toBe(bot.name);
		expect(await service.updateProfile(change)).toMatchObject({
			bot: { name: "Another name", description: "New description" },
			session: { name: "Another name" },
		});
	});

	it("recovers a journal rename interrupted before the profile commit", async () => {
		const { cwd, agentDir } = fixture();
		const { catalog, service } = await openService(agentDir);
		const { bot } = await service.create(input("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", cwd));
		const markers = join(agentDir, "bots", ".renames");
		mkdirSync(markers, { recursive: true });
		writeFileSync(join(markers, bot.botId), "");
		await catalog.renameClosedSession(bot.mainSessionId, "Interrupted rename");
		const reopened = await openService(agentDir);
		await reopened.service.recoverRenames();
		expect(reopened.service.get(bot.botId)).toEqual(bot);
		expect(reopened.catalog.get(bot.mainSessionId).summary.name).toBe(bot.name);
		expect(existsSync(join(markers, bot.botId))).toBe(false);
	});

	it("round-trips full-size instructions and greeting and pages large bot lists within the wire limit", async () => {
		const { agentDir } = fixture();
		const { service } = await openService(agentDir);
		const text = String.fromCharCode(1).repeat(65536);
		const { bot } = await service.create({
			requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
			name: "Long",
			greeting: text,
			systemPrompt: text,
		});
		expect(service.get(bot.botId).systemPrompt).toBe(text);
		const root = join(agentDir, "bots");
		const record = JSON.parse(readFileSync(join(root, bot.botId, "profile.json"), "utf8"));
		delete record.greeting;
		const ids = [bot.botId];
		for (let index = 0; index < 24; index++) {
			const botId = `bot-${index}`;
			ids.push(botId);
			mkdirSync(join(root, botId));
			writeFileSync(join(root, botId, "profile.json"), JSON.stringify({ ...record, bot: { ...bot, botId } }));
		}
		const page = service.list();
		expect(page.nextAfterBotId).toBeTruthy();
		const request = validateClientRequest({ jsonrpc: "2.0", id: "page", method: "bot/list", params: {} });
		validateResponseFor("client", request, { jsonrpc: "2.0", id: request.id, result: page });
		const rest = service.list({ afterBotId: page.nextAfterBotId });
		expect(rest.nextAfterBotId).toBeUndefined();
		expect([...page.bots, ...rest.bots].map((entry) => entry.botId).sort()).toEqual(ids.sort());
	});

	it("enforces the directory limit on new bots while accepting a creation replay at capacity", async () => {
		const { agentDir, cwd } = fixture();
		const { service } = await openService(agentDir);
		const root = join(agentDir, "bots");
		mkdirSync(join(root, ".renames"), { recursive: true });
		writeFileSync(join(root, "local-note"), "");
		for (let index = 0; index < 999; index++) mkdirSync(join(root, `existing-${index}`));
		const request = input("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", cwd);
		const first = await service.create(request);
		await expect(service.create(request)).resolves.toEqual(first);
		const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
		await expect(service.create({ ...request, requestId: second })).rejects.toMatchObject({ code: "OVERLOADED" });
		expect(existsSync(join(root, second))).toBe(false);
	});

	it("classifies a legacy header carrying Bot metadata as corrupt in the catalog and the runtime", async () => {
		const { cwd, agentDir } = fixture();
		const { catalog, service } = await openService(agentDir);
		const { bot } = await service.create(input("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", cwd));
		const { path } = catalog.get(bot.mainSessionId);
		const [line, ...entries] = readFileSync(path, "utf8").split("\n");
		writeFileSync(path, [JSON.stringify({ ...JSON.parse(line!), version: 15 }), ...entries].join("\n"));
		await catalog.refresh();
		expect(catalog.list({}).sessions).toMatchObject([{ state: "corrupt" }]);
		expect(() => SessionManager.openReadOnly(path)).toThrow("Bot header fields require a v16 session header");
	});

	it("keeps edited legacy profiles usable without treating their current instructions as a creation receipt", async () => {
		const { cwd, agentDir } = fixture();
		const { service } = await openService(agentDir);
		const request = input("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", cwd);
		const { bot } = await service.create(request);
		const { bot: changed } = await service.updateProfile({
			botId: bot.botId,
			changes: { description: { expected: bot.description, value: "Edited" } },
		});
		const path = join(agentDir, "bots", bot.botId, "profile.json");
		const record = JSON.parse(readFileSync(path, "utf8"));
		delete record.creationHash;
		writeFileSync(path, JSON.stringify(record));
		expect(service.get(bot.botId)).toEqual(changed);
		await expect(
			service.create({ ...request, description: changed.description, systemPrompt: changed.systemPrompt }),
		).rejects.toMatchObject({ code: "REQUEST_ID_REUSED" });
	});

	it("fails closed when a stored bot profile is corrupt", async () => {
		const { cwd, agentDir } = fixture();
		const { service } = await openService(agentDir);
		const created = await service.create(input("44444444-4444-4444-8444-444444444444", cwd));
		writeFileSync(join(agentDir, "bots", created.bot.botId, "profile.json"), "{}", "utf8");

		expect(() => service.list()).toThrowError(expect.objectContaining({ code: "OPERATION_FAILED" }));
		expect(() => service.get(created.bot.botId)).toThrowError(expect.objectContaining({ code: "OPERATION_FAILED" }));
	});
});
