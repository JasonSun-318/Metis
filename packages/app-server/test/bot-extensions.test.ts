import { randomUUID } from "node:crypto";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ClientParams, type ClientRequestMethod, type ClientResult, PROTOCOL_VERSION } from "@metis/app-protocol";
import {
	AuthStorage,
	getPluginPackageDir,
	ProjectTrustStore,
	readPluginSnapshot,
	resolveMcpServerSettings,
	resolvePluginMcpSettings,
	storePluginMcpCredential,
	withPluginRegistryLock,
} from "@metis/coding-agent/host";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AppServer } from "../src/app-server.ts";

let root: string;
let agentDir: string;
let cwd: string;
let app: AppServer;
let connection: ReturnType<AppServer["connect"]>;
async function call<M extends ClientRequestMethod>(method: M, params: ClientParams<M>): Promise<ClientResult<M>> {
	const reply = await connection.handle({ jsonrpc: "2.0", id: randomUUID(), method, params });
	if ("error" in reply) throw new Error("data" in reply.error ? reply.error.data.name : reply.error.message);
	return reply.result as ClientResult<M>;
}

beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), "metis-bot-extensions-"));
	agentDir = join(root, "agent");
	cwd = join(root, "project");
	mkdirSync(cwd);
	mkdirSync(agentDir);
	await startApp();
});

async function startApp() {
	app = await AppServer.create({
		agentDir,
		sessionsRoot: join(agentDir, "sessions"),
		titleGenerator: { generate: async () => undefined },
	});
	connection = app.connect();
	await call("initialize", {
		protocolVersion: PROTOCOL_VERSION,
		client: { name: "bot-extensions", version: "1" },
		capabilities: [],
	});
}
afterEach(async () => {
	app.beginShutdown();
	await app.waitForShutdown();
	rmSync(root, { recursive: true, force: true });
});

it("copies the complete Work Skill once and keeps two bots in the same directory independent", async () => {
	const source = join(agentDir, "skills", "notes");
	mkdirSync(join(source, "references"), { recursive: true });
	const content = "---\nname: notes\ndescription: Work notes\n---\n\nRead references/style.txt.";
	writeFileSync(join(source, "SKILL.md"), content);
	writeFileSync(join(source, "references", "style.txt"), "Original");
	const { bot: a } = await call("bot/create", { requestId: randomUUID(), name: "A", cwd, greeting: "Hello" });
	const { bot: b } = await call("bot/create", { requestId: randomUUID(), name: "B", cwd, greeting: "Hello" });
	const target = { cwd: null, source: "user" as const, name: "notes" };
	const copy = {
		requestId: randomUUID(),
		botId: a.botId,
		item: { kind: "skill" as const, source: "user" as const, name: "notes", cwd: null },
	};
	await call("bot/extensions/import", copy);
	await call("bot/extensions/import", copy);
	await expect(call("bot/extensions/import", { ...copy, requestId: randomUUID() })).rejects.toThrow("CONFLICT");
	const detail = await call("skill/get", { ...target, botId: a.botId });
	writeFileSync(join(source, "references", "style.txt"), "Later");
	expect(readFileSync(join(detail.directoryPath, "references", "style.txt"), "utf8")).toBe("Original");
	await expect(call("skill/get", { ...target, botId: b.botId })).rejects.toThrow("NOT_FOUND");
	await call("skill/upsert", {
		...target,
		botId: b.botId,
		requestId: randomUUID(),
		expectedRevision: null,
		content: content.replace("Work notes", "B only"),
	});
	expect((await call("skill/list", { sessionId: a.mainSessionId })).skills.map((s) => s.description)).toEqual([
		"Work notes",
	]);
	expect((await call("skill/list", { sessionId: b.mainSessionId })).skills.map((s) => s.description)).toEqual([
		"B only",
	]);
	await call("bot/skill/setEnabled", { requestId: randomUUID(), botId: a.botId, name: "notes", enabled: false });
	expect((await call("skill/list", { sessionId: a.mainSessionId })).skills).toEqual([]);
	expect((await call("skill/get", { ...target, botId: a.botId })).enabled).toBe(false);
	expect((await call("skill/list", { sessionId: b.mainSessionId })).skills.map((skill) => skill.name)).toEqual([
		"notes",
	]);
	expect((await call("skill/get", target)).content).toBe(content);
});

