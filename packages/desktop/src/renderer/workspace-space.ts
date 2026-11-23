import type { SessionSummary } from "@metis/app-protocol";

export type WorkspaceSpace = "work" | "bot";

export const WORKSPACE_SPACE_KEY = "metis.workspace-space.v1";

export function loadWorkspaceSpace(storage: Pick<Storage, "getItem">): WorkspaceSpace {
	try {
		return storage.getItem(WORKSPACE_SPACE_KEY) === "bot" ? "bot" : "work";
	} catch {
		return "work";
	}
}

export function sessionBelongsToSpace(session: Pick<SessionSummary, "bot">, space: WorkspaceSpace): boolean {
	return space === "bot" ? session.bot !== undefined : session.bot === undefined;
}
