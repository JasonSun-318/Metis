import { type Static, Type } from "typebox";
import { NameSchema, PublicTextSchema, SessionIdSchema, StrictObject, TimestampSchema, UuidSchema } from "./schema.ts";

export const MAX_BOT_GROUP_MEMBERS = 32;

/** Resolve freely typed mentions as well as names inserted with the member picker. */
export function resolveBotGroupMentions(text: string, members: readonly { botId: string; name: string }[]) {
	const ids = new Set<string>();
	const ordered = [...members].sort((a, b) => b.name.length - a.name.length);
	// A Chinese sentence can touch a mention directly. An @ inside an email address is ordinary text.
	const starts = /(?<![a-zA-Z0-9._%+-])[@＠]/gu;
	for (let match = starts.exec(text); match; match = starts.exec(text)) {
		const rest = text.slice(starts.lastIndex);
		if (!rest || /^\s/u.test(rest)) continue;
		const candidates = ordered.filter(
			({ name }) =>
				rest.slice(0, name.length).toLowerCase() === name.toLowerCase() &&
				!/^[a-zA-Z0-9_]/u.test(rest.slice(name.length)),
		);
		const first = candidates[0];
		if (!first || first.name.length === candidates[1]?.name.length)
			return { ids: [...ids], unresolved: rest.split(/\s/u)[0] };
		ids.add(first.botId);
		starts.lastIndex += first.name.length;
	}
	return { ids: [...ids] };
}
const members = (minimum: number) =>
	Type.Array(SessionIdSchema, { minItems: minimum, maxItems: MAX_BOT_GROUP_MEMBERS, uniqueItems: true });
const sequence = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });

export const BotGroupViewSchema = StrictObject({
	groupId: UuidSchema,
	name: NameSchema,
	memberIds: members(2),
	createdAt: TimestampSchema,
	lastMessageAt: Type.Optional(TimestampSchema),
});
export const BotMessagePeerSchema = StrictObject({ botId: SessionIdSchema, name: NameSchema });
export const BotGroupMessageViewSchema = StrictObject({
	messageId: UuidSchema,
	sequence,
	createdAt: TimestampSchema,
	text: PublicTextSchema,
	author: Type.Union([
		StrictObject({ kind: Type.Literal("user") }),
		StrictObject({ kind: Type.Literal("bot"), botId: SessionIdSchema, name: NameSchema }),
	]),
	mentions: Type.Optional(Type.Array(BotMessagePeerSchema, { minItems: 1, maxItems: MAX_BOT_GROUP_MEMBERS })),
	replyToMessageId: Type.Optional(UuidSchema),
	failed: Type.Optional(Type.Literal(true)),
});
export const BotGroupListParamsSchema = StrictObject({
	afterGroupId: Type.Optional(UuidSchema),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
});
export const BotGroupListResultSchema = StrictObject({
	groups: Type.Array(BotGroupViewSchema, { maxItems: 100 }),
	nextAfterGroupId: Type.Optional(UuidSchema),
});
export const BotGroupCreateParamsSchema = StrictObject({
	requestId: UuidSchema,
	name: Type.Optional(NameSchema),
	memberIds: members(2),
});
export const BotGroupAddMembersParamsSchema = StrictObject({
	requestId: UuidSchema,
	groupId: UuidSchema,
	memberIds: members(1),
});
export const BotGroupResultSchema = StrictObject({ group: BotGroupViewSchema });
export const BotGroupSendParamsSchema = StrictObject({
	requestId: UuidSchema,
	groupId: UuidSchema,
	text: PublicTextSchema,
	mentionIds: Type.Optional(members(1)),
});
export const BotGroupSendResultSchema = StrictObject({ message: BotGroupMessageViewSchema });
export const BotGroupHistoryPageSchema = StrictObject({
	beforeSequence: Type.Optional(sequence),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
});
export const BotGroupHistoryParamsSchema = StrictObject({
	groupId: UuidSchema,
	...BotGroupHistoryPageSchema.properties,
});
export const BotGroupHistoryResultSchema = StrictObject({
	messages: Type.Array(BotGroupMessageViewSchema, { maxItems: 50 }),
	nextBeforeSequence: Type.Optional(sequence),
});
export type BotGroupView = Static<typeof BotGroupViewSchema>;
export type BotGroupMessageView = Static<typeof BotGroupMessageViewSchema>;
