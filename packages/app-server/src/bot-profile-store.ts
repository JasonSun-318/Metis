import { existsSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
	BotAppearanceSchema,
	BotGreetingContextSchema,
	type BotView,
	BotViewSchema,
	type ClientParams,
	type ClientResult,
	DEFAULT_BOT_APPEARANCE,
	MAX_ENVELOPE_UTF8_BYTES,
	PathSchema,
	PublicTextSchema,
} from "@metis/app-protocol";
import {
	assertValidSessionId,
	ensureRealDirectoryDurablySync,
	identifyRuntimeRequest,
	readSingleLinkTextFileSync,
	replaceFileAtomicallySync,
} from "@metis/coding-agent/host";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import { AppServerError } from "./session-runtime-host.ts";

const MAX_BOTS = 1000;
// JSON escapes a control byte in up to six bytes. A profile can contain both a full prompt and greeting, plus its path.
const MAX_STORED_BOT_BYTES = 1024 * 1024;
const MAX_LIST_BYTES = MAX_ENVELOPE_UTF8_BYTES - 4096;

const LegacyBotAvatarSchema = Type.Object(
	{
		mediaType: Type.Union([Type.Literal("image/png"), Type.Literal("image/jpeg"), Type.Literal("image/webp")]),
		byteLength: Type.Integer({ minimum: 1, maximum: 256 * 1024 }),
	},
	{ additionalProperties: false },
);
const StoredBotSchema = Type.Object(
	{
		version: Type.Literal(1),
		creationHash: Type.Optional(Type.String({ pattern: "^[a-f0-9]{64}$" })),
		lastUpdate: Type.Optional(
			Type.Object({ requestId: Type.String(), requestHash: Type.String() }, { additionalProperties: false }),
		),
		cwd: Type.Union([PathSchema, Type.Null()]),
		greeting: Type.Optional(PublicTextSchema),
		greetingContext: Type.Optional(BotGreetingContextSchema),
		greetingAdded: Type.Optional(Type.Boolean()),
		sessionCreated: Type.Optional(Type.Boolean()),
		bot: Type.Object(
			{
				...BotViewSchema.properties,
				appearance: Type.Optional(BotAppearanceSchema),
				avatar: Type.Optional(LegacyBotAvatarSchema),
			},
			{ additionalProperties: false },
		),
	},
	{ additionalProperties: false },
);
const storedBotValidator = Compile(StoredBotSchema);
type StoredBotValue = Static<typeof StoredBotSchema>;
type StoredBot = Omit<StoredBotValue, "bot"> & { readonly bot: BotView };

export type RenameBotSession = (sessionId: string, name: string) => Promise<ClientResult<"session/rename">["session"]>;

export class BotProfileStore {
	private readonly root: string;

	constructor(agentDir: string) {
		this.root = join(agentDir, "bots");
	}

	private botIds(): string[] {
		if (!this.directoryExists(this.root)) return [];
		return readdirSync(this.root, { withFileTypes: true })
			.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
			.map((entry) => entry.name);
	}

	list({ afterBotId, limit = MAX_BOTS }: ClientParams<"bot/list"> = {}): ClientResult<"bot/list"> {
		const ids = this.botIds().sort();
		const bots: BotView[] = [];
		let bytes = 0;
		let nextAfterBotId: string | undefined;
		for (const id of ids) {
			if (afterBotId && id <= afterBotId) continue;
			const bot = this.read(id).bot;
			const size = Buffer.byteLength(JSON.stringify(bot)) + 1;
			if (bots.length === limit || bytes + size > MAX_LIST_BYTES) {
				nextAfterBotId = bots.at(-1)!.botId;
				break;
			}
			bytes += size;
			bots.push(bot);
		}
		bots.sort(
			(left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.botId.localeCompare(right.botId),
		);
		return { bots, ...(nextAfterBotId ? { nextAfterBotId } : {}) };
	}

	// A marker lets startup reconcile the journal to the committed profile after an interrupted rename.
	async recoverRenames(rename: RenameBotSession): Promise<void> {
		const directory = join(this.root, ".renames");
		if (!this.directoryExists(directory)) return;
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			if (!entry.isFile() || entry.name.startsWith(".")) continue;
			const { bot } = this.read(entry.name);
			await rename(bot.mainSessionId, bot.name);
			unlinkSync(join(directory, entry.name));
		}
	}

