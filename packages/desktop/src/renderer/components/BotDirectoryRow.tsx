import type { DragEvent, MouseEvent, ReactNode } from "react";
import type { SessionIndicator } from "../session-view-utils.ts";

export function BotAvatarStatusBadge({ status }: { readonly status: SessionIndicator | null | undefined }) {
	if (!status) return null;
	if (status === "running") {
		return (
			<span aria-hidden="true" className="bot-avatar-badge is-running" data-status="running">
				<i />
				<i />
				<i />
			</span>
		);
	}
	return <span aria-hidden="true" className={`bot-avatar-badge is-${status}`} data-status={status} />;
}

export function BotDirectoryRow({
	avatar,
	children,
	className = "",
	dateTime,
	description,
	disabled = false,
	draggable = false,
	dragging = false,
	indicator,
	onContextMenu,
	onDragEnd,
	onDragStart,
	onOpen,
	preview,
	running = false,
	selected,
	statusBadge,
	timeLabel,
	title,
}: {
	readonly avatar: ReactNode;
	readonly children?: ReactNode;
	readonly className?: string;
	readonly dateTime: string;
	readonly description?: string;
	readonly disabled?: boolean;
	readonly draggable?: boolean;
	readonly dragging?: boolean;
	readonly indicator?: ReactNode;
	readonly onContextMenu?: (event: MouseEvent<HTMLDivElement>) => void;
	readonly onDragEnd?: (event: DragEvent<HTMLDivElement>) => void;
	readonly onDragStart?: (event: DragEvent<HTMLDivElement>) => void;
	readonly onOpen: () => void;
	readonly preview: string;
	readonly running?: boolean;
	readonly selected: boolean;
	readonly statusBadge?: SessionIndicator | null;
	readonly timeLabel: string;
	readonly title: string;
}) {
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Row hosts drag-and-drop and right-click context menu around the interactive button.
		<div
			className={`session-row bot-directory-row ${className}`.trim()}
			data-dragging={dragging || undefined}
			draggable={draggable}
			onContextMenu={onContextMenu}
			onDragEnd={onDragEnd}
			onDragStart={onDragStart}
		>
			<button
				aria-busy={running || undefined}
				aria-current={selected ? "page" : undefined}
				aria-description={description}
				aria-label={title}
				className="session-button"
				disabled={disabled}
				onClick={onOpen}
				title={description ? `${title} — ${description}` : title}
				type="button"
			>
				<span className="bot-session-avatar">
					{avatar}
					{statusBadge && <BotAvatarStatusBadge status={statusBadge} />}
				</span>
				<span className="bot-session-copy">
					<span className="bot-session-name">
						<span className="bot-session-name-group">
							<span className="bot-session-title">
								{indicator}
								<span>{title}</span>
							</span>
						</span>
						<time dateTime={dateTime}>{timeLabel}</time>
					</span>
					<span className="bot-session-preview">{preview}</span>
				</span>
			</button>
			{children}
		</div>
	);
}
