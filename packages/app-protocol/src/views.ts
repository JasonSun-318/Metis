import { type Static, Type } from "typebox";
import { BotGroupMessageViewSchema, BotGroupViewSchema, BotMessagePeerSchema } from "./bot-groups.ts";
import { BotShapeSchema } from "./generated/bot-shapes.ts";
import {
	CursorSchema,
	DeltaTextSchema,
	MAX_ASK_USER_OPTIONS,
	MAX_ASK_USER_QUESTIONS,
	MAX_HISTORY_ITEMS,
	MAX_INTERACTION_CHOICES,
	MAX_PERMISSION_OPERATION_ROWS,
	MAX_PUBLIC_TEXT_UTF8_BYTES,
	MAX_SCHEDULE_INSTRUCTION_UTF8_BYTES,
	NameSchema,
	OpaqueIdSchema,
	OptionalNameSchema,
	PathSchema,
	PromptTextSchema,
	PublicTextSchema,
	SessionIdSchema,
	Sha256Schema,
	StrictObject,
	TimestampSchema,
	Utf8String,
	UuidSchema,
} from "./schema.ts";

export const SessionStateSchema = Type.Union([
	Type.Literal("idle"),
	Type.Literal("running"),
	Type.Literal("interrupted"),
	Type.Literal("corrupt"),
	Type.Literal("in_use"),
	Type.Literal("unsupported"),
]);

export const PermissionPresetSchema = Type.Union([Type.Literal("ask"), Type.Literal("auto"), Type.Literal("full")]);
export const SandboxPolicySchema = Type.Union([
	Type.Literal("read-only"),
	Type.Literal("workspace-write"),
	Type.Literal("danger-full-access"),
	Type.Literal("external-sandbox"),
]);
export const ApprovalPolicySchema = Type.Union([
	Type.Literal("never"),
	Type.Literal("user"),
	Type.Literal("auto-review"),
	Type.Literal("deny"),
]);
export const PermissionSettingsViewSchema = StrictObject({
	sandboxPolicy: SandboxPolicySchema,
	approvalPolicy: ApprovalPolicySchema,
});
export const PermissionRiskLevelSchema = Type.Union([
	Type.Literal("low"),
	Type.Literal("medium"),
	Type.Literal("high"),
	Type.Literal("critical"),
]);
export const SandboxHealthSchema = Type.Union([
	Type.Literal("healthy"),
	Type.Literal("unavailable"),
	Type.Literal("misconfigured"),
]);
export const PermissionReviewerSchema = Type.Union([Type.Literal("model"), Type.Literal("user")]);
export const PermissionActiveReviewViewSchema = StrictObject({
	actionId: OpaqueIdSchema,
	reviewer: PermissionReviewerSchema,
	riskLevel: PermissionRiskLevelSchema,
});
export const CwdOriginSchema = Type.Union([Type.Literal("managed"), Type.Literal("user-selected")]);
export const ActualThinkingLevelSchema = Type.Union([
	Type.Literal("off"),
	Type.Literal("minimal"),
	Type.Literal("low"),
	Type.Literal("medium"),
	Type.Literal("high"),
	Type.Literal("xhigh"),
	Type.Literal("max"),
]);

export const PublicErrorDataSchema = StrictObject({
	name: Type.String({ minLength: 1, maxLength: 64, pattern: "^[A-Z][A-Z0-9_]*$" }),
	retryable: Type.Boolean(),
	requestId: Type.Optional(UuidSchema),
	sessionId: Type.Optional(SessionIdSchema),
	operationId: Type.Optional(OpaqueIdSchema),
	interactionId: Type.Optional(UuidSchema),
});

export const BotSessionBindingSchema = Type.Union([
	StrictObject({
		botId: SessionIdSchema,
		kind: Type.Union([Type.Literal("main"), Type.Literal("worker")]),
		sourceSessionId: Type.Optional(SessionIdSchema),
	}),
	StrictObject({ botId: SessionIdSchema, kind: Type.Literal("group"), sourceSessionId: SessionIdSchema }),
]);

export const BotDescriptionSchema = Utf8String(4096, { maxLength: 4096 });
export { BotShapeSchema };
export const BotAppearanceSchema = StrictObject({
	shape: BotShapeSchema,
	color: Type.String({ pattern: "^#[\\da-fA-F]{6}$" }),
});
export const DEFAULT_BOT_APPEARANCE: Static<typeof BotAppearanceSchema> = {
	shape: "blob",
	color: "#705cff",
};
export function botProfileFieldState(
	current: string,
	expected: string,
	value: string,
): "unchanged" | "changed" | "conflict" {
	// An echoed original value carries no edit, even if another writer has since replaced it.
	if (value === expected || value === current) return "unchanged";
	return current === expected ? "changed" : "conflict";
}
export const BotGreetingContextSchema = StrictObject({
	displayName: OptionalNameSchema,
	language: Type.String({ minLength: 1, maxLength: 64 }),
});
export const BotViewSchema = StrictObject({
	botId: SessionIdSchema,
	name: NameSchema,
	description: BotDescriptionSchema,
	systemPrompt: PublicTextSchema,
	appearance: BotAppearanceSchema,
	mainSessionId: SessionIdSchema,
	createdAt: TimestampSchema,
	updatedAt: TimestampSchema,
});

export const SessionSummarySchema = StrictObject({
	sessionId: SessionIdSchema,
	name: Type.Optional(OptionalNameSchema),
	cwdOrigin: CwdOriginSchema,
	// Legacy journals may not contain a working directory. App-server projects
	// their empty-string sentinel to null instead of exposing it on the wire.
	cwd: Type.Union([PathSchema, Type.Null()]),
	createdAt: TimestampSchema,
	updatedAt: TimestampSchema,
	state: SessionStateSchema,
	lastTurnOutcome: Type.Optional(Type.Union([Type.Literal("completed"), Type.Literal("failed")])),
	attentionRequired: Type.Optional(Type.Boolean()),
	archived: Type.Boolean(),
	unread: Type.Boolean(),
	recoveryNotice: Type.Optional(PublicTextSchema),
	scheduled: Type.Optional(StrictObject({ taskId: SessionIdSchema, runId: SessionIdSchema })),
	/** Per-session memory controls; absent fields on disk default to true. */
	useMemory: Type.Boolean(),
	contributeMemory: Type.Boolean(),
	bot: Type.Optional(BotSessionBindingSchema),
	botMessagePreview: Type.Optional(Utf8String(4096, { maxLength: 1024 })),
});

export const ArchivedConversationViewSchema = Type.Union([
	StrictObject({ kind: Type.Literal("session"), session: SessionSummarySchema }),
	StrictObject({
		kind: Type.Literal("agent"),
		session: SessionSummarySchema,
		agentId: SessionIdSchema,
		name: NameSchema,
		updatedAt: TimestampSchema,
	}),
]);

export const SkillSourceViewSchema = Type.Union([
	Type.Literal("system"),
	Type.Literal("user"),
	Type.Literal("project"),
	Type.Literal("plugin"),
]);
export const WritableSkillSourceViewSchema = Type.Union([Type.Literal("user"), Type.Literal("project")]);
export const PluginOwnerSchema = StrictObject({
	pluginId: Sha256Schema,
	displayName: PublicTextSchema,
	componentId: NameSchema,
});
export const SkillNameSchema = Type.String({
	minLength: 1,
	maxLength: 64,
	pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
});
export const SkillContentSchema = Utf8String(256 * 1024, { minLength: 1, maxLength: 256 * 1024 });

export const SkillSummaryViewSchema = StrictObject({
	enabled: Type.Optional(Type.Boolean()),
	name: NameSchema,
	description: PublicTextSchema,
	source: Type.Optional(SkillSourceViewSchema),
	pluginOwner: Type.Optional(PluginOwnerSchema),
	originalName: Type.Optional(PublicTextSchema),
});

export const SkillDetailViewSchema = Type.Refine(
	StrictObject({
		enabled: Type.Optional(Type.Boolean()),
		name: SkillNameSchema,
		description: Utf8String(1024, { minLength: 1, maxLength: 1024 }),
		source: SkillSourceViewSchema,
		revision: Sha256Schema,
		directoryPath: PathSchema,
		entryFile: Utf8String(1024, { minLength: 1, maxLength: 1024 }),
		files: Type.Array(Utf8String(4096, { minLength: 1, maxLength: 4096 }), {
			maxItems: 256,
			uniqueItems: true,
		}),
		content: SkillContentSchema,
		instructions: SkillContentSchema,
		updatedAt: TimestampSchema,
		editable: Type.Boolean(),
		pluginOwner: Type.Optional(PluginOwnerSchema),
		originalName: Type.Optional(PublicTextSchema),
	}),
	(value) => value.editable === (value.source !== "system" && value.source !== "plugin"),
	"Skill editability must match its source",
);

export const SkillImportInputViewSchema = Type.Union([
	StrictObject({ kind: Type.Literal("archive"), path: PathSchema }),
	StrictObject({
		kind: Type.Literal("github"),
		url: Type.String({
			minLength: 1,
			maxLength: 4096,
			pattern: "^https://github\\.com/[^/]+/[^/]+(?:/.*)?$",
		}),
	}),
]);

export const SkillImportCandidateViewSchema = StrictObject({
	id: Utf8String(4096, { minLength: 1, maxLength: 4096 }),
	name: SkillNameSchema,
	description: Utf8String(1024, { minLength: 1, maxLength: 1024 }),
	fileCount: Type.Integer({ minimum: 1, maximum: 2048 }),
});

export const WritableMcpScopeViewSchema = Type.Union([Type.Literal("user"), Type.Literal("project")]);
export const McpScopeViewSchema = Type.Union([Type.Literal("user"), Type.Literal("project"), Type.Literal("plugin")]);
export const McpTransportViewSchema = Type.Union([Type.Literal("stdio"), Type.Literal("http")]);
export const McpStateViewSchema = Type.Union([
	Type.Literal("inactive"),
	Type.Literal("disabled"),
	Type.Literal("connecting"),
	Type.Literal("connected"),
	Type.Literal("auth_required"),
	Type.Literal("reconnecting"),
	Type.Literal("error"),
	Type.Literal("closed"),
	Type.Literal("shadowed"),
]);

export const McpHttpUrlSchema = Type.Refine(
	Type.String({ minLength: 1, maxLength: 8192 }),
	(value) => {
		try {
			const url = new URL(value);
			return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
		} catch {
			return false;
		}
	},
	"MCP URL must use HTTP(S) and must not contain credentials",
);

export const McpEnvironmentNameSchema = Type.String({
	minLength: 1,
	maxLength: 256,
	pattern: "^[A-Za-z_][A-Za-z0-9_]*$",
});

export const McpEnvironmentMapSchema = Type.Refine(
	Type.Record(Type.String({ minLength: 1, maxLength: 256 }), McpEnvironmentNameSchema),
	(value) => Object.keys(value).length <= 128,
	"MCP environment mapping has too many entries",
);

export const McpImportCandidateViewSchema = StrictObject({
	id: NameSchema,
	name: NameSchema,
	transport: McpTransportViewSchema,
	enabled: Type.Boolean(),
	existingRevision: Type.Union([Sha256Schema, Type.Null()]),
	bearerTokenConfigured: Type.Boolean(),
	credentialNames: Type.Array(McpEnvironmentNameSchema, { maxItems: 128, uniqueItems: true }),
});

export const McpImportInspectionViewSchema = StrictObject({
	sourceRevision: Sha256Schema,
	candidates: Type.Array(McpImportCandidateViewSchema, { minItems: 1, maxItems: 128 }),
});

