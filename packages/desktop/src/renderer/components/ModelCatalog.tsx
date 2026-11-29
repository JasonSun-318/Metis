import type { ModelSettingsModelView } from "@metis/app-protocol";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatCompactTokens } from "./model-provider-draft.ts";
import { SettingsSearchField } from "./SettingsPrimitives.tsx";

export function ModelCatalog({
	busy = false,
	canTest = false,
	configured = false,
	defaultModelId = null,
	models,
	onSetDefault,
	onTestModel,
	testingModelId = null,
}: {
	readonly busy?: boolean;
	readonly canTest?: boolean;
	readonly configured?: boolean;
	readonly defaultModelId?: string | null;
	readonly models: readonly ModelSettingsModelView[];
	readonly onSetDefault?: (modelId: string) => void;
	readonly onTestModel?: (modelId: string) => void;
	readonly testingModelId?: string | null;
}) {
	const { t } = useTranslation();
	const [query, setQuery] = useState("");
	const [limit, setLimit] = useState(25);
	const filtered = useMemo(() => {
		const search = query.trim().toLocaleLowerCase();
		if (!search) return models;
		return models.filter((model) => `${model.name} ${model.modelId}`.toLocaleLowerCase().includes(search));
	}, [models, query]);

	return (
		<section aria-label={t("Provider models")} className="model-catalog-section">
			<div className="model-catalog-toolbar-row">
				<div className="model-catalog-heading">
					<h3>{t("Models")}</h3>
					<span className="settings-status-pill">{models.length}</span>
				</div>
				{models.length > 5 ? (
					<SettingsSearchField
						ariaLabel={t("Search models")}
						className="model-catalog-search"
						clearLabel={t("Clear search")}
						onChange={(value) => {
							setQuery(value);
							setLimit(25);
						}}
						onKeyDown={(event) => {
							if (event.key === "Enter") event.preventDefault();
						}}
						placeholder={t("Search models…")}
						value={query}
					/>
				) : null}
			</div>
			<ul className="model-catalog-list">
				{filtered.slice(0, limit).map((model) => {
					const isDefault = defaultModelId === model.modelId;
					const reasoningLevels = model.thinkingLevels.filter((level) => level !== "off");
					const isTesting = testingModelId === model.modelId;
					return (
						<li className="model-catalog-item" data-model-id={model.modelId} key={model.modelId}>
							<div className="model-catalog-item-main">
								<div className="model-catalog-item-title">
									<strong>{model.name}</strong>
									{model.modelId !== model.name ? <code>{model.modelId}</code> : null}
									{isDefault ? (
										<span className="settings-status-pill is-accent">{t("Current default")}</span>
									) : null}
								</div>
								<div className="model-capability-chips">
									<span
										className="model-capability-chip"
										title={t("Context: {{count}} tokens", { count: model.contextWindow })}
									>
										{formatCompactTokens(model.contextWindow)}
									</span>
									<span
										className="model-capability-chip"
										title={t("Output: {{count}} tokens", { count: model.maxOutputTokens })}
									>
										{formatCompactTokens(model.maxOutputTokens)} out
									</span>
									{model.imageInput ? <span className="model-capability-chip">{t("Image")}</span> : null}
									{reasoningLevels.length > 0 ? (
										<span className="model-capability-chip">
											{t("Reasoning")} · {reasoningLevels.length}
										</span>
									) : null}
								</div>
							</div>
							{configured && (onTestModel || onSetDefault) ? (
								<div className="model-row-actions">
									{onTestModel ? (
										<button
											aria-label={t("Test {{model}}", { model: model.name })}
											className="settings-secondary-button model-row-action-btn"
											disabled={busy || !canTest}
											onClick={() => onTestModel(model.modelId)}
											type="button"
										>
											{isTesting ? t("Testing…") : t("Test")}
										</button>
									) : null}
									{onSetDefault && !isDefault ? (
										<button
											aria-label={t("Set {{model}} as default", { model: model.name })}
											className="settings-secondary-button model-row-action-btn"
											disabled={busy}
											onClick={() => onSetDefault(model.modelId)}
											type="button"
										>
											{t("Set default")}
										</button>
									) : null}
								</div>
							) : null}
						</li>
					);
				})}
			</ul>
			{filtered.length === 0 ? (
				<output className="model-catalog-empty-inline">{t("No models match your search.")}</output>
			) : null}
			{filtered.length > limit ? (
				<div className="model-catalog-more">
					<button className="settings-secondary-button" onClick={() => setLimit(limit + 25)} type="button">
						{t("Show more models")}
					</button>
				</div>
			) : null}
		</section>
	);
}
