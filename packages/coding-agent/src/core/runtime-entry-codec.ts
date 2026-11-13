import { dataFields } from "./data-fields.ts";
import type {
	DurablePromptInput,
	RuntimeControlEntry,
	RuntimeEntryBase,
	RuntimeOperationEntry,
	RuntimeOperationKind,
	RuntimeOperationState,
	RuntimeQueueEntry,
	RuntimeQueueKind,
	RuntimeQueueState,
	RuntimeToolEntry,
	RuntimeToolState,
	RuntimeTurnEntry,
	RuntimeTurnState,
} from "./runtime-recovery-types.ts";
import {
	deriveId,
	hashRuntimeRequest,
	identifyRuntimeRequest,
	MAX_REQUEST_ID_CODE_UNITS,
	parseDurablePromptInput,
	SUBMIT_PROMPT_METHOD,
} from "./runtime-request-identity.ts";
import {
	assertOnlyFields,
	boundedCodeUnits,
	dataArray,
	invalid,
	optionalString,
	requiredString,
} from "./runtime-value-validation.ts";

const operationKinds = new Set<RuntimeOperationKind>([
	"turn",
	"steer",
	"next_turn",
	"interrupt",
	"compact",
	"navigate",
	"session_create",
	"session_close",
	"session_archive",
	"session_unarchive",
]);

export const appServerOperationKinds = new Set<RuntimeOperationKind>([
	"session_create",
	"session_close",
	"session_archive",
	"session_unarchive",
]);

const operationStates = new Set<RuntimeOperationState>(["accepted", "completed", "interrupted"]);

const queueKinds = new Set<RuntimeQueueKind>(["steer", "follow_up", "next_turn"]);

const queueStates = new Set<RuntimeQueueState>(["enqueued", "paused", "dispatching", "consumed", "cancelled"]);

const turnStates = new Set<RuntimeTurnState>(["started", "completed", "interrupted"]);

const toolStates = new Set<RuntimeToolState>(["started", "completed", "interrupted"]);

const runtimeControlEntryTypes = new Set<RuntimeControlEntry["type"]>([
	"runtime_operation",
	"runtime_queue",
	"runtime_turn",
	"runtime_tool",
]);

export function isRuntimeControlEntryType(type: unknown): type is RuntimeControlEntry["type"] {
	return typeof type === "string" && runtimeControlEntryTypes.has(type as RuntimeControlEntry["type"]);
}

function enumValue<T extends string>(
	fields: ReadonlyMap<string, unknown>,
	key: string,
	values: ReadonlySet<T>,
	label: string,
): T {
	const value = fields.get(key);
	if (typeof value !== "string" || !values.has(value as T)) invalid(`${label}.${key} is invalid`);
	return value as T;
}

function parseEntryBase(fields: ReadonlyMap<string, unknown>, label: string): RuntimeEntryBase {
	const parentId = fields.get("parentId");
	if (parentId !== null && (typeof parentId !== "string" || parentId.length === 0)) {
		invalid(`${label}.parentId must be null or a non-empty string`);
	}
	return {
		id: requiredString(fields, "id", label),
		parentId,
		timestamp: requiredString(fields, "timestamp", label),
	};
}

function optionalInput(fields: ReadonlyMap<string, unknown>, label: string): DurablePromptInput | undefined {
	return fields.has("input") ? parseDurablePromptInput(fields.get("input"), `${label}.input`) : undefined;
}

function optionalStringArray(fields: ReadonlyMap<string, unknown>, key: string, label: string): string[] | undefined {
	if (!fields.has(key)) return undefined;
	const values = dataArray(fields.get(key), `${label}.${key}`).map((value, index) => {
		if (typeof value !== "string" || value.length === 0) invalid(`${label}.${key}[${index}] must be a string`);
		return value;
	});
	if (new Set(values).size !== values.length) invalid(`${label}.${key} must not contain duplicates`);
	return values;
}