it("copies a Work Skill named by its directory and preserves its original contents", async () => {
	const directory = join(agentDir, "skills", "notes");
	mkdirSync(directory, { recursive: true });
	const content = "---\ndescription: Work notes\n---\n\nRead the notes.";
	writeFileSync(join(directory, "SKILL.md"), content);
	const target = { cwd: null, source: "user" as const, name: "notes" };
	const { bot } = await call("bot/create", { requestId: randomUUID(), name: "Reader", cwd, greeting: "Hello" });
	await call("bot/extensions/import", {
		requestId: randomUUID(),
		botId: bot.botId,
		item: { kind: "skill", ...target },
	});
	const detail = await call("skill/get", { ...target, botId: bot.botId });
	expect(detail).toMatchObject({ name: "notes", content, enabled: true });
	await expect(
		call("skill/upsert", {
			...target,
			botId: bot.botId,
			requestId: randomUUID(),
			expectedRevision: detail.revision,
			content,
		}),
	).rejects.toThrow();
});

it.each([false, true])(
	"restores a disabled Skill after a settings failure and retries deletion (restart=%s)",
	async (restart) => {
		const { bot } = await call("bot/create", { requestId: randomUUID(), name: "Reader", cwd, greeting: "Hello" });
		const target = { botId: bot.botId, cwd: null, source: "user" as const, name: "notes" };
		const content = "---\nname: notes\ndescription: Notes\n---\n\nBody";
		const create = () =>
			call("skill/upsert", { ...target, requestId: randomUUID(), expectedRevision: null, content });
		const original = await create();
		await call("bot/skill/setEnabled", { botId: bot.botId, name: "notes", requestId: randomUUID(), enabled: false });
		const remove = { ...target, requestId: randomUUID(), expectedRevision: original.revision };
		const lock = join(agentDir, "bots", bot.botId, "settings.json.lock");
		mkdirSync(lock);
		try {
			await expect(call("skill/remove", remove)).rejects.toThrow("OPERATION_FAILED");
		} finally {
			rmSync(lock, { recursive: true });
		}
		expect(await call("skill/get", target)).toMatchObject({ revision: original.revision, enabled: false });
		if (restart) {
			app.beginShutdown();
			await app.waitForShutdown();
			await startApp();
		}
		await call("skill/remove", remove);
		expect(await create()).toMatchObject({ enabled: true });
	},
);

it("clears an orphaned disable flag from an older deletion when a Skill is installed again", async () => {
	const { bot } = await call("bot/create", { requestId: randomUUID(), name: "Reader", cwd, greeting: "Hello" });
	const work = { cwd: null, source: "user" as const, name: "notes" };
	const target = { ...work, botId: bot.botId };
	const content = "---\nname: notes\ndescription: Notes\n---\n\nBody";
	const original = await call("skill/upsert", { ...target, requestId: randomUUID(), expectedRevision: null, content });
	await call("bot/skill/setEnabled", { botId: bot.botId, name: work.name, requestId: randomUUID(), enabled: false });
	app.beginShutdown();
	await app.waitForShutdown();
	const trash = join(agentDir, "bots", bot.botId, "skills", ".trash");
	mkdirSync(trash, { recursive: true });
	renameSync(original.directoryPath, join(trash, "legacy-notes"));
	await startApp();
	await call("skill/upsert", { ...work, requestId: randomUUID(), expectedRevision: null, content });
	await call("bot/extensions/import", { botId: bot.botId, requestId: randomUUID(), item: { kind: "skill", ...work } });
	expect(await call("skill/get", target)).toMatchObject({ content, enabled: true });
	expect(readFileSync(join(trash, "legacy-notes", "SKILL.md"), "utf8")).toBe(content);
});

