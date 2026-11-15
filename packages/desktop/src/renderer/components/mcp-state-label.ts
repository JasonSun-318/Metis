import type { McpStateView } from "@metis/app-protocol";

export function stateLabel(state: McpStateView): string {
	return (
		{
			inactive: "Inactive",
			disabled: "Disabled",
			connecting: "Connecting",
			connected: "Connected",
			auth_required: "Authentication required",
			reconnecting: "Reconnecting",
			error: "Error",
			closed: "Closed",
			shadowed: "Shadowed",
		} satisfies Record<McpStateView, string>
	)[state];
}
