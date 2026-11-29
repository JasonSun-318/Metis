import type { UsageDailyView, UsageRangeDays, UsageSummaryView } from "@metis/app-protocol";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { localeForIntl } from "../i18n.ts";
import { ChartBar, Rows } from "../icons.tsx";
import { cachedSettingsView, rememberSettingsView, useDelayedLoading } from "../settings-async.ts";
import { iconSize } from "../ui/icon-size.ts";

type UsageDisplay = "chart" | "table";

const RANGE_DAYS = [7, 30, 90] as const;

function usageCacheKey(rangeDays: UsageRangeDays): string {
	return `usage:${rangeDays}`;
}

function dayTotal(day: UsageDailyView): number {
	return day.totalTokens;
}

export function UsagePanel({
	api,
	serverReady,
}: {
	readonly api: Pick<MetisDesktopApi, "getUsage">;
	readonly serverReady: boolean;
}) {
	const { t, i18n } = useTranslation();
	const locale = localeForIntl(i18n.resolvedLanguage);
	const [request, setRequest] = useState<{ rangeDays: UsageRangeDays; retryNonce: number }>({
		rangeDays: 30,
		retryNonce: 0,
	});
	const rangeDays = request.rangeDays;
	const [display, setDisplay] = useState<UsageDisplay>("chart");
	const [usage, setUsage] = useState<UsageSummaryView | null>(
		cachedSettingsView<UsageSummaryView>(api, usageCacheKey(request.rangeDays)) ?? null,
	);
	const [hovered, setHovered] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	const activeSelectedRef = useRef<UsageDailyView | null>(null);
	const activeLeftRef = useRef<number>(50);
	const compact = useMemo(
		() => new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }),
		[locale],
	);
	const full = useMemo(() => new Intl.NumberFormat(locale), [locale]);
	const date = useMemo(() => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }), [locale]);

	const selectRange = (days: UsageRangeDays) => {
		if (days === rangeDays) return;
		setRequest((current) => ({ rangeDays: days, retryNonce: current.retryNonce }));
		setUsage(null);
		setHovered(null);
		setError(null);
		activeSelectedRef.current = null;
		activeLeftRef.current = 50;
	};
	const rangeControl = (
		<fieldset aria-label={t("Usage range")} className="control-group settings-segmented">
			{RANGE_DAYS.map((days) => (
				<button aria-pressed={rangeDays === days} key={days} onClick={() => selectRange(days)} type="button">
					{t("{{count}}d", { count: days })}
				</button>
			))}
		</fieldset>
	);
	const rangeToolbar = <div className="usage-toolbar">{rangeControl}</div>;

	useEffect(() => {
		if (!serverReady) return;
		let current = true;
		setError(null);
		setUsage(cachedSettingsView<UsageSummaryView>(api, usageCacheKey(request.rangeDays)) ?? null);
		setHovered(null);
		activeSelectedRef.current = null;
		activeLeftRef.current = 50;
		void api.getUsage({ rangeDays: request.rangeDays }).then(
			(result) => {
				if (current) {
					rememberSettingsView(api, usageCacheKey(request.rangeDays), result);
					setUsage(result);
					setHovered(null);
				}
			},
			(cause) => {
				if (current) setError(cause instanceof Error ? cause.message : t("Usage could not be loaded."));
			},
		);
		return () => {
			current = false;
		};
	}, [api, request, serverReady, t]);

	const showLoadingPlaceholder = useDelayedLoading(!usage && !error);
	if (!usage && !error)
		return (
			<>
				{rangeToolbar}
				{showLoadingPlaceholder ? (
					<output aria-label={t("Loading usage")} className="status-block settings-loading" />
				) : null}
			</>
		);
	if (!usage)
		return (
			<>
				{rangeToolbar}
				<div className="settings-inline-error" role="alert">
					<p>{error}</p>
					<button
						className="settings-secondary-button"
						onClick={() => setRequest((current) => ({ ...current, retryNonce: current.retryNonce + 1 }))}
						type="button"
					>
						{t("Retry")}
					</button>
				</div>
			</>
		);
	const peak = Math.max(1, ...usage.daily.map(dayTotal));
	const avgDailyTokens = usage.daily.length > 0 ? Math.round(usage.totalTokens / usage.daily.length) : 0;
	const selected = hovered === null ? null : (usage.daily[hovered] ?? null);
	if (selected && usage.daily.length > 0) {
		activeSelectedRef.current = selected;
		activeLeftRef.current = Math.min(88, Math.max(12, ((hovered! + 0.5) / usage.daily.length) * 100));
	}
	const displaySelected = selected ?? activeSelectedRef.current;
	const displayLeft =
		selected && usage.daily.length > 0
			? Math.min(88, Math.max(12, ((hovered! + 0.5) / usage.daily.length) * 100))
			: activeLeftRef.current;
	const compositionTotal = Math.max(
		1,
		usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
	);
	const compositionSegments = [
		{ kind: "input", value: usage.inputTokens },
		{ kind: "output", value: usage.outputTokens },
		{ kind: "cacheRead", value: usage.cacheReadTokens },
		{ kind: "cacheWrite", value: usage.cacheWriteTokens },
	].filter((segment) => segment.value > 0);
	return (
		<section className="settings-page usage-page" data-settings-layout="wide">
			<section className="usage-kpi-strip" aria-label={t("Usage summary")}>
				<div>
					<span>{t("Total Tokens")}</span>
					<strong>{compact.format(usage.totalTokens)}</strong>
				</div>
				<div>
					<span>{t("Sessions")}</span>
					<strong>{full.format(usage.sessionCount)}</strong>
				</div>
				<div>
					<span>{t("Daily average")}</span>
					<strong>{compact.format(avgDailyTokens)}</strong>
				</div>
			</section>

			<section className="settings-card usage-chart-card">
				<header className="usage-chart-header">
					<h2>{t("Tokens per day")}</h2>
					<div className="usage-chart-header-controls">
						{rangeControl}
						<fieldset aria-label={t("Usage view")} className="control-group usage-view-toggle">
							<button
								aria-label={t("Chart view")}
								aria-pressed={display === "chart"}
								onClick={() => setDisplay("chart")}
								type="button"
							>
								<ChartBar aria-hidden="true" size={iconSize.xl} />
							</button>
							<button
								aria-label={t("Table view")}
								aria-pressed={display === "table"}
								onClick={() => setDisplay("table")}
								type="button"
							>
								<Rows aria-hidden="true" size={iconSize.xl} />
							</button>
						</fieldset>
					</div>
				</header>
				{display === "chart" ? (
					<div className="usage-chart-wrap">
						<div
							aria-label={t("Daily token chart")}
							className="usage-chart"
							key={rangeDays}
							onMouseLeave={() => setHovered(null)}
							onPointerLeave={() => setHovered(null)}
							role="img"
						>
							{usage.daily.map((day, index) => (
								<span
									role="img"
									aria-label={t("{{date}}: {{tokens}} Tokens", {
										date: date.format(new Date(`${day.date}T12:00:00`)),
										tokens: full.format(dayTotal(day)),
									})}
									className={`usage-bar ${hovered === index ? "active" : ""}`}
									key={day.date}
									onMouseEnter={() => setHovered(index)}
									onPointerEnter={() => setHovered(index)}
									style={{ "--bar-index": index } as CSSProperties}
								>
									<i className="total" style={{ height: `${(dayTotal(day) / peak) * 100}%` }} />
								</span>
							))}
						</div>
						<div className="usage-chart-axis">
							<span>{date.format(new Date(`${usage.daily[0]!.date}T12:00:00`))}</span>
							<span>
								{date.format(new Date(`${usage.daily[Math.floor(usage.daily.length / 2)]!.date}T12:00:00`))}
							</span>
							<span>{date.format(new Date(`${usage.daily.at(-1)!.date}T12:00:00`))}</span>
						</div>
						{displaySelected ? (
							<output
								className={`status-block ${`usage-tooltip ${hovered !== null && selected !== null ? "is-visible" : ""}`}`}
								style={{ left: `${displayLeft}%` }}
							>
								<strong>{date.format(new Date(`${displaySelected.date}T12:00:00`))}</strong>
								<span>
									<i className="total" />
									{full.format(dayTotal(displaySelected))} {t("Total")}
								</span>
							</output>
						) : null}
					</div>
				) : (
					<div className="usage-table-wrap">
						<table>
							<thead>
								<tr>
									<th>{t("Date")}</th>
									<th>{t("Total")}</th>
								</tr>
							</thead>
							<tbody>
								{[...usage.daily].reverse().map((day) => (
									<tr key={day.date}>
										<td>{date.format(new Date(`${day.date}T12:00:00`))}</td>
										<td>{full.format(dayTotal(day))}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<div className="usage-details-grid">
				<section className="settings-card usage-detail-card">
					<h2>{t("Token composition")}</h2>
					{compositionSegments.length > 0 ? (
						<div aria-hidden="true" className="usage-composition-bar">
							{compositionSegments.map((segment) => (
								<span
									data-kind={segment.kind}
									key={segment.kind}
									style={{ width: `${(segment.value / compositionTotal) * 100}%` }}
								/>
							))}
						</div>
					) : null}
					<dl>
						<div>
							<dt>{t("Input")}</dt>
							<dd>{compact.format(usage.inputTokens)}</dd>
						</div>
						<div>
							<dt>{t("Output")}</dt>
							<dd>{compact.format(usage.outputTokens)}</dd>
						</div>
						<div>
							<dt>{t("Cache read")}</dt>
							<dd>{compact.format(usage.cacheReadTokens)}</dd>
						</div>
						<div>
							<dt>{t("Cache write")}</dt>
							<dd>{compact.format(usage.cacheWriteTokens)}</dd>
						</div>
					</dl>
				</section>
				<section className="settings-card usage-detail-card">
					<h2>{t("Top models")}</h2>
					{usage.topModels.length === 0 ? (
						<p>{t("Model usage will appear after you complete a task.")}</p>
					) : (
						<ol>
							{usage.topModels.map((model) => (
								<li key={`${model.provider}/${model.modelId}`}>
									<span>
										<strong>{model.modelId}</strong>
										<small>{model.provider}</small>
									</span>
									<b>{compact.format(model.totalTokens)}</b>
								</li>
							))}
						</ol>
					)}
				</section>
			</div>
			{error ? (
				<p className="settings-action-message error" role="alert">
					{error}
				</p>
			) : null}
		</section>
	);
}
