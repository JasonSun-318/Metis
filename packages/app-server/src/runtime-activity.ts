import type { OpenedSessionRuntime } from "./session-runtime-host.ts";

export function isRuntimeBusy(runtime: Pick<OpenedSessionRuntime, "isActive" | "hasPendingInteractions">): boolean {
	return runtime.isActive() || runtime.hasPendingInteractions();
}
