import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ClientResult, type ItemView, PROTOCOL_VERSION, RPC_ERROR_CODES } from "@metis/app-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AppServer } from "../src/app-server.ts";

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

function initialize(id = "initialize") {
	return {
		jsonrpc: "2.0" as const,
		id,
		method: "initialize" as const,
		params: { protocolVersion: PROTOCOL_VERSION, client: { name: "bot-e2e", version: "1" }, capabilities: [] },
	};
}

function turnWaiter(connection: ReturnType<AppServer["connect"]>) {
	const completed = new Set<string>();
	const waiters = new Map<string, () => void>();
	connection.onMessage((message) => {
		if (!("method" in message) || message.method !== "connection/events") return;
		for (const event of message.params.events) {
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
	const response = await connection.handle({
		jsonrpc: "2.0",
		id: requestId,
		method: "turn/start",
		params: { sessionId, requestId, text },
	});
	if (!("result" in response)) throw new Error(`Turn was not accepted: ${JSON.stringify(response)}`);
	const result = response.result as ClientResult<"turn/start">;
	if (typeof result.operationId !== "string") throw new Error("Turn response did not include an operation id");
	await wait(result.operationId);
}

async function readAssistantTexts(connection: ReturnType<AppServer["connect"]>, sessionId: string): Promise<string[]> {
	const response = await connection.handle({
		jsonrpc: "2.0",
		id: `read-${Date.now()}`,
		method: "session/readItems",
		params: { sessionId, beforeItemId: null, limit: 200 },
	});
	if (!("result" in response)) throw new Error("Could not read bot history");
	return (response.result as ClientResult<"session/readItems">).items
		.filter((item): item is ItemView & { role: "assistant" } => item.role === "assistant")
		.flatMap((item) => item.content.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])));
}

async function readVisibleUserTexts(
	connection: ReturnType<AppServer["connect"]>,
	sessionId: string,
): Promise<string[]> {
	const response = await connection.handle({
		jsonrpc: "2.0",
		id: `read-users-${Date.now()}`,
		method: "session/readItems",
		params: { sessionId, beforeItemId: null, limit: 200 },
	});
	if (!("result" in response)) throw new Error("Could not read bot history");
	return (response.result as ClientResult<"session/readItems">).items
		.filter((item): item is ItemView & { role: "user" } => item.role === "user")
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
		let releaseGreeting!: () => void;
		const greetingGate = new Promise<void>((resolve) => {
			releaseGreeting = resolve;
		});
		const provider = createServer(async (request, response) => {
			let body = "";
			for await (const chunk of request) body += String(chunk);
			requests.push(JSON.parse(body) as Record<string, unknown>);
			if (requests.length === 1) await greetingGate;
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
		await expect.poll(() => requests.length).toBe(1);
		try {
			for (const method of ["session/open", "session/subscribe"] as const) {
				await expect(
					connection.handle({ jsonrpc: "2.0", id: method, method, params: { sessionId } }),
				).resolves.toHaveProperty("result");
			}
		} finally {
			releaseGreeting();
		}
		await expect.poll(() => readAssistantTexts(connection, sessionId)).toEqual(["real greeting"]);
		expect(await readVisibleUserTexts(connection, sessionId)).toEqual([]);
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
		const waitFirst = turnWaiter(connection);
		await runTurn(connection, sessionId, TURN_ONE, "Hello", waitFirst);
		expect(await readAssistantTexts(connection, sessionId)).toEqual(["real greeting", "bot answer"]);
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
		expect(await readAssistantTexts(restored, sessionId)).toEqual(
			expect.arrayContaining(["bot answer", "restored answer"]),
		);
		expect(JSON.stringify(requests[1])).toContain("real greeting");
		expect(JSON.stringify(requests[2])).toContain("bot answer");
		expect(JSON.stringify(requests[2])).toContain("metis_bot_initialization");
		expect(requests).toHaveLength(3);
	}, 30_000);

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
		await expect.poll(() => readAssistantTexts(connection, sessionId)).toEqual(["real greeting"]);
		expect(await readVisibleUserTexts(connection, sessionId)).toEqual([]);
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