export function parseOperation(value: unknown): RuntimeOperationEntry {
	const label = "runtime operation";
	const fields = dataFields(value, label);
	assertOnlyFields(
		fields,
		[
			"type",
			"id",
			"parentId",
			"timestamp",
			"operationId",
			"requestId",
			"requestHash",
			"kind",
			"state",
			"turnId",
			"input",
			"error",
		],
		label,
	);
	const requestId = boundedCodeUnits(
		requiredString(fields, "requestId", label),
		MAX_REQUEST_ID_CODE_UNITS,
		`${label}.requestId`,
	);
	const operationId = requiredString(fields, "operationId", label);
	if (operationId !== deriveId("operation", requestId)) invalid(`${label}.operationId is not derived from requestId`);
	const requestHash = requiredString(fields, "requestHash", label);
	if (!/^[a-f0-9]{64}$/.test(requestHash)) invalid(`${label}.requestHash must be a lowercase SHA-256 hash`);
	const kind = enumValue(fields, "kind", operationKinds, label);
	const state = enumValue(fields, "state", operationStates, label);
	const turnId = optionalString(fields, "turnId", label);
	const input = optionalInput(fields, label);
	if (state === "accepted" && (kind === "turn" || kind === "steer" || kind === "next_turn") && input === undefined) {
		invalid(`${label}.input is required when accepting a prompt operation`);
	}
	if (
		state === "accepted" &&
		(kind === "turn" || kind === "steer" || kind === "next_turn") &&
		requestHash !== hashRuntimeRequest(SUBMIT_PROMPT_METHOD, input)
	) {
		invalid(`${label}.requestHash does not match its durable input`);
	}
	if (kind === "turn" && turnId !== undefined && turnId !== deriveId("turn", requestId)) {
		invalid(`${label}.turnId is not derived from requestId`);
	}
	let error: RuntimeOperationEntry["error"];
	if (fields.has("error")) {
		const errorFields = dataFields(fields.get("error"), `${label}.error`);
		assertOnlyFields(errorFields, ["code", "message"], `${label}.error`);
		error = {
			code: requiredString(errorFields, "code", `${label}.error`),
			message: requiredString(errorFields, "message", `${label}.error`),
		};
	}

	return {
		...parseEntryBase(fields, label),
		type: "runtime_operation",
		operationId,
		requestId,
		requestHash,
		kind,
		state,
		...(turnId === undefined ? {} : { turnId }),
		...(input === undefined ? {} : { input }),
		...(error === undefined ? {} : { error }),
	};
}