const McpServerViewFields = {
	name: NameSchema,
	pluginOwner: Type.Optional(PluginOwnerSchema),
	originalName: Type.Optional(PublicTextSchema),
	description: Type.Optional(Utf8String(4096, { minLength: 1, maxLength: 4096 })),
	scope: McpScopeViewSchema,
	effective: Type.Boolean(),
	revision: Sha256Schema,
	transport: McpTransportViewSchema,
	enabled: Type.Boolean(),
	required: Type.Boolean(),
	command: Type.Optional(PublicTextSchema),
	args: Type.Optional(Type.Array(PublicTextSchema, { maxItems: 128 })),
	envVars: Type.Optional(Type.Array(McpEnvironmentNameSchema, { maxItems: 128, uniqueItems: true })),
	inlineEnvKeys: Type.Optional(Type.Array(NameSchema, { maxItems: 128, uniqueItems: true })),
	cwd: Type.Optional(PathSchema),
	url: Type.Optional(McpHttpUrlSchema),
	bearerTokenEnvVar: Type.Optional(McpEnvironmentNameSchema),
	envHttpHeaders: Type.Optional(McpEnvironmentMapSchema),
	startupTimeoutSec: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 3_600 })),
	toolTimeoutSec: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 86_400 })),
	enabledTools: Type.Optional(Type.Array(NameSchema, { maxItems: 512, uniqueItems: true })),
	disabledTools: Type.Array(NameSchema, { maxItems: 512, uniqueItems: true }),
	state: McpStateViewSchema,
	credentialConfigured: Type.Boolean(),
	toolCount: Type.Integer({ minimum: 0, maximum: 100_000 }),
	resourceCount: Type.Integer({ minimum: 0, maximum: 100_000 }),
	resourceTemplateCount: Type.Integer({ minimum: 0, maximum: 100_000 }),
	promptCount: Type.Integer({ minimum: 0, maximum: 100_000 }),
	capabilities: Type.Array(NameSchema, { maxItems: 128, uniqueItems: true }),
	serverInfo: Type.Optional(StrictObject({ name: NameSchema, version: PublicTextSchema })),
	lastError: Type.Optional(PublicTextSchema),
} as const;

type McpTransportFields = Record<string, unknown> & {
	transport: Static<typeof McpTransportViewSchema>;
	state: Static<typeof McpStateViewSchema>;
	effective: boolean;
};

function hasConsistentMcpTransport(value: McpTransportFields): boolean {
	const stdioFields = ["command", "args", "envVars", "inlineEnvKeys", "cwd"];
	const httpFields = ["url", "bearerTokenEnvVar", "envHttpHeaders"];
	return value.transport === "stdio"
		? httpFields.every((field) => value[field] === undefined)
		: stdioFields.every((field) => value[field] === undefined);
}

export const McpServerSummaryViewSchema = Type.Refine(
	StrictObject(McpServerViewFields),
	(value) => {
		const server = value as McpTransportFields;
		return hasConsistentMcpTransport(server) && (server.state === "shadowed") === !server.effective;
	},
	"MCP server summary is inconsistent",
);
export const McpCatalogEntryViewSchema = StrictObject({
	id: PublicTextSchema,
	name: PublicTextSchema,
	description: Type.Optional(PublicTextSchema),
});
export const McpCatalogItemKindViewSchema = Type.Union([
	Type.Literal("tool"),
	Type.Literal("prompt"),
	Type.Literal("resource"),
	Type.Literal("resourceTemplate"),
]);
const McpCatalogItemCommonFields = {
	id: PublicTextSchema,
	name: PublicTextSchema,
	description: Type.Optional(PublicTextSchema),
} as const;
export const McpCatalogItemDetailViewSchema = Type.Union([
	StrictObject({
		...McpCatalogItemCommonFields,
		kind: Type.Literal("tool"),
		inputSchema: Utf8String(256 * 1024, { minLength: 1, maxLength: 256 * 1024 }),
		outputSchema: Type.Optional(Utf8String(256 * 1024, { minLength: 1, maxLength: 256 * 1024 })),
		annotations: Type.Optional(Utf8String(256 * 1024, { minLength: 1, maxLength: 256 * 1024 })),
	}),
	StrictObject({
		...McpCatalogItemCommonFields,
		kind: Type.Literal("prompt"),
		arguments: Type.Array(
			StrictObject({
				name: NameSchema,
				description: Type.Optional(PublicTextSchema),
				required: Type.Boolean(),
			}),
			{ maxItems: 256 },
		),
	}),
	StrictObject({
		...McpCatalogItemCommonFields,
		kind: Type.Literal("resource"),
		uri: PublicTextSchema,
		mimeType: Type.Optional(NameSchema),
		size: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	}),
	StrictObject({
		...McpCatalogItemCommonFields,
		kind: Type.Literal("resourceTemplate"),
		uriTemplate: PublicTextSchema,
		mimeType: Type.Optional(NameSchema),
	}),
]);
export const McpServerDetailViewSchema = Type.Refine(
	StrictObject({
		server: McpServerSummaryViewSchema,
		tools: Type.Array(McpCatalogEntryViewSchema, { maxItems: 10_000 }),
		resources: Type.Array(McpCatalogEntryViewSchema, { maxItems: 10_000 }),
		resourceTemplates: Type.Array(McpCatalogEntryViewSchema, { maxItems: 10_000 }),
		prompts: Type.Array(McpCatalogEntryViewSchema, { maxItems: 10_000 }),
	}),
	(value) => {
		const detail = value as {
			server: { toolCount: number; resourceCount: number; resourceTemplateCount: number; promptCount: number };
			tools: unknown[];
			resources: unknown[];
			resourceTemplates: unknown[];
			prompts: unknown[];
		};
		return (
			detail.server.toolCount === detail.tools.length &&
			detail.server.resourceCount === detail.resources.length &&
			detail.server.resourceTemplateCount === detail.resourceTemplates.length &&
			detail.server.promptCount === detail.prompts.length
		);
	},
	"MCP server detail is inconsistent",
);

function isCalendarDate(value: string): boolean {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return false;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const date = new Date(Date.UTC(year, month - 1, day));
	return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export const ProfileActivityDayViewSchema = StrictObject({
	date: Type.Refine(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }), isCalendarDate, "invalid calendar date"),
	tokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
});

export const ProfileSkillUsageViewSchema = StrictObject({
	name: NameSchema,
	count: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
});

export const ProfileUsageSummaryViewSchema = Type.Refine(
	StrictObject({
		generatedAt: TimestampSchema,
		totalTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		peakDailyTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		longestSessionMs: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		currentStreakDays: Type.Integer({ minimum: 0, maximum: 366_000 }),
		longestStreakDays: Type.Integer({ minimum: 0, maximum: 366_000 }),
		sessionCount: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		mostUsedThinkingLevel: Type.Union([ActualThinkingLevelSchema, Type.Null()]),
		mostUsedThinkingLevelPercent: Type.Integer({ minimum: 0, maximum: 100 }),
		usedSkillCount: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		skillUseCount: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		activity: Type.Array(ProfileActivityDayViewSchema, { maxItems: 371 }),
		topSkills: Type.Array(ProfileSkillUsageViewSchema, { maxItems: 5 }),
	}),
	(value) => {
		const activitySorted = value.activity.every(
			(day, index) => index === 0 || value.activity[index - 1]!.date < day.date,
		);
		const skillsUnique = new Set(value.topSkills.map((skill) => skill.name)).size === value.topSkills.length;
		const skillsSorted = value.topSkills.every((skill, index) => {
			if (index === 0) return true;
			const previous = value.topSkills[index - 1]!;
			return previous.count > skill.count || (previous.count === skill.count && previous.name < skill.name);
		});
		const listedSkillUses = value.topSkills.reduce((total, skill) => total + skill.count, 0);
		return (
			activitySorted &&
			skillsUnique &&
			skillsSorted &&
			value.currentStreakDays <= value.longestStreakDays &&
			value.peakDailyTokens <= value.totalTokens &&
			(value.mostUsedThinkingLevel === null) === (value.mostUsedThinkingLevelPercent === 0) &&
			value.usedSkillCount >= value.topSkills.length &&
			value.skillUseCount >= listedSkillUses
		);
	},
	"profile summary fields are inconsistent",
);

export const DurableImageRefViewSchema = StrictObject({
	hash: Sha256Schema,
	mediaType: Type.Union([
		Type.Literal("image/jpeg"),
		Type.Literal("image/png"),
		Type.Literal("image/gif"),
		Type.Literal("image/webp"),
	]),
	byteLength: Type.Integer({ minimum: 1, maximum: 32 * 1024 * 1024 }),
});

export const TextBlockViewSchema = StrictObject({
	type: Type.Literal("text"),
	text: PromptTextSchema,
});

export const ThinkingBlockViewSchema = StrictObject({
	type: Type.Literal("thinking"),
	text: PublicTextSchema,
});

export const ImageBlockViewSchema = StrictObject({
	type: Type.Literal("image"),
	image: DurableImageRefViewSchema,
});

const PermissionManualReasonSchema = Type.Union([
	Type.Literal("sensitive"),
	Type.Literal("write"),
	Type.Literal("network"),
	Type.Literal("destructive"),
	Type.Literal("analysis-incomplete"),
	Type.Literal("critical"),
	Type.Literal("model-denied"),
	Type.Literal("model-unavailable"),
	Type.Literal("model-timeout"),
	Type.Literal("policy"),
]);

export const PermissionDecisionViewSchema = StrictObject({
	outcome: Type.Optional(Type.Union([Type.Literal("allow"), Type.Literal("deny"), Type.Literal("unavailable")])),
	remember: Type.Optional(Type.Union([Type.Literal("session"), Type.Literal("project")])),
	source: Type.Union([Type.Literal("rule"), Type.Literal("model"), Type.Literal("user"), Type.Literal("full")]),
	ruleIds: Type.Optional(Type.Array(Utf8String(128, { minLength: 1 }), { maxItems: 115 })),
	matchedRule: Type.Optional(
		StrictObject({
			id: Utf8String(128, { minLength: 1 }),
			name: Utf8String(256, { minLength: 1 }),
			scope: Utf8String(256, { minLength: 1 }),
		}),
	),
	manualReason: Type.Optional(PermissionManualReasonSchema),
});
export type PermissionDecisionView = Static<typeof PermissionDecisionViewSchema>;

export const ToolCallBlockViewSchema = StrictObject({
	type: Type.Literal("tool_call"),
	toolCallId: OpaqueIdSchema,
	name: NameSchema,
	state: Type.Union([
		Type.Literal("pending"),
		Type.Literal("running"),
		Type.Literal("completed"),
		Type.Literal("interrupted"),
	]),
	inputPreview: Type.Optional(PublicTextSchema),
	permissionDecision: Type.Optional(PermissionDecisionViewSchema),
});

export const SessionDeliveredFileViewSchema = StrictObject({
	fileId: Type.String({ minLength: 16, maxLength: 16, pattern: "^[a-f0-9]{16}$" }),
	sourcePath: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
	name: Type.String({ minLength: 1, maxLength: 255 }),
	byteLength: Type.Integer({ minimum: 1, maximum: 128 * 1024 * 1024 }),
	message: Type.Optional(Utf8String(512, { minLength: 1, maxLength: 512 })),
	deliveredAt: TimestampSchema,
	availability: Type.Union([Type.Literal("available"), Type.Literal("unavailable")]),
});

export const GeneratedImageViewSchema = StrictObject({
	...SessionDeliveredFileViewSchema.properties,
	mediaType: Type.Union([Type.Literal("image/png"), Type.Literal("image/jpeg"), Type.Literal("image/webp")]),
	width: Type.Optional(Type.Integer({ minimum: 1, maximum: 65_536 })),
	height: Type.Optional(Type.Integer({ minimum: 1, maximum: 65_536 })),
});

export const ImageGenerationViewSchema = StrictObject({
	status: Type.Union([
		Type.Literal("generating"),
		Type.Literal("completed"),
		Type.Literal("partial"),
		Type.Literal("failed"),
		Type.Literal("unconfigured"),
		Type.Literal("cancelled"),
	]),
	requestedCount: Type.Integer({ minimum: 1, maximum: 4 }),
	images: Type.Array(GeneratedImageViewSchema, { maxItems: 4 }),
	aspectRatio: Type.Optional(Type.String({ minLength: 1, maxLength: 16, pattern: "^(auto|[0-9]+:[0-9]+)$" })),
	message: Type.Optional(PublicTextSchema),
	errorCode: Type.Optional(Type.String({ minLength: 1, maxLength: 80, pattern: "^[A-Z][A-Z0-9_]*$" })),
});

export const CodeChangeCountsViewSchema = StrictObject({
	additions: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	deletions: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	partial: Type.Boolean(),
});

