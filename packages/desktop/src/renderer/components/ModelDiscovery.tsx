import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { ArrowsClockwise, X } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { formatCompactTokens } from "./model-provider-draft.ts";
import { SettingsSearchField } from "./SettingsPrimitives.tsx";

type DiscoveryInput = Parameters<MetisDesktopApi["discoverModels"]>[0];
export type DiscoveredModel = Awaited<ReturnType<MetisDesktopApi["discoverModels"]>>["models"][number];

interface ModelDiscoveryController {
	readonly canFetch: boolean;
	readonly cancelFetch: () => void;
	readonly error: string | null;
	readonly expanded: boolean;
	readonly fetchModels: () => Promise<void>;
	readonly loading: boolean;
	readonly models: readonly DiscoveredModel[] | null;
	readonly setExpanded: (expanded: boolean) => void;
	readonly warnings: readonly string[];
}

export function useModelDiscovery({
	api,
	configured,
	connection,
}: {
	readonly api: Pick<MetisDesktopApi, "discoverModels">;
	readonly configured: boolean;
	readonly connection: DiscoveryInput;
}): ModelDiscoveryController {
	const { t } = useTranslation();
	const [models, setModels] = useState<readonly DiscoveredModel[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [warnings, setWarnings] = useState<readonly string[]>([]);
	const [loading, setLoading] = useState(false);
	const [expanded, setExpanded] = useState(false);
	const generation = useRef(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: Connection changes invalidate pending requests and cached results.
	useEffect(() => {
		generation.current++;
		setModels(null);
		setError(null);
		setWarnings([]);
		setLoading(false);
		setExpanded(false);
		return () => {
			generation.current++;
		};
	}, [connection.provider, connection.baseUrl, connection.api, connection.apiKey]);

	const canFetch =
		/^https?:\/\//iu.test(connection.baseUrl.trim()) && (Boolean(connection.apiKey?.trim()) || configured);

	const cancelFetch = useCallback(() => {
		generation.current++;
		setLoading(false);
	}, []);

	const fetchModels = useCallback(async () => {
		const current = ++generation.current;
		setLoading(true);
		setError(null);
		setModels(null);
		setWarnings([]);
		try {
			const result = await api.discoverModels(connection);
			if (current !== generation.current) return;
			if (result.models.length === 0 && result.warnings?.length) {
				setError(result.warnings.join(" "));
				return;
			}
			setModels([...new Map(result.models.map((model) => [model.modelId, model])).values()]);
			setExpanded(true);
			setWarnings(result.warnings ?? []);
		} catch (cause) {
			if (current === generation.current) {
				setError(
					cause instanceof Error
						? cause.message
						: t("Models could not be fetched. You can still add a model manually."),
				);
			}
		} finally {
			if (current === generation.current) setLoading(false);
		}
	}, [api, connection, t]);

	return { canFetch, cancelFetch, error, expanded, fetchModels, loading, models, setExpanded, warnings };
}

export function ModelDiscoveryTrigger({
	controller,
	disabled,
}: {
	readonly controller: ModelDiscoveryController;
	readonly disabled: boolean;
}) {
	const { t } = useTranslation();
	return (
		<div className="model-discovery-trigger">
			{controller.loading ? (
				<button className="settings-secondary-button" onClick={controller.cancelFetch} type="button">
					{t("Cancel")}
				</button>
			) : null}
			<button
				className="settings-secondary-button"
				disabled={disabled || controller.loading || !controller.canFetch}
				onClick={() => void controller.fetchModels()}
				title={controller.canFetch ? undefined : t("Enter a base URL and API key first.")}
				type="button"
			>
				<ArrowsClockwise aria-hidden="true" size={iconSize.md} />
				{controller.loading ? t("Fetching models…") : t("Fetch model list")}
			</button>
		</div>
	);
}

export function ModelDiscoveryPanel({
	controller,
	disabled,
	existingIds,
	onAdd,
}: {
	readonly controller: ModelDiscoveryController;
	readonly disabled: boolean;
	readonly existingIds: readonly string[];
	readonly onAdd: (models: readonly DiscoveredModel[]) => void;
}) {
	const { t } = useTranslation();
	const [selected, setSelected] = useState<readonly string[]>([]);
	const [query, setQuery] = useState("");
	const { error, expanded, loading, models, setExpanded, warnings } = controller;
	const [previousModels, setPreviousModels] = useState(models);

	if (previousModels !== models) {
		setPreviousModels(models);
		setSelected([]);
		setQuery("");
	}

	const filtered = useMemo(() => {
		if (!models) return [];
		const search = query.trim().toLocaleLowerCase();
		if (!search) return models;
		return models.filter((model) => `${model.modelId} ${model.name}`.toLocaleLowerCase().includes(search));
	}, [models, query]);

	const selectableFiltered = useMemo(
		() => filtered.filter((model) => !existingIds.includes(model.modelId)),
		[existingIds, filtered],
	);
	const selectedModels = useMemo(
		() => models?.filter((model) => selected.includes(model.modelId) && !existingIds.includes(model.modelId)) ?? [],
		[existingIds, models, selected],
	);

	if (!error && warnings.length === 0 && !models) return null;

	return (
		<section aria-busy={loading} aria-label={t("Discover models")} className="model-discovery">
			{error ? (
				<p className="settings-inline-error" role="alert">
					{error}
				</p>
			) : null}
			{warnings.map((warning) => (
				<output className="model-discovery-warning" key={warning}>
					{warning}
				</output>
			))}
			{models && !expanded ? (
				<div className="model-discovery-collapsed">
					<output>{t("{{count}} models fetched", { count: models.length })}</output>
					<button className="settings-secondary-button" onClick={() => setExpanded(true)} type="button">
						{t("Show fetched models")}
					</button>
				</div>
			) : null}
			{models && expanded ? (
				<div className="model-discovery-picker">
					<div className="model-discovery-picker-bar">
						<SettingsSearchField
							ariaLabel={t("Search discovered models")}
							clearLabel={t("Clear search")}
							onChange={setQuery}
							onKeyDown={(event) => {
								if (event.key === "Enter") event.preventDefault();
							}}
							placeholder={t("Search models…")}
							value={query}
						/>
						{selectableFiltered.length > 0 ? (
							<button
								className="settings-secondary-button"
								disabled={disabled}
								onClick={() => {
									const allSelected = selectableFiltered.every((model) => selected.includes(model.modelId));
									if (allSelected) {
										const filteredSet = new Set(selectableFiltered.map((model) => model.modelId));
										setSelected(selected.filter((id) => !filteredSet.has(id)));
									} else {
										const next = new Set(selected);
										for (const model of selectableFiltered) next.add(model.modelId);
										setSelected([...next]);
									}
								}}
								type="button"
							>
								{selectableFiltered.every((model) => selected.includes(model.modelId))
									? t("Clear selection")
									: t("Select all")}
							</button>
						) : null}
						<button
							aria-label={t("Hide fetched models")}
							className="model-icon-button"
							onClick={() => setExpanded(false)}
							type="button"
						>
							<X aria-hidden="true" size={iconSize.md} />
						</button>
					</div>

					{models.length === 0 ? (
						<output className="model-discovery-empty">
							{t("No models were returned. You can add a model manually.")}
						</output>
					) : (
						<div className="model-discovery-results">
							{filtered.map((model) => {
								const added = existingIds.includes(model.modelId);
								const checked = added || selected.includes(model.modelId);
								return (
									<label className={`model-discovery-option ${added ? "is-added" : ""}`} key={model.modelId}>
										<input
											aria-label={t("Select model {{model}}", { model: model.modelId })}
											checked={checked}
											disabled={disabled || added}
											onChange={(event) =>
												setSelected(
													event.target.checked
														? [...selected, model.modelId]
														: selected.filter((id) => id !== model.modelId),
												)
											}
											type="checkbox"
										/>
										<span className="model-discovery-option-copy">
											<strong>{model.name || model.modelId}</strong>
											{model.name && model.name !== model.modelId ? <code>{model.modelId}</code> : null}
										</span>
										<span className="model-discovery-option-meta">
											{model.contextWindow ? (
												<span className="model-capability-chip">
													{formatCompactTokens(model.contextWindow)}
												</span>
											) : null}
											{model.imageInput ? <span className="model-capability-chip">{t("Image")}</span> : null}
											{added ? <span className="settings-status-pill">{t("Added")}</span> : null}
										</span>
									</label>
								);
							})}
						</div>
					)}

					{models.length > 0 && filtered.length === 0 ? (
						<output className="model-discovery-empty">{t("No models match your search.")}</output>
					) : null}

					{models.length > 0 ? (
						<div className="model-discovery-footer">
							<span className="model-discovery-count">
								{t("{{count}} models fetched", { count: models.length })}
							</span>
							<button
								className="settings-primary-button"
								disabled={disabled || selectedModels.length === 0}
								onClick={() => {
									onAdd(selectedModels);
									setSelected([]);
									setExpanded(false);
								}}
								type="button"
							>
								{t("Add selected models ({{count}})", { count: selectedModels.length })}
							</button>
						</div>
					) : null}
				</div>
			) : null}
		</section>
	);
}