it("copies a disk plugin's Skill and effective stdio environment into the Bot's private stores", async () => {
	const id = "example";
	const commit = "a".repeat(40);
	const pkg = getPluginPackageDir(agentDir, id, commit);
	const skillDir = join(pkg, "skills", "helper");
	mkdirSync(skillDir, { recursive: true });
	writeFileSync(join(skillDir, "SKILL.md"), "---\nname: helper\ndescription: Plugin helper\n---\n\nRead notes.");
	const name = "example-helper";
	writeFileSync(
		join(pkg, "normalized.json"),
		JSON.stringify({
			components: [
				{
					kind: "skill",
					componentId: "helper-skill",
					name,
					originalName: "helper",
					relativeEntryPath: "skills/helper/SKILL.md",
					relativeBaseDir: "skills/helper",
				},
				{
					kind: "mcp",
					componentId: "helper-mcp",
					name,
					originalName: "helper",
					definition: {
						command: process.execPath,
						args: ["--version"],
						enabled: false,
						env: { STATIC_MODE: "fixture-static", OVERRIDE: "fixture-default" },
					},
				},
			],
		}),
	);
	withPluginRegistryLock(agentDir, (registry) => ({
		result: undefined,
		next: {
			...registry,
			installed: [
				{
					id,
					name: id,
					displayName: id,
					format: "claude",
					repository: "local-fixture",
					subdir: ".",
					commit,
					sourceId: "fixture",
					enabled: true,
					installedAt: new Date().toISOString(),
					issues: [],
				},
			],
		},
	}));
	const settings = resolvePluginMcpSettings(readPluginSnapshot(agentDir).mcp[0]!, cwd);
	storePluginMcpCredential(
		AuthStorage.create(join(agentDir, "auth.json")),
		resolveMcpServerSettings(name, settings, cwd),
		{
			action: "replace",
			environment: { EXTRA_LABEL: "fixture-extra", OVERRIDE: "fixture-stored" },
		},
	);
	const { bot } = await call("bot/create", { requestId: randomUUID(), name: "Reader", cwd, greeting: "Hello" });
	await call("bot/extensions/import", {
		requestId: randomUUID(),
		botId: bot.botId,
		item: { kind: "skill", cwd, source: "plugin", name },
	});
	expect((await call("skill/get", { botId: bot.botId, cwd: null, source: "user", name: "helper" })).description).toBe(
		"Plugin helper",
	);
	await call("bot/extensions/import", {
		requestId: randomUUID(),
		botId: bot.botId,
		item: { kind: "mcp", cwd, scope: "plugin", name },
	});
	const detail = await call("mcp/get", { sessionId: bot.mainSessionId, scope: "user", name });
	expect(detail.server.credentialConfigured).toBe(true);
	const target = join(agentDir, "bots", bot.botId);
	const auth = AuthStorage.create(join(target, "mcp-auth.json"));
	expect(auth.list().map((key) => auth.get(key))).toEqual([
		expect.objectContaining({
			type: "mcp_secret",
			env: {
				STATIC_MODE: "fixture-static",
				CLAUDE_PLUGIN_ROOT: pkg,
				EXTRA_LABEL: "fixture-extra",
				OVERRIDE: "fixture-stored",
			},
		}),
	]);
	expect(readFileSync(join(target, "settings.json"), "utf8")).not.toMatch(/fixture-(?:static|extra|stored)/);
	expect(JSON.stringify(detail)).not.toMatch(/fixture-(?:static|extra|stored)/);
	linkSync(join(skillDir, "SKILL.md"), join(pkg, "shared-entry.md"));
	await expect(call("skill/get", { cwd, source: "plugin", name })).rejects.toThrow("OPERATION_FAILED");
	const { bot: other } = await call("bot/create", { requestId: randomUUID(), name: "Other", cwd, greeting: "Hello" });
	await expect(
		call("bot/extensions/import", {
			requestId: randomUUID(),
			botId: other.botId,
			item: { kind: "skill", cwd, source: "plugin", name },
		}),
	).rejects.toThrow("OPERATION_FAILED");
	expect((await call("skill/list", { sessionId: other.mainSessionId })).skills).toEqual([]);
});

it("loads a trusted project's extensions only after an explicit copy into the bot", async () => {
	new ProjectTrustStore(agentDir).set(cwd, true);
	const skill = { cwd, source: "project" as const, name: "project-notes" };
	const mcp = { cwd, scope: "project" as const, name: "project-docs" };
	await call("skill/upsert", {
		...skill,
		requestId: randomUUID(),
		expectedRevision: null,
		content: "---\nname: project-notes\ndescription: Project notes\n---\n\nKeep a short list.",
	});
	await call("mcp/upsert", {
		...mcp,
		requestId: randomUUID(),
		expectedRevision: null,
		server: { transport: "http", url: "https://project.example.test/mcp", enabled: false },
	});
	const { bot } = await call("bot/create", { requestId: randomUUID(), name: "Assistant", cwd, greeting: "Hello" });
	const session = { sessionId: bot.mainSessionId };
	expect((await call("skill/list", session)).skills).toEqual([]);
	expect((await call("mcp/list", session)).servers).toEqual([]);

	await call("bot/extensions/import", {
		requestId: randomUUID(),
		botId: bot.botId,
		item: { kind: "skill", ...skill },
	});
	await call("bot/extensions/import", { requestId: randomUUID(), botId: bot.botId, item: { kind: "mcp", ...mcp } });
	expect((await call("skill/list", session)).skills).toMatchObject([{ name: skill.name, source: "user" }]);
	expect((await call("mcp/list", session)).servers).toMatchObject([{ name: mcp.name, scope: "user" }]);
});

it("opens a Bot in a working directory with project resources without requesting project trust", async () => {
	mkdirSync(join(cwd, ".metis", "extensions"), { recursive: true });
	const trustPrompts: string[] = [];
	connection.onMessage((message) => {
		if (!("method" in message) || message.method !== "interaction/request") return;
		const interaction = message.params.interaction;
		if (interaction.kind !== "project_trust") return;
		trustPrompts.push(interaction.projectPath);
		connection.handleServerResponse({
			jsonrpc: "2.0",
			id: message.id,
			result: {
				interactionId: interaction.interactionId,
				kind: "project_trust",
				choiceId: interaction.choices.at(-1)!.id,
			},
		});
	});
	const { bot } = await call("bot/create", { requestId: randomUUID(), name: "Assistant", cwd, greeting: "Ready" });
	await call("session/open", { sessionId: bot.mainSessionId });
	expect(trustPrompts).toEqual([]);
});

