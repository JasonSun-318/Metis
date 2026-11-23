import { createHash } from "node:crypto";
import { dataFields } from "./data-fields.ts";
import type {
	DurableImageRef,
	DurablePromptInput,
	DurablePromptSubmission,
	PlanExecutionRef,
	RuntimeRequestIdentity,
} from "./runtime-recovery-types.ts";
import { assertOnlyFields, boundedCodeUnits, dataArray, invalid, requiredString } from "./runtime-value-validation.ts";

export const SUBMIT_PROMPT_METHOD = "session/submitPrompt";

const MAX_PLAN_ID_CODE_UNITS = 128;

const MAX_RUNTIME_METHOD_CODE_UNITS = 256;

export const MAX_REQUEST_ID_CODE_UNITS = 256;

export const MAX_DURABLE_PROMPT_TEXT_BYTES = 2 * 1024 * 1024;

export const MAX_DURABLE_PROMPT_IMAGES = 20;

// 3,538,944 raw bytes encode to exactly 4.5 MiB of base64 provider payload.
export const MAX_DURABLE_IMAGE_BYTES = 3_538_944;

export const MAX_DURABLE_PROMPT_IMAGE_BYTES = 24 * 1024 * 1024;

export const MAX_DURABLE_TURN_RESIDENT_PAYLOAD_BYTES =
	MAX_DURABLE_PROMPT_TEXT_BYTES + 4 * Math.ceil(MAX_DURABLE_PROMPT_IMAGE_BYTES / 3) + 4 * MAX_DURABLE_PROMPT_IMAGES;

const MAX_MIME_TYPE_CODE_UNITS = 256;

export const MAX_CANONICAL_PARAMS_BYTES = 8 * 1024 * 1024;

const MAX_CANONICAL_DEPTH = 100;

const MAX_CANONICAL_NODES = 100_000;

export class RequestIdReusedError extends Error {
	readonly code = "REQUEST_ID_REUSED";
	readonly requestId: string;

	constructor(requestId: string) {
		super(`Request ID was reused with different durable parameters: ${requestId}`);
		this.name = "RequestIdReusedError";
		this.requestId = requestId;
	}
}

interface ParsedImageRef {
	readonly type: "image_ref";
	readonly hash: string;
	readonly mimeType: string;
	readonly size?: number;
}

export function parseImageRef(value: unknown, label: string, requireSize: boolean): ParsedImageRef {
	const fields = dataFields(value, label);
	assertOnlyFields(fields, ["type", "hash", "mimeType", "size"], label);
	if (fields.get("type") !== "image_ref") invalid(`${label}.type must be image_ref`);
	const hash = requiredString(fields, "hash", label);
	if (!/^[a-f0-9]{64}$/.test(hash)) invalid(`${label}.hash must be a lowercase SHA-256 hash`);
	const mimeType = boundedCodeUnits(
		requiredString(fields, "mimeType", label),
		MAX_MIME_TYPE_CODE_UNITS,
		`${label}.mimeType`,
	);
	const size = fields.get("size");
	if (size === undefined) {
		if (requireSize) invalid(`${label}.size is required`);
		return { type: "image_ref", hash, mimeType };
	}
	if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) {
		invalid(`${label}.size must be a positive safe integer`);
	}
	return { type: "image_ref", hash, mimeType, size };
}

function parseDurableImageRef(value: unknown, label: string): DurableImageRef {
	const reference = parseImageRef(value, label, true);
	if (reference.size === undefined) invalid(`${label}.size is required`);
	if (reference.size > MAX_DURABLE_IMAGE_BYTES) {
		invalid(`${label}.size must not exceed ${MAX_DURABLE_IMAGE_BYTES} bytes`);
	}
	return { ...reference, size: reference.size };
}

function parsePlanExecutionRef(value: unknown, label: string): PlanExecutionRef {
	const fields = dataFields(value, label);
	assertOnlyFields(fields, ["planId", "revision"], label);
	const planId = boundedCodeUnits(requiredString(fields, "planId", label), MAX_PLAN_ID_CODE_UNITS, `${label}.planId`);
	if (/[\u0000-\u001f\u007f-\u009f]/u.test(planId)) invalid(`${label}.planId contains control characters`);
	const revision = fields.get("revision");
	if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) {
		invalid(`${label}.revision must be a positive safe integer`);
	}
	return { planId, revision };
}

