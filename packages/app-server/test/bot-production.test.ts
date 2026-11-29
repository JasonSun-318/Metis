import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ClientParams,
	type ClientRequestMethod,
	type ClientResult,
	type DomainEvent,
	type ItemView,
	PROTOCOL_VERSION,
	RPC_ERROR_CODES,
} from "@metis/app-protocol";
import { AgentSession } from "@metis/coding-agent/host";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppServer } from "../src/app-server.ts";
import { BotGroupStore } from "../src/bot-group-store.ts";
import { BotMailbox } from "../src/bot-mailbox.ts";
import { BotService } from "../src/bot-service.ts";

const BOT_REQUEST = "99999999-9999-4999-8999-999999999999";
const TURN_ONE = "88888888-8888-4888-8888-888888888881";
const TURN_TWO = "88888888-8888-4888-8888-888888888882";

async function listen(server: Server): Promise<number> {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Expected a TCP test server");
	return address.port;
}

function reply(response: ServerResponse, delta: Record<string, unknown>, finishReason = "stop"): void {
	response.writeHead(200, { "content-type": "text/event-stream" });
	const chunk = {
		choices: [{ index: 0, delta, finish_reason: finishReason }],
		usage: { prompt_tokens: 10, completion_tokens: 2 },
	};
	response.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
}

function submitHook(marker: string) {
	return {
		id: "submit",
		name: "submit",
		enabled: true,
		event: "UserPromptSubmit" as const,
		runMode: "process" as const,
		protocol: "command-v1" as const,
		command: process.execPath,
		args: [
			"-e",
			'console.log(JSON.stringify({hookSpecificOutput:{hookEventName:"UserPromptSubmit",additionalContext:' +
				JSON.stringify(marker) +
				"}}))",
		],
	};
}

function initialize(id = "initialize") {
	return {
		jsonrpc: "2.0" as const,
		id,
		method: "initialize" as const,
		params: { protocolVersion: PROTOCOL_VERSION, client: { name: "bot-e2e", version: "1" }, capabilities: [] },
	};
}

function rpcFor(connection: ReturnType<AppServer["connect"]>) {
	return async <M extends ClientRequestMethod>(method: M, params: ClientParams<M>): Promise<ClientResult<M>> => {
		const response = await connection.handle({ jsonrpc: "2.0", id: randomUUID(), method, params });
		if ("error" in response) throw new Error(`${method}: ${response.error.message}`);
		return response.result as ClientResult<M>;
	};
}

function turnWaiter(connection: ReturnType<AppServer["connect"]>, onEvent?: (event: DomainEvent) => void) {
	const completed = new Set<string>();
	const waiters = new Map<string, () => void>();
	connection.onMessage((message) => {
		if (!("method" in message) || message.method !== "connection/events") return;
		for (const event of message.params.events) {
			onEvent?.(event);
			if (event.type !== "turn/completed") continue;
			for (const id of event.turn.operationIds) {
				completed.add(id);
				waiters.get(id)?.();
				waiters.delete(id);
			}
		}
	});
	return (operationId: string) =>
		completed.has(operationId)
			? Promise.resolve()
			: new Promise<void>((resolve) => waiters.set(operationId, resolve));
}

async function runTurn(
	connection: ReturnType<AppServer["connect"]>,
	sessionId: string,
	requestId: string,
	text: string,
	wait: (operationId: string) => Promise<void>,
) {
	const { operationId } = await rpcFor(connection)("turn/start", { sessionId, requestId, text });
	await wait(operationId);
}

async function readMessageTexts(
	connection: ReturnType<AppServer["connect"]>,
	sessionId: string,
	role: "assistant" | "user",
): Promise<string[]> {
	const { items } = await rpcFor(connection)("session/readItems", { sessionId, beforeItemId: null, limit: 200 });
	return items
		.filter((item) => item.role === role)
		.flatMap((item) => item.content.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])));
}

