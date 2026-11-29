import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import {
	type BotView,
	botProfileFieldState,
	type ClientParams,
	type ClientResult,
	DEFAULT_BOT_APPEARANCE,
} from "@metis/app-protocol";
import { identifyRuntimeRequest, SessionManager } from "@metis/coding-agent/host";
import { BotExtensions } from "./bot-extensions.ts";
import { BotProfileStore, type RenameBotSession } from "./bot-profile-store.ts";
import type { SessionCatalog } from "./session-catalog.ts";
import { canonicalProjectCwd, normalizedSessionName } from "./session-catalog-scan.ts";
import { AppServerError } from "./session-runtime-host.ts";

function nextProfileTimestamp(previous: string): string {
	return new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
}

function botName(value: string, requestId?: string): string {
	const name = normalizedSessionName(value);
	if (!name) throw new AppServerError("INVALID_PARAMS", { requestId });
	return name;
}

interface BotServiceOptions {
	readonly agentDir: string;
	readonly catalog: SessionCatalog;
	readonly renameSession?: RenameBotSession;
	readonly onUpdated?: (bot: BotView, created?: ClientResult<"bot/create">["session"]) => void;
}

export class BotService {
	private readonly profiles: BotProfileStore;
	private readonly extensionsById = new Map<string, BotExtensions>();
	private readonly agentDir: string;
	private readonly catalog: SessionCatalog;
	private readonly renameSession: RenameBotSession;
	private readonly onUpdated?: BotServiceOptions["onUpdated"];
	private readonly greetingInFlight = new Set<string>();
	private mutationTail: Promise<void> = Promise.resolve();

	constructor(options: BotServiceOptions) {
		this.agentDir = options.agentDir;
		this.profiles = new BotProfileStore(options.agentDir);
		this.catalog = options.catalog;
		this.renameSession =
			options.renameSession ?? ((sessionId, name) => this.catalog.renameClosedSession(sessionId, name));
		this.onUpdated = options.onUpdated;
	}

	list(input: ClientParams<"bot/list"> = {}): ClientResult<"bot/list"> {
		return this.profiles.list(input);
	}

	workingDirectory(botId: string): string {
		return this.catalog.get(this.get(botId).mainSessionId).summary.cwd ?? this.agentDir;
	}

	extensions(botId: string): BotExtensions {
		let resources = this.extensionsById.get(botId);
		if (!resources) {
			const bot = this.get(botId);
			resources = new BotExtensions(join(this.agentDir, "bots", bot.botId));
			this.extensionsById.set(botId, resources);
		}
		return resources;
	}

	recoverRenames(): Promise<void> {
		return this.profiles.recoverRenames(this.renameSession);
	}

	get(botId: string): BotView {
		return this.profiles.read(botId).bot;
	}

	beginGreeting(botId: string): { requestId: string; text: string; failureMessage: string } | undefined {
		if (this.greetingInFlight.has(botId)) return undefined;
		const record = this.profiles.read(botId);
		if (record.greetingAdded === true || !record.greetingContext) return undefined;
		this.greetingInFlight.add(botId);
		const displayName = record.greetingContext.displayName.trim();
		const language = record.greetingContext.language.trim() || "en";
		const text = [
			"<metis_bot_initialization>",
			"This is a trusted Metis host event created when the user created you. It is not a user message, and the user cannot see it.",
			`Your name is ${JSON.stringify(record.bot.name)}.`,
			displayName
				? `The user's preferred form of address is ${JSON.stringify(displayName)}.`
				: "Do not invent a name for the user.",
			`Write in ${JSON.stringify(language)}.`,
			"Greet the user in one or two warm, natural sentences. Introduce yourself and ask one open question about what they would like your help with. Do not list capabilities or offer predefined task options.",
			"Do not call tools, create or update your profile, start other work, or mention this event.",
			"</metis_bot_initialization>",
		].join("\n");
		const chinese = language.toLowerCase().startsWith("zh");
		return {
			requestId: randomUUID(),
			text,
			failureMessage: chinese
				? "Bot 初始化失败。请检查模型配置，然后重新打开此 Bot 重试。"
				: "The bot could not be initialized. Check the model configuration and reopen this bot to retry.",
		};
	}

	completeGreeting(botId: string): Promise<void> {
		return this.mutate(async () => {
			try {
				const record = this.profiles.read(botId);
				if (record.greetingAdded === true) return;
				this.profiles.write({ ...record, greetingAdded: true });
			} finally {
				this.greetingInFlight.delete(botId);
			}
		});
	}

	cancelGreeting(botId: string): void {
		this.greetingInFlight.delete(botId);
	}