export const CodeFileChangeViewSchema = StrictObject({
	path: Utf8String(4096, { minLength: 1 }),
	kind: Type.Union([Type.Literal("added"), Type.Literal("modified"), Type.Literal("deleted")]),
	additions: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	deletions: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	diff: Type.Optional(Utf8String(16 * 1024)),
	truncated: Type.Optional(Type.Boolean()),
	binary: Type.Optional(Type.Boolean()),
	unavailable: Type.Optional(Type.Boolean()),
});

export const CodeChangesViewSchema = StrictObject({
	version: Type.Literal(1),
	sequence: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
	files: Type.Array(CodeFileChangeViewSchema, { maxItems: 64 }),
	turnFiles: Type.Optional(Type.Array(CodeFileChangeViewSchema, { maxItems: 64 })),
	partial: Type.Boolean(),
	turn: CodeChangeCountsViewSchema,
});

export const SessionTaskViewSchema = StrictObject({
	task: Type.String({ minLength: 1, maxLength: 512 }),
	completed: Type.Boolean(),
});

export const SessionTasksSchema = Type.Array(SessionTaskViewSchema, { maxItems: 256 });

export const AskUserAnswersSchema = Type.Array(
	StrictObject({
		question: Type.String({ minLength: 1, maxLength: 512 }),
		selected: Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 4 }),
		customAnswer: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
	}),
	{ maxItems: 4 },
);

export const ToolResultBlockViewSchema = StrictObject({
	type: Type.Literal("tool_result"),
	toolCallId: OpaqueIdSchema,
	name: NameSchema,
	isError: Type.Boolean(),
	output: PublicTextSchema,
	images: Type.Optional(Type.Array(DurableImageRefViewSchema, { maxItems: 4 })),
	deliveredFile: Type.Optional(SessionDeliveredFileViewSchema),
	imageGeneration: Type.Optional(ImageGenerationViewSchema),
	codeChanges: Type.Optional(CodeChangesViewSchema),
	tasks: Type.Optional(SessionTasksSchema),
	userAnswers: Type.Optional(AskUserAnswersSchema),
});

export const NoticeBlockViewSchema = StrictObject({
	type: Type.Literal("notice"),
	level: Type.Union([Type.Literal("info"), Type.Literal("warning"), Type.Literal("error")]),
	text: PublicTextSchema,
});

export const CompactionBlockViewSchema = StrictObject({
	type: Type.Literal("compaction"),
});

export const CollaborationModeSchema = Type.Union([Type.Literal("default"), Type.Literal("plan")]);
export const PlanStatusSchema = Type.Union([
	Type.Literal("proposed"),
	Type.Literal("superseded"),
	Type.Literal("accepted"),
	Type.Literal("cancelled"),
]);
export const PlanViewSchema = StrictObject({
	planId: OpaqueIdSchema,
	revision: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
	title: NameSchema,
	markdown: Utf8String(MAX_PUBLIC_TEXT_UTF8_BYTES, { minLength: 1 }),
	status: PlanStatusSchema,
	createdAt: TimestampSchema,
});
export const PlanBlockViewSchema = StrictObject({ type: Type.Literal("plan"), plan: PlanViewSchema });

export const ItemContentBlockViewSchema = Type.Union([
	TextBlockViewSchema,
	ThinkingBlockViewSchema,
	ImageBlockViewSchema,
	ToolCallBlockViewSchema,
	ToolResultBlockViewSchema,
	NoticeBlockViewSchema,
	CompactionBlockViewSchema,
	PlanBlockViewSchema,
]);

export const ItemUsageViewSchema = StrictObject({
	outputTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	inputTokens: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	cacheReadTokens: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	cacheWriteTokens: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
});

/** Public upload metadata; owned storage paths stay on the server. */
export const MessageAttachmentViewSchema = StrictObject({
	name: Type.String({ minLength: 1, maxLength: 255 }),
	byteLength: Type.Integer({ minimum: 0, maximum: 128 * 1024 * 1024 }),
});

/** Public quote previews; storage paths and model-facing reference instructions stay private. */
export const MessageFileSelectionViewSchema = StrictObject({
	name: Type.String({ minLength: 1, maxLength: 255 }),
	source: Type.Union([Type.Literal("workspace"), Type.Literal("delivered")]),
	selectedText: Utf8String(2048, { minLength: 1 }),
	selectedTextTruncated: Type.Optional(Type.Boolean()),
	startLine: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
	endLine: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
	target: Type.Optional(
		Type.Union([
			StrictObject({
				kind: Type.Literal("pdf"),
				page: Type.Integer({ minimum: 1, maximum: 1000000 }),
				endPage: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000000 })),
			}),
			StrictObject({
				kind: Type.Literal("pptx"),
				page: Type.Integer({ minimum: 1, maximum: 1000000 }),
				objectName: Type.String({ maxLength: 255 }),
			}),
			StrictObject({
				kind: Type.Literal("spreadsheet"),
				sheet: Type.String({ minLength: 1, maxLength: 255 }),
				range: Type.String({ pattern: "^[A-Z]{1,3}[1-9][0-9]{0,6}(:[A-Z]{1,3}[1-9][0-9]{0,6})?$" }),
			}),
		]),
	),
});

export const ConversationQuoteViewSchema = StrictObject({
	sourceItemId: OpaqueIdSchema,
	sourceLiveItemId: Type.Optional(OpaqueIdSchema),
	sourceRole: Type.Union([Type.Literal("user"), Type.Literal("assistant")]),
	selectedText: Utf8String(2048, { minLength: 1 }),
	selectedTextTruncated: Type.Optional(Type.Boolean()),
});

export const BotMessageViewSchema = StrictObject({
	messageId: OpaqueIdSchema,
	files: Type.Optional(Type.Array(SessionDeliveredFileViewSchema, { maxItems: 10 })),
	sender: BotMessagePeerSchema,
	recipient: BotMessagePeerSchema,
	kind: Type.Union([
		Type.Literal("request"),
		Type.Literal("notification"),
		Type.Literal("reply"),
		Type.Literal("failed"),
	]),
	replyTo: Type.Optional(StrictObject({ messageId: OpaqueIdSchema, excerpt: Utf8String(1024) })),
});
export const ItemViewSchema = StrictObject({
	botMessage: Type.Optional(BotMessageViewSchema),
	itemId: OpaqueIdSchema,
	sessionId: SessionIdSchema,
	origin: Type.Optional(
		Type.Union([
			StrictObject({ kind: Type.Literal("user") }),
			StrictObject({
				kind: Type.Literal("agent"),
				sessionId: SessionIdSchema,
				sourceItemId: Type.Optional(OpaqueIdSchema),
			}),
			StrictObject({ kind: Type.Literal("system"), eventId: OpaqueIdSchema }),
		]),
	),
	agentMessageId: Type.Optional(OpaqueIdSchema),
	agentTargetId: Type.Optional(SessionIdSchema),
	agentTaskId: Type.Optional(SessionIdSchema),
	agentReport: Type.Optional(
		StrictObject({
			name: Type.String({ minLength: 1, maxLength: 128 }),
			status: Type.Union([Type.Literal("done"), Type.Literal("failed"), Type.Literal("stopped")]),
		}),
	),
	deliveryState: Type.Optional(
		Type.Union([
			Type.Literal("accepted"),
			Type.Literal("queued"),
			Type.Literal("delivered"),
			Type.Literal("cancelled"),
			Type.Literal("failed"),
		]),
	),
	instructionRevision: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	turnId: Type.Optional(OpaqueIdSchema),
	role: Type.Union([Type.Literal("user"), Type.Literal("assistant"), Type.Literal("tool"), Type.Literal("system")]),
	state: Type.Union([Type.Literal("streaming"), Type.Literal("completed"), Type.Literal("interrupted")]),
	content: Type.Array(ItemContentBlockViewSchema, { maxItems: 256 }),
	attachments: Type.Optional(Type.Array(MessageAttachmentViewSchema, { maxItems: 16 })),
	fileSelections: Type.Optional(Type.Array(MessageFileSelectionViewSchema, { maxItems: 8 })),
	conversationQuotes: Type.Optional(Type.Array(ConversationQuoteViewSchema, { maxItems: 8 })),
	usage: Type.Optional(ItemUsageViewSchema),
	createdAt: TimestampSchema,
	completedAt: Type.Optional(TimestampSchema),
});

export const TurnViewSchema = StrictObject({
	turnId: OpaqueIdSchema,
	sessionId: SessionIdSchema,
	operationIds: Type.Array(OpaqueIdSchema, { minItems: 1, maxItems: 256, uniqueItems: true }),
	state: Type.Union([Type.Literal("running"), Type.Literal("completed"), Type.Literal("interrupted")]),
	startedAt: TimestampSchema,
	completedAt: Type.Optional(TimestampSchema),
	error: Type.Optional(PublicErrorDataSchema),
});

export const InteractionChoiceSchema = StrictObject({
	id: OpaqueIdSchema,
	label: NameSchema,
	description: Type.Optional(PublicTextSchema),
});

const InteractionBase = {
	botGroup: Type.Optional(StrictObject({ groupId: UuidSchema, botId: SessionIdSchema })),
	toolCallId: Type.Optional(OpaqueIdSchema),
	interactionId: UuidSchema,
	sessionId: SessionIdSchema,
	rootSessionId: Type.Optional(SessionIdSchema),
	actorSessionId: Type.Optional(SessionIdSchema),
	agentId: Type.Optional(SessionIdSchema),
	taskId: Type.Optional(SessionIdSchema),
	title: NameSchema,
	message: PublicTextSchema,
	createdAt: TimestampSchema,
	expiresAt: Type.Optional(TimestampSchema),
} as const;

export const TrustInteractionViewSchema = StrictObject({
	...InteractionBase,
	kind: Type.Literal("project_trust"),
	projectPath: PathSchema,
	choices: Type.Array(InteractionChoiceSchema, { minItems: 1, maxItems: MAX_INTERACTION_CHOICES }),
});

export const PermissionOperationRowViewSchema = StrictObject({
	label: NameSchema,
	value: PublicTextSchema,
});

export const PermissionExecutionTargetSchema = Type.Union([
	Type.Literal("sandbox"),
	Type.Literal("host"),
	Type.Literal("external"),
]);

export const PermissionOperationViewSchema = StrictObject({
	toolName: NameSchema,
	rows: Type.Array(PermissionOperationRowViewSchema, { maxItems: MAX_PERMISSION_OPERATION_ROWS }),
	omittedRows: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	scopeComplete: Type.Boolean(),
	irreversible: Type.Boolean(),
	executionTarget: PermissionExecutionTargetSchema,
	rememberProjectEligible: Type.Boolean(),
});

export const ProjectPermissionRuleViewSchema = StrictObject({
	id: OpaqueIdSchema,
	decision: Type.Union([Type.Literal("allow"), Type.Literal("deny")]),
	toolName: NameSchema,
	command: Type.Optional(PublicTextSchema),
	paths: Type.Array(PathSchema, { maxItems: MAX_PERMISSION_OPERATION_ROWS }),
	details: Type.Array(PermissionOperationRowViewSchema, { maxItems: MAX_PERMISSION_OPERATION_ROWS }),
	omittedDetails: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	risks: Type.Array(NameSchema, { maxItems: 16 }),
	executionTarget: PermissionExecutionTargetSchema,
	createdAt: TimestampSchema,
});

export const PermissionApprovalChoiceSchema = Type.Union([
	Type.Literal("allow-once"),
	Type.Literal("deny-once"),
	Type.Literal("allow-session-exact"),
	Type.Literal("always-allow-exact"),
	Type.Literal("always-deny-exact"),
]);

