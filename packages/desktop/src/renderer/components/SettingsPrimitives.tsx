import {
	type ChangeEvent,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	type RefObject,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { ArrowLeft, CaretRight, Eye, EyeSlash, MagnifyingGlass, X } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { trapDialogTab } from "./dialog-focus.ts";

/**
 * Shared layout & control primitives for Settings panels.
 * Keeps spacing, control heights, semantic roles, and agent-readable `data-setting-id`
 * attributes uniform across every settings page without duplicating boilerplate.
 */

export function SettingsSection({
	children,
	className,
	id,
	title,
	trailing,
	ariaLabel,
}: {
	readonly children: ReactNode;
	readonly className?: string;
	readonly id?: string;
	readonly title?: string;
	readonly trailing?: ReactNode;
	readonly ariaLabel?: string;
}) {
	const headingId = useId();
	return (
		<section
			aria-label={!title ? ariaLabel : undefined}
			aria-labelledby={title ? headingId : undefined}
			className={className ? `settings-section ${className}` : "settings-section"}
			data-section-id={id}
		>
			{title || trailing ? (
				<header className="settings-section-heading">
					{title ? <h3 id={headingId}>{title}</h3> : <span />}
					{trailing}
				</header>
			) : null}
			{children}
		</section>
	);
}

export function SettingsCard({
	children,
	className,
	id,
}: {
	readonly children: ReactNode;
	readonly className?: string;
	readonly id?: string;
}) {
	return (
		<div className={className ? `settings-card ${className}` : "settings-card"} data-card-id={id}>
			{children}
		</div>
	);
}

export function SettingsRow({
	className,
	control,
	controlClassName,
	id,
	label,
	layout = "inline",
	meta,
	muted = false,
}: {
	readonly className?: string;
	readonly control?: ReactNode;
	readonly controlClassName?: string;
	readonly id?: string;
	readonly label: ReactNode;
	readonly layout?: "inline" | "stacked";
	readonly meta?: ReactNode;
	readonly muted?: boolean;
}) {
	const classes = ["general-setting-row", layout === "stacked" ? "general-setting-row-stacked" : "", className ?? ""]
		.filter(Boolean)
		.join(" ");
	const controlClasses = [
		"general-setting-control",
		layout === "stacked" ? "general-setting-control-full" : "",
		controlClassName ?? "",
	]
		.filter(Boolean)
		.join(" ");
	return (
		<div className={classes} data-muted={muted ? "true" : undefined} data-setting-id={id}>
			<div className="general-setting-copy">
				<span>{label}</span>
				{meta}
			</div>
			{control ? <div className={controlClasses}>{control}</div> : null}
		</div>
	);
}

export function SettingsSwitch({
	checked,
	disabled = false,
	id,
	label,
	onChange,
}: {
	readonly checked: boolean;
	readonly disabled?: boolean;
	readonly id?: string;
	readonly label: string;
	readonly onChange: (checked: boolean) => void;
}) {
	return (
		<label className="web-search-toggle settings-switch" data-setting-id={id}>
			<span className="sr-only">{label}</span>
			<input
				aria-checked={checked}
				aria-label={label}
				checked={checked}
				disabled={disabled}
				onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.checked)}
				role="switch"
				type="checkbox"
			/>
			<span aria-hidden="true" className="web-search-toggle-track" />
		</label>
	);
}

export function SettingsNavRow({
	ariaLabel,
	className,
	disabled = false,
	icon,
	id,
	meta,
	onClick,
	title,
}: {
	readonly ariaLabel?: string;
	readonly className?: string;
	readonly disabled?: boolean;
	readonly icon?: ReactNode;
	readonly id?: string;
	readonly meta?: ReactNode;
	readonly onClick: () => void;
	readonly title: string;
}) {
	return (
		<button
			aria-label={ariaLabel ?? title}
			className={className ? `settings-nav-row ${className}` : "settings-nav-row"}
			data-setting-id={id}
			disabled={disabled}
			onClick={onClick}
			type="button"
		>
			{icon ? (
				<span aria-hidden="true" className="settings-nav-row-icon">
					{icon}
				</span>
			) : null}
			<span className="settings-nav-row-title">{title}</span>
			{meta ? <span className="settings-nav-row-meta">{meta}</span> : null}
			<CaretRight aria-hidden="true" className="settings-nav-row-caret" size={iconSize.md} />
		</button>
	);
}

