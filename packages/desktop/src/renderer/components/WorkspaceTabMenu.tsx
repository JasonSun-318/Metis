import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMenuPresence } from "../hooks/use-menu-presence.ts";
import { Check } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { AnimatedMenu } from "./AnimatedMenu.tsx";
import "../styles/workspace-tab-menu.css";

/** Distance kept between the menu and the viewport edges. */
const VIEWPORT_MARGIN = 8;
/** Gap between a keyboard anchor's tab rectangle and the menu. */
const ANCHOR_GAP = 4;

export interface WorkspaceTabMenuItem {
	readonly key: string;
	readonly label: string;
	readonly title?: string;
	readonly disabled?: boolean;
	readonly icon?: ReactNode;
	readonly trailing?: string;
	readonly selected?: boolean;
	readonly separatorBefore?: boolean;
	readonly closeOnSelect?: boolean;
	readonly role?: "menuitem" | "menuitemcheckbox" | "menuitemradio";
	readonly onSelect: () => void;
}

/** A pointer point stays fixed; an element anchor tracks its tab rectangle. */
export type WorkspaceTabMenuAnchor =
	| { readonly kind: "point"; readonly x: number; readonly y: number }
	| { readonly kind: "element"; readonly element: HTMLElement };

interface WorkspaceTabMenuProps {
	readonly anchor: WorkspaceTabMenuAnchor | null;
	readonly ariaLabel: string;
	readonly items: readonly WorkspaceTabMenuItem[];
	readonly onClose: (options?: { readonly restoreFocus?: boolean }) => void;
	readonly open?: boolean;
	readonly restoreFocusTo?: HTMLElement | null;
	readonly portalContainer?: HTMLElement;
	/** Keep pointerdown on an element anchor from closing before the anchor's click toggles it. */
	readonly toggleOnAnchor?: boolean;
}

const enabledItems = (menu: HTMLElement): HTMLButtonElement[] =>
	Array.from(menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));

const clamp = (value: number, maximum: number): number => Math.max(VIEWPORT_MARGIN, Math.min(maximum, value));

function WorkspaceMenuItem({ item, onSelect }: { readonly item: WorkspaceTabMenuItem; readonly onSelect: () => void }) {
	const children = (
		<>
			{item.icon && <span className="workspace-tab-menu-item-icon">{item.icon}</span>}
			<span>{item.label}</span>
			{item.trailing && <span className="workspace-tab-menu-item-trailing">{item.trailing}</span>}
			{item.selected && <Check aria-hidden="true" className="workspace-tab-menu-item-check" size={iconSize.md} />}
		</>
	);
	const props = { disabled: item.disabled, onClick: onSelect, title: item.title, type: "button" as const };
	if (item.role === "menuitemcheckbox")
		return (
			<button {...props} aria-checked={item.selected ?? false} role="menuitemcheckbox">
				{children}
			</button>
		);
	if (item.role === "menuitemradio")
		return (
			<button {...props} aria-checked={item.selected ?? false} role="menuitemradio">
				{children}
			</button>
		);
	return (
		<button {...props} role="menuitem">
			{children}
		</button>
	);
}

/**
 * Body-portal tab action menu with fixed viewport positioning. A null anchor
 * dismisses it; the last anchor and items stay available during the visual exit.
 */
