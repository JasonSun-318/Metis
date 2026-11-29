import type { ModelSettingsView, PermissionPresetView, SessionSnapshot, SessionSummary } from "@metis/app-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import type { GeneralPreferences } from "../general-preferences.ts";
import type { DesktopUpdateControls } from "../hooks/use-desktop-update.ts";
import {
	Archive,
	Browser,
	Database,
	GearSix,
	Robot,
	ShieldCheck,
	Sparkles,
	TuningSquare,
	UserCircle,
	X,
} from "../icons.tsx";
import type { AppTheme } from "../theme.ts";
import { iconSize } from "../ui/icon-size.ts";
import type { WorkMode } from "../work-mode.ts";
import { AgentTypesSettingsPanel } from "./AgentTypesSettingsPanel.tsx";
import { ArchivedConversationsPanel } from "./ArchivedConversationsPanel.tsx";
import { BrowserSettingsPanel } from "./BrowserSettingsPanel.tsx";
import { trapDialogTab } from "./dialog-focus.ts";
import { GeneralPanel } from "./GeneralPanel.tsx";
import { MemorySettingsPanel } from "./MemorySettingsPanel.tsx";
import { ModelSettingsPanel } from "./ModelSettingsPanel.tsx";
import { PermissionSettingsPanel } from "./PermissionSettingsPanel.tsx";
import { PersonalizationPanel } from "./PersonalizationPanel.tsx";
import { ProfilePanel } from "./ProfilePanel.tsx";
import { SettingsDiscardDialog } from "./SettingsPrimitives.tsx";

type SettingsPage =
	| "profile"
	| "general"
	| "model"
	| "personalization"
	| "memory"
	| "agentTypes"
	| "permissions"
	| "browser"
	| "usage"
	| "archived";