export function parseQueue(value: unknown): RuntimeQueueEntry {
	const label = "runtime queue entry";
	const fields = dataFields(value, label);
	assertOnlyFields(
		fields,
		[
			"type",
			"id",
			"parentId",
			"timestamp",
			"operationId",
			"queueItemId",
			"queue",
			"state",
			"input",
			"requestId",
			"enqueueHash",
			"deliveryRequestId",
			"turnId",
			"reason",
		],
		label,
	);
	const queue = enumValue(fields, "queue", queueKinds, label);
	const state = enumValue(fields, "state", queueStates, label);
	const input = optionalInput(fields, label);
	if (state === "enqueued" && input === undefined) invalid(`${label}.input is required when enqueued`);
	if (queue !== "next_turn" && (state === "paused" || state === "dispatching")) {
		invalid(`${label}.${state} is only valid for next_turn`);
	}
	const turnId = optionalString(fields, "turnId", label);
	if (state === "consumed" && turnId === undefined) invalid(`${label}.turnId is required when consumed`);
	let requestId: string | undefined;
	let enqueueHash: string | undefined;
	let deliveryRequestId: string | undefined;
	const operationId = requiredString(fields, "operationId", label);
	const queueItemId = requiredString(fields, "queueItemId", label);
	if (queue === "next_turn") {
		requestId = requiredString(fields, "requestId", label);
		if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
			invalid(`${label}.requestId must be a UUID`);
		}
		enqueueHash = requiredString(fields, "enqueueHash", label);
		if (!/^[a-f0-9]{64}$/.test(enqueueHash)) invalid(`${label}.enqueueHash must be a lowercase SHA-256 hash`);
		deliveryRequestId = optionalString(fields, "deliveryRequestId", label);
		if (
			deliveryRequestId !== undefined &&
			!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deliveryRequestId)
		) {
			invalid(`${label}.deliveryRequestId must be a UUID`);
		}
		if (state === "dispatching" && deliveryRequestId === undefined) {
			invalid(`${label}.deliveryRequestId is required when dispatching`);
		}
		const identity = identifyRuntimeRequest("turn/queue", deliveryRequestId ?? requestId, input ?? {});
		if (operationId !== identity.operationId) invalid(`${label}.operationId is not derived from requestId`);
		const queueIdentity = identifyRuntimeRequest("turn/queue", requestId, input ?? {});
		if (queueItemId !== queueIdentity.queueItemId) invalid(`${label}.queueItemId is not derived from requestId`);
	} else if (fields.has("requestId") || fields.has("enqueueHash") || fields.has("deliveryRequestId")) {
		invalid(`${label}.requestId, enqueueHash, and deliveryRequestId are only valid for next_turn`);
	}
	return {
		...parseEntryBase(fields, label),
		type: "runtime_queue",
		operationId,
		queueItemId,
		queue,
		state,
		...(input === undefined ? {} : { input }),
		...(requestId === undefined ? {} : { requestId }),
		...(enqueueHash === undefined ? {} : { enqueueHash }),
		...(deliveryRequestId === undefined ? {} : { deliveryRequestId }),
		...(turnId === undefined ? {} : { turnId }),
		...(fields.has("reason") ? { reason: requiredString(fields, "reason", label) } : {}),
	};
}

export function parseTurn(value: unknown): RuntimeTurnEntry {
	const label = "runtime turn entry";
	const fields = dataFields(value, label);
	assertOnlyFields(
		fields,
		["type", "id", "parentId", "timestamp", "turnId", "operationIds", "state", "consumedQueueItemIds"],
		label,
	);
	const operationIds = optionalStringArray(fields, "operationIds", label);
	if (!operationIds || operationIds.length === 0) invalid(`${label}.operationIds must not be empty`);
	const consumedQueueItemIds = optionalStringArray(fields, "consumedQueueItemIds", label);
	if (!consumedQueueItemIds) invalid(`${label}.consumedQueueItemIds is required`);
	return {
		...parseEntryBase(fields, label),
		type: "runtime_turn",
		turnId: requiredString(fields, "turnId", label),
		operationIds,
		state: enumValue(fields, "state", turnStates, label),
		consumedQueueItemIds,
	};
}

export function parseTool(value: unknown): RuntimeToolEntry {
	const label = "runtime tool entry";
	const fields = dataFields(value, label);
	assertOnlyFields(
		fields,
		["type", "id", "parentId", "timestamp", "turnId", "toolCallId", "toolName", "state"],
		label,
	);
	return {
		...parseEntryBase(fields, label),
		type: "runtime_tool",
		turnId: requiredString(fields, "turnId", label),
		toolCallId: requiredString(fields, "toolCallId", label),
		toolName: requiredString(fields, "toolName", label),
		state: enumValue(fields, "state", toolStates, label),
	};
}

export function parseRuntimeControlEntry(value: unknown): RuntimeControlEntry {
	const type = dataFields(value, "runtime control entry").get("type");
	switch (type) {
		case "runtime_operation":
			return parseOperation(value);
		case "runtime_queue":
			return parseQueue(value);
		case "runtime_turn":
			return parseTurn(value);
		case "runtime_tool":
			return parseTool(value);
		default:
			return invalid(`Unknown runtime control entry type: ${String(type)}`);
	}
}
