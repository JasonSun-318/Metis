import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import { localeForIntl } from "../i18n.ts";
import {
	ArrowClockwise,
	Check,
	Code,
	GlobeHemisphereWest,
	Lightning,
	MagnifyingGlass,
	ShieldCheck,
	Trash,
} from "../icons.tsx";
import { cachedSettingsView, rememberSettingsView, useDelayedLoading } from "../settings-async.ts";
import { iconSize } from "../ui/icon-size.ts";

const MAX_INSTRUCTION_BYTES = 64 * 1024;
const PERSONALIZATION_VIEW_CACHE_KEY = "personalization";

const PRESET_INSTRUCTIONS = [
	{
		icon: Lightning,
		label: "Concise and direct",
		text: "Keep responses concise and efficient, focusing on core conclusions and code changes without unnecessary pleasantries.",
	},
	{
		icon: MagnifyingGlass,
		label: "Explain reasoning",
		text: "Before changing code, explain the reasoning and assess edge cases and architectural impact.",
	},
	{
		icon: Code,
		label: "Test first",
		text: "After completing a task or logic change, add and run the relevant tests to verify it.",
	},
	{
		icon: GlobeHemisphereWest,
		label: "Always use Chinese",
		text: "Always use Chinese for reasoning, responses, and code comments.",
	},
	{
		icon: ShieldCheck,
		label: "Strict TypeScript",
		text: "Follow the TypeScript type system strictly; do not use any or implicit type escapes.",
	},
] as const;

function togglePresetText(current: string, presetText: string): string {
	if (current.includes(presetText)) {
		return current
			.replace(presetText, "")
			.replace(/\n{3,}/gu, "\n\n")
			.trim();
	}
	const trimmed = current.trim();
	return trimmed ? `${trimmed}\n\n${presetText}` : presetText;
}