export const PermissionApprovalInteractionViewSchema = StrictObject({
	...InteractionBase,
	kind: Type.Literal("session_permission_approval"),
	requestId: UuidSchema,
	actionId: OpaqueIdSchema,
	toolLabel: NameSchema,
	riskLevel: PermissionRiskLevelSchema,
	executionTarget: PermissionExecutionTargetSchema,
	reason: PublicTextSchema,
	scopeComplete: Type.Boolean(),
	/** Full redacted display command; never an executable identity. */
	command: Type.Optional(Utf8String(32_768)),
	rememberSessionEligible: Type.Optional(Type.Boolean()),
	details: Type.Array(PermissionOperationRowViewSchema, { maxItems: MAX_PERMISSION_OPERATION_ROWS }),
	priorReviewer: Type.Optional(Type.Literal("model")),
	priorReviewerOutcome: Type.Optional(Type.Union([Type.Literal("deny"), Type.Literal("unavailable")])),
	choices: Type.Array(PermissionApprovalChoiceSchema, { minItems: 1, maxItems: 5, uniqueItems: true }),
});

export const SelectInteractionViewSchema = StrictObject({
	...InteractionBase,
	kind: Type.Literal("select"),
	choices: Type.Array(InteractionChoiceSchema, { minItems: 1, maxItems: MAX_INTERACTION_CHOICES }),
});

export const ConfirmInteractionViewSchema = StrictObject({
	...InteractionBase,
	kind: Type.Literal("confirm"),
	confirmLabel: Type.Optional(NameSchema),
	cancelLabel: Type.Optional(NameSchema),
});

export const InputInteractionViewSchema = StrictObject({
	...InteractionBase,
	kind: Type.Literal("input"),
	placeholder: Type.Optional(PublicTextSchema),
	secret: Type.Boolean(),
});

export const AskUserQuestionViewSchema = Type.Refine(
	StrictObject({
		id: OpaqueIdSchema,
		question: PublicTextSchema,
		multiple: Type.Boolean(),
		choices: Type.Array(InteractionChoiceSchema, { minItems: 2, maxItems: MAX_ASK_USER_OPTIONS }),
	}),
	(value) => new Set(value.choices.map((choice) => choice.id)).size === value.choices.length,
	"ask_user choice ids must be unique within each question",
);

export const AskUserInteractionViewSchema = Type.Refine(
	StrictObject({
		...InteractionBase,
		kind: Type.Literal("ask_user"),
		questions: Type.Array(AskUserQuestionViewSchema, { minItems: 1, maxItems: MAX_ASK_USER_QUESTIONS }),
	}),
	(value) => new Set(value.questions.map((question) => question.id)).size === value.questions.length,
	"ask_user question ids must be unique",
);

export const InteractionViewSchema = Type.Union([
	TrustInteractionViewSchema,
	PermissionApprovalInteractionViewSchema,
	SelectInteractionViewSchema,
	ConfirmInteractionViewSchema,
	InputInteractionViewSchema,
	AskUserInteractionViewSchema,
]);

export const ThinkingSelectionSchema = ActualThinkingLevelSchema;
export const CustomModelReasoningModeSchema = Type.Union([
	Type.Literal("auto"),
	Type.Literal("off"),
	Type.Literal("generic"),
	Type.Literal("manual"),
]);
export const CustomModelReasoningSourceSchema = Type.Union([
	Type.Literal("catalog"),
	Type.Literal("generic"),
	Type.Literal("off"),
	Type.Literal("manual"),
	Type.Literal("unrecognized"),
]);
const ThinkingLevelValueSchema = Type.Union([Type.String({ minLength: 1, maxLength: 1_024 }), Type.Null()]);
/** Explicit per-level provider values; absent/null levels are unsupported. */
export const CustomModelThinkingLevelMapSchema = StrictObject({
	off: Type.Optional(ThinkingLevelValueSchema),
	minimal: Type.Optional(ThinkingLevelValueSchema),
	low: Type.Optional(ThinkingLevelValueSchema),
	medium: Type.Optional(ThinkingLevelValueSchema),
	high: Type.Optional(ThinkingLevelValueSchema),
	xhigh: Type.Optional(ThinkingLevelValueSchema),
	max: Type.Optional(ThinkingLevelValueSchema),
});
export const ModelRefSchema = StrictObject({ provider: NameSchema, modelId: NameSchema });
export const ModelOptionViewSchema = StrictObject({
	provider: NameSchema,
	modelId: NameSchema,
	name: NameSchema,
});
export const ModelSettingsModelViewSchema = StrictObject({
	provider: NameSchema,
	modelId: NameSchema,
	name: NameSchema,
	contextWindow: Type.Integer({ minimum: 1, maximum: 10_000_000 }),
	maxOutputTokens: Type.Integer({ minimum: 1, maximum: 10_000_000 }),
	reasoning: Type.Boolean(),
	thinkingLevels: Type.Array(ActualThinkingLevelSchema, { maxItems: 7, uniqueItems: true }),
	reasoningMode: Type.Union([CustomModelReasoningModeSchema, Type.Null()]),
	reasoningSource: Type.Union([CustomModelReasoningSourceSchema, Type.Null()]),
	thinkingLevelMap: Type.Optional(CustomModelThinkingLevelMapSchema),
	imageInput: Type.Boolean(),
	custom: Type.Boolean(),
});
export const ModelAuthStatusViewSchema = StrictObject({
	configured: Type.Boolean(),
	source: Type.Optional(Type.Union([Type.Literal("stored"), Type.Literal("environment"), Type.Literal("oauth")])),
	label: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
});
export const ModelSettingsProviderViewSchema = StrictObject({
	provider: NameSchema,
	storedApiKey: Type.Optional(Type.Boolean()),
	name: NameSchema,
	builtin: Type.Boolean(),
	baseUrl: Type.Union([Type.String({ minLength: 1, maxLength: 2_048 }), Type.Null()]),
	api: Type.Union([
		Type.Literal("openai-responses"),
		Type.Literal("openai-completions"),
		Type.Literal("anthropic-messages"),
		Type.Null(),
	]),
	auth: ModelAuthStatusViewSchema,
	models: Type.Array(ModelSettingsModelViewSchema, { maxItems: 512 }),
});
/** Existing independent reviewer profile: an exact chat provider/model selection. */
export const PermissionReviewerProviderConfigSchema = StrictObject({
	provider: NameSchema,
	modelId: NameSchema,
	thinkingLevel: ThinkingSelectionSchema,
	timeoutMs: Type.Integer({ minimum: 1_000, maximum: 15_000 }),
	maxOutputTokens: Type.Integer({ minimum: 128, maximum: 8_192 }),
});
const PermissionReviewerApiSchema = Type.Union([
	Type.Literal("openai-responses"),
	Type.Literal("openai-completions"),
	Type.Literal("anthropic-messages"),
]);
const PermissionReviewerBaseUrlSchema = Type.Refine(
	Type.String({ minLength: 1, maxLength: 2_048 }),
	(value) => {
		try {
			const parsed = new URL(value);
			return (parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password;
		} catch {
			return false;
		}
	},
	"must be an HTTP(S) URL without credentials",
);
/** Dedicated reviewer connection; never registered in the chat model catalog. */
export const PermissionReviewerDedicatedConfigSchema = StrictObject({
	source: Type.Literal("dedicated"),
	name: Type.String({ minLength: 1, maxLength: 120 }),
	api: PermissionReviewerApiSchema,
	baseUrl: PermissionReviewerBaseUrlSchema,
	modelId: Type.String({ minLength: 1, maxLength: 300 }),
	thinkingLevel: ThinkingSelectionSchema,
	timeoutMs: Type.Integer({ minimum: 1_000, maximum: 15_000 }),
	maxOutputTokens: Type.Integer({ minimum: 128, maximum: 8_192 }),
	reasoningMode: Type.Union([Type.Literal("off"), Type.Literal("manual")]),
	thinkingLevelMap: Type.Optional(CustomModelThinkingLevelMapSchema),
});
export const PermissionReviewerConfigSchema = Type.Union([
	PermissionReviewerProviderConfigSchema,
	PermissionReviewerDedicatedConfigSchema,
]);
export const PermissionReviewerStatusSchema = Type.Union([
	Type.Literal("unconfigured"),
	Type.Literal("configured"),
	Type.Literal("invalid"),
]);
export const PermissionReviewerViewSchema = StrictObject({
	config: Type.Union([PermissionReviewerConfigSchema, Type.Null()]),
	status: PermissionReviewerStatusSchema,
	/** Credential presence metadata for dedicated connections; never persisted. */
	authConfigured: Type.Optional(Type.Boolean()),
});
export const ImageGenerationConfigSchema = StrictObject({
	name: Type.String({ minLength: 1, maxLength: 120, pattern: "\\S" }),
	api: Type.Union([
		Type.Literal("openai-images"),
		Type.Literal("google-interactions"),
		Type.Literal("openrouter-images"),
	]),
	baseUrl: Type.Refine(
		Type.String({ minLength: 1, maxLength: 2_048 }),
		(value) => {
			try {
				const url = new URL(value);
				return (
					(url.protocol === "http:" || url.protocol === "https:") &&
					!url.username &&
					!url.password &&
					!url.search &&
					!url.hash
				);
			} catch {
				return false;
			}
		},
		"must be an HTTP(S) URL without credentials, query, or fragment",
	),
	modelId: Type.String({ minLength: 1, maxLength: 300, pattern: "\\S" }),
	credentialProvider: Type.Optional(Type.String({ minLength: 1, maxLength: 256, pattern: "\\S" })),
});

export const ImageGenerationSettingsViewSchema = StrictObject({
	config: Type.Union([ImageGenerationConfigSchema, Type.Null()]),
	status: Type.Union([Type.Literal("unconfigured"), Type.Literal("configured"), Type.Literal("invalid")]),
	authConfigured: Type.Boolean(),
});

export const ModelSettingsViewSchema = StrictObject({
	defaultModel: Type.Union([ModelRefSchema, Type.Null()]),
	/** Independent reviewer profile; invalid legacy objects are never revived. */
	permissionReviewer: PermissionReviewerViewSchema,
	imageGeneration: Type.Optional(ImageGenerationSettingsViewSchema),
	defaultThinkingSelection: ThinkingSelectionSchema,
	/** Whether new Sessions get a model-generated title. */
	autoSessionTitle: Type.Boolean(),
	providers: Type.Array(ModelSettingsProviderViewSchema, { maxItems: 128 }),
	loadError: Type.Union([PublicTextSchema, Type.Null()]),
});

export const WebSearchProviderSchema = Type.Union([
	Type.Literal("brave"),
	Type.Literal("tavily"),
	Type.Literal("serpapi"),
]);
export const WebSearchSettingsViewSchema = StrictObject({
	enabled: Type.Boolean(),
	provider: WebSearchProviderSchema,
	authConfigured: Type.Boolean(),
	configuredProviders: Type.Optional(Type.Array(WebSearchProviderSchema, { maxItems: 3, uniqueItems: true })),
	authSource: Type.Optional(Type.Union([Type.Literal("stored"), Type.Literal("environment")])),
});

export const MemoryScopeViewSchema = Type.Union([Type.Literal("global"), Type.Literal("project")]);
export const MemoryNoteTypeViewSchema = Type.Union([
	Type.Literal("user"),
	Type.Literal("feedback"),
	Type.Literal("project"),
	Type.Literal("reference"),
	Type.Literal("decision"),
]);
export const MemoryPinnedBlockViewSchema = Type.Union([
	Type.Literal("user"),
	Type.Literal("feedback"),
	Type.Literal("project"),
	Type.Literal("active"),
]);
export const MemoryConfidenceViewSchema = Type.Union([
	Type.Literal("high"),
	Type.Literal("medium"),
	Type.Literal("low"),
]);
/** Mirrors the vault's safe-slug contract (lowercase alnum plus ._-, no ".."). */
export const MemorySlugSchema = Type.Refine(
	Type.String({ minLength: 1, maxLength: 120, pattern: "^[a-z0-9][a-z0-9._-]*$" }),
	(value) => !value.includes(".."),
	`must not contain ".."`,
);
export const MemoryTargetViewSchema = Type.Union([
	StrictObject({ slug: MemorySlugSchema }),
	StrictObject({ block: MemoryPinnedBlockViewSchema }),
]);
export const MemoryActorViewSchema = Type.Union([
	StrictObject({ kind: Type.Literal("agent"), sessionId: SessionIdSchema }),
	StrictObject({ kind: Type.Literal("dream"), runId: Type.String({ minLength: 1, maxLength: 64 }) }),
	StrictObject({ kind: Type.Literal("user") }),
	StrictObject({ kind: Type.Literal("migrate") }),
]);
export const MemoryChangelogOpViewSchema = Type.Union([
	Type.Literal("create"),
	Type.Literal("append"),
	Type.Literal("replace"),
	Type.Literal("str_replace"),
	Type.Literal("rename"),
	Type.Literal("delete"),
	Type.Literal("undo"),
	Type.Literal("migrate"),
]);
/** Wire view of a vault changelog entry; the internal snapshot path is never exposed. */
export const MemoryChangelogEntryViewSchema = StrictObject({
	id: UuidSchema,
	ts: TimestampSchema,
	actor: MemoryActorViewSchema,
	op: MemoryChangelogOpViewSchema,
	scope: MemoryScopeViewSchema,
	target: MemoryTargetViewSchema,
	projectKey: Type.Optional(Sha256Schema),
	newSlug: Type.Optional(MemorySlugSchema),
	undoes: Type.Optional(UuidSchema),
	undoneBy: Type.Optional(UuidSchema),
});
export const MemoryModelRefViewSchema = StrictObject({ provider: NameSchema, modelId: NameSchema });
export const MemoryDreamLastRunViewSchema = StrictObject({
	runId: Type.String({ minLength: 1, maxLength: 64 }),
	added: Type.Integer({ minimum: 0, maximum: 100_000 }),
	updated: Type.Integer({ minimum: 0, maximum: 100_000 }),
	deleted: Type.Integer({ minimum: 0, maximum: 100_000 }),
	at: TimestampSchema,
});
export const MemoryDreamViewSchema = StrictObject({
	enabled: Type.Boolean(),
	model: Type.Optional(MemoryModelRefViewSchema),
	minHours: Type.Integer({ minimum: 1, maximum: 8_760 }),
	minSessions: Type.Integer({ minimum: 1, maximum: 100_000 }),
	maxUnusedDays: Type.Integer({ minimum: 1, maximum: 3_650 }),
	lastRunAt: Type.Optional(TimestampSchema),
	/** False when no credentialed model can run a dream; manual runs stay disabled too. */
	modelAvailable: Type.Optional(Type.Boolean()),
	nextEligible: Type.Boolean(),
	lastRun: Type.Optional(MemoryDreamLastRunViewSchema),
});
export const MemoryVaultViewSchema = StrictObject({
	globalDir: PathSchema,
	projectDir: Type.Optional(PathSchema),
	projectRoot: Type.Optional(PathSchema),
});
export const MemorySessionFlagsViewSchema = StrictObject({
	useMemory: Type.Boolean(),
	contributeMemory: Type.Boolean(),
});
export const MemorySettingsViewSchema = StrictObject({
	enabled: Type.Boolean(),
	dream: MemoryDreamViewSchema,
	activeContext: Type.Boolean(),
	vault: MemoryVaultViewSchema,
	/** Effective flags for the sessionId passed to memory/get. */
	session: Type.Optional(MemorySessionFlagsViewSchema),
});
export const MemoryNoteSummaryViewSchema = StrictObject({
	scope: MemoryScopeViewSchema,
	slug: MemorySlugSchema,
	type: MemoryNoteTypeViewSchema,
	name: PublicTextSchema,
	description: PublicTextSchema,
	updated: Type.String({ minLength: 1, maxLength: 40 }),
	snippet: Type.Optional(PublicTextSchema),
	score: Type.Optional(Type.Number()),
});
export const MemoryNoteViewSchema = StrictObject({
	scope: MemoryScopeViewSchema,
	slug: MemorySlugSchema,
	name: PublicTextSchema,
	description: PublicTextSchema,
	type: MemoryNoteTypeViewSchema,
	aliases: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 32 })),
	created: Type.String({ minLength: 1, maxLength: 40 }),
	updated: Type.String({ minLength: 1, maxLength: 40 }),
	sources: Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 64 }),
	confidence: MemoryConfidenceViewSchema,
	applies_to: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 32 })),
	// The vault reads notes up to 1 MiB; keep the wire bound at that limit so a
	// hand-edited oversized note reports content instead of failing validation.
	body: Utf8String(1024 * 1024),
	links: Type.Array(MemorySlugSchema, { maxItems: 64 }),
	backlinks: Type.Array(MemorySlugSchema, { maxItems: 64 }),
	malformed: Type.Optional(Type.Boolean()),
});

