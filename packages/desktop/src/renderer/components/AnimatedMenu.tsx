import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMenuPresence } from "../hooks/use-menu-presence.ts";

interface AnimatedMenuProps extends HTMLAttributes<HTMLDivElement> {
	readonly children: ReactNode;
	readonly exitDuration?: number;
	readonly open: boolean;
	readonly portalContainer?: HTMLElement;
}

/** A menu surface with an interruptible exit and optional body/dialog portal. */
export const AnimatedMenu = forwardRef<HTMLDivElement, AnimatedMenuProps>(function AnimatedMenu(
	{ children, className = "", exitDuration, open, portalContainer, ...props },
	ref,
) {
	const presence = useMenuPresence(open, exitDuration);
	if (!presence.mounted) return null;
	const menu = (
		<div
			{...props}
			aria-hidden={presence.closing || undefined}
			className={`menu-motion ${className}`.trim()}
			data-menu-state={presence.closing ? "closed" : "open"}
			inert={presence.closing}
			ref={ref}
		>
			{children}
		</div>
	);
	return portalContainer ? createPortal(menu, portalContainer) : menu;
});
