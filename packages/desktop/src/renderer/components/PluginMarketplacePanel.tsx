import type {
	PluginActivationStatus,
	PluginCatalogEntryView,
	PluginInspectionView,
	PluginInstalledView,
	PluginMarketView,
	PluginRecord,
	PluginUpdateInspectionView,
} from "@metis/app-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import i18n from "../i18n.ts";
import {
	ArrowLeft,
	ArrowsClockwise,
	CaretRight,
	CheckCircle,
	MagnifyingGlass,
	Package,
	Plus,
	Trash,
	XCircle,
} from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { DelayedPlaceholder } from "./DelayedPlaceholder.tsx";
import { MenuSelect } from "./MenuSelect.tsx";
import { PLUGIN_PAGE_SIZE as PAGE_SIZE, PluginListPager } from "./PluginListPager.tsx";
import {
	AddMarketDialog,
	InspectPluginDialog,
	InstalledPluginDetailDialog,
	isFatalInspectionIssue,
	RemovePluginDialog,
	UpdatePluginDialog,
} from "./PluginMarketplaceDialogs.tsx";

function message(cause: unknown): string {
	if (cause instanceof Error) return i18n.t(cause.message);
	return String(cause ?? "An error occurred.");
}

function marketName(market: PluginMarketView): string {
	return market.url
		.replace(/^https:\/\/github\.com\//iu, "")
		.replace(/\/$/u, "")
		.replace(/\.git$/u, "");
}

export interface PluginMarketplacePanelProps {
	readonly headerActionsTarget: HTMLElement | null;
	readonly api: MetisDesktopApi;
	readonly serverReady: boolean;
	readonly selectedPluginId?: string | null;
	readonly onClearSelectedPlugin?: () => void;
	readonly onOpenSkill?: (name: string) => void;
	readonly onOpenMcp?: (name: string) => void;
	readonly onOpenHook?: (id: string) => void;
}

type ViewMode = "markets" | "browse" | "installed";
type InstalledStatusFilter = "all" | "enabled" | "disabled";
type CatalogStatusFilter = "all" | PluginCatalogEntryView["installState"];

export function PluginMarketplacePanel({
	headerActionsTarget,
	api,
	serverReady,
	selectedPluginId,
	onClearSelectedPlugin,
	onOpenSkill,
	onOpenMcp,
	onOpenHook,
}: PluginMarketplacePanelProps) {
	const { t } = useTranslation();
	const [viewMode, setViewMode] = useState<ViewMode>("markets");

	// Markets and catalog state
	const [marketQuery, setMarketQuery] = useState("");
	const [marketsLoading, setMarketsLoading] = useState(false);
	const [marketError, setMarketError] = useState<string | null>(null);
	const [marketRemovingId, setMarketRemovingId] = useState<string | null>(null);
	const [markets, setMarkets] = useState<readonly PluginMarketView[]>([]);
	const [selectedMarketId, setSelectedMarketId] = useState<string>("");
	const [registryRevision, setRegistryRevision] = useState(0);
	const [catalogEntries, setCatalogEntries] = useState<readonly PluginCatalogEntryView[]>([]);
	const [catalogLoading, setCatalogLoading] = useState(false);
	const [catalogError, setCatalogError] = useState<string | null>(null);
	const [catalogQuery, setCatalogQuery] = useState("");
	const [catalogStatus, setCatalogStatus] = useState<CatalogStatusFilter>("all");
	const [marketRefreshing, setMarketRefreshing] = useState(false);

	// Installed state
	const [installedList, setInstalledList] = useState<readonly PluginRecord[]>([]);
	const [installedLoading, setInstalledLoading] = useState(false);
	const [installedError, setInstalledError] = useState<string | null>(null);
	const [installedQuery, setInstalledQuery] = useState("");
	const [installedStatus, setInstalledStatus] = useState<InstalledStatusFilter>("all");
	const [catalogPage, setCatalogPage] = useState(1);
	const [installedPage, setInstalledPage] = useState(1);
	const listRef = useRef<HTMLDivElement>(null);
	const listScrollTop = useRef(0);
	const restoreListScroll = useRef(false);

	// Dialogs state
	const [addMarketOpen, setAddMarketOpen] = useState(false);
	const [addMarketPending, setAddMarketPending] = useState(false);
	const [addMarketError, setAddMarketError] = useState<string | null>(null);

	const [inspectingEntry, setInspectingEntry] = useState<PluginCatalogEntryView | null>(null);
	const [inspection, setInspection] = useState<PluginInspectionView | null>(null);
	const [inspectionLoading, setInspectionLoading] = useState(false);
	const [inspectionError, setInspectionError] = useState<string | null>(null);
	const [installPending, setInstallPending] = useState(false);
	const [installResult, setInstallResult] = useState<{
		readonly activation: PluginActivationStatus;
		readonly name: string;
	} | null>(null);

	const [detailPluginId, setDetailPluginId] = useState<string | null>(null);
	const [detailPlugin, setDetailPlugin] = useState<PluginInstalledView | null>(null);
	const [detailLoading, setDetailLoading] = useState(false);
	const [detailError, setDetailError] = useState<string | null>(null);
	const [detailActionPending, setDetailActionPending] = useState(false);

	const [updateInspection, setUpdateInspection] = useState<PluginUpdateInspectionView | null>(null);
	const [updateChecking, setUpdateChecking] = useState(false);
	const [updatePending, setUpdatePending] = useState(false);
	const [updateError, setUpdateError] = useState<string | null>(null);
	const [updateStatusMessage, setUpdateStatusMessage] = useState<string | null>(null);

	const [removeConfirmPlugin, setRemoveConfirmPlugin] = useState<PluginRecord | null>(null);
	const [removePending, setRemovePending] = useState(false);
	const [removeError, setRemoveError] = useState<string | null>(null);

	// Generation tracker for market switching anti-race
	const marketGeneration = useRef(0);

	// Load markets on mount / server ready
	const loadMarkets = useCallback(async () => {
		if (!serverReady) return;
		setMarketsLoading(true);
		setMarketError(null);
		try {
			const res = await api.listPluginMarkets();
			setMarkets(res.markets);
			setSelectedMarketId(res.selectedSourceId ?? "");
			setRegistryRevision(res.registryRevision);
		} catch (err) {
			setMarketError(message(err));
		} finally {
			setMarketsLoading(false);
		}
	}, [api, serverReady]);

	// Load catalog for a specific market
	const loadCatalog = useCallback(
		async (sourceId: string) => {
			if (!serverReady || !sourceId) return;
			const gen = ++marketGeneration.current;
			setCatalogLoading(true);
			setCatalogError(null);
			try {
				const res = await api.getPluginCatalog({ sourceId });
				if (gen !== marketGeneration.current) return;
				setCatalogEntries(res.entries);
			} catch (err) {
				if (gen !== marketGeneration.current) return;
				setCatalogError(message(err));
			} finally {
				if (gen === marketGeneration.current) {
					setCatalogLoading(false);
				}
			}
		},
		[api, serverReady],
	);

	// Load installed plugins
	const loadInstalled = useCallback(async () => {
		if (!serverReady) return;
		setInstalledLoading(true);
		setInstalledError(null);
		try {
			const res = await api.listInstalledPlugins();
			setInstalledList(res.installed ?? []);
			setRegistryRevision(res.registryRevision ?? 0);
		} catch (err) {
			setInstalledError(message(err));
		} finally {
			setInstalledLoading(false);
		}
	}, [api, serverReady]);

	// Initialize
	useEffect(() => {
		loadMarkets();
		loadInstalled();
	}, [loadMarkets, loadInstalled]);

	// When selectedMarketId changes, load catalog
	useEffect(() => {
		if (viewMode === "browse" && selectedMarketId) {
			loadCatalog(selectedMarketId);
		}
		return () => {
			marketGeneration.current += 1;
		};
	}, [viewMode, selectedMarketId, loadCatalog]);

	// Switch to installed plugin detail when selectedPluginId is provided
	useEffect(() => {
		if (selectedPluginId) {
			setViewMode("installed");
			setDetailPluginId(selectedPluginId);
		}
	}, [selectedPluginId]);

	// Load detail plugin when detailPluginId changes
	useEffect(() => {
		if (!detailPluginId || !serverReady) {
			setDetailPlugin(null);
			return;
		}
		let active = true;
		setDetailLoading(true);
		setDetailError(null);
		api.getInstalledPlugin({ pluginId: detailPluginId })
			.then((detail) => {
				if (active) setDetailPlugin(detail);
			})
			.catch((err) => {
				if (active) setDetailError(message(err));
			})
			.finally(() => {
				if (active) setDetailLoading(false);
			});
		return () => {
			active = false;
		};
	}, [api, detailPluginId, serverReady]);

	// Remember the list scroll position so closing a detail dialog restores the same view.
	const openPluginDetail = useCallback((pluginId: string) => {
		listScrollTop.current = listRef.current?.scrollTop ?? 0;
		setDetailPluginId(pluginId);
	}, []);
	const closePluginDetail = useCallback(() => {
		restoreListScroll.current = true;
		setDetailPluginId(null);
		setDetailPlugin(null);
		setUpdateStatusMessage(null);
		setUpdateError(null);
		onClearSelectedPlugin?.();
	}, [onClearSelectedPlugin]);
	useEffect(() => {
		if (detailPluginId !== null || !restoreListScroll.current) return;
		restoreListScroll.current = false;
		const list = listRef.current;
		if (list) list.scrollTop = listScrollTop.current;
	}, [detailPluginId]);

	// Select a market
	const handleSelectMarket = useCallback(
		async (sourceId: string) => {
			if (!serverReady) return;
			setCatalogQuery("");
			setCatalogPage(1);
			if (sourceId === selectedMarketId) {
				setViewMode("browse");
				return;
			}
			try {
				const res = await api.selectPluginMarket({
					requestId: crypto.randomUUID(),
					sourceId,
					expectedRevision: registryRevision,
				});
				setMarkets(res.markets);
				setSelectedMarketId(res.selectedSourceId ?? "");
				setRegistryRevision(res.registryRevision);
				setViewMode("browse");
			} catch (err) {
				setMarketError(message(err));
			}
		},
		[api, registryRevision, selectedMarketId, serverReady],
	);

	// Refresh market
	const handleRefreshMarket = useCallback(async () => {
		if (!selectedMarketId || marketRefreshing || !serverReady) return;
		setMarketRefreshing(true);
		try {
			await api.refreshPluginMarket({
				requestId: crypto.randomUUID(),
				sourceId: selectedMarketId,
			});
			await loadCatalog(selectedMarketId);
		} catch (err) {
			setCatalogError(message(err));
		} finally {
			setMarketRefreshing(false);
		}
	}, [api, loadCatalog, marketRefreshing, selectedMarketId, serverReady]);

	// Add market
	const handleAddMarket = useCallback(
		async (url: string) => {
			setAddMarketPending(true);
			setAddMarketError(null);
			try {
				const res = await api.addPluginMarket({
					requestId: crypto.randomUUID(),
					url,
					expectedRevision: registryRevision,
				});
				setMarkets(res.markets);
				setSelectedMarketId(res.selectedSourceId ?? "");
				setRegistryRevision(res.registryRevision);
				setAddMarketOpen(false);
				setCatalogQuery("");
				setViewMode("browse");
			} catch (err) {
				setAddMarketError(message(err));
			} finally {
				setAddMarketPending(false);
			}
		},
		[api, registryRevision],
	);

	// Removing a source preserves installed plugins and their runtime capabilities.
	const handleRemoveMarket = useCallback(
		async (sourceId: string) => {
			if (!serverReady || marketRemovingId) return;
			setMarketRemovingId(sourceId);
			setMarketError(null);
			try {
				const res = await api.removePluginMarket({
					requestId: crypto.randomUUID(),
					sourceId,
					expectedRevision: registryRevision,
				});
				setMarkets(res.markets);
				setSelectedMarketId(res.selectedSourceId ?? "");
				setRegistryRevision(res.registryRevision);
				if (sourceId === selectedMarketId) setViewMode("markets");
			} catch (err) {
				setMarketError(message(err));
			} finally {
				setMarketRemovingId(null);
			}
		},
		[api, registryRevision, selectedMarketId, serverReady, marketRemovingId],
	);

	// Inspect a plugin entry
	const handleInspectEntry = useCallback(
		async (entry: PluginCatalogEntryView) => {
			setInspectingEntry(entry);
			setInspection(null);
			setInspectionLoading(true);
			setInspectionError(null);
			setInstallResult(null);
			try {
				const res = await api.inspectPlugin({
					sourceId: selectedMarketId,
					entryId: entry.id,
				});
				setInspection(res);
			} catch (err) {
				setInspectionError(message(err));
			} finally {
				setInspectionLoading(false);
			}
		},
		[api, selectedMarketId],
	);

	// Install a plugin
	const handleInstall = useCallback(
		async (allowPartial: boolean) => {
			if (!inspection || inspection.issues.some(isFatalInspectionIssue) || installPending || !serverReady) return;
			setInstallPending(true);
			setInspectionError(null);
			try {
				const res = await api.installPlugin({
					requestId: crypto.randomUUID(),
					inspectionId: inspection.inspectionId,
					expectedRevision: inspection.registryRevision,
					allowPartial,
				});
				setRegistryRevision(res.registryRevision);
				setInstallResult({
					activation: res.activation,
					name: inspection.plugin.displayName || inspection.plugin.name,
				});
				loadInstalled();
				if (selectedMarketId) loadCatalog(selectedMarketId);
			} catch (err) {
				setInspectionError(message(err));
			} finally {
				setInstallPending(false);
			}
		},
		[api, inspection, installPending, loadCatalog, loadInstalled, selectedMarketId, serverReady],
	);

	// Toggle enabled state of an installed plugin
	const handleToggleEnabled = useCallback(
		async (plugin: PluginRecord) => {
			if (detailActionPending || !serverReady) return;
			setDetailActionPending(true);
			try {
				const res = await api.setPluginEnabled({
					requestId: crypto.randomUUID(),
					pluginId: plugin.id,
					enabled: !plugin.enabled,
					expectedRevision: registryRevision,
				});
				setRegistryRevision(res.registryRevision);
				if (detailPlugin && detailPlugin.plugin.id === plugin.id) {
					setDetailPlugin(res.plugin);
				}
				loadInstalled();
			} catch (err) {
				setDetailError(message(err));
			} finally {
				setDetailActionPending(false);
			}
		},
		[api, detailActionPending, detailPlugin, loadInstalled, registryRevision, serverReady],
	);

	// Check updates for installed plugin
	const handleCheckUpdate = useCallback(
		async (pluginId: string) => {
			if (updateChecking || !serverReady) return;
			setUpdateChecking(true);
			setUpdateError(null);
			setUpdateStatusMessage(null);
			try {
				const res = await api.inspectPluginUpdate({ pluginId });
				if (res.upToDate) {
					setUpdateStatusMessage(t("Already up to date"));
					setUpdateInspection(null);
				} else {
					setUpdateStatusMessage(null);
					setUpdateInspection(res);
				}
			} catch (err) {
				setUpdateError(message(err));
			} finally {
				setUpdateChecking(false);
			}
		},
		[api, serverReady, t, updateChecking],
	);

	// Perform plugin update
	const handlePerformUpdate = useCallback(
		async (allowPartial = false) => {
			if (
				!updateInspection ||
				!updateInspection.inspection ||
				updateInspection.inspection.issues.some(isFatalInspectionIssue) ||
				updatePending ||
				!serverReady
			)
				return;
			setUpdatePending(true);
			setUpdateError(null);
			try {
				const res = await api.updatePlugin({
					requestId: crypto.randomUUID(),
					pluginId: updateInspection.pluginId,
					inspectionId: updateInspection.inspection.inspectionId,
					expectedRevision: registryRevision,
					expectedCommit: updateInspection.currentCommit,
					allowPartial,
				});
				setRegistryRevision(res.registryRevision);
				setUpdateInspection(null);
				if (detailPluginId) {
					const updatedDetail = await api.getInstalledPlugin({ pluginId: detailPluginId });
					setDetailPlugin(updatedDetail);
				}
				loadInstalled();
			} catch (err) {
				setUpdateError(message(err));
			} finally {
				setUpdatePending(false);
			}
		},
		[api, detailPluginId, loadInstalled, registryRevision, serverReady, updateInspection, updatePending],
	);

	// Remove installed plugin
	const handleRemovePlugin = useCallback(
		async (plugin: PluginRecord) => {
			if (removePending || !serverReady) return;
			setRemovePending(true);
			setRemoveError(null);
			try {
				const res = await api.removePlugin({
					requestId: crypto.randomUUID(),
					pluginId: plugin.id,
					expectedRevision: registryRevision,
				});
				setRegistryRevision(res.registryRevision);
				setRemoveConfirmPlugin(null);
				setDetailPluginId(null);
				setDetailPlugin(null);
				loadInstalled();
				if (selectedMarketId) loadCatalog(selectedMarketId);
			} catch (err) {
				setRemoveError(message(err));
			} finally {
				setRemovePending(false);
			}
		},
		[api, loadCatalog, loadInstalled, registryRevision, removePending, selectedMarketId, serverReady],
	);

	// Filter catalog entries by install state, then search the full result set.
	const visibleCatalogEntries = useMemo(() => {
		const statusFiltered =
			catalogStatus === "all"
				? catalogEntries
				: catalogEntries.filter((entry) => entry.installState === catalogStatus);
		const q = catalogQuery.trim().toLowerCase();
		if (!q) return statusFiltered;
		return statusFiltered.filter(
			(entry) => entry.name.toLowerCase().includes(q) || entry.description?.toLowerCase().includes(q),
		);
	}, [catalogEntries, catalogQuery, catalogStatus]);

	// Filter installed list by status, then search the full result set.
	const visibleInstalledList = useMemo(() => {
		const statusFiltered =
			installedStatus === "all"
				? installedList
				: installedList.filter((plugin) => (installedStatus === "enabled" ? plugin.enabled : !plugin.enabled));
		const q = installedQuery.trim().toLowerCase();
		if (!q) return statusFiltered;
		return statusFiltered.filter(
			(plugin) => plugin.name.toLowerCase().includes(q) || plugin.displayName.toLowerCase().includes(q),
		);
	}, [installedList, installedQuery, installedStatus]);

	const selectedMarket = markets.find((m) => m.id === selectedMarketId);
	const visibleMarkets = markets.filter((market) =>
		`${marketName(market)} ${market.url}`.toLowerCase().includes(marketQuery.trim().toLowerCase()),
	);
	const catalogPages = Math.max(1, Math.ceil(visibleCatalogEntries.length / PAGE_SIZE));
	const installedPages = Math.max(1, Math.ceil(visibleInstalledList.length / PAGE_SIZE));
	useEffect(() => setCatalogPage((value) => Math.min(value, catalogPages)), [catalogPages]);
	useEffect(() => setInstalledPage((value) => Math.min(value, installedPages)), [installedPages]);
	const currentPage =
		viewMode === "browse" ? Math.min(catalogPage, catalogPages) : Math.min(installedPage, installedPages);
	const totalPages = viewMode === "browse" ? catalogPages : installedPages;
	const totalItems = viewMode === "browse" ? visibleCatalogEntries.length : visibleInstalledList.length;
	const setCurrentPage = (page: number) => {
		const next = Math.min(Math.max(1, page), totalPages);
		if (viewMode === "browse") setCatalogPage(next);
		else setInstalledPage(next);
		if (listRef.current) listRef.current.scrollTop = 0;
	};
	const pageStart = (currentPage - 1) * PAGE_SIZE;
	const pagedCatalogEntries = visibleCatalogEntries.slice(pageStart, pageStart + PAGE_SIZE);
	const pagedInstalledList = visibleInstalledList.slice(pageStart, pageStart + PAGE_SIZE);
	const searchLabel =
		viewMode === "markets"
			? "Search markets…"
			: viewMode === "browse"
				? "Search plugins…"
				: "Search installed plugins…";
	const reloading =
		viewMode === "markets"
			? marketsLoading
			: viewMode === "browse"
				? marketRefreshing || catalogLoading
				: installedLoading;
	const listLoading =
		viewMode === "markets" ? marketsLoading : viewMode === "browse" ? catalogLoading : installedLoading;

	return (
		<div className="plugins-market-panel">
			{headerActionsTarget &&
				createPortal(
					<>
						<button
							aria-label={t(reloading ? "Reloading…" : "Reload")}
							className="plugins-reload"
							disabled={!serverReady || reloading || !!marketRemovingId}
							onClick={
								viewMode === "markets"
									? loadMarkets
									: viewMode === "browse"
										? handleRefreshMarket
										: loadInstalled
							}
							type="button"
						>
							<ArrowsClockwise
								aria-hidden="true"
								className={reloading ? "plugins-spin" : undefined}
								size={iconSize.lg}
							/>
							{t("Reload")}
						</button>
						<button
							className="plugins-new-btn"
							disabled={!serverReady || !!marketRemovingId}
							onClick={() => {
								setAddMarketError(null);
								setAddMarketOpen(true);
							}}
							type="button"
						>
							<Plus aria-hidden="true" size={iconSize.lg} />
							<span>{t("Add Market")}</span>
						</button>
					</>,
					headerActionsTarget,
				)}
			<div className="plugins-list-controls plugins-installed-controls">
				<div className="plugins-search">
					<MagnifyingGlass aria-hidden="true" size={iconSize.xl} />
					<input
						aria-label={t(searchLabel)}
						placeholder={t(searchLabel)}
						type="search"
						onChange={(event) => {
							const value = event.target.value;
							if (viewMode === "markets") {
								setMarketQuery(value);
							} else if (viewMode === "browse") {
								setCatalogQuery(value);
								setCatalogPage(1);
							} else {
								setInstalledQuery(value);
								setInstalledPage(1);
							}
						}}
						value={viewMode === "markets" ? marketQuery : viewMode === "browse" ? catalogQuery : installedQuery}
					/>
				</div>
				{viewMode === "browse" ? (
					<MenuSelect<CatalogStatusFilter>
						ariaLabel={t("Filter by install state")}
						className="plugins-status-filter"
						menuAlign="end"
						value={catalogStatus}
						onChange={(value) => {
							setCatalogStatus(value);
							setCatalogPage(1);
						}}
						options={[
							{ value: "all", label: t("All install states") },
							{ value: "not-installed", label: t("Not installed") },
							{ value: "installed", label: t("Installed") },
							{ value: "update-available", label: t("Update available") },
						]}
					/>
				) : viewMode === "installed" ? (
					<MenuSelect<InstalledStatusFilter>
						ariaLabel={t("Filter by status")}
						className="plugins-status-filter"
						menuAlign="end"
						value={installedStatus}
						onChange={(value) => {
							setInstalledStatus(value);
							setInstalledPage(1);
						}}
						options={[
							{ value: "all", label: t("All statuses") },
							{ value: "enabled", label: t("Enabled") },
							{ value: "disabled", label: t("Disabled") },
						]}
					/>
				) : null}
			</div>
			<div className="plugins-market-navigation">
				{viewMode !== "markets" ? (
					<button
						className="plugins-market-back"
						onClick={() => {
							setViewMode("markets");
							setMarketError(null);
						}}
						type="button"
					>
						<ArrowLeft aria-hidden="true" size={iconSize.lg} />
						{t("Markets")}
					</button>
				) : (
					<span>{t("Markets")}</span>
				)}
				{viewMode === "browse" && (
					<span className="plugins-current-market" title={selectedMarket?.url}>
						{selectedMarket ? marketName(selectedMarket) : ""}
					</span>
				)}
				{viewMode === "installed" ? (
					<span>{t("Manage plugins")}</span>
				) : (
					<button className="plugins-manage-installed" onClick={() => setViewMode("installed")} type="button">
						{t("Manage plugins")}
						<span className="plugins-count-pill">{installedList.length}</span>
					</button>
				)}
			</div>
			{marketError && (
				<p className="mcp-dialog-error" role="alert">
					{marketError}
				</p>
			)}
			{viewMode === "markets" ? (
				<section className="plugins-full-list plugins-market-sources" aria-label={t("Markets")} ref={listRef}>
					{marketsLoading ? (
						<DelayedPlaceholder>
							<output className="status-paragraph plugins-catalog-message">{t("Loading markets…")}</output>
						</DelayedPlaceholder>
					) : marketError && markets.length === 0 ? null : visibleMarkets.length === 0 ? (
						<p className="plugins-catalog-message">
							{t(
								marketQuery
									? "No markets match your search."
									: "No markets added. Add a GitHub market to discover plugins.",
							)}
						</p>
					) : (
						visibleMarkets.map((market) => (
							<div className="plugins-source-row" key={market.id}>
								<button
									className="plugins-list-row plugins-source-open"
									disabled={!serverReady || !!marketRemovingId}
									onClick={() => handleSelectMarket(market.id)}
									type="button"
								>
									<span className="plugins-row-icon">
										<Package aria-hidden="true" size={iconSize.xl} />
									</span>
									<span className="plugins-row-copy">
										<strong>{marketName(market)}</strong>
										<small>{market.url}</small>
									</span>
									<CaretRight aria-hidden="true" size={iconSize.xl} />
								</button>
								<button
									aria-label={t("Remove market {{name}}", { name: marketName(market) })}
									title={t("Remove market; installed plugins are kept")}
									className="plugins-market-remove-btn"
									disabled={!serverReady || !!marketRemovingId}
									onClick={() => handleRemoveMarket(market.id)}
									type="button"
								>
									<Trash aria-hidden="true" size={iconSize.lg} />
								</button>
							</div>
						))
					)}
				</section>
			) : viewMode === "browse" ? (
				<>
					{/* Catalog List */}
					<div className="plugins-full-list" role="listbox" ref={listRef}>
						{catalogLoading ? (
							<DelayedPlaceholder>
								<output className="status-paragraph plugins-catalog-message">{t("Loading catalog…")}</output>
							</DelayedPlaceholder>
						) : catalogError ? (
							<div className="plugins-catalog-message" role="alert">
								<p>{catalogError}</p>
								<button onClick={() => selectedMarketId && loadCatalog(selectedMarketId)} type="button">
									{t("Retry")}
								</button>
							</div>
						) : visibleCatalogEntries.length === 0 ? (
							<p className="plugins-catalog-message">
								{t(
									catalogQuery || catalogStatus !== "all"
										? "No plugins match your search."
										: "No plugins available in this market.",
								)}
							</p>
						) : (
							pagedCatalogEntries.map((entry) => (
								<div className="plugins-list-row plugins-market-row" key={entry.id}>
									<span className="plugins-row-icon">
										<Package aria-hidden="true" size={iconSize.xl} />
									</span>
									<span className="plugins-row-copy">
										<strong>{entry.name}</strong>
										<small>{entry.description}</small>
									</span>
									<span className="plugins-row-meta">
										<span className="plugins-badge badge-format">{entry.formatHint}</span>
										{entry.installState === "installed" ? (
											<span className="plugins-badge badge-installed">{t("Installed")}</span>
										) : entry.installState === "update-available" ? (
											<span className="plugins-badge badge-update">{t("Update available")}</span>
										) : null}
										{!entry.sourceSupported && (
											<span className="plugins-badge badge-unsupported">{t("Unsupported")}</span>
										)}
									</span>
									<button
										className="plugins-inspect-action-btn"
										disabled={!serverReady}
										onClick={() => {
											if (entry.installedPluginId) openPluginDetail(entry.installedPluginId);
											else handleInspectEntry(entry);
										}}
										type="button"
									>
										{t(entry.installedPluginId ? "Manage" : "Inspect")}
									</button>
								</div>
							))
						)}
					</div>
				</>
			) : (
				<>
					{/* Installed List */}
					<div className="plugins-full-list" role="listbox" ref={listRef}>
						{installedLoading ? (
							<DelayedPlaceholder>
								<output className="status-paragraph plugins-catalog-message">
									{t("Loading installed plugins…")}
								</output>
							</DelayedPlaceholder>
						) : installedError ? (
							<div className="plugins-catalog-message" role="alert">
								<p>{installedError}</p>
								<button onClick={loadInstalled} type="button">
									{t("Retry")}
								</button>
							</div>
						) : visibleInstalledList.length === 0 ? (
							<p className="plugins-catalog-message">
								{t(
									installedQuery || installedStatus !== "all"
										? "No plugins match your search."
										: "No plugins installed yet.",
								)}
							</p>
						) : (
							pagedInstalledList.map((plugin) => (
								<div className="plugins-list-row plugins-installed-row" key={plugin.id}>
									<span className="plugins-row-icon">
										<Package aria-hidden="true" size={iconSize.xl} />
									</span>
									<span className="plugins-row-copy">
										<strong>{plugin.displayName || plugin.name}</strong>
										<small>
											{plugin.format} · commit {plugin.commit.slice(0, 7)}
										</small>
									</span>
									<span className="plugins-row-meta">
										<span className={`plugins-badge ${plugin.enabled ? "badge-enabled" : "badge-disabled"}`}>
											{t(plugin.enabled ? "Enabled" : "Disabled")}
										</span>
									</span>
									<div className="plugins-row-actions">
										<button
											className="plugins-toggle-btn"
											disabled={!serverReady || detailActionPending}
											onClick={() => handleToggleEnabled(plugin)}
											type="button"
										>
											{plugin.enabled ? (
												<XCircle aria-hidden="true" size={iconSize.lg} />
											) : (
												<CheckCircle aria-hidden="true" size={iconSize.lg} />
											)}
											{t(plugin.enabled ? "Disable" : "Enable")}
										</button>
										<button
											className="plugins-inspect-action-btn"
											disabled={!serverReady}
											onClick={() => openPluginDetail(plugin.id)}
											type="button"
										>
											{t("Manage")}
											<CaretRight aria-hidden="true" size={iconSize.md} />
										</button>
									</div>
								</div>
							))
						)}
					</div>
				</>
			)}

			{viewMode !== "markets" && !listLoading && totalPages > 1 ? (
				<PluginListPager onPage={setCurrentPage} page={currentPage} pages={totalPages} total={totalItems} />
			) : null}

			{/* Dialog: Add Market */}
			{addMarketOpen && (
				<AddMarketDialog
					error={addMarketError}
					onCancel={() => setAddMarketOpen(false)}
					onSubmit={handleAddMarket}
					pending={addMarketPending}
				/>
			)}

			{/* Dialog: Inspect & Install Plugin */}
			{inspectingEntry && (
				<InspectPluginDialog
					key={`${inspectingEntry.id}:${inspection?.inspectionId ?? "pending"}`}
					entry={inspectingEntry}
					error={inspectionError}
					inspection={inspection}
					installPending={installPending}
					installResult={installResult}
					loading={inspectionLoading}
					onClose={() => {
						setInspectingEntry(null);
						setInspection(null);
						setInstallResult(null);
					}}
					onInstall={handleInstall}
				/>
			)}

			{/* Dialog: Installed Plugin Detail & Management */}
			{detailPluginId && (
				<InstalledPluginDetailDialog
					detail={detailPlugin}
					error={detailError}
					loading={detailLoading}
					onCheckUpdate={() => handleCheckUpdate(detailPluginId)}
					onClose={closePluginDetail}
					onOpenHook={onOpenHook}
					onOpenMcp={onOpenMcp}
					onOpenSkill={onOpenSkill}
					onToggleEnabled={() => detailPlugin && handleToggleEnabled(detailPlugin.plugin)}
					onUninstall={() => detailPlugin && setRemoveConfirmPlugin(detailPlugin.plugin)}
					pending={detailActionPending || updateChecking}
					updateError={updateError}
					updateMessage={updateStatusMessage}
				/>
			)}

			{/* Dialog: Update Confirmation */}
			{updateInspection && (
				<UpdatePluginDialog
					error={updateError}
					onClose={() => setUpdateInspection(null)}
					onUpdate={handlePerformUpdate}
					pending={updatePending}
					updateInfo={updateInspection}
				/>
			)}

			{/* Dialog: Confirm Remove Plugin */}
			{removeConfirmPlugin && (
				<RemovePluginDialog
					error={removeError}
					onCancel={() => setRemoveConfirmPlugin(null)}
					onConfirm={() => handleRemovePlugin(removeConfirmPlugin)}
					pending={removePending}
					plugin={removeConfirmPlugin}
				/>
			)}
		</div>
	);
}
