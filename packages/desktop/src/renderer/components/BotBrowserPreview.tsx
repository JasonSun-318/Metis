import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { ArrowsIn, ArrowsOut, CircleNotch, Globe } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import type { BrowserTab } from "../workspace-tabs.ts";
import { trapDialogTab } from "./dialog-focus.ts";

function previewHost(url: string): string {
	if (!url) return "";
	try {
		return new URL(url).hostname.replace(/^www\./iu, "");
	} catch {
		return url;
	}
}

export function BotBrowserPreview({
	api,
	tab,
	paused,
	onExpand,
}: {
	readonly api: Pick<MetisDesktopApi, "captureBrowserPreview">;
	readonly tab: BrowserTab;
	readonly paused: boolean;
	readonly onExpand: () => void;
}) {
	const { t } = useTranslation();
	const [frame, setFrame] = useState<{ url: string; image: string | null }>();
	const { sessionId, id: browserId, url, title, controlState, loading } = tab;
	const image = frame?.url === url ? frame.image : undefined;
	const host = previewHost(url);
	// A navigation can change the title after the first frame has been painted.
	// biome-ignore lint/correctness/useExhaustiveDependencies(title): Recapture when Chromium publishes the loaded page title.
	useEffect(() => {
		if (paused || !url) return;
		let active = true;
		let timer: ReturnType<typeof setTimeout>;
		const capture = async () => {
			let captured: string | null;
			try {
				captured = await api.captureBrowserPreview({ sessionId, browserId });
			} catch {
				captured = null;
			}
			if (!active) return;
			setFrame((previous) => (captured === null && previous?.url === url ? previous : { url, image: captured }));
			const delay = captured && !loading && controlState !== "agent" ? 20_000 : 3_000;
			timer = setTimeout(capture, delay);
		};
		void capture();
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [api, browserId, controlState, loading, paused, sessionId, title, url]);
	return (
		<div className="bot-browser-preview-card" data-control={controlState} data-loading={loading ? "true" : undefined}>
			<button
				className="bot-browser-preview"
				type="button"
				aria-label={t("Expand {{page}}", { page: title })}
				onClick={onExpand}
			>
				<span>
					{image ? (
						<img src={image} alt="" />
					) : (
						<>
							<Globe size={iconSize.xl} />
							{image === null && t("Preview unavailable")}
						</>
					)}
				</span>
				<strong>{title}</strong>
			</button>
			<div className="bot-browser-preview-overlay" aria-hidden="true">
				{controlState === "agent" && (
					<span className="bot-browser-live-pill">
						<i />
						{t("Bot controlling")}
					</span>
				)}
				<span className="bot-browser-hover-pill">
					<ArrowsOut size={iconSize.sm} />
					{t("Expand & take over")}
				</span>
			</div>
			{(host || loading) && (
				<div className="bot-browser-preview-meta" aria-hidden="true">
					<Globe size={iconSize.sm} />
					<span>{loading && !host ? t("Loading…") : host}</span>
				</div>
			)}
		</div>
	);
}

export function BotBrowserEmpty() {
	const { t } = useTranslation();
	return (
		<div className="bot-browser-empty">
			<Globe aria-hidden="true" size={iconSize.xl} />
			<span>{t("Opening browser…")}</span>
		</div>
	);
}

function ChromeTabIcon({ faviconUrl, loading }: { readonly faviconUrl?: string | null; readonly loading?: boolean }) {
	const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
	if (loading) {
		return <CircleNotch aria-hidden="true" className="bot-chrome-tab-icon is-spinning" size={iconSize.sm} />;
	}
	if (faviconUrl && brokenUrl !== faviconUrl) {
		return <img alt="" className="bot-chrome-favicon" onError={() => setBrokenUrl(faviconUrl)} src={faviconUrl} />;
	}
	return <Globe aria-hidden="true" className="bot-chrome-tab-icon" size={iconSize.sm} />;
}

export function ExpandedBotBrowser({
	open = true,
	title,
	tabs,
	activeTabId,
	controlState,
	onSelectTab,
	children,
	onBack,
}: {
	readonly open?: boolean;
	readonly title: string;
	readonly tabs?: readonly Pick<BrowserTab, "id" | "title" | "faviconUrl" | "loading">[];
	readonly activeTabId?: string;
	readonly controlState?: BrowserTab["controlState"];
	readonly onSelectTab?: (tabId: string) => void;
	readonly children: ReactNode;
	readonly onBack: () => void;
}) {
	const { t } = useTranslation();
	const dialog = useRef<HTMLElement>(null);
	const back = useRef<HTMLButtonElement>(null);
	const onBackRef = useRef(onBack);
	onBackRef.current = onBack;
	const openingFocus = useRef<HTMLElement | null>(null);
	const displayTabs =
		tabs && tabs.length > 0 ? tabs : [{ id: activeTabId ?? "active", title, faviconUrl: null, loading: false }];
	const resolvedActiveId =
		activeTabId && displayTabs.some((tab) => tab.id === activeTabId) ? activeTabId : displayTabs[0]!.id;

	useLayoutEffect(() => {
		if (!open) return;
		openingFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const node = dialog.current;
		queueMicrotask(() => {
			if (node?.isConnected) back.current?.focus();
		});
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || node?.querySelector("dialog[open]")) return;
			if (event.key === "Escape") {
				if (
					node?.querySelector('[aria-haspopup][aria-expanded="true"]') ||
					(event.target instanceof Element && event.target.closest('[role="listbox"], [role="menu"]'))
				)
					return;
				event.preventDefault();
				onBackRef.current();
				return;
			}
			if (node) trapDialogTab(event, node);
		};
		node?.addEventListener("keydown", onKeyDown);
		return () => {
			node?.removeEventListener("keydown", onKeyDown);
			if (openingFocus.current?.isConnected) openingFocus.current.focus();
			openingFocus.current = null;
		};
	}, [open]);

	return (
		<div
			className={open ? "modal-backdrop" : "bot-browser-host"}
			hidden={!open}
			onPointerDown={(event) => {
				if (open && event.target === event.currentTarget) {
					event.preventDefault();
					onBackRef.current();
				}
			}}
		>
			<section
				{...(open
					? { "aria-labelledby": "expanded-browser-title", "aria-modal": "true" as const, role: "dialog" }
					: {})}
				className="bot-expanded-browser"
				ref={dialog}
			>
				{open && (
					<header className="bot-chrome-tabstrip">
						<div className="bot-chrome-tabs">
							{displayTabs.map((tab) =>
								tab.id === resolvedActiveId ? (
									<div className="bot-chrome-tab" data-active="true" key={tab.id}>
										<ChromeTabIcon faviconUrl={tab.faviconUrl} loading={tab.loading} />
										<h2 id="expanded-browser-title" title={tab.title}>
											{tab.title}
										</h2>
									</div>
								) : (
									<button
										className="bot-chrome-tab"
										key={tab.id}
										onClick={() => onSelectTab?.(tab.id)}
										title={tab.title}
										type="button"
									>
										<ChromeTabIcon faviconUrl={tab.faviconUrl} loading={tab.loading} />
										<span>{tab.title}</span>
									</button>
								),
							)}
						</div>
						<div className="bot-chrome-actions">
							{controlState === "agent" && (
								<span className="bot-chrome-live-pill">
									<i aria-hidden="true" />
									{t("Bot controlling")}
								</span>
							)}
							<button
								aria-label={t("Back to browser previews")}
								className="bot-chrome-exit-btn"
								onClick={onBack}
								ref={back}
								title={t("Back to browser previews")}
								type="button"
							>
								<ArrowsIn aria-hidden="true" size={iconSize.sm} />
								<span>{t("Exit takeover")}</span>
							</button>
						</div>
					</header>
				)}
				<div className="bot-chrome-card">{children}</div>
			</section>
		</div>
	);
}