export function WorkspaceTabMenu({
	anchor,
	ariaLabel,
	items,
	onClose,
	open = true,
	restoreFocusTo = null,
	portalContainer = document.body,
	toggleOnAnchor = false,
}: WorkspaceTabMenuProps) {
	const isOpen = open && anchor !== null;
	const presence = useMenuPresence(isOpen);
	const menuRef = useRef<HTMLDivElement>(null);
	const lastContentRef = useRef({ anchor, ariaLabel, items, restoreFocusTo, portalContainer });
	if (isOpen) lastContentRef.current = { anchor, ariaLabel, items, restoreFocusTo, portalContainer };
	const lastContent = lastContentRef.current;
	const renderedAnchor = anchor ?? lastContent.anchor;
	const [position, setPosition] = useState<{
		left: number;
		top: number;
		transformOrigin: string;
		menuOffset: string;
	} | null>(null);

	// Recomputes the anchored position; false means the anchor is gone and the
	// menu must close instead of floating over nothing.
	const measure = useCallback((): boolean => {
		const menu = menuRef.current;
		if (!menu || !renderedAnchor) return false;
		const width = menu.offsetWidth;
		const height = menu.offsetHeight;
		let left: number;
		let top: number;
		let above = false;
		if (renderedAnchor.kind === "element") {
			if (!renderedAnchor.element.isConnected) return false;
			const rect = renderedAnchor.element.getBoundingClientRect();
			left = rect.left;
			top = rect.bottom + ANCHOR_GAP;
			if (top + height > window.innerHeight - VIEWPORT_MARGIN) {
				top = rect.top - height - ANCHOR_GAP;
				above = true;
			}
		} else {
			left = renderedAnchor.x;
			top = renderedAnchor.y;
			if (top + height > window.innerHeight - VIEWPORT_MARGIN) {
				top = renderedAnchor.y - height;
				above = true;
			}
		}
		if (left + width > window.innerWidth - VIEWPORT_MARGIN) left -= width;
		setPosition({
			left: clamp(left, window.innerWidth - VIEWPORT_MARGIN - width),
			top: clamp(top, window.innerHeight - VIEWPORT_MARGIN - height),
			transformOrigin: above ? "left bottom" : "left top",
			menuOffset: above ? "5px" : "-5px",
		});
		return true;
	}, [renderedAnchor]);

	// The parent re-anchors the menu on each open, so anchor identity drives
	// re-measurement; menu items only change across open/close cycles.
	useLayoutEffect(() => {
		if (isOpen) measure();
	}, [isOpen, measure]);

	const close = useCallback(
		(restoreFocus: boolean) => {
			if (restoreFocus && lastContentRef.current.restoreFocusTo) lastContentRef.current.restoreFocusTo.focus();
			onClose({ restoreFocus });
		},
		[onClose],
	);

	const enabledMenuItems = useCallback(
		(): HTMLButtonElement[] => (menuRef.current ? enabledItems(menuRef.current) : []),
		[],
	);

	const opened = isOpen && position !== null;
	useEffect(() => {
		if (opened) enabledMenuItems()[0]?.focus();
	}, [opened, enabledMenuItems]);

	useEffect(() => {
		if (!opened) return;
		const onPointerDown = (event: PointerEvent) => {
			// An outside press closes without stealing the new target's focus.
			const target = event.target as Node;
			if (menuRef.current?.contains(target)) return;
			if (toggleOnAnchor && renderedAnchor?.kind === "element" && renderedAnchor.element.contains(target)) return;
			close(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			close(true);
		};
		const onUpdate = () => {
			if (!measure()) close(false);
		};
		const onBlur = () => close(false);
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		window.addEventListener("resize", onUpdate);
		window.addEventListener("scroll", onUpdate, true);
		window.addEventListener("blur", onBlur);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("resize", onUpdate);
			window.removeEventListener("scroll", onUpdate, true);
			window.removeEventListener("blur", onBlur);
		};
	}, [opened, measure, close, renderedAnchor, toggleOnAnchor]);

	const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			close(true);
			return;
		}
		if (event.key === "Tab") {
			close(false);
			return;
		}
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
		event.preventDefault();
		const enabled = enabledMenuItems();
		if (enabled.length === 0) return;
		const current = enabled.indexOf(document.activeElement as HTMLButtonElement);
		const next =
			event.key === "Home"
				? enabled[0]!
				: event.key === "End"
					? enabled[enabled.length - 1]!
					: event.key === "ArrowDown"
						? enabled[(current + 1 + enabled.length) % enabled.length]!
						: enabled[(current - 1 + enabled.length) % enabled.length]!;
		next.focus();
	};

	const style: CSSProperties & Partial<Record<"--menu-origin" | "--menu-offset", string>> = position
		? {
				left: `${position.left}px`,
				top: `${position.top}px`,
				"--menu-origin": position.transformOrigin,
				"--menu-offset": position.menuOffset,
			}
		: // Hidden until measured so the menu never flashes at the viewport corner.
			{ visibility: "hidden" };

	if (!presence.mounted || !lastContent.anchor) return null;
	return createPortal(
		<AnimatedMenu
			open={isOpen}
			aria-label={lastContent.ariaLabel}
			className="workspace-tab-menu"
			data-open="true"
			onKeyDown={handleKeyDown}
			ref={menuRef}
			role="menu"
			style={style}
		>
			{lastContent.items.map((item) => (
				<Fragment key={item.key}>
					{item.separatorBefore && <hr />}
					<WorkspaceMenuItem
						item={item}
						onSelect={() => {
							item.onSelect();
							if (item.closeOnSelect !== false) close(true);
						}}
					/>
				</Fragment>
			))}
		</AnimatedMenu>,
		lastContent.portalContainer,
	);
}