	async renameAndWrite(record: StoredBot, rename: RenameBotSession) {
		const { bot } = record;
		const directory = join(this.root, ".renames");
		ensureRealDirectoryDurablySync(directory);
		const marker = join(directory, bot.botId);
		replaceFileAtomicallySync(marker, "", { mode: 0o600 });
		let session: ClientResult<"session/rename">["session"];
		try {
			session = await rename(bot.mainSessionId, bot.name);
			this.write(record);
		} catch (cause) {
			// An atomic replacement can succeed before directory sync reports an error.
			// Read the actual commit before restoring the journal.
			try {
				await rename(bot.mainSessionId, this.read(bot.botId).bot.name);
				unlinkSync(marker);
			} catch (recoveryError) {
				throw new AggregateError([cause, recoveryError], "Bot rename could not be reconciled");
			}
			throw cause;
		}
		unlinkSync(marker);
		return session;
	}

	find(botId: string): StoredBot | undefined {
		if (!this.directoryExists(this.root) || !this.directoryExists(join(this.root, botId))) return undefined;
		return this.read(botId);
	}

	read(botId: string): StoredBot {
		assertValidSessionId(botId);
		const directory = join(this.root, botId);
		if (!this.directoryExists(directory)) throw new AppServerError("NOT_FOUND");
		const path = join(directory, "profile.json");
		const raw = readSingleLinkTextFileSync(path, { maxBytes: MAX_STORED_BOT_BYTES });
		if (raw === undefined) throw new AppServerError("OPERATION_FAILED");
		let value: unknown;
		try {
			value = JSON.parse(raw);
		} catch {
			throw new AppServerError("OPERATION_FAILED");
		}
		if (!storedBotValidator.Check(value) || value.bot.botId !== botId) {
			throw new AppServerError("OPERATION_FAILED");
		}
		const { avatar: _legacyAvatar, ...bot } = value.bot;
		const profile = { ...bot, appearance: bot.appearance ?? { ...DEFAULT_BOT_APPEARANCE } };
		// Edited legacy profiles contain no record of the original creation arguments.
		let creationHash = value.creationHash;
		if (!creationHash && profile.createdAt === profile.updatedAt)
			creationHash = identifyRuntimeRequest("bot/create", botId, {
				cwd: value.cwd,
				name: profile.name,
				description: profile.description,
				systemPrompt: profile.systemPrompt,
				appearance: profile.appearance,
				...(value.greeting ? { greeting: value.greeting } : {}),
				greetingContext: value.greetingContext ?? { displayName: "", language: "en" },
			}).requestHash;
		return { ...value, bot: profile, creationHash };
	}

	write(record: StoredBot): void {
		ensureRealDirectoryDurablySync(this.root);
		const directory = join(this.root, record.bot.botId);
		const data = JSON.stringify(record);
		if (Buffer.byteLength(data) > MAX_STORED_BOT_BYTES) throw new AppServerError("INVALID_PARAMS");
		const created = !this.directoryExists(directory);
		if (created) {
			if (this.botIds().length >= MAX_BOTS) throw new AppServerError("OVERLOADED", { requestId: record.bot.botId });
			ensureRealDirectoryDurablySync(directory);
		}
		try {
			replaceFileAtomicallySync(join(directory, "profile.json"), data, { mode: 0o600 });
		} catch (cause) {
			if (created && !existsSync(join(directory, "profile.json"))) rmdirSync(directory);
			throw cause;
		}
	}

	private directoryExists(path: string): boolean {
		try {
			const stat = lstatSync(path);
			if (!stat.isDirectory()) throw new AppServerError("OPERATION_FAILED");
			return true;
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
			throw error;
		}
	}
}