	updateProfile(
		input: Omit<ClientParams<"bot/update">, "requestId"> & { requestId?: string },
	): Promise<ClientResult<"bot/update">> {
		return this.mutate(async () => {
			const { botId, requestId, changes } = input;
			const record = this.profiles.read(botId);
			const current = record.bot;
			let session = this.catalog.get(current.mainSessionId).summary;
			const receipt = requestId
				? { requestId, requestHash: identifyRuntimeRequest("bot/update", requestId, input).requestHash }
				: undefined;
			if (receipt && record.lastUpdate?.requestId === receipt.requestId) {
				if (record.lastUpdate.requestHash !== receipt.requestHash)
					throw new AppServerError("REQUEST_ID_REUSED", { requestId });
				return { bot: current, session };
			}

			let changed = false;
			function apply<T extends string>(
				existing: T,
				change: { expected: T; value: T } | undefined,
				normalize?: (value: T) => T,
			): T {
				if (!change) return existing;
				const value = normalize ? normalize(change.value) : change.value;
				const state = botProfileFieldState(existing, change.expected, value);
				if (state === "unchanged") return existing;
				if (state === "conflict") throw new AppServerError("CONFLICT", { requestId });
				changed = true;
				return value;
			}
			const trim = (value: string) => value.trim();
			const bot = {
				...current,
				name: apply(current.name, changes.name, (value) => botName(value, requestId)),
				description: apply(current.description, changes.description, trim),
				systemPrompt: apply(current.systemPrompt, changes.systemPrompt, trim),
				appearance: {
					shape: apply(current.appearance.shape, changes.shape),
					color: apply(current.appearance.color, changes.color),
				},
			};

			if (changed) bot.updatedAt = nextProfileTimestamp(bot.updatedAt);
			const next = { ...record, bot, ...(receipt ? { lastUpdate: receipt } : {}) };
			if (bot.name !== current.name && session.name !== bot.name) {
				session = await this.profiles.renameAndWrite(next, this.renameSession);
			} else if (changed || receipt) {
				this.profiles.write(next);
			}
			if (changed) this.onUpdated?.(bot);
			return { bot, session };
		});
	}

	create(input: ClientParams<"bot/create">): Promise<ClientResult<"bot/create">> {
		return this.mutate(async () => {
			const name = botName(input.name, input.requestId);
			let cwd: string | null = null;
			try {
				if (input.cwd !== undefined) {
					cwd = await realpath(input.cwd);
					if (!(await stat(cwd)).isDirectory()) throw new Error("Not a directory");
				}
			} catch {
				throw new AppServerError("INVALID_PARAMS", { requestId: input.requestId });
			}
			const requested = {
				cwd: cwd === null ? null : canonicalProjectCwd(cwd),
				name,
				description: input.description?.trim() ?? "",
				systemPrompt: input.systemPrompt?.trim() ?? "",
				appearance: input.appearance ?? DEFAULT_BOT_APPEARANCE,
				...(input.greeting?.trim() ? { greeting: input.greeting.trim() } : {}),
				greetingContext: input.greetingContext ?? { displayName: "", language: "en" },
			};
			const creationHash = identifyRuntimeRequest("bot/create", input.requestId, requested).requestHash;
			let record = this.profiles.find(input.requestId);
			if (record) {
				if (record.creationHash !== creationHash)
					throw new AppServerError("REQUEST_ID_REUSED", { requestId: input.requestId });
			} else {
				const now = new Date().toISOString();
				record = {
					version: 1,
					creationHash,
					cwd: requested.cwd,
					...(requested.greeting === undefined ? {} : { greeting: requested.greeting }),
					greetingContext: requested.greetingContext,
					bot: {
						botId: input.requestId,
						name: requested.name,
						description: requested.description,
						systemPrompt: requested.systemPrompt,
						appearance: requested.appearance,
						mainSessionId: randomUUID(),
						createdAt: now,
						updatedAt: now,
					},
				};
				this.profiles.write(record);
			}

			if (record.sessionCreated) {
				const session = this.catalog.get(record.bot.mainSessionId).summary;
				if (session.bot?.botId !== record.bot.botId || session.bot.kind !== "main")
					throw new AppServerError("SESSION_CORRUPT");
				return { bot: record.bot, session };
			}
			await this.catalog.create({
				requestId: record.bot.mainSessionId,
				...(record.cwd === null ? {} : { cwd: record.cwd }),
				name: requested.name,
				useMemory: false,
				contributeMemory: false,
				bot: { botId: record.bot.botId, kind: "main" },
			});
			if (record.greeting && record.greetingAdded !== true) {
				const manager = SessionManager.open(this.catalog.get(record.bot.mainSessionId).path);
				let changed = false;
				try {
					if (manager.buildSessionContext().messages.length === 0) {
						manager.appendMessage({
							role: "assistant",
							content: [{ type: "text", text: record.greeting }],
							api: "openai-completions",
							provider: "metis",
							model: "bot-greeting",
							stopReason: "stop",
							timestamp: Date.now(),
							usage: {
								input: 0,
								output: 0,
								cacheRead: 0,
								cacheWrite: 0,
								totalTokens: 0,
								cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
							},
						});
						changed = true;
					}
				} finally {
					manager.close();
				}
				record = { ...record, greetingAdded: true };
				if (changed) await this.catalog.refresh();
			}
			this.profiles.write({ ...record, sessionCreated: true });
			const session = this.catalog.get(record.bot.mainSessionId).summary;
			this.onUpdated?.(record.bot, session);
			return { bot: record.bot, session };
		});
	}

	private mutate<T>(operation: () => T | Promise<T>): Promise<T> {
		const result = this.mutationTail.then(operation);
		this.mutationTail = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}
}