export const HookEventNameSchema = Type.Union([
	Type.Literal("SessionStart"),
	Type.Literal("UserPromptSubmit"),
	Type.Literal("PreToolUse"),
	Type.Literal("PostToolUse"),
	Type.Literal("PostToolUseFailure"),
	Type.Literal("Stop"),
]);
export const HookRunModeSchema = Type.Union([Type.Literal("process"), Type.Literal("shell")]);
export const HookProtocolSchema = Type.Union([Type.Literal("legacy"), Type.Literal("command-v1")]);
export const DeclarativeHookViewSchema = StrictObject({
	id: Type.String({ minLength: 1, maxLength: 128 }),
	name: Type.String({ minLength: 1, maxLength: 200 }),
	enabled: Type.Boolean(),
	event: HookEventNameSchema,
	matcher: Type.Optional(Type.String({ minLength: 0, maxLength: 200 })),
	runMode: HookRunModeSchema,
	protocol: Type.Optional(HookProtocolSchema),
	command: Type.String({ minLength: 1, maxLength: 4096 }),
	args: Type.Optional(Type.Array(Type.String({ maxLength: 2000 }), { maxItems: 64 })),
	timeoutSeconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })),
	statusMessage: Type.Optional(Type.String({ maxLength: 500 })),
	metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
	pluginOwner: Type.Optional(PluginOwnerSchema),
});
export const HooksListViewSchema = StrictObject({
	hooks: Type.Array(DeclarativeHookViewSchema, { maxItems: 100 }),
	loadErrors: Type.Array(PublicTextSchema, { maxItems: 100 }),
});

export const UsageRangeDaysSchema = Type.Union([Type.Literal(7), Type.Literal(30), Type.Literal(90)]);
export const UsageDailyViewSchema = StrictObject({
	date: Type.Refine(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }), isCalendarDate, "invalid calendar date"),
	totalTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	inputTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	outputTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	cacheReadTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	cacheWriteTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
});
export const UsageModelViewSchema = StrictObject({
	provider: NameSchema,
	modelId: NameSchema,
	totalTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
});
export const UsageSummaryViewSchema = Type.Refine(
	StrictObject({
		generatedAt: TimestampSchema,
		rangeDays: UsageRangeDaysSchema,
		totalTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		inputTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		outputTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		cacheReadTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		cacheWriteTokens: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		sessionCount: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
		daily: Type.Array(UsageDailyViewSchema, { minItems: 7, maxItems: 90 }),
		topModels: Type.Array(UsageModelViewSchema, { maxItems: 8 }),
	}),
	(value) => value.daily.length === value.rangeDays,
	"usage summary fields are inconsistent",
);
export const AgentTypeIdSchema = Type.String({
	minLength: 1,
	maxLength: 64,
	pattern: "^[a-z][a-z0-9-]{0,63}$",
});
export const AgentTypeViewSchema = AgentTypeIdSchema;
export const CustomAgentTypeViewSchema = StrictObject({
	id: AgentTypeIdSchema,
	displayName: NameSchema,
	description: Type.String({ maxLength: 512 }),
	allowedTools: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: 32 }),
	systemPrompt: Type.String({ maxLength: 8192 }),
	writePolicy: Type.Union([Type.Literal("inherit"), Type.Literal("deny")]),
	mayDelegate: Type.Boolean(),
	builtIn: Type.Boolean(),
});
export const AgentStatusViewSchema = Type.Union([
	Type.Literal("queued"),
	Type.Literal("running"),
	Type.Literal("done"),
	Type.Literal("failed"),
	Type.Literal("stopped"),
]);
export const AgentUsageViewSchema = StrictObject({
	model: ModelRefSchema,
	input: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	output: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	cacheRead: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	cacheWrite: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	elapsedMs: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	toolCalls: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	cost: Type.Optional(Type.Number({ minimum: 0 })),
});
export const AgentTaskSummaryViewSchema = StrictObject({
	taskId: SessionIdSchema,
	instructionRevision: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	consumedInstructionRevision: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	status: AgentStatusViewSchema,
	taskSummary: PublicTextSchema,
	finalMessage: Type.Optional(PublicTextSchema),
	error: Type.Optional(PublicTextSchema),
	usage: Type.Optional(AgentUsageViewSchema),
	createdAt: TimestampSchema,
	updatedAt: TimestampSchema,
});
export const RetryStatusViewSchema = Type.Refine(
	StrictObject({
		attempt: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
		maxAttempts: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
		delayMs: Type.Integer({ minimum: 0, maximum: 30_000 }),
	}),
	(value) => value.attempt <= value.maxAttempts,
	"Retry attempt exceeds its budget",
);

export const AgentSummaryViewSchema = StrictObject({
	retry: Type.Optional(RetryStatusViewSchema),
	agentId: SessionIdSchema,
	model: Type.Optional(ModelRefSchema),
	tools: Type.Optional(Type.Array(NameSchema, { maxItems: 256 })),
	writePolicy: Type.Optional(Type.Union([Type.Literal("inherit"), Type.Literal("deny")])),
	mayDelegate: Type.Optional(Type.Boolean()),
	roleRevision: Type.Optional(Type.String({ maxLength: 128 })),
	runControl: Type.Optional(
		Type.Union([Type.Literal("enabled"), Type.Literal("user_paused"), Type.Literal("interrupted")]),
	),
	name: NameSchema,
	agentType: AgentTypeViewSchema,
	depth: Type.Integer({ minimum: 1, maximum: 2 }),
	status: AgentStatusViewSchema,
	archived: Type.Boolean(),
	parentSessionId: SessionIdSchema,
	rootSessionId: SessionIdSchema,
	agentPath: Type.Array(SessionIdSchema, { minItems: 1, maxItems: 2 }),
	tasks: Type.Array(AgentTaskSummaryViewSchema, { maxItems: 256 }),
	currentTask: Type.Optional(AgentTaskSummaryViewSchema),
	latestTask: Type.Optional(AgentTaskSummaryViewSchema),
	createdAt: TimestampSchema,
	updatedAt: TimestampSchema,
});

export const SessionDeliveredFilesSchema = Type.Array(SessionDeliveredFileViewSchema, { maxItems: 32 });

export const SessionGoalStatusSchema = Type.Union([
	Type.Literal("active"),
	Type.Literal("paused"),
	Type.Literal("blocked"),
	Type.Literal("usage_limited"),
	Type.Literal("complete"),
]);

export const SessionGoalViewSchema = StrictObject({
	goalId: UuidSchema,
	objective: Utf8String(4000, { minLength: 1, maxLength: 4000 }),
	status: SessionGoalStatusSchema,
	timeUsedSeconds: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	activeStartedAt: Type.Union([TimestampSchema, Type.Null()]),
});

export const QueuedTurnAttachmentViewSchema = StrictObject({
	name: Type.String({ minLength: 1, maxLength: 255 }),
	byteLength: Type.Integer({ minimum: 1, maximum: 128 * 1024 * 1024 }),
});

export const QueuedTurnViewSchema = StrictObject({
	queueItemId: OpaqueIdSchema,
	revision: OpaqueIdSchema,
	state: Type.Union([Type.Literal("queued"), Type.Literal("paused"), Type.Literal("sending")]),
	text: PromptTextSchema,
	attachments: Type.Array(QueuedTurnAttachmentViewSchema, { maxItems: 16 }),
});

export const QueuedTurnsSchema = Type.Array(QueuedTurnViewSchema, { maxItems: 32 });

export const ContextUsageBasisViewSchema = Type.Union([
	Type.Literal("reported_total"),
	Type.Literal("estimated_total"),
	Type.Literal("unavailable"),
]);

export const ContextUsageCategoryViewSchema = Type.Union([
	Type.Literal("system_prompt"),
	Type.Literal("tool_definitions"),
	Type.Literal("rules"),
	Type.Literal("skills"),
	Type.Literal("mcp_dynamic_tools"),
	Type.Literal("agent_definitions"),
	Type.Literal("summarized_conversation"),
	Type.Literal("conversation"),
]);

