import type { PlanRef } from "./plan-state.ts";

export interface DurableImageRef {
	readonly type: "image_ref";
	readonly hash: string;
	readonly mimeType: string;
	readonly size: number;
}

export type PlanExecutionRef = PlanRef;

export interface DurablePromptInput {
	readonly text: string;
	readonly images?: readonly DurableImageRef[];
	readonly streamingBehavior?: "steer" | "followUp";
	readonly planExecution?: PlanExecutionRef;
	readonly hostEvent?: { readonly customType: string };
	readonly hookContext?: string;
	readonly hookEvaluated?: boolean;
}

export interface DurablePromptSubmission {
	readonly requestId: string;
	readonly input: DurablePromptInput;
}

export interface RuntimeRequestIdentity {
	readonly requestId: string;
	readonly requestHash: string;
	readonly operationId: string;
	readonly turnId: string;
	readonly queueItemId: string;
}

export type RuntimeOperationKind =
	| "turn"
	| "steer"
	| "next_turn"
	| "interrupt"
	| "compact"
	| "navigate"
	| "session_create"
	| "session_close"
	| "session_archive"
	| "session_unarchive";

export type RuntimeOperationState = "accepted" | "completed" | "interrupted";

export type RuntimeQueueKind = "steer" | "follow_up" | "next_turn";

export type RuntimeQueueState = "enqueued" | "paused" | "dispatching" | "consumed" | "cancelled";

export type RuntimeTurnState = "started" | "completed" | "interrupted";

export type RuntimeToolState = "started" | "completed" | "interrupted";

export interface RuntimeEntryBase {
	readonly id: string;
	readonly parentId: string | null;
	readonly timestamp: string;
}

export interface RuntimeOperationEntry extends RuntimeEntryBase {
	readonly type: "runtime_operation";
	readonly operationId: string;
	readonly requestId: string;
	readonly requestHash: string;
	readonly kind: RuntimeOperationKind;
	readonly state: RuntimeOperationState;
	readonly turnId?: string;
	readonly input?: DurablePromptInput;
	readonly error?: { readonly code: string; readonly message: string };
}

export interface RuntimeQueueEntry extends RuntimeEntryBase {
	readonly type: "runtime_queue";
	readonly operationId: string;
	readonly queueItemId: string;
	readonly queue: RuntimeQueueKind;
	readonly state: RuntimeQueueState;
	readonly input?: DurablePromptInput;
	readonly requestId?: string;
	readonly enqueueHash?: string;
	readonly deliveryRequestId?: string;
	readonly turnId?: string;
	readonly reason?: string;
}

export interface RuntimeTurnEntry extends RuntimeEntryBase {
	readonly type: "runtime_turn";
	readonly turnId: string;
	readonly operationIds: readonly string[];
	readonly state: RuntimeTurnState;
	readonly consumedQueueItemIds: readonly string[];
}

export interface RuntimeToolEntry extends RuntimeEntryBase {
	readonly type: "runtime_tool";
	readonly turnId: string;
	readonly toolCallId: string;
	readonly toolName: string;
	readonly state: RuntimeToolState;
}

export type RuntimeControlEntry = RuntimeOperationEntry | RuntimeQueueEntry | RuntimeTurnEntry | RuntimeToolEntry;

export interface ReducedRuntimeOperation {
	readonly operationId: string;
	readonly requestId: string;
	readonly requestHash: string;
	readonly kind: RuntimeOperationKind;
	readonly state: "active" | "completed" | "interrupted";
	readonly turnId?: string;
	readonly input?: DurablePromptInput;
	readonly error?: { readonly code: string; readonly message: string };
}

export interface ReducedRuntimeQueueItem {
	readonly operationId: string;
	readonly queueItemId: string;
	readonly queue: RuntimeQueueKind;
	readonly state: RuntimeQueueState;
	readonly input: DurablePromptInput;
	readonly revision: string;
	readonly requestId?: string;
	readonly enqueueHash?: string;
	readonly deliveryRequestId?: string;
	readonly turnId?: string;
	readonly reason?: string;
}

export interface ReducedRuntimeTurn {
	readonly turnId: string;
	readonly operationIds: readonly string[];
	readonly state: "active" | "completed" | "interrupted";
	readonly consumedQueueItemIds: readonly string[];
}

export interface ReducedRuntimeTool {
	readonly turnId: string;
	readonly toolCallId: string;
	readonly toolName: string;
	readonly state: "active" | "completed" | "interrupted";
}

export type RuntimeRecoveryDecision =
	| { readonly type: "complete_operation"; readonly operationId: string; readonly turnId?: string }
	| {
			readonly type: "interrupt_operation";
			readonly operationId: string;
			readonly turnId?: string;
			readonly reason: "server_restarted";
	  }
	| { readonly type: "complete_turn"; readonly turnId: string }
	| { readonly type: "interrupt_turn"; readonly turnId: string; readonly reason: "server_restarted" }
	| {
			readonly type: "complete_tool";
			readonly turnId: string;
			readonly toolCallId: string;
			readonly toolName: string;
	  }
	| {
			readonly type: "interrupt_tool";
			readonly turnId: string;
			readonly toolCallId: string;
			readonly toolName: string;
			readonly reason: "server_restarted";
			readonly needsSyntheticResult: true;
	  }
	| {
			readonly type: "synthesize_tool_result";
			readonly turnId: string;
			readonly toolCallId: string;
			readonly toolName: string;
			readonly reason: "server_restarted";
	  }
	| {
			readonly type: "pause_queue";
			readonly queueItemId: string;
			readonly reason: "server_restarted";
	  }
	| {
			readonly type: "cancel_queue";
			readonly queueItemId: string;
			readonly reason: "server_restarted";
			readonly draft: DurablePromptInput;
	  };

export interface RuntimeRecoveryResult {
	readonly operations: readonly ReducedRuntimeOperation[];
	readonly queues: readonly ReducedRuntimeQueueItem[];
	readonly turns: readonly ReducedRuntimeTurn[];
	readonly tools: readonly ReducedRuntimeTool[];
	readonly decisions: readonly RuntimeRecoveryDecision[];
}