export function SettingsDialog({
	api,
	closeDelayMs,
	desktopUpdate,
	workMode = "chat",
	onWorkModeChange,
	generalPreferences,
	onClose,
	onDeleteSession,
	onDeleteAgent,
	onRestoreConversation,
	onGeneralPreferencesChange,
	onThemeChange,
	serverReady,
	sessionId,
	permissionPreset,
	permissionRuleFocus,
	focusImageGeneration = false,
	sandboxHealth,
	sessionCwd,
	sessionTitle,
	theme,
}: {
	readonly api: MetisDesktopApi;
	readonly closeDelayMs?: number;
	readonly desktopUpdate?: DesktopUpdateControls;
	readonly workMode?: WorkMode;
	readonly onWorkModeChange?: (mode: WorkMode) => void;
	readonly generalPreferences: GeneralPreferences;
	readonly onClose: () => void;
	readonly onDeleteSession?: (session: SessionSummary) => Promise<void>;
	readonly onDeleteAgent?: (rootSessionId: string, agentId: string) => Promise<void>;
	readonly onRestoreConversation?: (session: SessionSummary, agentId?: string) => Promise<void>;
	readonly onGeneralPreferencesChange: (preferences: GeneralPreferences) => void;
	readonly onThemeChange: (theme: AppTheme) => void;
	readonly serverReady: boolean;
	readonly sessionId?: string;
	readonly permissionPreset?: PermissionPresetView;
	readonly permissionRuleFocus?: { readonly id: string; readonly scope?: string } | null;
	readonly focusImageGeneration?: boolean;
	readonly sandboxHealth?: SessionSnapshot["sandboxHealth"];
	readonly sessionCwd?: string | null;
	readonly sessionTitle?: string;
	readonly theme: AppTheme;
}) {
	const { t } = useTranslation();
	const [page, setPage] = useState<SettingsPage>(
		permissionRuleFocus ? "permissions" : focusImageGeneration ? "model" : "general",
	);
	const [closing, setClosing] = useState(false);
	const [imageGenerationFocusPending, setImageGenerationFocusPending] = useState(focusImageGeneration);
	const [dirty, setDirty] = useState(false);
	const [pendingDestination, setPendingDestination] = useState<SettingsPage | "close" | null>(null);
	const dialogRef = useRef<HTMLDivElement>(null);
	const firstNavRef = useRef<HTMLButtonElement>(null);
	const pageScrollRef = useRef<HTMLDivElement>(null);
	const modelSettingsRef = useRef<ModelSettingsView | null>(null);
	const cacheModelSettings = useCallback((settings: ModelSettingsView) => {
		modelSettingsRef.current = settings;
	}, []);
	const closingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const delay =
		closeDelayMs ??
		((globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV === "test" ? 0 : 160);

	const finishClose = useCallback(() => {
		if (closing) return;
		setClosing(true);
		if (delay <= 0) {
			onClose();
			return;
		}
		closingTimerRef.current = setTimeout(onClose, delay);
	}, [closing, delay, onClose]);
	const triggerClose = useCallback(() => {
		if (dirty) setPendingDestination("close");
		else finishClose();
	}, [dirty, finishClose]);
	const navigate = (target: SettingsPage) => {
		if (target === page) return;
		if (dirty) setPendingDestination(target);
		else setPage(target);
	};
	useEffect(() => {
		firstNavRef.current?.focus();
	}, []);
	useEffect(() => {
		if (permissionRuleFocus) setPage("permissions");
	}, [permissionRuleFocus]);
	useEffect(() => {
		if (page !== "model") setImageGenerationFocusPending(false);
	}, [page]);

	useEffect(() => {
		return () => {
			if (closingTimerRef.current) {
				clearTimeout(closingTimerRef.current);
			}
		};
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies(page): Changing the settings page resets its scroll position.
	useEffect(() => {
		if (pageScrollRef.current) pageScrollRef.current.scrollTop = 0;
	}, [page]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented) return;
			if (dialogRef.current?.querySelector("dialog[open]")) return;
			if (document.querySelector('.modal-backdrop > [aria-modal="true"]')) return;
			if (event.key === "Escape") {
				event.preventDefault();
				triggerClose();
				return;
			}
			if (dialogRef.current) trapDialogTab(event, dialogRef.current);
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [triggerClose]);

	const pages = [
		{ id: "general" as const, label: "General", icon: GearSix },
		{ id: "profile" as const, label: "Profile", icon: UserCircle },
		{ id: "model" as const, label: "Model", icon: Sparkles },
		{ id: "personalization" as const, label: "Personalization", icon: TuningSquare },
		{ id: "memory" as const, label: "Memory", icon: Database },
		{ id: "agentTypes" as const, label: "Agent types", icon: Robot },
		{ id: "permissions" as const, label: "Permissions", icon: ShieldCheck },
		{ id: "browser" as const, label: "Browser", icon: Browser },
		{ id: "archived" as const, label: "Archived conversations", icon: Archive },
	];
	const activePageId = page === "usage" ? "profile" : page;
	const activePage = pages.find((item) => item.id === activePageId) ?? pages[0]!;

	return (
		<div
			className={`settings-backdrop ${closing ? "is-closing" : ""}`}
			onPointerDown={(e) => {
				if (e.target === e.currentTarget) triggerClose();
			}}
		>
			<div
				aria-label={t("Settings")}
				aria-modal="true"
				className="settings-dialog"
				data-active-page={activePageId}
				data-platform={api.platform}
				ref={dialogRef}
				role="dialog"
			>
				<aside className="settings-navigation" data-platform={api.platform}>
					<div className="settings-navigation-header">
						<h2>{t("Settings")}</h2>
					</div>
					<nav aria-label={t("Settings pages")}>
						{pages.map(({ id, label, icon: Icon }, index) => {
							const isActive = page === id || (id === "profile" && page === "usage");
							return (
								<button
									aria-current={isActive ? "page" : undefined}
									className={`settings-nav-item ${isActive ? "active" : ""}`}
									data-settings-page={id}
									key={id}
									onClick={() => {
										navigate(id);
									}}
									onKeyDown={(event) => {
										const nextIndex =
											event.key === "ArrowDown" || event.key === "ArrowRight"
												? (index + 1) % pages.length
												: event.key === "ArrowUp" || event.key === "ArrowLeft"
													? (index + pages.length - 1) % pages.length
													: event.key === "Home"
														? 0
														: event.key === "End"
															? pages.length - 1
															: null;
										if (nextIndex === null) return;
										event.preventDefault();
										const targetPage = pages[nextIndex]!;
										navigate(targetPage.id);
										event.currentTarget.parentElement
											?.querySelectorAll<HTMLButtonElement>("button")
											[nextIndex]?.focus();
									}}
									ref={id === "general" ? firstNavRef : undefined}
									type="button"
								>
									<Icon aria-hidden="true" size={iconSize.lg} />
									<span>{t(label)}</span>
								</button>
							);
						})}
					</nav>
				</aside>
				<div className="settings-main">
					<header className="settings-main-header">
						<div className="settings-main-header-content">
							<div className="settings-main-heading">
								<h1>{t(activePage.label)}</h1>
							</div>
							<button
								aria-label={t("Close settings")}
								className="settings-close-button"
								onClick={triggerClose}
								title={t("Close settings")}
								type="button"
							>
								<X aria-hidden="true" size={iconSize.lg} />
							</button>
						</div>
					</header>
					<div className={`settings-page-scroll settings-page-scroll-${page}`} ref={pageScrollRef}>
						<div className="settings-page-mount">
							{page === "general" ? (
								<GeneralPanel
									workMode={workMode}
									onWorkModeChange={onWorkModeChange}
									api={api}
									desktopUpdate={desktopUpdate}
									generalPreferences={generalPreferences}
									onDirtyChange={setDirty}
									onGeneralPreferencesChange={onGeneralPreferencesChange}
									onThemeChange={onThemeChange}
									serverReady={serverReady}
									theme={theme}
								/>
							) : null}
							{page === "model" ? (
								<ModelSettingsPanel
									api={api}
									focusImageGeneration={imageGenerationFocusPending}
									initialSettings={modelSettingsRef.current ?? undefined}
									onSettingsChange={cacheModelSettings}
									onDirtyChange={setDirty}
									serverReady={serverReady}
								/>
							) : null}
							{page === "personalization" ? (
								<PersonalizationPanel onDirtyChange={setDirty} api={api} serverReady={serverReady} />
							) : null}
							{page === "memory" ? (
								<MemorySettingsPanel
									api={api}
									onDirtyChange={setDirty}
									serverReady={serverReady}
									sessionId={sessionId}
									theme={theme === "light" ? "light" : "dark"}
								/>
							) : null}
							{page === "agentTypes" ? (
								<AgentTypesSettingsPanel api={api} onDirtyChange={setDirty} serverReady={serverReady} />
							) : null}
							{page === "permissions" ? (
								<PermissionSettingsPanel
									api={api}
									desktopUpdate={desktopUpdate}
									focusRuleId={permissionRuleFocus?.id}
									focusRuleScope={permissionRuleFocus?.scope}
									onOpenBrowserSettings={() => setPage("browser")}
									permissionPreset={permissionPreset}
									sandboxHealth={sandboxHealth}
									serverReady={serverReady}
									sessionCwd={sessionCwd}
									sessionId={sessionId}
									sessionTitle={sessionTitle}
								/>
							) : null}
							{page === "archived" ? (
								<ArchivedConversationsPanel
									api={api}
									serverReady={serverReady}
									onDeleteSession={onDeleteSession}
									onDeleteAgent={onDeleteAgent}
									onRestoreConversation={onRestoreConversation}
								/>
							) : null}
							{page === "browser" ? <BrowserSettingsPanel api={api} /> : null}
							{page === "profile" || page === "usage" ? (
								<ProfilePanel
									api={api}
									initialTab={page === "usage" ? "usage" : "activity"}
									onTabChange={() => {
										if (pageScrollRef.current) pageScrollRef.current.scrollTop = 0;
									}}
									serverReady={serverReady}
								/>
							) : null}
						</div>
					</div>
				</div>
				<SettingsDiscardDialog
					copy={t("Your changes have not been saved. Keep editing to save them, or discard them to leave.")}
					discardLabel={t("Discard changes")}
					keepLabel={t("Keep editing")}
					onDiscard={() => {
						const target = pendingDestination;
						setPendingDestination(null);
						setDirty(false);
						if (target === "close") finishClose();
						else if (target) setPage(target);
					}}
					onKeep={() => setPendingDestination(null)}
					open={pendingDestination !== null}
					title={t("Unsaved changes")}
				/>
			</div>
		</div>
	);
}