export const ContextUsageBreakdownItemViewSchema = StrictObject({
	category: ContextUsageCategoryViewSchema,
	tokens: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
});

export const SessionStatusViewSchema = Type.Refine(
	StrictObject({
		sessionId: SessionIdSchema,
		contextTokens: Type.Union([Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }), Type.Null()]),
		contextWindow: Type.Union([Type.Integer({ minimum: 1, maximum: 10_000_000 }), Type.Null()]),
		contextBasis: ContextUsageBasisViewSchema,
		contextBreakdown: Type.Union([Type.Array(ContextUsageBreakdownItemViewSchema, { maxItems: 9 }), Type.Null()]),
		remainingPercent: Type.Union([Type.Number({ minimum: 0, maximum: 100 }), Type.Null()]),
		cacheHitPercent: Type.Union([Type.Number({ minimum: 0, maximum: 100 }), Type.Null()]),
	}),
	(value) => {
		if (value.contextBasis === "unavailable") {
			return value.contextTokens === null && value.contextBreakdown === null;
		}
		if (value.contextTokens === null || value.contextWindow === null) return false;
		if (value.contextBreakdown === null) return true;
		const categories = value.contextBreakdown.map((item) => item.category);
		return (
			new Set(categories).size === categories.length &&
			value.contextBreakdown.reduce((sum, item) => sum + item.tokens, 0) === value.contextTokens
		);
	},
	"Context usage status is inconsistent",
);

export const SessionProcessViewSchema = StrictObject({
	processId: OpaqueIdSchema,
	startedAt: Type.Optional(TimestampSchema),
	turnId: Type.Optional(OpaqueIdSchema),
	revision: Type.Optional(Type.Integer({ minimum: 0 })),
	command: PublicTextSchema,
	state: Type.Union([
		Type.Literal("awaiting_approval"),
		Type.Literal("running"),
		Type.Literal("completed"),
		Type.Literal("failed"),
		Type.Literal("interrupted"),
		Type.Literal("unavailable"),
	]),
	output: PublicTextSchema,
	truncated: Type.Boolean(),
});

export const ProcessChangedEventSchema = StrictObject({
	type: Type.Literal("session/processChanged"),
	sessionId: SessionIdSchema,
	process: SessionProcessViewSchema,
});

export const RetryChangedEventSchema = StrictObject({
	type: Type.Literal("session/retryChanged"),
	sessionId: SessionIdSchema,
	retry: Type.Union([RetryStatusViewSchema, Type.Null()]),
});

export const SessionSnapshotSchema = StrictObject({
	retry: Type.Optional(RetryStatusViewSchema),
	process: Type.Optional(SessionProcessViewSchema),
	session: SessionSummarySchema,
	collaborationMode: CollaborationModeSchema,
	permissionPreset: PermissionPresetSchema,
	effectiveSettings: PermissionSettingsViewSchema,
	constrainedByParent: Type.Boolean(),
	sandboxHealth: SandboxHealthSchema,
	activeReview: Type.Optional(PermissionActiveReviewViewSchema),
	model: Type.Optional(ModelRefSchema),
	availableModels: Type.Optional(Type.Array(ModelOptionViewSchema, { maxItems: 512 })),
	turns: Type.Array(TurnViewSchema, { maxItems: MAX_HISTORY_ITEMS }),
	recentItems: Type.Array(ItemViewSchema, { maxItems: MAX_HISTORY_ITEMS }),
	nextBeforeItemId: Type.Union([OpaqueIdSchema, Type.Null()]),
	activeTurnId: Type.Union([OpaqueIdSchema, Type.Null()]),
	pendingInteractions: Type.Array(InteractionViewSchema, { maxItems: MAX_INTERACTION_CHOICES }),
	queuedTurns: QueuedTurnsSchema,
	tasks: SessionTasksSchema,
	deliveredFiles: SessionDeliveredFilesSchema,
	goal: Type.Union([SessionGoalViewSchema, Type.Null()]),
	thinkingSelection: ThinkingSelectionSchema,
	actualThinkingLevel: ActualThinkingLevelSchema,
	availableThinkingSelections: Type.Array(ThinkingSelectionSchema, { minItems: 1, maxItems: 7, uniqueItems: true }),
	agents: Type.Array(AgentSummaryViewSchema, { maxItems: 100 }),
	nextAgentAfterId: Type.Optional(Type.Union([SessionIdSchema, Type.Null()])),
	serverEpoch: UuidSchema,
	cursor: CursorSchema,
});

export const ThinkingSelectionChangedEventSchema = StrictObject({
	type: Type.Literal("session/thinkingSelectionChanged"),
	sessionId: SessionIdSchema,
	thinkingSelection: ThinkingSelectionSchema,
	actualThinkingLevel: ActualThinkingLevelSchema,
	availableThinkingSelections: Type.Array(ThinkingSelectionSchema, { minItems: 1, maxItems: 7, uniqueItems: true }),
});

export const PermissionPresetChangedEventSchema = StrictObject({
	type: Type.Literal("session/permissionPresetChanged"),
	sessionId: SessionIdSchema,
	permissionPreset: PermissionPresetSchema,
	effectiveSettings: PermissionSettingsViewSchema,
	constrainedByParent: Type.Boolean(),
	sandboxHealth: SandboxHealthSchema,
});

export const PermissionReviewStartedEventSchema = StrictObject({
	type: Type.Literal("session/permissionReviewStarted"),
	sessionId: SessionIdSchema,
	actionId: OpaqueIdSchema,
	reviewer: PermissionReviewerSchema,
	riskLevel: PermissionRiskLevelSchema,
});

export const PermissionReviewCompletedEventSchema = StrictObject({
	type: Type.Literal("session/permissionReviewCompleted"),
	sessionId: SessionIdSchema,
	actionId: OpaqueIdSchema,
	reviewer: PermissionReviewerSchema,
	outcome: Type.Union([Type.Literal("allow"), Type.Literal("deny"), Type.Literal("unavailable")]),
	riskLevel: PermissionRiskLevelSchema,
});

export const CollaborationModeChangedEventSchema = StrictObject({
	type: Type.Literal("session/collaborationModeChanged"),
	sessionId: SessionIdSchema,
	collaborationMode: CollaborationModeSchema,
});

export const ModelChangedEventSchema = StrictObject({
	type: Type.Literal("session/modelChanged"),
	sessionId: SessionIdSchema,
	model: ModelRefSchema,
	thinkingSelection: ThinkingSelectionSchema,
	actualThinkingLevel: ActualThinkingLevelSchema,
	availableThinkingSelections: Type.Array(ThinkingSelectionSchema, { minItems: 1, maxItems: 7, uniqueItems: true }),
});

export const TasksChangedEventSchema = StrictObject({
	type: Type.Literal("session/tasksChanged"),
	sessionId: SessionIdSchema,
	tasks: SessionTasksSchema,
});

export const DeliveredFilesChangedEventSchema = StrictObject({
	type: Type.Literal("session/deliveredFilesChanged"),
	sessionId: SessionIdSchema,
	deliveredFiles: SessionDeliveredFilesSchema,
});

export const GoalChangedEventSchema = StrictObject({
	type: Type.Literal("session/goalChanged"),
	sessionId: SessionIdSchema,
	goal: Type.Union([SessionGoalViewSchema, Type.Null()]),
});

export const TurnQueueChangedEventSchema = StrictObject({
	type: Type.Literal("turn/queueChanged"),
	sessionId: SessionIdSchema,
	queuedTurns: QueuedTurnsSchema,
});

export const AgentUpdatedEventSchema = StrictObject({
	type: Type.Literal("agent/updated"),
	sessionId: SessionIdSchema,
	agent: AgentSummaryViewSchema,
});
export const AgentDeletedEventSchema = StrictObject({
	type: Type.Literal("agent/deleted"),
	sessionId: SessionIdSchema,
	agentId: SessionIdSchema,
	deletedAgentIds: Type.Array(SessionIdSchema, { minItems: 1, maxItems: 256, uniqueItems: true }),
});

const AgentItemStartedEventObjectSchema = StrictObject({
	type: Type.Literal("agent/item/started"),
	sessionId: SessionIdSchema,
	agentId: SessionIdSchema,
	item: ItemViewSchema,
});
export const AgentItemStartedEventSchema = Type.Refine(
	AgentItemStartedEventObjectSchema,
	(value) => value.item.sessionId === value.agentId,
	"child item sessionId must equal agentId",
);

export const AgentItemDeltaEventSchema = StrictObject({
	type: Type.Literal("agent/item/delta"),
	sessionId: SessionIdSchema,
	agentId: SessionIdSchema,
	itemId: OpaqueIdSchema,
	delta: Type.Union([
		StrictObject({ type: Type.Literal("text"), text: DeltaTextSchema }),
		StrictObject({ type: Type.Literal("thinking"), text: DeltaTextSchema }),
	]),
});

const AgentItemCompletedEventObjectSchema = StrictObject({
	type: Type.Literal("agent/item/completed"),
	sessionId: SessionIdSchema,
	agentId: SessionIdSchema,
	item: ItemViewSchema,
});
export const AgentItemCompletedEventSchema = Type.Refine(
	AgentItemCompletedEventObjectSchema,
	(value) => value.item.sessionId === value.agentId,
	"child item sessionId must equal agentId",
);

export const AgentItemsChangedEventSchema = StrictObject({
	type: Type.Literal("agent/itemsChanged"),
	sessionId: SessionIdSchema,
	agentId: SessionIdSchema,
	taskId: SessionIdSchema,
});

export const SessionUpdatedEventSchema = StrictObject({
	type: Type.Literal("session/updated"),
	session: SessionSummarySchema,
});

export const SessionInvalidatedEventSchema = StrictObject({
	type: Type.Literal("session/invalidated"),
	sessionId: SessionIdSchema,
	reason: Type.Union([Type.Literal("deleted"), Type.Literal("reload_required")]),
});

export const ProjectInvalidatedEventSchema = StrictObject({
	type: Type.Literal("project/invalidated"),
	cwd: PathSchema,
	reason: Type.Union([Type.Literal("deleted"), Type.Literal("reload_required")]),
});

export const TurnStartedEventSchema = StrictObject({
	type: Type.Literal("turn/started"),
	turn: TurnViewSchema,
});

export const TurnCompletedEventSchema = StrictObject({
	type: Type.Literal("turn/completed"),
	turn: TurnViewSchema,
});

export const TurnInterruptedEventSchema = StrictObject({
	type: Type.Literal("turn/interrupted"),
	turn: TurnViewSchema,
});

export const ItemStartedEventSchema = StrictObject({
	type: Type.Literal("item/started"),
	item: ItemViewSchema,
});

export const ItemDeltaEventSchema = StrictObject({
	type: Type.Literal("item/delta"),
	sessionId: SessionIdSchema,
	itemId: OpaqueIdSchema,
	delta: Type.Union([
		StrictObject({
			type: Type.Literal("text"),
			text: DeltaTextSchema,
			outputTokens: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
		}),
		StrictObject({
			type: Type.Literal("thinking"),
			text: DeltaTextSchema,
			outputTokens: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
		}),
	]),
});

export const ItemCompletedEventSchema = StrictObject({
	type: Type.Literal("item/completed"),
	item: ItemViewSchema,
});

export const InteractionNotifyEventSchema = StrictObject({
	type: Type.Literal("interaction/notify"),
	notificationId: UuidSchema,
	sessionId: Type.Optional(SessionIdSchema),
	level: Type.Union([Type.Literal("info"), Type.Literal("warning"), Type.Literal("error")]),
	title: Type.Optional(NameSchema),
	message: PublicTextSchema,
	createdAt: TimestampSchema,
});

export const ServerStateEventSchema = StrictObject({
	type: Type.Literal("server/state"),
	state: Type.Union([
		Type.Literal("starting"),
		Type.Literal("ready"),
		Type.Literal("restarting"),
		Type.Literal("failed"),
		Type.Literal("shutting_down"),
	]),
	attempt: Type.Optional(Type.Integer({ minimum: 0, maximum: 3 })),
	message: Type.Optional(PublicTextSchema),
});