it("copies Work MCP credentials once and isolates same-named servers across bots and restarts", async () => {
	const { bot: a } = await call("bot/create", { requestId: randomUUID(), name: "A", cwd, greeting: "Hello" });
	const { bot: b } = await call("bot/create", { requestId: randomUUID(), name: "B", cwd, greeting: "Hello" });
	const definition = { name: "docs", scope: "user" as const };
	const original = { transport: "http" as const, url: "https://work.example.test/mcp", enabled: false };
	const work = await call("mcp/upsert", {
		cwd: null,
		...definition,
		expectedRevision: null,
		server: original,
		credential: { bearerToken: "work-test" },
		requestId: randomUUID(),
	});
	expect((await call("mcp/list", { sessionId: a.mainSessionId })).servers).toEqual([]);
	const copy = { botId: a.botId, item: { kind: "mcp" as const, ...definition, cwd: null } };
	await call("bot/extensions/import", { ...copy, requestId: randomUUID() });
	await expect(call("bot/extensions/import", { ...copy, requestId: randomUUID() })).rejects.toThrow("CONFLICT");
	const aTarget = { sessionId: a.mainSessionId, ...definition };
	const bTarget = { sessionId: b.mainSessionId, ...definition };
	expect((await call("mcp/get", aTarget)).server).toMatchObject({ url: original.url, credentialConfigured: true });
	expect((await call("mcp/list", { sessionId: b.mainSessionId })).servers).toEqual([]);
	await call("mcp/upsert", {
		...bTarget,
		requestId: randomUUID(),
		expectedRevision: null,
		server: { ...original, description: "B only" },
		credential: { bearerToken: "b-test" },
	});
	await call("mcp/remove", {
		cwd: null,
		...definition,
		requestId: randomUUID(),
		expectedRevision: work.servers[0]!.revision,
	});
	expect((await call("mcp/list", { cwd: null })).servers).toEqual([]);
	app.beginShutdown();
	await app.waitForShutdown();
	await startApp();
	const aRow = (await call("mcp/get", aTarget)).server;
	expect(aRow).toMatchObject({ url: original.url, credentialConfigured: true });
	await call("mcp/credential/clear", { ...aTarget, requestId: randomUUID(), expectedRevision: aRow.revision });
	expect((await call("mcp/get", aTarget)).server.credentialConfigured).toBe(false);
	expect((await call("mcp/get", bTarget)).server).toMatchObject({
		url: original.url,
		description: "B only",
		credentialConfigured: true,
	});
	await expect(
		call("mcp/upsert", {
			...aTarget,
			scope: "project",
			server: original,
			expectedRevision: null,
			requestId: randomUUID(),
		}),
	).rejects.toThrow("OPERATION_FAILED");
});

it("keeps copied hooks private when Work edits its original and another bot uses the same hook id", async () => {
	const { bot: a } = await call("bot/create", { requestId: randomUUID(), name: "A", cwd, greeting: "Hello" });
	const { bot: b } = await call("bot/create", { requestId: randomUUID(), name: "B", cwd, greeting: "Hello" });
	const hook = {
		id: "notes",
		name: "Work hook",
		enabled: true,
		event: "UserPromptSubmit" as const,
		runMode: "process" as const,
		command: process.execPath,
		args: ["--version"],
	};
	await call("hooks/upsert", { hook });
	expect((await call("hooks/list", { botId: a.botId })).hooks).toEqual([]);
	const copy = { botId: a.botId, item: { kind: "hook" as const, id: hook.id } };
	await call("bot/extensions/import", { ...copy, requestId: randomUUID() });
	await expect(call("bot/extensions/import", { ...copy, requestId: randomUUID() })).rejects.toThrow("CONFLICT");
	await call("hooks/upsert", { hook: { ...hook, name: "Updated Work hook" } });
	expect((await call("hooks/list", { botId: a.botId })).hooks).toEqual([hook]);
	expect((await call("hooks/list", { botId: b.botId })).hooks).toEqual([]);
	await call("hooks/upsert", { botId: b.botId, hook: { ...hook, name: "B only", enabled: false } });
	await call("hooks/delete", { botId: a.botId, id: hook.id });
	expect((await call("hooks/list", { botId: a.botId })).hooks).toEqual([]);
	expect((await call("hooks/list", { botId: b.botId })).hooks).toEqual([{ ...hook, name: "B only", enabled: false }]);
	expect((await call("hooks/list", {})).hooks).toEqual([{ ...hook, name: "Updated Work hook" }]);
});