export function PersonalizationPanel({
	api,
	serverReady,
	onDirtyChange,
}: {
	readonly api: Pick<MetisDesktopApi, "getPersonalization" | "updatePersonalization">;
	readonly serverReady: boolean;
	readonly onDirtyChange?: (dirty: boolean) => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = localeForIntl(i18n.resolvedLanguage);
	const cachedInstructions = cachedSettingsView<string>(api, PERSONALIZATION_VIEW_CACHE_KEY);
	const [instructions, setInstructions] = useState(cachedInstructions ?? "");
	const [savedInstructions, setSavedInstructions] = useState<string | null>(cachedInstructions ?? null);
	const [loading, setLoading] = useState(cachedInstructions === undefined);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<"load" | "save" | null>(null);
	const [saved, setSaved] = useState(false);
	const [request, setRequest] = useState(0);
	const instructionBytes = useMemo(() => new TextEncoder().encode(instructions).byteLength, [instructions]);
	const dirty = savedInstructions !== null && instructions !== savedInstructions;
	useEffect(() => {
		onDirtyChange?.(dirty);
	}, [dirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
	const oversized = instructionBytes > MAX_INSTRUCTION_BYTES;
	const showLoadingPlaceholder = useDelayedLoading(loading);

	// biome-ignore lint/correctness/useExhaustiveDependencies(request): Retry explicitly reloads global instructions.
	useEffect(() => {
		if (!serverReady) return;
		let current = true;
		if (cachedSettingsView<string>(api, PERSONALIZATION_VIEW_CACHE_KEY) === undefined) setLoading(true);
		setError(null);
		void api.getPersonalization().then(
			(result) => {
				if (!current) return;
				rememberSettingsView(api, PERSONALIZATION_VIEW_CACHE_KEY, result.instructions);
				setInstructions(result.instructions);
				setSavedInstructions(result.instructions);
				setLoading(false);
			},
			() => {
				if (!current) return;
				setError("load");
				setLoading(false);
			},
		);
		return () => {
			current = false;
		};
	}, [api, request, serverReady]);

	const save = async () => {
		if (!serverReady || loading || saving || oversized || instructions === savedInstructions) return;
		setSaving(true);
		setError(null);
		setSaved(false);
		try {
			const result = await api.updatePersonalization({ instructions });
			rememberSettingsView(api, PERSONALIZATION_VIEW_CACHE_KEY, result.instructions);
			setInstructions(result.instructions);
			setSavedInstructions(result.instructions);
			setSaved(true);
		} catch {
			setError("save");
		} finally {
			setSaving(false);
		}
	};

	const togglePreset = (presetText: string) => {
		if (!serverReady || loading || saving) return;
		setInstructions((prev) => togglePresetText(prev, presetText));
		setError(null);
		setSaved(false);
	};

	if (loading) {
		if (!showLoadingPlaceholder) return null;
		return <output aria-label={t("Global instructions")} className="status-block settings-loading" />;
	}
	if (error === "load") {
		return (
			<div className="settings-page personalization-page" data-settings-layout="form">
				<div className="personalization-load-error settings-inline-error" role="alert">
					<p>{t("Couldn’t load global instructions.")}</p>
					<button
						className="settings-secondary-button"
						disabled={!serverReady}
						onClick={() => setRequest((value) => value + 1)}
						type="button"
					>
						<ArrowClockwise aria-hidden="true" size={iconSize.lg} />
						{t("Retry")}
					</button>
				</div>
			</div>
		);
	}

	return (
		<div className="settings-page personalization-page" data-settings-layout="form">
			<section className="settings-section personalization-section" data-section-id="personalization">
				<div className="settings-card personalization-card personalization-editor-shell">
					<fieldset aria-label={t("Quick presets")} className="control-group personalization-preset-bar">
						{PRESET_INSTRUCTIONS.map((preset) => {
							const Icon = preset.icon;
							const presetText = t(preset.text);
							const applied = instructions.includes(presetText);
							return (
								<button
									aria-pressed={applied}
									className="personalization-preset-chip"
									data-applied={applied ? "true" : "false"}
									disabled={!serverReady || loading || saving}
									key={preset.label}
									onClick={() => togglePreset(presetText)}
									type="button"
								>
									{applied ? (
										<Check aria-hidden="true" size={iconSize.md} weight="bold" />
									) : (
										<Icon aria-hidden="true" size={iconSize.md} />
									)}
									{t(preset.label)}
								</button>
							);
						})}
					</fieldset>
					<label className="personalization-input-label">
						<span className="sr-only">{t("Global instructions")}</span>
						<textarea
							aria-label={t("Global instructions")}
							data-setting-id="global-instructions"
							disabled={!serverReady || saving}
							onChange={(event) => {
								if (!serverReady || loading || saving) return;
								setInstructions(event.target.value);
								setError(null);
								setSaved(false);
							}}
							onKeyDown={(event) => {
								if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
									event.preventDefault();
									void save();
								}
							}}
							placeholder={t("For example: Keep explanations brief and focus on actionable changes.")}
							rows={10}
							value={instructions}
						/>
					</label>
					<div className="personalization-footer">
						<div className="personalization-meta">
							{instructionBytes > 0 ? (
								<span className="personalization-bytes">
									{t("{{used}} / {{max}} bytes", {
										used: instructionBytes.toLocaleString(locale),
										max: MAX_INSTRUCTION_BYTES.toLocaleString(locale),
									})}
								</span>
							) : null}
							{oversized ? (
								<span className="personalization-error" role="alert">
									{t("Global instructions are too large.")}
								</span>
							) : null}
							{dirty ? <output className="personalization-unsaved">{t("Unsaved changes")}</output> : null}
							{saved ? <output className="personalization-saved-badge">{t("Saved")}</output> : null}
							{error === "save" ? (
								<span className="personalization-error" role="alert">
									{t("Couldn’t save global instructions.")}
								</span>
							) : null}
						</div>
						<div className="personalization-actions">
							{instructions ? (
								<button
									aria-label={t("Clear instructions")}
									className="settings-secondary-button personalization-clear-button"
									disabled={!serverReady || saving}
									onClick={() => {
										setInstructions("");
										setError(null);
										setSaved(false);
									}}
									type="button"
								>
									<Trash aria-hidden="true" size={iconSize.md} />
									{t("Clear")}
								</button>
							) : null}
							<button
								aria-label={t("Save instructions")}
								className="settings-primary-button"
								disabled={!serverReady || loading || saving || oversized || instructions === savedInstructions}
								onClick={() => void save()}
								type="button"
							>
								{saving ? t("Saving…") : t("Save instructions")}
							</button>
						</div>
					</div>
				</div>
			</section>
		</div>
	);
}