export function parseDurablePromptInput(value: unknown, label: string): DurablePromptInput {
	const fields = dataFields(value, label);
	assertOnlyFields(fields, ["text", "images", "streamingBehavior", "planExecution", "hostEvent"], label);
	const text = fields.get("text");
	if (typeof text !== "string") invalid(`${label}.text must be a string`);
	if (Buffer.byteLength(text, "utf8") > MAX_DURABLE_PROMPT_TEXT_BYTES) {
		invalid(`${label}.text must not exceed ${MAX_DURABLE_PROMPT_TEXT_BYTES} UTF-8 bytes`);
	}

	let images: readonly DurableImageRef[] | undefined;
	if (fields.has("images")) {
		const imageValues = dataArray(fields.get("images"), `${label}.images`);
		if (imageValues.length > MAX_DURABLE_PROMPT_IMAGES) {
			invalid(`${label}.images must not contain more than ${MAX_DURABLE_PROMPT_IMAGES} image references`);
		}
		images = imageValues.map((image, index) => parseDurableImageRef(image, `${label}.images[${index}]`));
		const totalImageBytes = images.reduce((total, image) => total + image.size, 0);
		if (totalImageBytes > MAX_DURABLE_PROMPT_IMAGE_BYTES) {
			invalid(`${label}.images must not exceed ${MAX_DURABLE_PROMPT_IMAGE_BYTES} total bytes`);
		}
	}

	let streamingBehavior: DurablePromptInput["streamingBehavior"];
	if (fields.has("streamingBehavior")) {
		const value = fields.get("streamingBehavior");
		if (value !== "steer" && value !== "followUp") {
			invalid(`${label}.streamingBehavior must be steer or followUp`);
		}
		streamingBehavior = value;
	}

	let planExecution: PlanExecutionRef | undefined;
	if (fields.has("planExecution")) {
		planExecution = parsePlanExecutionRef(fields.get("planExecution"), `${label}.planExecution`);
	}
	if (planExecution && (images !== undefined || streamingBehavior !== undefined)) {
		invalid(`${label} cannot combine planExecution with images or streamingBehavior`);
	}

	let hostEvent: DurablePromptInput["hostEvent"];
	if (fields.has("hostEvent")) {
		const eventFields = dataFields(fields.get("hostEvent"), `${label}.hostEvent`);
		assertOnlyFields(eventFields, ["customType"], `${label}.hostEvent`);
		const customType = boundedCodeUnits(
			requiredString(eventFields, "customType", `${label}.hostEvent`),
			128,
			`${label}.hostEvent.customType`,
		);
		if (!/^[a-z][a-z0-9._-]*$/u.test(customType)) invalid(`${label}.hostEvent.customType is invalid`);
		if (images !== undefined || streamingBehavior !== undefined || planExecution !== undefined) {
			invalid(`${label} cannot combine hostEvent with images, streamingBehavior, or planExecution`);
		}
		hostEvent = { customType };
	}

	return {
		text,
		...(images === undefined ? {} : { images }),
		...(streamingBehavior === undefined ? {} : { streamingBehavior }),
		...(planExecution === undefined ? {} : { planExecution }),
		...(hostEvent === undefined ? {} : { hostEvent }),
	};
}

export function parseDurablePromptSubmission(value: unknown): DurablePromptSubmission {
	const fields = dataFields(value, "durable prompt submission");
	assertOnlyFields(
		fields,
		["requestId", "text", "images", "streamingBehavior", "planExecution", "hostEvent"],
		"durable prompt submission",
	);
	const inputFields = new Map(fields);
	inputFields.delete("requestId");
	return {
		requestId: boundedCodeUnits(
			requiredString(fields, "requestId", "durable prompt submission"),
			MAX_REQUEST_ID_CODE_UNITS,
			"durable prompt submission.requestId",
		),
		input: parseDurablePromptInput(Object.fromEntries(inputFields), "durable prompt submission"),
	};
}

interface CanonicalJsonState {
	readonly seen: WeakSet<object>;
	nodes: number;
}