export function SettingsSearchField({
	ariaLabel,
	className,
	clearLabel,
	inputRef,
	onChange,
	onKeyDown,
	placeholder,
	value,
}: {
	readonly ariaLabel: string;
	readonly className?: string;
	readonly clearLabel?: string;
	readonly inputRef?: RefObject<HTMLInputElement | null>;
	readonly onChange: (value: string) => void;
	readonly onKeyDown?: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
	readonly placeholder: string;
	readonly value: string;
}) {
	return (
		<label className={className ? `settings-search-field ${className}` : "settings-search-field"}>
			<MagnifyingGlass aria-hidden="true" size={iconSize.md} />
			<input
				aria-label={ariaLabel}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={onKeyDown}
				placeholder={placeholder}
				ref={inputRef}
				type="search"
				value={value}
			/>
			{value && clearLabel ? (
				<button
					aria-label={clearLabel}
					className="settings-search-clear"
					onClick={() => onChange("")}
					type="button"
				>
					<X aria-hidden="true" size={iconSize.sm} />
				</button>
			) : null}
		</label>
	);
}

export function SettingsSecretInput({
	ariaDescribedBy,
	ariaLabel,
	ariaLabelledBy,
	autoComplete = "off",
	disabled = false,
	hideLabel,
	id,
	inputRef,
	maxLength,
	onChange,
	placeholder,
	showLabel,
	value,
}: {
	readonly ariaDescribedBy?: string;
	readonly ariaLabel?: string;
	readonly ariaLabelledBy?: string;
	readonly autoComplete?: string;
	readonly disabled?: boolean;
	readonly hideLabel: string;
	readonly id?: string;
	readonly inputRef?: RefObject<HTMLInputElement | null>;
	readonly maxLength?: number;
	readonly onChange: (value: string) => void;
	readonly placeholder?: string;
	readonly showLabel: string;
	readonly value: string;
}) {
	const [revealed, setRevealed] = useState(false);
	return (
		<div className="settings-secret-field web-search-api-key-field">
			<input
				aria-describedby={ariaDescribedBy}
				aria-label={ariaLabel}
				aria-labelledby={ariaLabelledBy}
				autoComplete={autoComplete}
				disabled={disabled}
				id={id}
				maxLength={maxLength}
				onChange={(event) => onChange(event.target.value)}
				placeholder={placeholder}
				ref={inputRef}
				type={revealed ? "text" : "password"}
				value={value}
			/>
			<button
				aria-label={revealed ? hideLabel : showLabel}
				aria-pressed={revealed}
				className="settings-secret-reveal web-search-api-key-reveal"
				disabled={disabled}
				onClick={() => setRevealed((current) => !current)}
				type="button"
			>
				{revealed ? (
					<EyeSlash aria-hidden="true" size={iconSize.md} />
				) : (
					<Eye aria-hidden="true" size={iconSize.md} />
				)}
			</button>
		</div>
	);
}

/**
 * Shared drill-down header (`← Back` + title + trailing actions) so every Settings
 * sub-view (Model, Memory, Agent types, Permissions, Browser) uses one visual rhythm.
 */
