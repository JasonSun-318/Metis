import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChatCircleDots, FolderPlus, MagnifyingGlass, Plus, Robot, SlidersHorizontal } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { WorkspaceTabMenu } from "./WorkspaceTabMenu.tsx";

export type BotDirectoryShow = "all" | "bots" | "groups";
export interface BotDirectoryFilter {
	readonly show: BotDirectoryShow;
	readonly unread: boolean;
	readonly working: boolean;
}

export function BotDirectoryToolbar({
	busy,
	counts,
	filter,
	onCreateBot,
	onCreateGroup,
	onCreateSection,
	onFilterChange,
	onOpenSearch,
}: {
	readonly busy: boolean;
	readonly counts: {
		readonly all: number;
		readonly bots: number;
		readonly groups: number;
		readonly unread: number;
		readonly working: number;
	};
	readonly filter: BotDirectoryFilter;
	readonly onCreateBot: () => void;
	readonly onCreateGroup?: () => void;
	readonly onCreateSection?: () => void;
	readonly onFilterChange: (filter: BotDirectoryFilter) => void;
	readonly onOpenSearch: () => void;
}) {
	const { t } = useTranslation();
	const [filterAnchor, setFilterAnchor] = useState<HTMLButtonElement | null>(null);
	const [createAnchor, setCreateAnchor] = useState<HTMLButtonElement | null>(null);
	const filtered = filter.show !== "all" || filter.unread || filter.working;
	return (
		<div className="bot-directory-toolbar">
			<button
				aria-haspopup="dialog"
				aria-label={t("Search conversations")}
				className="bot-directory-search-bar"
				onClick={onOpenSearch}
				title={t("Search conversations")}
				type="button"
			>
				<MagnifyingGlass aria-hidden="true" size={iconSize.sm} />
				<span className="bot-directory-search-placeholder">{t("Search…")}</span>
			</button>
			<button
				aria-expanded={!!filterAnchor}
				aria-haspopup="menu"
				aria-label={t("Filter conversations")}
				className="bot-directory-icon-btn bot-directory-filter"
				data-active={filtered || undefined}
				onClick={(event) => {
					const anchor = event.currentTarget;
					setCreateAnchor(null);
					setFilterAnchor((current) => (current ? null : anchor));
				}}
				title={t("Filter conversations")}
				type="button"
			>
				<SlidersHorizontal aria-hidden="true" size={iconSize.md} />
			</button>
			<button
				aria-expanded={!!createAnchor}
				aria-haspopup="menu"
				aria-label={t("Create")}
				className="bot-directory-icon-btn"
				disabled={busy}
				onClick={(event) => {
					const anchor = event.currentTarget;
					setFilterAnchor(null);
					setCreateAnchor((current) => (current ? null : anchor));
				}}
				title={t("Create")}
				type="button"
			>
				<Plus aria-hidden="true" size={iconSize.lg} />
			</button>
			<WorkspaceTabMenu
				anchor={filterAnchor && { kind: "element", element: filterAnchor }}
				ariaLabel={t("Filter conversations")}
				items={[
					{
						key: "show-all",
						label: t("All conversations"),
						role: "menuitemradio",
						selected: filter.show === "all",
						trailing: String(counts.all),
						onSelect: () => onFilterChange({ ...filter, show: "all" }),
					},
					{
						key: "show-bots",
						label: t("Bots"),
						role: "menuitemradio",
						selected: filter.show === "bots",
						trailing: String(counts.bots),
						onSelect: () => onFilterChange({ ...filter, show: "bots" }),
					},
					{
						key: "show-groups",
						label: t("Group chats"),
						role: "menuitemradio",
						selected: filter.show === "groups",
						trailing: String(counts.groups),
						onSelect: () => onFilterChange({ ...filter, show: "groups" }),
					},
					{
						key: "unread",
						label: t("Unread"),
						role: "menuitemcheckbox",
						selected: filter.unread,
						separatorBefore: true,
						closeOnSelect: false,
						trailing: String(counts.unread),
						onSelect: () => onFilterChange({ ...filter, unread: !filter.unread }),
					},
					{
						key: "working",
						label: t("Working"),
						role: "menuitemcheckbox",
						selected: filter.working,
						closeOnSelect: false,
						trailing: String(counts.working),
						onSelect: () => onFilterChange({ ...filter, working: !filter.working }),
					},
					...(filtered
						? [
								{
									key: "clear-filter",
									label: t("Clear filters"),
									separatorBefore: true,
									onSelect: () => onFilterChange({ show: "all", unread: false, working: false }),
								},
							]
						: []),
				]}
				onClose={() => setFilterAnchor(null)}
				restoreFocusTo={filterAnchor}
				toggleOnAnchor
			/>
			<WorkspaceTabMenu
				anchor={createAnchor && { kind: "element", element: createAnchor }}
				ariaLabel={t("Create")}
				items={[
					{
						key: "bot",
						label: t("New assistant"),
						icon: <Robot aria-hidden="true" size={iconSize.md} />,
						onSelect: onCreateBot,
					},
					...(onCreateGroup
						? [
								{
									key: "group",
									label: t("New group chat"),
									icon: <ChatCircleDots aria-hidden="true" size={iconSize.md} />,
									onSelect: onCreateGroup,
								},
							]
						: []),
					...(onCreateSection
						? [
								{
									key: "section",
									label: t("New folder"),
									icon: <FolderPlus aria-hidden="true" size={iconSize.md} />,
									separatorBefore: true,
									onSelect: onCreateSection,
								},
							]
						: []),
				]}
				onClose={() => setCreateAnchor(null)}
				restoreFocusTo={createAnchor}
				toggleOnAnchor
			/>
		</div>
	);
}