export function canonicalJson(
	value: unknown,
	state: CanonicalJsonState = { seen: new WeakSet<object>(), nodes: 0 },
	depth = 0,
): string {
	state.nodes += 1;
	if (state.nodes > MAX_CANONICAL_NODES) invalid("durable request parameters contain too many JSON values");
	if (depth > MAX_CANONICAL_DEPTH) invalid("durable request parameters are nested too deeply");
	if (value === null || typeof value === "boolean") return JSON.stringify(value);
	if (typeof value === "string") {
		if (Buffer.byteLength(value, "utf8") > MAX_CANONICAL_PARAMS_BYTES) {
			invalid(`durable JSON string must not exceed ${MAX_CANONICAL_PARAMS_BYTES} UTF-8 bytes`);
		}
		return JSON.stringify(value);
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value)) invalid("durable JSON numbers must be finite");
		return JSON.stringify(value);
	}
	if (typeof value !== "object") invalid("durable request parameters must contain only JSON values");
	if (state.seen.has(value)) invalid("durable request parameters must not be cyclic");
	state.seen.add(value);
	try {
		if (Array.isArray(value)) {
			return `[${dataArray(value, "durable JSON array")
				.map((item) => canonicalJson(item, state, depth + 1))
				.join(",")}]`;
		}
		const fields = [...dataFields(value, "durable JSON object")].sort(([left], [right]) =>
			left < right ? -1 : left > right ? 1 : 0,
		);
		return `{${fields
			.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item, state, depth + 1)}`)
			.join(",")}}`;
	} finally {
		state.seen.delete(value);
	}
}

export function deriveId(namespace: "operation" | "turn" | "queue", requestId: string): string {
	const digest = createHash("sha256").update(`arcmind.runtime.v1\0${namespace}\0${requestId}`).digest("hex");
	return `${namespace}_${digest}`;
}

export function deriveBatchedTurnId(consumedQueueItemIds: readonly string[]): string {
	const ids = dataArray(consumedQueueItemIds, "consumed queue item IDs").map((value, index) => {
		if (typeof value !== "string" || value.length === 0) {
			invalid(`consumed queue item IDs[${index}] must be a non-empty string`);
		}
		boundedCodeUnits(value, MAX_REQUEST_ID_CODE_UNITS, `consumed queue item IDs[${index}]`);
		return value;
	});
	if (ids.length === 0) invalid("a batched turn must consume at least one queue item");
	if (new Set(ids).size !== ids.length) invalid("consumed queue item IDs must not contain duplicates");
	const digest = createHash("sha256")
		.update(`arcmind.runtime.v1\0batched-turn\0${canonicalJson(ids)}`)
		.digest("hex");
	return `turn_${digest}`;
}

export function hashRuntimeRequest(method: string, params: unknown): string {
	const canonicalParams = canonicalJson(params);
	if (Buffer.byteLength(canonicalParams, "utf8") > MAX_CANONICAL_PARAMS_BYTES) {
		invalid(`canonical runtime request parameters must not exceed ${MAX_CANONICAL_PARAMS_BYTES} UTF-8 bytes`);
	}
	// `method` sorts before `params`, preserving the existing canonical hash format.
	const canonicalRequest = `{"method":${JSON.stringify(method)},"params":${canonicalParams}}`;
	return createHash("sha256").update(canonicalRequest).digest("hex");
}

export function identifyRuntimeRequest(method: string, requestId: string, params: unknown): RuntimeRequestIdentity {
	if (typeof method !== "string" || method.length === 0) invalid("runtime method must be a non-empty string");
	if (typeof requestId !== "string" || requestId.length === 0) invalid("requestId must be a non-empty string");
	boundedCodeUnits(method, MAX_RUNTIME_METHOD_CODE_UNITS, "runtime method");
	boundedCodeUnits(requestId, MAX_REQUEST_ID_CODE_UNITS, "requestId");
	const requestHash = hashRuntimeRequest(method, params);
	return {
		requestId,
		requestHash,
		operationId: deriveId("operation", requestId),
		turnId: deriveId("turn", requestId),
		queueItemId: deriveId("queue", requestId),
	};
}

export function identifySubmitPromptRequest(requestId: string, input: unknown): RuntimeRequestIdentity {
	return identifyRuntimeRequest(
		SUBMIT_PROMPT_METHOD,
		requestId,
		parseDurablePromptInput(input, "durable prompt input"),
	);
}
