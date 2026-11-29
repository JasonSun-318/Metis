import type { SkillSourceView } from "@metis/app-protocol";

const labels = { system: "System", user: "User", project: "Project", plugin: "Plugin" } as const;

export function sourceLabel(source: SkillSourceView) {
	return labels[source];
}