const ScheduleTimeSchema = Type.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" });
const ScheduleDateSchema = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
export const ScheduleNameSchema = Type.String({ minLength: 1, maxLength: 120 });
export const ScheduleDescriptionInputSchema = Type.String({ maxLength: 512 });

export const ScheduleInputSpecSchema = Type.Union([
	StrictObject({ kind: Type.Literal("once"), date: ScheduleDateSchema, time: ScheduleTimeSchema }),
	StrictObject({ kind: Type.Literal("daily"), time: ScheduleTimeSchema }),
	StrictObject({
		kind: Type.Literal("weekly"),
		weekdays: Type.Array(Type.Integer({ minimum: 1, maximum: 7 }), { minItems: 1, maxItems: 7, uniqueItems: true }),
		time: ScheduleTimeSchema,
	}),
	StrictObject({
		kind: Type.Literal("monthly"),
		day: Type.Integer({ minimum: 1, maximum: 31 }),
		time: ScheduleTimeSchema,
	}),
	StrictObject({
		kind: Type.Literal("interval"),
		every: Type.Integer({ minimum: 1, maximum: 10_000 }),
		unit: Type.Union([Type.Literal("minute"), Type.Literal("hour")]),
		startDate: ScheduleDateSchema,
		startTime: ScheduleTimeSchema,
	}),
]);

export const ScheduleSpecSchema = Type.Union([
	ScheduleInputSpecSchema.anyOf[0],
	ScheduleInputSpecSchema.anyOf[1],
	ScheduleInputSpecSchema.anyOf[2],
	ScheduleInputSpecSchema.anyOf[3],
	StrictObject({
		kind: Type.Literal("interval"),
		every: Type.Integer({ minimum: 1, maximum: 10_000 }),
		unit: Type.Union([Type.Literal("minute"), Type.Literal("hour")]),
		startAt: TimestampSchema,
	}),
]);

export const ScheduleTargetViewSchema = Type.Union([
	StrictObject({ kind: Type.Literal("general"), workspace: Type.Literal("fixed"), cwd: PathSchema }),
	StrictObject({
		kind: Type.Literal("general"),
		workspace: Type.Literal("task"),
		additionalWorkspaceCwd: Type.Optional(PathSchema),
	}),
]);

export const ScheduleErrorViewSchema = StrictObject({
	code: Type.String({ minLength: 1, maxLength: 64, pattern: "^[A-Z][A-Z0-9_]*$" }),
	message: PublicTextSchema,
});

const ScheduleRunStatusSchema = Type.Union([
	Type.Literal("queued"),
	Type.Literal("running"),
	Type.Literal("succeeded"),
	Type.Literal("failed"),
	Type.Literal("missed"),
	Type.Literal("skipped"),
	Type.Literal("cancelled"),
]);

const ScheduleRunReasonSchema = Type.Union([
	Type.Literal("overlap"),
	Type.Literal("offline"),
	Type.Literal("interrupted"),
	Type.Literal("deleted"),
]);

export const ScheduleTaskSnapshotViewSchema = StrictObject({
	name: ScheduleNameSchema,
	description: Type.Optional(PublicTextSchema),
	instruction: Utf8String(MAX_SCHEDULE_INSTRUCTION_UTF8_BYTES, { minLength: 1 }),
	model: ModelRefSchema,
	schedule: ScheduleSpecSchema,
	timezone: Type.String({ minLength: 1, maxLength: 255 }),
	target: ScheduleTargetViewSchema,
});

const ScheduleRunSummaryFields = {
	id: SessionIdSchema,
	taskId: SessionIdSchema,
	status: ScheduleRunStatusSchema,
	scheduledFor: TimestampSchema,
	createdAt: TimestampSchema,
	startedAt: Type.Optional(TimestampSchema),
	completedAt: Type.Optional(TimestampSchema),
	sessionId: Type.Optional(SessionIdSchema),
	resultPreview: Type.Optional(PublicTextSchema),
	error: Type.Optional(ScheduleErrorViewSchema),
	reason: Type.Optional(ScheduleRunReasonSchema),
	skippedCount: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
	unread: Type.Boolean(),
} as const;

export const ScheduleRunViewSchema = StrictObject({
	...ScheduleRunSummaryFields,
	trigger: Type.Union([Type.Literal("scheduled"), Type.Literal("manual")]),
	snapshot: ScheduleTaskSnapshotViewSchema,
});

export const ScheduleRunSummaryViewSchema = StrictObject(ScheduleRunSummaryFields);

export const ScheduleTaskViewSchema = StrictObject({
	id: SessionIdSchema,
	name: ScheduleNameSchema,
	description: Type.Optional(PublicTextSchema),
	instruction: Utf8String(MAX_SCHEDULE_INSTRUCTION_UTF8_BYTES, { minLength: 1 }),
	model: ModelRefSchema,
	schedule: ScheduleSpecSchema,
	timezone: Type.String({ minLength: 1, maxLength: 255 }),
	target: ScheduleTargetViewSchema,
	status: Type.Union([
		Type.Literal("active"),
		Type.Literal("paused"),
		Type.Literal("completed"),
		Type.Literal("deleting"),
	]),
	createdAt: TimestampSchema,
	updatedAt: TimestampSchema,
	nextRunAt: Type.Union([TimestampSchema, Type.Null()]),
	activeRunId: Type.Optional(SessionIdSchema),
	unreadCount: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	lastRun: Type.Optional(ScheduleRunSummaryViewSchema),
	pauseReason: Type.Optional(
		Type.Union([Type.Literal("user"), Type.Literal("workspace_missing"), Type.Literal("model_unavailable")]),
	),
});

export const ScheduleSnapshotViewSchema = StrictObject({
	serverEpoch: UuidSchema,
	tasks: Type.Array(ScheduleTaskViewSchema, { maxItems: MAX_HISTORY_ITEMS }),
	unreadCount: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	cursor: CursorSchema,
});

export const ScheduleUpdatedEventSchema = StrictObject({
	type: Type.Literal("schedule/updated"),
	task: ScheduleTaskViewSchema,
});
export const ScheduleDeletedEventSchema = StrictObject({
	type: Type.Literal("schedule/deleted"),
	taskId: SessionIdSchema,
});

export const ScheduleRunUpdatedEventSchema = StrictObject({
	type: Type.Literal("schedule/runUpdated"),
	task: ScheduleTaskViewSchema,
	run: ScheduleRunSummaryViewSchema,
});
export const ScheduleRefreshedEventSchema = StrictObject({ type: Type.Literal("schedule/refreshed") });

/** Connection-level vault change; `entry` never contains the internal snapshot path. */
export const MemoryChangedEventSchema = StrictObject({
	type: Type.Literal("memory/changed"),
	entry: MemoryChangelogEntryViewSchema,
});
/** Emitted when a dream run finishes consolidating memory. */
export const MemoryDreamCompletedEventSchema = StrictObject({
	type: Type.Literal("memory/dreamCompleted"),
	runId: Type.String({ minLength: 1, maxLength: 64 }),
	added: Type.Integer({ minimum: 0, maximum: 100_000 }),
	updated: Type.Integer({ minimum: 0, maximum: 100_000 }),
	deleted: Type.Integer({ minimum: 0, maximum: 100_000 }),
});

export const DomainEventSchema = Type.Union([
	RetryChangedEventSchema,
	ProcessChangedEventSchema,
	SessionUpdatedEventSchema,
	StrictObject({ type: Type.Literal("bot/updated"), bot: BotViewSchema }),
	StrictObject({
		type: Type.Literal("bot/group/changed"),
		group: BotGroupViewSchema,
		message: Type.Optional(BotGroupMessageViewSchema),
	}),
	SessionInvalidatedEventSchema,
	ProjectInvalidatedEventSchema,
	TurnStartedEventSchema,
	TurnCompletedEventSchema,
	TurnInterruptedEventSchema,
	ItemStartedEventSchema,
	ItemDeltaEventSchema,
	ItemCompletedEventSchema,
	InteractionNotifyEventSchema,
	ServerStateEventSchema,
	PermissionPresetChangedEventSchema,
	PermissionReviewStartedEventSchema,
	PermissionReviewCompletedEventSchema,
	CollaborationModeChangedEventSchema,
	ThinkingSelectionChangedEventSchema,
	ModelChangedEventSchema,
	TasksChangedEventSchema,
	DeliveredFilesChangedEventSchema,
	GoalChangedEventSchema,
	TurnQueueChangedEventSchema,
	AgentUpdatedEventSchema,
	AgentDeletedEventSchema,
	AgentItemStartedEventSchema,
	AgentItemDeltaEventSchema,
	AgentItemCompletedEventSchema,
	AgentItemsChangedEventSchema,
	ScheduleUpdatedEventSchema,
	ScheduleDeletedEventSchema,
	ScheduleRunUpdatedEventSchema,
	ScheduleRefreshedEventSchema,
	MemoryChangedEventSchema,
	MemoryDreamCompletedEventSchema,
]);

export const ConnectionEventsParamsSchema = Type.Refine(
	StrictObject({
		serverEpoch: UuidSchema,
		fromCursor: CursorSchema,
		toCursor: CursorSchema,
		events: Type.Array(DomainEventSchema, { minItems: 1, maxItems: 256 }),
	}),
	(value) => value.fromCursor <= value.toCursor && value.toCursor - value.fromCursor + 1 === value.events.length,
	"cursor range must contain exactly one cursor per event",
);