export function SettingsSubViewHeader({
	backAriaLabel,
	backLabel,
	busy = false,
	onBack,
	title,
	trailing,
}: {
	readonly backAriaLabel: string;
	readonly backLabel: string;
	readonly busy?: boolean;
	readonly onBack: () => void;
	readonly title: ReactNode;
	readonly trailing?: ReactNode;
}) {
	return (
		<header className="settings-subview-header model-subview-header">
			<button
				aria-label={backAriaLabel}
				className="settings-subview-back model-subview-back"
				disabled={busy}
				onClick={onBack}
				type="button"
			>
				<ArrowLeft aria-hidden="true" size={iconSize.md} />
				<span>{backLabel}</span>
			</button>
			<div className="settings-subview-title-row model-subview-title-row">
				<h2>{title}</h2>
				{trailing ? <div className="settings-subview-badges model-subview-badges">{trailing}</div> : null}
			</div>
		</header>
	);
}

/**
 * Capture Escape while an inline Settings sub-view is open so Escape steps back one
 * level instead of closing the outer SettingsDialog, while still yielding to open
 * native dialogs and MenuSelect popovers.
 */
export function useSubViewEscape(active: boolean, onBack: () => void, blocked = false): void {
	const onBackRef = useRef(onBack);
	onBackRef.current = onBack;
	const blockedRef = useRef(blocked);
	blockedRef.current = blocked;

	useEffect(() => {
		if (!active) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || blockedRef.current) return;
			if (document.querySelector("dialog[open]")) return;
			if (document.querySelector('[role="listbox"][data-menu-state="open"]')) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			onBackRef.current();
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [active]);
}

/** Resets the Settings scroll container to top whenever an inline sub-view changes. */
export function useResetSettingsScroll(rootRef: RefObject<HTMLElement | null>, viewKey: string | boolean): void {
	const previousKeyRef = useRef(viewKey);
	useEffect(() => {
		if (previousKeyRef.current === viewKey) return;
		previousKeyRef.current = viewKey;
		const scroller = rootRef.current?.closest<HTMLElement>(".settings-page-scroll");
		if (scroller) scroller.scrollTop = 0;
	}, [rootRef, viewKey]);
}

export function SettingsDiscardDialog({
	copy,
	discardLabel,
	keepLabel,
	onDiscard,
	onKeep,
	open,
	title,
}: {
	readonly copy: string;
	readonly discardLabel: string;
	readonly keepLabel: string;
	readonly onDiscard: () => void;
	readonly onKeep: () => void;
	readonly open: boolean;
	readonly title: string;
}) {
	const id = useId();
	const dialogRef = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		if (!open) return;
		const dialog = dialogRef.current;
		if (!dialog) return;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		if (typeof dialog.showModal === "function") dialog.showModal();
		else dialog.setAttribute("open", "");
		dialog.querySelector<HTMLButtonElement>("button")?.focus();
		return () => {
			if (dialog.open && typeof dialog.close === "function") dialog.close();
			else dialog.removeAttribute("open");
			if (previous?.isConnected) previous.focus();
		};
	}, [open]);

	if (!open) return null;
	return (
		<dialog
			aria-describedby={`${id}-copy`}
			aria-labelledby={`${id}-title`}
			className="settings-unsaved-dialog"
			onCancel={(event) => {
				event.preventDefault();
				onKeep();
			}}
			onKeyDown={(event) => trapDialogTab(event, event.currentTarget)}
			ref={dialogRef}
		>
			<h2 id={`${id}-title`}>{title}</h2>
			<p id={`${id}-copy`}>{copy}</p>
			<div className="settings-form-actions">
				<button className="settings-secondary-button" onClick={onKeep} type="button">
					{keepLabel}
				</button>
				<button className="settings-danger-button" onClick={onDiscard} type="button">
					{discardLabel}
				</button>
			</div>
		</dialog>
	);
}

/** Derives a lowercase hyphenated identifier from an ASCII display name (empty if non-ASCII). */
export function deriveSlugId(input: string, maxLength = 64): string {
	return input
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, maxLength)
		.replace(/-+$/g, "");
}
