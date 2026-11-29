import type { ModelSettingsProviderView } from "@metis/app-protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CaretRight, Plugs, Plus } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { ModelSettingsCard } from "./ModelSettingsCard.tsx";
import { POPULAR_PROVIDER_IDS } from "./model-provider-draft.ts";
import { SettingsSearchField, SettingsSection, SettingsSubViewHeader } from "./SettingsPrimitives.tsx";

export function ProviderCatalogView({
	busy,
	onBack,
	onOpenCustom,
	onSelectProvider,
	providers,
	serverReady,
}: {
	readonly busy: boolean;
	readonly onBack: () => void;
	readonly onOpenCustom: () => void;
	readonly onSelectProvider: (provider: ModelSettingsProviderView) => void;
	readonly providers: readonly ModelSettingsProviderView[];
	readonly serverReady: boolean;
}) {
	const { t } = useTranslation();
	const [query, setQuery] = useState("");
	const searchRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		searchRef.current?.focus();
	}, []);

	const unconfigured = useMemo(() => providers.filter((provider) => !provider.auth.configured), [providers]);
	const normalizedQuery = query.trim().toLocaleLowerCase();
	const filtered = useMemo(
		() =>
			normalizedQuery
				? unconfigured.filter((provider) =>
						`${provider.name} ${provider.provider}`.toLocaleLowerCase().includes(normalizedQuery),
					)
				: unconfigured,
		[normalizedQuery, unconfigured],
	);
	const popular = useMemo(
		() => filtered.filter((provider) => POPULAR_PROVIDER_IDS.has(provider.provider)),
		[filtered],
	);
	const remaining = useMemo(
		() => filtered.filter((provider) => !POPULAR_PROVIDER_IDS.has(provider.provider)),
		[filtered],
	);

	const renderCard = (provider: ModelSettingsProviderView) => (
		<ModelSettingsCard
			description={t("{{count}} models", { count: provider.models.length })}
			disabled={busy}
			key={provider.provider}
			onClick={() => onSelectProvider(provider)}
			status="unconfigured"
			title={provider.name}
		/>
	);

	return (
		<section
			aria-label={t("Add provider")}
			className="settings-page model-settings-page model-subview"
			data-model-view="catalog"
			data-settings-layout="wide"
		>
			<SettingsSubViewHeader
				backAriaLabel={t("Back to models")}
				backLabel={t("Models")}
				busy={busy}
				onBack={onBack}
				title={t("Add provider")}
			/>

			<div className="model-catalog-toolbar">
				<SettingsSearchField
					ariaLabel={t("Search providers")}
					clearLabel={t("Clear search")}
					inputRef={searchRef}
					onChange={setQuery}
					placeholder={t("Search providers…")}
					value={query}
				/>
			</div>

			<button
				aria-label={t("Add custom provider")}
				className="model-custom-entry-card"
				data-setting-id="add-custom-provider"
				disabled={!serverReady || busy}
				onClick={onOpenCustom}
				type="button"
			>
				<span aria-hidden="true" className="model-custom-entry-icon">
					<Plugs size={iconSize.lg} />
				</span>
				<span className="model-custom-entry-copy">
					<strong>{t("Custom provider")}</strong>
					<small>{t("OpenAI / Anthropic compatible")}</small>
				</span>
				<span className="settings-status-pill">{t("Custom endpoint")}</span>
				<CaretRight aria-hidden="true" className="settings-nav-row-caret" size={iconSize.md} />
			</button>

			{normalizedQuery ? (
				<SettingsSection id="catalog-search-results">
					{filtered.length > 0 ? (
						<div className="model-provider-grid">{filtered.map(renderCard)}</div>
					) : (
						<div className="model-catalog-empty">
							<p>{t("No providers match your search.")}</p>
							<button
								className="settings-secondary-button"
								disabled={!serverReady || busy}
								onClick={onOpenCustom}
								type="button"
							>
								<Plus aria-hidden="true" size={iconSize.md} />
								{t("Add custom provider")}
							</button>
						</div>
					)}
				</SettingsSection>
			) : (
				<>
					{popular.length > 0 ? (
						<SettingsSection id="catalog-popular" title={t("Popular")}>
							<div className="model-provider-grid">{popular.map(renderCard)}</div>
						</SettingsSection>
					) : null}
					{remaining.length > 0 ? (
						<SettingsSection id="catalog-all" title={popular.length > 0 ? t("All providers") : undefined}>
							<div className="model-provider-grid">{remaining.map(renderCard)}</div>
						</SettingsSection>
					) : null}
				</>
			)}
		</section>
	);
}