export type PublicErrorData = Static<typeof PublicErrorDataSchema>;
export type CwdOrigin = Static<typeof CwdOriginSchema>;
export type SessionSummary = Static<typeof SessionSummarySchema>;
export type BotSessionBinding = Static<typeof BotSessionBindingSchema>;
export type BotShape = Static<typeof BotShapeSchema>;
export type BotAppearance = Static<typeof BotAppearanceSchema>;
export type BotGreetingContext = Static<typeof BotGreetingContextSchema>;
export type BotView = Static<typeof BotViewSchema>;
export type ArchivedConversationView = Static<typeof ArchivedConversationViewSchema>;
export type SkillSummaryView = Static<typeof SkillSummaryViewSchema>;
export type SkillSourceView = Static<typeof SkillSourceViewSchema>;
export type WritableSkillSourceView = Static<typeof WritableSkillSourceViewSchema>;
export type PluginOwnerView = Static<typeof PluginOwnerSchema>;
export type SkillDetailView = Static<typeof SkillDetailViewSchema>;
export type SkillImportInputView = Static<typeof SkillImportInputViewSchema>;
export type SkillImportCandidateView = Static<typeof SkillImportCandidateViewSchema>;
export type WritableMcpScopeView = Static<typeof WritableMcpScopeViewSchema>;
export type McpScopeView = Static<typeof McpScopeViewSchema>;
export type McpTransportView = Static<typeof McpTransportViewSchema>;
export type McpStateView = Static<typeof McpStateViewSchema>;
export type McpServerSummaryView = Static<typeof McpServerSummaryViewSchema>;
export type McpServerDetailView = Static<typeof McpServerDetailViewSchema>;
export type McpCatalogEntryView = Static<typeof McpCatalogEntryViewSchema>;
export type McpCatalogItemKindView = Static<typeof McpCatalogItemKindViewSchema>;
export type McpCatalogItemDetailView = Static<typeof McpCatalogItemDetailViewSchema>;
export type McpImportCandidateView = Static<typeof McpImportCandidateViewSchema>;
export type McpImportInspectionView = Static<typeof McpImportInspectionViewSchema>;
export type ProfileActivityDayView = Static<typeof ProfileActivityDayViewSchema>;
export type ProfileSkillUsageView = Static<typeof ProfileSkillUsageViewSchema>;
export type ProfileUsageSummaryView = Static<typeof ProfileUsageSummaryViewSchema>;
export type DurableImageRefView = Static<typeof DurableImageRefViewSchema>;
export type CollaborationModeView = Static<typeof CollaborationModeSchema>;
export type PlanStatusView = Static<typeof PlanStatusSchema>;
export type PlanView = Static<typeof PlanViewSchema>;
export type PlanBlockView = Static<typeof PlanBlockViewSchema>;
export type ItemContentBlockView = Static<typeof ItemContentBlockViewSchema>;
export type CodeChangeCountsView = Static<typeof CodeChangeCountsViewSchema>;
export type CodeFileChangeView = Static<typeof CodeFileChangeViewSchema>;
export type CodeChangesView = Static<typeof CodeChangesViewSchema>;
export type ItemUsageView = Static<typeof ItemUsageViewSchema>;
export type ItemView = Static<typeof ItemViewSchema>;
export type TurnView = Static<typeof TurnViewSchema>;
export type InteractionChoice = Static<typeof InteractionChoiceSchema>;
export type InteractionView = Static<typeof InteractionViewSchema>;
export type SessionTaskView = Static<typeof SessionTaskViewSchema>;
export type SessionDeliveredFileView = Static<typeof SessionDeliveredFileViewSchema>;
export type GeneratedImageView = Static<typeof GeneratedImageViewSchema>;
export type ImageGenerationView = Static<typeof ImageGenerationViewSchema>;
export type SessionGoalStatusView = Static<typeof SessionGoalStatusSchema>;
export type SessionGoalView = Static<typeof SessionGoalViewSchema>;
export type QueuedTurnAttachmentView = Static<typeof QueuedTurnAttachmentViewSchema>;
export type QueuedTurnView = Static<typeof QueuedTurnViewSchema>;
export type ContextUsageBasisView = Static<typeof ContextUsageBasisViewSchema>;
export type ContextUsageCategoryView = Static<typeof ContextUsageCategoryViewSchema>;
export type ContextUsageBreakdownItemView = Static<typeof ContextUsageBreakdownItemViewSchema>;
export type SessionStatusView = Static<typeof SessionStatusViewSchema>;
export type SessionSnapshot = Static<typeof SessionSnapshotSchema>;
export type ThinkingSelectionView = Static<typeof ThinkingSelectionSchema>;
export type PermissionPresetView = Static<typeof PermissionPresetSchema>;
export type PermissionSettingsView = Static<typeof PermissionSettingsViewSchema>;
export type PermissionExecutionTargetView = Static<typeof PermissionExecutionTargetSchema>;
export type ProjectPermissionRuleView = Static<typeof ProjectPermissionRuleViewSchema>;
export type ModelOptionView = Static<typeof ModelOptionViewSchema>;
export type CustomModelThinkingLevelMap = Static<typeof CustomModelThinkingLevelMapSchema>;
export type ModelSettingsModelView = Static<typeof ModelSettingsModelViewSchema>;
export type ModelSettingsProviderView = Static<typeof ModelSettingsProviderViewSchema>;
export type ModelSettingsView = Static<typeof ModelSettingsViewSchema>;
export type ImageGenerationConfigView = Static<typeof ImageGenerationConfigSchema>;
export type ImageGenerationSettingsView = Static<typeof ImageGenerationSettingsViewSchema>;
export type PermissionReviewerProviderConfigView = Static<typeof PermissionReviewerProviderConfigSchema>;
export type PermissionReviewerDedicatedConfigView = Static<typeof PermissionReviewerDedicatedConfigSchema>;
export type PermissionReviewerConfigView = Static<typeof PermissionReviewerConfigSchema>;
export type PermissionReviewerStatusView = Static<typeof PermissionReviewerStatusSchema>;
export type PermissionReviewerView = Static<typeof PermissionReviewerViewSchema>;
export type WebSearchProvider = Static<typeof WebSearchProviderSchema>;
export type WebSearchSettingsView = Static<typeof WebSearchSettingsViewSchema>;
export type MemoryScopeView = Static<typeof MemoryScopeViewSchema>;
export type MemoryNoteTypeView = Static<typeof MemoryNoteTypeViewSchema>;
export type MemoryPinnedBlockView = Static<typeof MemoryPinnedBlockViewSchema>;
export type MemoryConfidenceView = Static<typeof MemoryConfidenceViewSchema>;
export type MemoryTargetView = Static<typeof MemoryTargetViewSchema>;
export type MemoryActorView = Static<typeof MemoryActorViewSchema>;
export type MemoryChangelogOpView = Static<typeof MemoryChangelogOpViewSchema>;
export type MemoryChangelogEntryView = Static<typeof MemoryChangelogEntryViewSchema>;
export type MemoryModelRefView = Static<typeof MemoryModelRefViewSchema>;
export type MemoryDreamLastRunView = Static<typeof MemoryDreamLastRunViewSchema>;
export type MemoryDreamView = Static<typeof MemoryDreamViewSchema>;
export type MemoryVaultView = Static<typeof MemoryVaultViewSchema>;
export type MemorySessionFlagsView = Static<typeof MemorySessionFlagsViewSchema>;
export type MemorySettingsView = Static<typeof MemorySettingsViewSchema>;
export type MemoryNoteSummaryView = Static<typeof MemoryNoteSummaryViewSchema>;
export type MemoryNoteView = Static<typeof MemoryNoteViewSchema>;
export type HookEventNameView = Static<typeof HookEventNameSchema>;
export type HookRunModeView = Static<typeof HookRunModeSchema>;
export type HookProtocolView = Static<typeof HookProtocolSchema>;
export type DeclarativeHookView = Static<typeof DeclarativeHookViewSchema>;
export type HooksListView = Static<typeof HooksListViewSchema>;
export type UsageRangeDays = Static<typeof UsageRangeDaysSchema>;
export type UsageDailyView = Static<typeof UsageDailyViewSchema>;
export type UsageModelView = Static<typeof UsageModelViewSchema>;
export type UsageSummaryView = Static<typeof UsageSummaryViewSchema>;
export type AgentSummaryView = Static<typeof AgentSummaryViewSchema>;
export type AgentTaskSummaryView = Static<typeof AgentTaskSummaryViewSchema>;
export type ScheduleInputSpecView = Static<typeof ScheduleInputSpecSchema>;
export type ScheduleTaskView = Static<typeof ScheduleTaskViewSchema>;
export type ScheduleRunView = Static<typeof ScheduleRunViewSchema>;
export type ScheduleSnapshotView = Static<typeof ScheduleSnapshotViewSchema>;
export type ScheduleTaskSnapshotView = Static<typeof ScheduleTaskSnapshotViewSchema>;
export type DomainEvent = Static<typeof DomainEventSchema>;
export type RetryStatusView = Static<typeof RetryStatusViewSchema>;
export type ConnectionEventsParams = Static<typeof ConnectionEventsParamsSchema>;
export type CustomAgentTypeView = Static<typeof CustomAgentTypeViewSchema>;

// =========================================================================
// Plugins
// =========================================================================

export const PluginFormatSchema = Type.Union([
	Type.Literal("claude"),
	Type.Literal("codex"),
	Type.Literal("agent-skills"),
]);

export const PluginCapabilityKindSchema = Type.Union([
	Type.Literal("skill"),
	Type.Literal("mcp"),
	Type.Literal("hook"),
	Type.Literal("unsupported"),
]);

export const PluginComponentStatusSchema = Type.Union([
	Type.Literal("ready"),
	Type.Literal("needs-configuration"),
	Type.Literal("unsupported"),
	Type.Literal("failed"),
]);

export const PluginActivationStatusSchema = Type.Union([
	Type.Literal("applied"),
	Type.Literal("next-turn"),
	Type.Literal("failed"),
	Type.Literal("not-running"),
]);

export const PluginComponentPublicViewSchema = StrictObject({
	componentId: NameSchema,
	kind: PluginCapabilityKindSchema,
	displayName: PublicTextSchema,
	originalName: PublicTextSchema,
	status: PluginComponentStatusSchema,
	reason: Type.Optional(PublicTextSchema),
});

export const PluginIssueSchema = StrictObject({
	code: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
	componentId: NameSchema,
	status: Type.Union([Type.Literal("needs-configuration"), Type.Literal("unsupported"), Type.Literal("warning")]),
	message: PublicTextSchema,
});

export const PluginManifestHintsSchema = StrictObject({
	name: Type.Optional(NameSchema),
	description: Type.Optional(PublicTextSchema),
	strict: Type.Optional(Type.Boolean()),
	skills: Type.Optional(Type.Array(SkillNameSchema, { maxItems: 128 })),
});

export const PluginRecordSchema = StrictObject({
	id: Sha256Schema,
	name: NameSchema,
	displayName: PublicTextSchema,
	format: PluginFormatSchema,
	repository: Utf8String(2048, { minLength: 1 }),
	subdir: Utf8String(1024),
	commit: Type.String({ minLength: 1, maxLength: 128 }),
	version: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
	trackingRef: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	pinnedCommit: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	manifestHints: Type.Optional(PluginManifestHintsSchema),
	sourceId: NameSchema,
	enabled: Type.Boolean(),
	installedAt: TimestampSchema,
	issues: Type.Array(PluginIssueSchema),
});

export const PluginRuntimeErrorViewSchema = StrictObject({
	componentId: NameSchema,
	message: PublicTextSchema,
});

export const PluginInstalledViewSchema = StrictObject({
	plugin: PluginRecordSchema,
	components: Type.Array(PluginComponentPublicViewSchema),
	activation: PluginActivationStatusSchema,
	runtimeErrors: Type.Array(PluginRuntimeErrorViewSchema),
});

export const PluginMarketViewSchema = StrictObject({
	id: NameSchema,
	url: Utf8String(2048, { minLength: 1 }),
	displayName: PublicTextSchema,
	selected: Type.Boolean(),
	fetchedAt: Type.Optional(TimestampSchema),
	commit: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	root: Type.Optional(Utf8String(1024)),
	trackingRef: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	pinnedCommit: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
});

export const PluginCatalogEntryViewSchema = StrictObject({
	installedPluginId: Type.Optional(Sha256Schema),
	id: NameSchema,
	name: NameSchema,
	description: PublicTextSchema,
	formatHint: PluginFormatSchema,
	sourceSupported: Type.Boolean(),
	installState: Type.Union([
		Type.Literal("installed"),
		Type.Literal("not-installed"),
		Type.Literal("update-available"),
	]),
});

export const PluginInspectionInfoSchema = StrictObject({
	id: Sha256Schema,
	name: NameSchema,
	displayName: PublicTextSchema,
	format: PluginFormatSchema,
	version: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
	description: PublicTextSchema,
	repository: Utf8String(2048, { minLength: 1 }),
	subdir: Utf8String(1024),
	commit: Type.String({ minLength: 1, maxLength: 128 }),
	trackingRef: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	sourceId: NameSchema,
});

export const PluginInspectionViewSchema = StrictObject({
	inspectionId: UuidSchema,
	plugin: PluginInspectionInfoSchema,
	components: Type.Array(PluginComponentPublicViewSchema),
	issues: Type.Array(PluginIssueSchema),
	sourceCommit: Type.String({ minLength: 1, maxLength: 128 }),
	registryRevision: Type.Integer({ minimum: 0 }),
});

export const PluginUpdateInspectionViewSchema = StrictObject({
	pluginId: Sha256Schema,
	currentCommit: Type.String({ minLength: 1, maxLength: 128 }),
	upToDate: Type.Boolean(),
	newCommit: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	inspectionId: Type.Optional(UuidSchema),
	inspection: Type.Optional(PluginInspectionViewSchema),
});

export type PluginFormat = Static<typeof PluginFormatSchema>;
export type PluginCapabilityKind = Static<typeof PluginCapabilityKindSchema>;
export type PluginComponentStatus = Static<typeof PluginComponentStatusSchema>;
export type PluginActivationStatus = Static<typeof PluginActivationStatusSchema>;
export type PluginComponentPublicView = Static<typeof PluginComponentPublicViewSchema>;
export type PluginIssue = Static<typeof PluginIssueSchema>;
export type PluginManifestHints = Static<typeof PluginManifestHintsSchema>;
export type PluginRecord = Static<typeof PluginRecordSchema>;
export type PluginInstalledView = Static<typeof PluginInstalledViewSchema>;
export type PluginMarketView = Static<typeof PluginMarketViewSchema>;
export type PluginCatalogEntryView = Static<typeof PluginCatalogEntryViewSchema>;
export type PluginInspectionView = Static<typeof PluginInspectionViewSchema>;
export type PluginUpdateInspectionView = Static<typeof PluginUpdateInspectionViewSchema>;

export type SessionProcessView = Static<typeof SessionProcessViewSchema>;
