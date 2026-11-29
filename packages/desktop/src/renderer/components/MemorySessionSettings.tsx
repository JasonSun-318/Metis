import type { SessionSummary } from "@metis/app-protocol";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { ChatCircle } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import {
	SettingsCard,
	SettingsNavRow,
	SettingsSearchField,
	SettingsSubViewHeader,
	SettingsSwitch,
} from "./SettingsPrimitives.tsx";

type MemorySessionApi = Pick<MetisDesktopApi, "listSessions" | "setSessionMemoryFlags">;

interface MemorySessionsState {
	readonly busy: string | null;
	readonly change: (sessionId: string, flag: "useMemory" | "contributeMemory", enabled: boolean) => Promise<void>;
	readonly error: string | null;
	readonly excludedCount: number;
	readonly retry: () => void;
	readonly sessions: readonly SessionSummary[] | null;
}

export function useMemorySessions(api: MemorySessionApi, serverReady: boolean): MemorySessionsState {
	const { t } = useTranslation();
	const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
	const [revision, setRevision] = useState(0);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const generation = useRef(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies(revision): Retry explicitly reloads conversation memory settings.
	useEffect(() => {
		const requestGeneration = ++generation.current;
		setSessions(null);
		setBusy(null);
		setError(null);
		if (!serverReady) return;
		void (async () => {
			const all = new Map<string, SessionSummary>();
			let afterSessionId: string | null = null;
			const cursors = new Set<string>();
			do {
				const result = await api.listSessions({
					includeArchived: true,
					limit: 200,
					...(afterSessionId ? { afterSessionId } : {}),
				});
				if (generation.current !== requestGeneration) return;
				for (const session of result.sessions) {
					if (!session.scheduled && !session.bot) all.set(session.sessionId, session);
				}
				afterSessionId = result.nextAfterSessionId;
				if (afterSessionId && cursors.has(afterSessionId)) throw new Error("Repeated session cursor");
				if (afterSessionId) cursors.add(afterSessionId);
			} while (afterSessionId);
			setSessions([...all.values()]);
		})().catch(() => {
			if (generation.current === requestGeneration) setError(t("Couldn’t load conversations. Try again."));
		});
		return () => {
			generation.current += 1;
		};
	}, [api, serverReady, revision, t]);

	const change = async (sessionId: string, flag: "useMemory" | "contributeMemory", enabled: boolean) => {
		const requestGeneration = generation.current;
		setBusy(sessionId);
		setError(null);
		try {
			const next = await api.setSessionMemoryFlags({ sessionId, requestId: crypto.randomUUID(), [flag]: enabled });
			if (generation.current === requestGeneration) {
				setSessions(
					(current) =>
						current?.map((session) => (session.sessionId === sessionId ? { ...session, ...next } : session)) ??
						null,
				);
			}
		} catch {
			if (generation.current === requestGeneration) {
				setError(t("Couldn’t update this conversation. Its settings were not changed here."));
			}
		} finally {
			if (generation.current === requestGeneration) setBusy(null);
		}
	};

	const excludedCount =
		sessions?.filter((session) => session.useMemory === false || session.contributeMemory === false).length ?? 0;

	return {
		busy,
		change,
		error,
		excludedCount,
		retry: () => setRevision((value) => value + 1),
		sessions,
	};
}

export function MemorySessionsView({
	currentSessionId,
	onBack,
	serverReady,
	state,
}: {
	readonly currentSessionId?: string;
	readonly onBack: () => void;
	readonly serverReady: boolean;
	readonly state: MemorySessionsState;
}) {
	const { t } = useTranslation();
	const [exceptionsOnly, setExceptionsOnly] = useState(false);
	const [query, setQuery] = useState("");
	const [visibleCount, setVisibleCount] = useState(50);
	const { busy, change, error, excludedCount, retry, sessions } = state;

	const nameOf = (session: SessionSummary) => session.name?.trim() || t("Untitled conversation");
	const search = query.trim().toLocaleLowerCase();
	const filtered =
		sessions
			?.filter((session) => !exceptionsOnly || session.useMemory === false || session.contributeMemory === false)
			.filter((session) =>
				`${nameOf(session)} ${session.cwdOrigin === "managed" ? "" : (session.cwd ?? "")} ${session.sessionId}`
					.toLocaleLowerCase()
					.includes(search),
			) ?? [];

	return (
		<div className="settings-page memory-page model-subview" data-memory-view="sessions" data-settings-layout="wide">
			<SettingsSubViewHeader
				backAriaLabel={t("Back to memory")}
				backLabel={t("Memory")}
				busy={busy !== null}
				onBack={onBack}
				title={t("Conversation memory")}
				trailing={
					sessions ? (
						<span className="settings-status-pill">
							{t("{{count}} with exceptions", { count: excludedCount })}
						</span>
					) : null
				}
			/>

			<div className="memory-session-toolbar">
				<SettingsSearchField
					ariaLabel={t("Search conversations by name or project")}
					clearLabel={t("Clear search")}
					onChange={(value) => {
						setQuery(value);
						setVisibleCount(50);
					}}
					placeholder={t("Search conversations by name or project")}
					value={query}
				/>
				<fieldset aria-label={t("Filter conversations")} className="settings-segmented memory-scope-segmented">
					<button aria-pressed={!exceptionsOnly} onClick={() => setExceptionsOnly(false)} type="button">
						{t("All conversations")}
					</button>
					<button aria-pressed={exceptionsOnly} onClick={() => setExceptionsOnly(true)} type="button">
						{t("With exceptions")}
					</button>
				</fieldset>
			</div>

			{error ? (
				<div className="memory-info-banner" role="alert">
					<span>{error}</span>
					{sessions === null ? (
						<button className="settings-secondary-button" disabled={!serverReady} onClick={retry} type="button">
							{t("Retry")}
						</button>
					) : null}
				</div>
			) : null}

			{sessions === null ? (
				!error ? (
					<output className="status-paragraph">{t(serverReady ? "Loading…" : "Waiting for connection…")}</output>
				) : null
			) : filtered.length === 0 ? (
				<SettingsCard className="memory-empty-state">
					<ChatCircle aria-hidden="true" size={iconSize.xl} />
					<strong>{t("No matching conversations")}</strong>
				</SettingsCard>
			) : (
				<SettingsCard>
					<ul className="memory-session-list">
						{filtered.slice(0, visibleCount).map((session) => {
							const name = nameOf(session);
							return (
								<li className="memory-session-row" key={session.sessionId}>
									<header className="memory-session-heading">
										<span className="memory-session-icon">
											<ChatCircle aria-hidden="true" size={iconSize.lg} />
										</span>
										<div className="memory-session-identity">
											<strong>{name}</strong>
											<span title={session.cwd ?? undefined}>
												{session.cwdOrigin === "managed" || !session.cwd ? t("No project") : session.cwd}
											</span>
										</div>
										<div className="memory-session-badges">
											{session.sessionId === currentSessionId ? (
												<span className="settings-status-pill is-accent">{t("Current conversation")}</span>
											) : null}
											{session.archived ? (
												<span className="settings-status-pill">{t("Archived")}</span>
											) : null}
										</div>
									</header>
									<div className="memory-session-options">
										{(
											[
												{ flag: "useMemory", label: "Use saved memories" },
												{ flag: "contributeMemory", label: "Save new memories" },
											] as const
										).map(({ flag, label }) => (
											<div className="memory-session-option" key={flag}>
												<span>{t(label)}</span>
												<SettingsSwitch
													checked={session[flag] !== false}
													disabled={!serverReady || busy !== null}
													id={`session-${session.sessionId}-${flag}`}
													label={t(
														flag === "useMemory"
															? "Use saved memories: {{name}}"
															: "Save new memories: {{name}}",
														{ name },
													)}
													onChange={(checked) => void change(session.sessionId, flag, checked)}
												/>
											</div>
										))}
									</div>
									<footer className="memory-session-meta">
										<span>{new Date(session.createdAt).toLocaleString()}</span>
										{busy === session.sessionId ? <output>{t("Saving…")}</output> : null}
									</footer>
								</li>
							);
						})}
					</ul>
				</SettingsCard>
			)}

			{filtered.length > visibleCount ? (
				<button
					className="settings-secondary-button"
					onClick={() => setVisibleCount((count) => count + 50)}
					type="button"
				>
					{t("Show more")}
				</button>
			) : null}
		</div>
	);
}

/** Standalone entry wrapper (used directly in isolated tests; MemorySettingsPanel drills inline via MemorySessionsView). */
export function MemorySessionSettings({
	api,
	serverReady,
	currentSessionId,
}: {
	readonly api: MemorySessionApi;
	readonly serverReady: boolean;
	readonly currentSessionId?: string;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const state = useMemorySessions(api, serverReady);

	if (open) {
		return (
			<MemorySessionsView
				currentSessionId={currentSessionId}
				onBack={() => setOpen(false)}
				serverReady={serverReady}
				state={state}
			/>
		);
	}

	return (
		<SettingsNavRow
			ariaLabel={t("Conversation memory")}
			className="memory-manage-row"
			icon={<ChatCircle size={iconSize.lg} />}
			id="memory-sessions"
			meta={state.sessions ? t("{{count}} with exceptions", { count: state.excludedCount }) : t("Loading…")}
			onClick={() => setOpen(true)}
			title={t("Conversation memory")}
		/>
	);
}