describe("Bot production conversation", () => {
	const roots: string[] = [];
	const apps = new Set<AppServer>();
	const providers = new Set<Server>();

	async function configureProvider(provider: Server) {
		providers.add(provider);
		const port = await listen(provider);
		const root = mkdtempSync(join(tmpdir(), "metis-bot-production-"));
		roots.push(root);
		const agentDir = join(root, "agent");
		mkdirSync(agentDir, { recursive: true });
		writeFileSync(
			join(agentDir, "models.json"),
			JSON.stringify({
				providers: {
					local: {
						baseUrl: `http://127.0.0.1:${port}/v1`,
						apiKey: "test",
						api: "openai-completions",
						models: [{ id: "bot-test", name: "Bot test", contextWindow: 32000, maxTokens: 1024 }],
					},
				},
			}),
		);
		writeFileSync(
			join(agentDir, "settings.json"),
			JSON.stringify({ defaultProvider: "local", defaultModel: "bot-test", retry: { enabled: false } }),
		);
		return { root, agentDir };
	}

	async function startApp(agentDir: string, sessionsRoot: string): Promise<AppServer> {
		const app = await AppServer.create({
			agentDir,
			sessionsRoot,
			titleGenerator: { generate: async () => undefined },
		});
		apps.add(app);
		return app;
	}

	async function stopApp(app: AppServer) {
		app.beginShutdown();
		await app.waitForShutdown();
		apps.delete(app);
	}

	afterEach(async () => {
		for (const app of apps) await stopApp(app);
		for (const provider of providers) {
			provider.close();
			provider.closeAllConnections();
			await once(provider, "close");
		}
		providers.clear();
		for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
	});

	it("runs a bot turn and resumes its history after restart", async () => {
		const requests: Array<Record<string, unknown>> = [];
		let markGreetingStarted!: () => void;
		const greetingStarted = new Promise<void>((resolve) => {
			markGreetingStarted = resolve;
		});
		let releaseGreeting!: () => void;
		const greetingGate = new Promise<void>((resolve) => {
			releaseGreeting = resolve;
		});
		const provider = createServer(async (request, response) => {
			let body = "";
			for await (const chunk of request) body += String(chunk);
			requests.push(JSON.parse(body) as Record<string, unknown>);
			if (requests.length === 1) {
				markGreetingStarted();
				await greetingGate;
			}
			const answer = ["real greeting", "bot answer", "restored answer"][requests.length - 1] ?? "unexpected answer";
			reply(response, { content: answer });
		});
		const { root, agentDir } = await configureProvider(provider);
		const sessionsRoot = join(agentDir, "sessions");
		const cwd = join(root, "project");
		mkdirSync(cwd, { recursive: true });

		const first = await startApp(agentDir, sessionsRoot);
		const connection = first.connect();
		await connection.handle(initialize());
		const createdResponse = await connection.handle({
			jsonrpc: "2.0",
			id: "create-bot",
			method: "bot/create",
			params: {
				requestId: BOT_REQUEST,
				cwd,
				name: "Production Bot",
				description: "",
				systemPrompt: "",
				greetingContext: { displayName: "Jason", language: "zh-CN" },
			},
		});
		if (!("result" in createdResponse)) throw new Error("Bot creation failed");
		const created = createdResponse.result as ClientResult<"bot/create">;
		const sessionId = created.bot.mainSessionId;
		try {
			await greetingStarted;
			for (const method of ["session/open", "session/subscribe"] as const) {
				await expect(
					connection.handle({ jsonrpc: "2.0", id: method, method, params: { sessionId } }),
				).resolves.toHaveProperty("result");
			}
		} finally {
			releaseGreeting();
		}
		await expect.poll(() => readMessageTexts(connection, sessionId, "assistant")).toEqual(["real greeting"]);
		expect(await readMessageTexts(connection, sessionId, "user")).toEqual([]);
		await expect
			.poll(
				() =>
					JSON.parse(readFileSync(join(agentDir, "bots", BOT_REQUEST, "profile.json"), "utf8")).greetingAdded as
						| boolean
						| undefined,
			)
			.toBe(true);
		expect(JSON.stringify(requests[0])).toContain("metis_bot_initialization");
		expect(JSON.stringify(requests[0])).toContain("Jason");
		expect(JSON.stringify(requests[0])).toContain("zh-CN");
		expect(JSON.stringify(requests[0])).toContain('You are \\"Production Bot\\"');
		expect(JSON.stringify(requests[0])).not.toContain("You are Metis, a general-purpose AI agent");
		expect(
			await connection.handle({
				jsonrpc: "2.0",
				id: "fork-bot",
				method: "session/fork",
				params: { sessionId, requestId: TURN_TWO, entryId: "bot-reply" },
			}),
		).toMatchObject({ error: { code: RPC_ERROR_CODES.READ_ONLY_SESSION } });
		await rpcFor(connection)("bot/update", {
			botId: created.bot.botId,
			requestId: randomUUID(),
			changes: {
				description: { expected: created.bot.description, value: "Generated review persona" },
				systemPrompt: { expected: created.bot.systemPrompt, value: "NEXT_TURN_BOT_INSTRUCTION" },
			},
		});
		const waitFirst = turnWaiter(connection);
		await runTurn(connection, sessionId, TURN_ONE, "Hello", waitFirst);
		expect(JSON.stringify(requests[1]?.messages)).toContain("Generated review persona");
		expect(JSON.stringify(requests[1]?.messages)).toContain("NEXT_TURN_BOT_INSTRUCTION");
		expect(await readMessageTexts(connection, sessionId, "assistant")).toEqual(["real greeting", "bot answer"]);
		expect(
			await connection.handle({ jsonrpc: "2.0", id: "list-bot-preview", method: "session/list", params: {} }),
		).toMatchObject({
			result: {
				sessions: expect.arrayContaining([expect.objectContaining({ sessionId, botMessagePreview: "bot answer" })]),
			},
		});
		expect(JSON.stringify(requests[0])).toContain("Production Bot");
		expect(JSON.stringify(requests[0])).toContain("update_bot_profile");
		await stopApp(first);

		const second = await startApp(agentDir, sessionsRoot);
		const restored = second.connect();
		await restored.handle(initialize("initialize-restored"));
		expect(
			await restored.handle({ jsonrpc: "2.0", id: "list-restored-preview", method: "session/list", params: {} }),
		).toMatchObject({
			result: {
				sessions: expect.arrayContaining([expect.objectContaining({ sessionId, botMessagePreview: "bot answer" })]),
			},
		});
		expect(
			await restored.handle({ jsonrpc: "2.0", id: "list-restored", method: "bot/list", params: {} }),
		).toMatchObject({ result: { bots: [{ botId: BOT_REQUEST, mainSessionId: sessionId }] } });
		await restored.handle({ jsonrpc: "2.0", id: "open-restored", method: "session/open", params: { sessionId } });
		await restored.handle({
			jsonrpc: "2.0",
			id: "subscribe-restored",
			method: "session/subscribe",
			params: { sessionId },
		});
		const waitSecond = turnWaiter(restored);
		await runTurn(restored, sessionId, TURN_TWO, "Continue", waitSecond);
		expect(await readMessageTexts(restored, sessionId, "assistant")).toEqual(
			expect.arrayContaining(["bot answer", "restored answer"]),
		);
		expect(JSON.stringify(requests[1])).toContain("real greeting");
		expect(JSON.stringify(requests[2])).toContain("bot answer");
		expect(JSON.stringify(requests[2])).toContain("metis_bot_initialization");
		expect(requests).toHaveLength(3);
	}, 30_000);

	it.each(["model failure", "human steer"])(
		"recovers pending mail after restart and withholds an unfinished or private answer on %s",
		async (scenario) => {
			let recipientAttempts = 0;
			let release!: () => void;
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const provider = createServer(async (request, response) => {
				let body = "";
				for await (const part of request) body += String(part);
				const { messages } = JSON.parse(body);
				if (JSON.stringify(messages[0]).includes("Recipient role")) {
					recipientAttempts++;
					if (scenario === "human steer") {
						await gate;
						reply(response, {
							content: recipientAttempts === 1 ? "Finishing first step" : "Private human answer",
						});
						return;
					}
					response.writeHead(400, { "content-type": "application/json" });
					response.end(JSON.stringify({ error: { message: "Unavailable test model" } }));
				} else {
					reply(response, { content: "Failure noted" });
				}
			});
			const { agentDir } = await configureProvider(provider);
			const sessionsRoot = join(agentDir, "sessions");
			const first = await startApp(agentDir, sessionsRoot);
			const setup = first.connect();
			await setup.handle(initialize());
			const configure = rpcFor(setup);
			const { bot: a } = await configure("bot/create", { requestId: randomUUID(), name: "A", greeting: "Ready" });
			const { bot: b } = await configure("bot/create", {
				requestId: randomUUID(),
				name: "B",
				greeting: "Ready",
				systemPrompt: "Recipient role",
			});
			await stopApp(first);
			// Model a process exit between persisting the send and its first transcript write.
			const mailbox = new BotMailbox(agentDir, new BotService({ agentDir, catalog: first.catalog }));
			const [pending] = mailbox.enqueue(a.botId, "persisted-call", {
				recipientBotIds: [b.botId],
				text: "Check this",
			});
			mailbox.close();
			const app = await startApp(agentDir, sessionsRoot);
			const connection = app.connect();
			await connection.handle(initialize());
			const rpc = rpcFor(connection);
			if (scenario === "human steer") {
				try {
					await expect.poll(() => recipientAttempts, { timeout: 10_000 }).toBe(1);
					await rpc("turn/steer", {
						sessionId: b.mainSessionId,
						requestId: randomUUID(),
						text: "Private human direction",
						delivery: "steer",
					});
				} finally {
					release();
				}
			}
			for (const sessionId of [a.mainSessionId, b.mainSessionId]) {
				await expect
					.poll(
						async () =>
							(await rpc("session/readItems", { sessionId, beforeItemId: null, limit: 100 })).items.flatMap(
								(item) => (item.botMessage ? [item.botMessage] : []),
							),
						{ timeout: 10_000 },
					)
					.toMatchObject([
						{ messageId: pending!.botMessage.messageId, kind: "request" },
						{ kind: "failed", replyTo: { messageId: pending!.botMessage.messageId } },
					]);
			}
			expect(recipientAttempts).toBe(scenario === "human steer" ? 2 : 1);
		},
		30_000,
	);

	it("shares addressed group exchanges with sleeping members without waking them or entering private chats", async () => {
		const prompts: { role: string; text: string }[] = [];
		const provider = createServer(async (request, response) => {
			let body = "";
			for await (const chunk of request) body += String(chunk);
			const { messages } = JSON.parse(body);
			const role = JSON.stringify(messages[0]).includes("Legal reviewer") ? "legal" : "finance";
			const text = JSON.stringify(messages.at(-1));
			prompts.push({ role, text });
			reply(response, { content: role === "legal" ? "Clause seven signed" : "Budget reviewed" });
		});
		const { agentDir } = await configureProvider(provider);
		const root = join(agentDir, "sessions");
		const start = async () => {
			const app = await startApp(agentDir, root);
			const connection = app.connect();
			await connection.handle(initialize());
			const groupEvents: (string | undefined)[] = [];
			connection.onMessage((frame) => {
				if (!("method" in frame) || frame.method !== "connection/events") return;
				for (const event of frame.params.events)
					if (event.type === "bot/group/changed") groupEvents.push(event.message?.messageId);
			});
			return { app, rpc: rpcFor(connection), groupEvents };
		};
		const first = await start();
		const { rpc } = first;
		const make = async (name: string, systemPrompt: string) =>
			(await rpc("bot/create", { requestId: randomUUID(), name, systemPrompt, greeting: "Private greeting" })).bot;
		const legal = await make("Legal", "Legal reviewer");
		const finance = await make("Finance", "Finance reviewer");
		const outside = await make("Other", "Another role");
		await expect(rpc("bot/group/history", { groupId: randomUUID() })).rejects.toThrow();
		expect(existsSync(join(agentDir, "bots", ".groups.sqlite"))).toBe(false);
		const create = { requestId: randomUUID(), memberIds: [legal.botId, finance.botId] };
		const { group } = await rpc("bot/group/create", create);
		expect(group.name).toBe("Legal、Finance");
		expect((await rpc("bot/group/create", create)).group).toEqual(group);
		const groupId = group.groupId;
		const addressed = { groupId, requestId: randomUUID(), text: "@Legal review clause seven" };
		const { message } = await rpc("bot/group/send", addressed);
		await expect.poll(async () => (await rpc("bot/group/history", { groupId })).messages.length).toBe(2);
		expect(prompts.map((entry) => entry.role)).toEqual(["legal"]);
		expect(prompts[0]?.text).not.toContain("Private greeting");
		expect((await rpc("bot/group/send", addressed)).message.messageId).toBe(message.messageId);
		expect(first.groupEvents.filter((id) => id === undefined)).toHaveLength(1);
		expect(first.groupEvents.filter((id) => id === message.messageId)).toHaveLength(1);
		await expect(rpc("bot/group/send", { ...addressed, text: "Changed" })).rejects.toThrow();
		await expect(
			rpc("bot/group/send", { groupId, requestId: randomUUID(), text: "Hello", mentionIds: [outside.botId] }),
		).rejects.toThrow();
		await stopApp(first.app);
		const reopened = await start();
		await reopened.rpc("bot/group/create", create);
		await reopened.rpc("bot/group/send", addressed);
		expect(reopened.groupEvents).toEqual([]);
		const latest = (await reopened.rpc("bot/group/history", { groupId })).messages.at(-1)!;
		expect((await reopened.rpc("bot/group/list", {})).groups).toContainEqual({
			...group,
			lastMessageAt: latest.createdAt,
		});
		const { message: followUp } = await reopened.rpc("bot/group/send", {
			groupId,
			requestId: randomUUID(),
			text: "Summarize the exchange",
			mentionIds: [finance.botId],
		});
		await expect.poll(async () => (await reopened.rpc("bot/group/history", { groupId })).messages.length).toBe(4);
		expect(prompts.map((entry) => entry.role)).toEqual(["legal", "finance"]);
		expect(prompts[1]?.text).toContain("review clause seven");
		expect(prompts[1]?.text).toContain("Clause seven signed");
		const page = await reopened.rpc("bot/group/history", { groupId, limit: 2 });
		expect(page.messages.at(-1)?.replyToMessageId).toBe(followUp.messageId);
		expect(
			(await reopened.rpc("bot/group/history", { groupId, beforeSequence: page.nextBeforeSequence })).messages[0]
				?.messageId,
		).toBe(message.messageId);
		await reopened.rpc("bot/group/send", { groupId, requestId: randomUUID(), text: "Everyone review" });
		await expect.poll(async () => (await reopened.rpc("bot/group/history", { groupId })).messages.length).toBe(7);
		expect(
			prompts
				.slice(2)
				.map((entry) => entry.role)
				.sort(),
		).toEqual(["finance", "legal"]);
		expect((await reopened.rpc("session/list", {})).sessions.map((session) => session.sessionId).sort()).toEqual(
			[legal.mainSessionId, finance.mainSessionId, outside.mainSessionId].sort(),
		);
		// All four model calls belong to hidden group sessions. Each test response uses 12 tokens.
		expect((await reopened.rpc("usage/get", { rangeDays: 7 })).totalTokens).toBe(48);
		expect((await reopened.rpc("profile/get", {})).totalTokens).toBe(48);
		await expect(
			reopened.rpc("bot/group/send", { groupId, requestId: randomUUID(), text: "@Unknown review" }),
		).rejects.toThrow();
		const add = { groupId, requestId: randomUUID(), memberIds: [outside.botId] };
		const updated = await reopened.rpc("bot/group/addMembers", add);
		expect(updated.group.memberIds).toContain(outside.botId);
		expect(await reopened.rpc("bot/group/addMembers", add)).toEqual(updated);
		const toNew = await reopened.rpc("bot/group/send", {
			groupId,
			requestId: randomUUID(),
			text: "Review",
			mentionIds: [outside.botId],
		});
		await expect
			.poll(async () => (await reopened.rpc("bot/group/history", { groupId })).messages.at(-1))
			.toMatchObject({
				replyToMessageId: toNew.message.messageId,
				author: { kind: "bot", botId: outside.botId },
			});
		expect(reopened.groupEvents.filter((id) => id === undefined)).toHaveLength(1);
		expect(prompts).toHaveLength(5);
		for (const bot of [legal, finance]) {
			const history = await reopened.rpc("session/readItems", {
				sessionId: bot.mainSessionId,
				beforeItemId: null,
				limit: 50,
			});
			expect(JSON.stringify(history)).not.toContain("Clause seven signed");
		}
	}, 30_000);

	it("resumes pending group turns once and binds history tools to the member's current group", async () => {
		const historyResults: string[] = [];
		const lookupInputs: string[] = [];
		const provider = createServer(async (request, response) => {
			let body = "";
			for await (const chunk of request) body += String(chunk);
			const { messages } = JSON.parse(body);
			const last = messages.at(-1);
			const text = JSON.stringify(last.content);
			if (last.role === "tool") {
				historyResults.push(text);
				reply(response, { content: "History checked" });
			} else if (text.includes("Read the earlier exchange")) {
				lookupInputs.push(JSON.stringify(messages));
				reply(
					response,
					{
						tool_calls: [
							{
								index: 0,
								id: "call_group_history",
								type: "function",
								function: { name: "read_group_history", arguments: "{}" },
							},
						],
					},
					"tool_calls",
				);
			} else {
				reply(response, { content: "Answered in this group" });
			}
		});
		const { agentDir } = await configureProvider(provider);
		const sessionsRoot = join(agentDir, "sessions");
		const first = await startApp(agentDir, sessionsRoot);
		const setup = first.connect();
		await setup.handle(initialize());
		const rpc = rpcFor(setup);
		const createBot = async (name: string) =>
			(await rpc("bot/create", { requestId: randomUUID(), name, greeting: "Ready" })).bot.botId;
		const memberIds = [await createBot("法务"), await createBot("财务")];
		const createGroup = async (name: string) =>
			(await rpc("bot/group/create", { requestId: randomUUID(), name, memberIds })).group.groupId;
		const contract = await createGroup("合同");
		const other = await createGroup("预算");
		const firstPage = await rpc("bot/group/list", { limit: 1 });
		const secondPage = await rpc("bot/group/list", { limit: 1, afterGroupId: firstPage.nextAfterGroupId });
		expect([...firstPage.groups, ...secondPage.groups].map((group) => [group.groupId, group.memberIds])).toEqual(
			[contract, other].sort().map((id) => [id, memberIds]),
		);
		expect(secondPage.nextAfterGroupId).toBeUndefined();
		await rpc("bot/group/send", {
			groupId: other,
			requestId: randomUUID(),
			text: "Other group private marker",
			mentionIds: [memberIds[1]!],
		});
		await expect.poll(async () => (await rpc("bot/group/history", { groupId: other })).messages.length).toBe(2);
		await stopApp(first);
		const store = new BotGroupStore(agentDir, new BotService({ agentDir, catalog: first.catalog }));
		const pending = { groupId: contract, requestId: randomUUID(), text: "请@法务检查第七条" };
		try {
			store.send(pending);
		} finally {
			store.close();
		}
		const second = await startApp(agentDir, sessionsRoot);
		const connection = second.connect();
		await connection.handle(initialize());
		const reopen = rpcFor(connection);
		const read = () => reopen("bot/group/history", { groupId: contract });
		await expect.poll(async () => (await read()).messages.length).toBe(2);
		await reopen("bot/group/send", pending);
		await reopen("bot/group/send", {
			groupId: contract,
			requestId: randomUUID(),
			text: "Read the earlier exchange",
			mentionIds: [memberIds[1]!],
		});
		await expect.poll(async () => (await read()).messages.length).toBe(4);
		expect(historyResults).toHaveLength(1);
		expect(historyResults[0]).toContain("第七条");
		expect(historyResults[0]).toContain("Answered in this group");
		expect(historyResults[0]).not.toContain("Other group private marker");
		expect(lookupInputs).toHaveLength(1);
		expect(lookupInputs[0]).not.toContain("Other group private marker");
		const messages = (await read()).messages;
		expect(messages[0]?.mentions).toEqual([{ botId: memberIds[0], name: "法务" }]);
		expect(messages.map((message) => message.author.kind === "bot" && message.author.botId).filter(Boolean)).toEqual(
			memberIds,
		);
	}, 30_000);

	it("discovers peers, fans out private file copies and routes one asynchronous reply per recipient", async () => {
		let releaseBusy!: () => void;
		const busy = new Promise<void>((resolve) => {
			releaseBusy = resolve;
		});
		let markBusyStarted!: () => void;
		const busyStarted = new Promise<void>((resolve) => {
			markBusyStarted = resolve;
		});
		let directory = "";
		let senderId = "";
		let directId = "";
		let explicitId = "";
		const received: { messageId: string; kind: string; text: string; path?: string }[] = [];
		const provider = createServer(async (request, response) => {
			let body = "";
			for await (const part of request) body += String(part);
			const { messages } = JSON.parse(body) as {
				messages: { role: string; content: string | { text?: string }[] }[];
			};
			const last = messages.at(-1)!;
			const content =
				typeof last.content === "string" ? last.content : last.content.map((part) => part.text).join("\n");
			const call = (name: string, args: unknown) =>
				reply(
					response,
					{
						role: "assistant",
						tool_calls: [
							{
								index: 0,
								id: `call_${name}`,
								type: "function",
								function: { name, arguments: JSON.stringify(args) },
							},
						],
					},
					"tool_calls",
				);
			if (last.role === "tool" && content.includes('"bots"')) {
				directory = content;
				call("send_bot_message", {
					recipientBotIds: [directId, explicitId],
					text: "Review the brief",
					paths: ["brief.txt"],
				});
			} else if (last.role === "tool") {
				reply(response, { content: "Dispatch finished" });
			} else if (content.includes("A message from a fellow Metis bot")) {
				const line = content.split("\n").find((line) => line.startsWith('{"sender":'))!;
				const mail = JSON.parse(line) as { messageId: string; kind: string; text: string };
				const block = content.match(/<attachments>\s*([\s\S]*?)\s*<\/attachments>/u);
				received.push({ ...mail, path: block ? JSON.parse(block[1]!)[0].path : undefined });
				if (mail.kind === "request" && JSON.stringify(messages[0]).includes("Return a file")) {
					call("send_bot_message", {
						recipientBotIds: [senderId],
						text: "File review",
						paths: ["review.txt"],
						replyToMessageId: mail.messageId,
					});
				} else {
					reply(response, { content: mail.kind === "request" ? "Text review" : "Processed locally" });
				}
			} else if (content.includes("Private human task")) {
				markBusyStarted();
				await busy;
				reply(response, { content: "Private human answer" });
			} else if (content.includes("Share an update")) {
				call("send_bot_message", { recipientBotIds: [directId], text: "Schedule changed", expectsReply: false });
			} else {
				call("list_bots", {});
			}
		});
		const { agentDir } = await configureProvider(provider);
		const sessionsRoot = join(agentDir, "sessions");
		const app = await startApp(agentDir, sessionsRoot);
		const connection = app.connect();
		await connection.handle(initialize());
		const rpc = rpcFor(connection);
		const makeBot = async (name: string, description: string, systemPrompt: string) =>
			(await rpc("bot/create", { requestId: randomUUID(), name, description, systemPrompt, greeting: "Ready" })).bot;
		const sender = await makeBot("Coordinator", "Coordinates work", "Plan the work");
		const direct = await makeBot("Analyst", "Reviews briefs", "Private analyst instructions");
		const explicit = await makeBot("Editor", "Edits documents", "Return a file");
		const other = await makeBot("Observer", "Observes", "Private observer instructions");
		senderId = sender.botId;
		directId = direct.botId;
		explicitId = explicit.botId;
		const source = join(app.catalog.get(sender.mainSessionId).summary.cwd!, "brief.txt");
		writeFileSync(source, "original brief");
		writeFileSync(join(app.catalog.get(explicit.mainSessionId).summary.cwd!, "review.txt"), "edited brief");
		const live: ItemView[] = [];
		const wait = turnWaiter(connection, (event) => {
			if (event.type === "item/completed" && event.item.botMessage) live.push(event.item);
		});
		for (const bot of [sender, direct]) await rpc("session/subscribe", { sessionId: bot.mainSessionId });
		const human = runTurn(connection, direct.mainSessionId, randomUUID(), "Private human task", wait);
		const history = async (id: string, read = rpc) =>
			(await read("session/readItems", { sessionId: id, beforeItemId: null, limit: 200 })).items.filter(
				(item) => item.botMessage,
			);
		try {
			await busyStarted;
			await runTurn(connection, sender.mainSessionId, randomUUID(), "Find suitable reviewers", wait);
			expect(directory).toContain("Reviews briefs");
			expect(directory).not.toContain(senderId);
			expect(directory).not.toMatch(/Private analyst|Private observer|Return a file/);
			expect(await history(direct.mainSessionId)).toMatchObject([
				{ botMessage: { kind: "request", sender: { botId: senderId }, files: [{ name: "brief.txt" }] } },
			]);
			writeFileSync(source, "changed after dispatch");
			await expect
				.poll(async () => (await history(sender.mainSessionId)).map((item) => item.botMessage!.kind), {
					timeout: 10_000,
				})
				.toContain("reply");
		} finally {
			releaseBusy();
		}
		await human;
		await expect.poll(() => received.filter((item) => item.kind === "reply").length, { timeout: 10_000 }).toBe(2);
		const sent = await history(sender.mainSessionId);
		expect(sent).toHaveLength(4);
		for (const bot of [direct, explicit]) {
			const [request, answer] = await history(bot.mainSessionId);
			expect(request?.botMessage).toMatchObject({
				kind: "request",
				sender: { botId: senderId },
				recipient: { botId: bot.botId },
			});
			expect(answer?.botMessage).toMatchObject({
				kind: "reply",
				sender: { botId: bot.botId },
				recipient: { botId: senderId },
				replyTo: { messageId: request!.itemId, excerpt: "Review the brief" },
			});
			expect(sent.map((item) => item.itemId)).toEqual(expect.arrayContaining([request!.itemId, answer!.itemId]));
			const fileId = request!.botMessage!.files![0]!.fileId;
			const preview = await rpc("session/readDeliveredFile", { sessionId: bot.mainSessionId, fileId });
			expect(Buffer.from(preview.data, "base64").toString()).toBe("original brief");
			await expect(rpc("session/readDeliveredFile", { sessionId: other.mainSessionId, fileId })).rejects.toThrow();
			expect(request!.botMessage!.files![0]).not.toHaveProperty("sourcePath");
		}
		const copies = received.filter((item) => item.kind === "request").map((item) => item.path!);
		expect(new Set(copies).size).toBe(2);
		expect(copies.map((path) => readFileSync(path, "utf8"))).toEqual(["original brief", "original brief"]);
		const returned = received.find((item) => item.text === "File review")!;
		expect(readFileSync(returned.path!, "utf8")).toBe("edited brief");
		expect(sent.flatMap((item) => item.content)).not.toContainEqual({ type: "text", text: "Private human answer" });
		expect(sent.flatMap((item) => item.content)).toContainEqual({ type: "text", text: "Text review" });
		expect(await history(other.mainSessionId)).toEqual([]);
		await runTurn(connection, sender.mainSessionId, randomUUID(), "Share an update", wait);
		await expect
			.poll(() => received.filter((item) => item.kind === "notification").length, { timeout: 10_000 })
			.toBe(1);
		const before = await history(sender.mainSessionId);
		expect(before).toHaveLength(5);
		expect(live.filter((item) => item.sessionId === sender.mainSessionId).map((item) => item.itemId)).toEqual(
			before.map((item) => item.itemId),
		);
		await stopApp(app);
		const reopened = await startApp(agentDir, sessionsRoot);
		const restored = reopened.connect();
		await restored.handle(initialize());
		expect(await history(sender.mainSessionId, rpcFor(restored))).toEqual(before);
		expect(received.filter((item) => item.kind === "reply")).toHaveLength(2);
	}, 30_000);

	it("loads only the current bot's Skills, MCP tools and Hook output into the next model request", async () => {
		const requests: { messages: string; tools: string[] }[] = [];
		const provider = createServer(async (request, response) => {
			let body = "";
			for await (const chunk of request) body += String(chunk);
			const payload = JSON.parse(body) as { messages: unknown; tools: { function: { name: string } }[] };
			requests.push({
				messages: JSON.stringify(payload.messages),
				tools: payload.tools.map((tool) => tool.function.name),
			});
			reply(response, { content: "OK" });
		});
		const { root, agentDir } = await configureProvider(provider);
		const app = await startApp(agentDir, join(agentDir, "sessions"));
		const connection = app.connect();
		await connection.handle(initialize());
		const rpc = rpcFor(connection);
		await rpc("hooks/upsert", { hook: submitHook("WORK_HOOK_MARKER") });
		await rpc("skill/upsert", {
			requestId: randomUUID(),
			cwd: null,
			source: "user",
			name: "work-only",
			expectedRevision: null,
			content: "---\nname: work-only\ndescription: WORK_SKILL_MARKER\n---\n\nWork only.",
		});
		const { bot: a } = await rpc("bot/create", { requestId: randomUUID(), cwd: root, name: "A", greeting: "hello" });
		const { bot: b } = await rpc("bot/create", { requestId: randomUUID(), cwd: root, name: "B", greeting: "hello" });
		const notices: string[] = [];
		const wait = turnWaiter(connection, (event) => {
			if (event.type === "interaction/notify" && event.sessionId === a.mainSessionId) notices.push(event.message);
		});
		for (const sessionId of [a.mainSessionId, b.mainSessionId]) {
			await rpc("session/open", { sessionId });
			await rpc("session/subscribe", { sessionId });
		}
		await runTurn(connection, a.mainSessionId, randomUUID(), "First turn", wait);
		expect(requests.at(-1)!.messages).not.toMatch(/WORK_SKILL_MARKER|WORK_HOOK_MARKER/);
		expect(requests.at(-1)!.tools).not.toContain("tool_search");
		await rpc("skill/upsert", {
			requestId: randomUUID(),
			botId: a.botId,
			cwd: null,
			name: "private-notes",
			source: "user",
			expectedRevision: null,
			content: "---\nname: private-notes\ndescription: PRIVATE_SKILL_SUMMARY\n---\n\nPRIVATE_SKILL_BODY",
		});
		await rpc("hooks/upsert", { botId: a.botId, hook: submitHook("PRIVATE_HOOK_A") });
		await rpc("hooks/upsert", { botId: b.botId, hook: submitHook("PRIVATE_HOOK_B") });
		const fixture = new URL("../../coding-agent/test/fixtures/mcp-stdio-server.mjs", import.meta.url).href;
		const starts = join(root, "mcp-starts.txt");
		const wrapper = join(root, "mcp-fixture.mjs");
		writeFileSync(
			wrapper,
			`import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(starts)}, "start\\n");\nawait import(${JSON.stringify(fixture)});\n`,
		);
		await rpc("mcp/upsert", {
			requestId: randomUUID(),
			sessionId: a.mainSessionId,
			name: "local",
			scope: "user",
			expectedRevision: null,
			server: { transport: "stdio", command: process.execPath, args: [wrapper] },
		});
		const { server, tools } = await rpc("mcp/get", { sessionId: a.mainSessionId, name: "local", scope: "user" });
		expect(server).toMatchObject({ state: "connected", toolCount: 3 });
		expect(tools.map((tool) => tool.name)).toContain("echo");
		expect((await rpc("mcp/list", { sessionId: b.mainSessionId })).servers).toEqual([]);
		expect((await rpc("mcp/list", { cwd: null })).servers).toEqual([]);
		const startsBeforeReload = readFileSync(starts, "utf8");
		expect(startsBeforeReload).toContain("start");
		const reload = vi
			.spyOn(AgentSession.prototype, "reload")
			.mockRejectedValueOnce(new Error("Fixture reload failure"));
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await expect(
				rpc("turn/start", { sessionId: a.mainSessionId, requestId: randomUUID(), text: "Must wait" }),
			).rejects.toThrow();
			await expect.poll(() => notices.some((notice) => notice.includes("extensions"))).toBe(true);
			expect(requests).toHaveLength(1);
		} finally {
			reload.mockRestore();
			log.mockRestore();
		}
		await runTurn(connection, a.mainSessionId, randomUUID(), "Check A", wait);
		expect(readFileSync(starts, "utf8")).toBe(startsBeforeReload);
		expect(requests.at(-1)!.tools).toContain("tool_search");
		expect(requests.at(-1)!.messages).toContain("PRIVATE_SKILL_SUMMARY");
		expect(requests.at(-1)!.messages).toContain("PRIVATE_HOOK_A");
		expect(requests.at(-1)!.messages).not.toMatch(/PRIVATE_HOOK_B|WORK_HOOK_MARKER|PRIVATE_SKILL_BODY/);
		await runTurn(connection, b.mainSessionId, randomUUID(), "Check B", wait);
		expect(requests.at(-1)!.tools).not.toContain("tool_search");
		expect(requests.at(-1)!.messages).toContain("PRIVATE_HOOK_B");
		expect(requests.at(-1)!.messages).not.toMatch(/PRIVATE_SKILL_SUMMARY|PRIVATE_HOOK_A|WORK_HOOK_MARKER/);
	}, 30_000);

	it.each(["worker", "reviewer"] as const)(
		"keeps a Bot's delegated %s within its extension scope",
		async (role) => {
			let dispatched = false;
			let childPrompt = "";
			const provider = createServer(async (request, response) => {
				let body = "";
				for await (const chunk of request) body += String(chunk);
				const { messages } = JSON.parse(body) as { messages: { role: string; content: unknown }[] };
				const lastUser = messages.filter((entry) => entry.role === "user").at(-1);
				if (JSON.stringify(lastUser?.content).includes("Read the delegated brief")) {
					childPrompt = JSON.stringify(messages);
				} else if (!dispatched) {
					dispatched = true;
					reply(
						response,
						{
							tool_calls: [
								{
									index: 0,
									id: "delegate",
									type: "function",
									function: {
										name: "spawn_agent",
										arguments: JSON.stringify({
											agentType: role,
											name: "Helper",
											task: "Read the delegated brief",
										}),
									},
								},
							],
						},
						"tool_calls",
					);
					return;
				}
				reply(response, { content: "Done" });
			});
			const { root, agentDir } = await configureProvider(provider);
			writeFileSync(join(root, "AGENTS.md"), "WORK_PROJECT_INSTRUCTIONS");
			const app = await startApp(agentDir, join(agentDir, "sessions"));
			const connection = app.connect();
			await connection.handle(initialize());
			const rpc = rpcFor(connection);
			const { bot } = await rpc("bot/create", { requestId: randomUUID(), cwd: root, name: "A", greeting: "Ready" });
			await rpc("hooks/upsert", { hook: submitHook("WORK_HOOK_MARKER") });
			await rpc("hooks/upsert", { botId: bot.botId, hook: submitHook("PRIVATE_HOOK_MARKER") });
			const sessionId = bot.mainSessionId;
			await rpc("session/open", { sessionId });
			await rpc("session/subscribe", { sessionId });
			await rpc("session/setPermissionPreset", { sessionId, requestId: randomUUID(), permissionPreset: "full" });
			await runTurn(connection, sessionId, randomUUID(), "Delegate this task", turnWaiter(connection));
			await expect.poll(() => childPrompt, { timeout: 5000 }).toContain("Read the delegated brief");
			expect(childPrompt).not.toMatch(/WORK_PROJECT_INSTRUCTIONS|WORK_HOOK_MARKER/);
			if (role === "worker") expect(childPrompt).toContain("PRIVATE_HOOK_MARKER");
			else expect(childPrompt).not.toContain("PRIVATE_HOOK_MARKER");
		},
		20_000,
	);

	it("delivers a conflict to an in-flight model when a sidebar edit arrives before its profile tool call", async () => {
		const requests: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
		let releaseModel!: () => void;
		const modelGate = new Promise<void>((resolve) => {
			releaseModel = resolve;
		});
		const provider = createServer(async (request, response) => {
			let body = "";
			for await (const part of request) body += String(part);
			requests.push(JSON.parse(body));
			if (requests.length === 1) {
				await modelGate;
				reply(
					response,
					{
						role: "assistant",
						tool_calls: [
							{
								index: 0,
								id: "call_profile",
								type: "function",
								function: {
									name: "update_bot_profile",
									arguments: JSON.stringify({
										systemPrompt: { expected: "Original instructions", value: "Model instructions" },
									}),
								},
							},
						],
					},
					"tool_calls",
				);
			} else {
				reply(response, { content: "Which instructions would you like to keep?" });
			}
		});
		const { agentDir } = await configureProvider(provider);
		const app = await startApp(agentDir, join(agentDir, "sessions"));
		const connection = app.connect();
		await connection.handle(initialize());
		const created = await connection.handle({
			jsonrpc: "2.0",
			id: "create",
			method: "bot/create",
			params: {
				requestId: BOT_REQUEST,
				name: "Review bot",
				systemPrompt: "Original instructions",
				greeting: "Hello",
			},
		});
		if (!("result" in created)) throw new Error("Bot creation failed");
		const { bot } = created.result as ClientResult<"bot/create">;
		const rpc = rpcFor(connection);
		const workMcp = { cwd: null, name: "import-while-idle", scope: "user" as const };
		await rpc("mcp/upsert", {
			...workMcp,
			requestId: randomUUID(),
			expectedRevision: null,
			server: { transport: "stdio", command: process.execPath, args: ["--version"], enabled: false },
		});
		const copy = { requestId: randomUUID(), botId: bot.botId, item: { ...workMcp, kind: "mcp" as const } };
		await connection.handle({
			jsonrpc: "2.0",
			id: "subscribe",
			method: "session/subscribe",
			params: { sessionId: bot.mainSessionId },
		});
		const turn = runTurn(connection, bot.mainSessionId, TURN_ONE, "Update your instructions", turnWaiter(connection));
		try {
			await expect.poll(() => requests.length).toBe(1);
			expect(JSON.stringify(requests[0]!.messages)).toContain("Original instructions");
			expect(
				await connection.handle({ jsonrpc: "2.0", id: "active", method: "bot/extensions/import", params: copy }),
			).toMatchObject({ error: { code: RPC_ERROR_CODES.BUSY } });
			expect(
				await connection.handle({
					jsonrpc: "2.0",
					id: "manual",
					method: "bot/update",
					params: {
						botId: bot.botId,
						requestId: TURN_TWO,
						changes: { systemPrompt: { expected: bot.systemPrompt, value: "User instructions" } },
					},
				}),
			).toMatchObject({ result: { bot: { systemPrompt: "User instructions" } } });
		} finally {
			releaseModel();
		}
		await turn;
		await rpc("bot/extensions/import", copy);
		const toolReply = requests[1]?.messages.find((message) => message.role === "tool");
		expect(JSON.stringify(toolReply?.content)).toContain("No changes were saved");
		expect(await connection.handle({ jsonrpc: "2.0", id: "profiles", method: "bot/list", params: {} })).toMatchObject(
			{
				result: { bots: [{ systemPrompt: "User instructions" }] },
			},
		);
	}, 30_000);

	it("retries a failed initialization when the bot is reopened without adding a visible user message", async () => {
		const requests: Array<Record<string, unknown>> = [];
		const provider = createServer(async (request, response) => {
			let body = "";
			for await (const chunk of request) body += String(chunk);
			requests.push(JSON.parse(body) as Record<string, unknown>);
			if (requests.length === 1) {
				response.writeHead(500, { "content-type": "application/json" });
				response.end(JSON.stringify({ error: { message: "temporary provider failure" } }));
				return;
			}
			reply(response, { content: "real greeting" });
		});
		const { agentDir } = await configureProvider(provider);

		const app = await startApp(agentDir, join(agentDir, "sessions"));
		const connection = app.connect();
		await connection.handle(initialize());
		const createdResponse = await connection.handle({
			jsonrpc: "2.0",
			id: "create-retry-bot",
			method: "bot/create",
			params: {
				requestId: BOT_REQUEST,
				name: "Retry Bot",
				greetingContext: { displayName: "Jason", language: "zh-CN" },
			},
		});
		if (!("result" in createdResponse)) throw new Error("Bot creation failed");
		const created = createdResponse.result as ClientResult<"bot/create">;
		const sessionId = created.bot.mainSessionId;
		await expect
			.poll(
				async () => {
					await connection.handle({
						jsonrpc: "2.0",
						id: "open-retry-bot",
						method: "session/open",
						params: { sessionId },
					});
					return requests.length;
				},
				{ timeout: 10_000 },
			)
			.toBe(2);
		await expect.poll(() => readMessageTexts(connection, sessionId, "assistant")).toEqual(["real greeting"]);
		expect(await readMessageTexts(connection, sessionId, "user")).toEqual([]);
		await expect
			.poll(
				() =>
					JSON.parse(readFileSync(join(agentDir, "bots", BOT_REQUEST, "profile.json"), "utf8")).greetingAdded as
						| boolean
						| undefined,
			)
			.toBe(true);
		expect(requests).toHaveLength(2);
	}, 30_000);
});
