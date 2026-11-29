import { type BotAppearance, BotShapeSchema } from "@metis/app-protocol";
import { SHAPE_LABELS_EN, SHAPE_LABELS_ZH } from "@metis/bot/engine/catalog.js";
import { SOLID_PRESETS } from "@metis/bot/engine/materials.js";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ArrowsClockwise } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import BotAvatar from "./BotAvatar.tsx";

const shapes = BotShapeSchema.anyOf.map(({ const: id }) => id);

export function randomBotAppearance(current: BotAppearance): BotAppearance {
	const shapePool = shapes.filter((shape) => shape !== current.shape);
	const colorPool = SOLID_PRESETS.filter((preset) => preset.color.toLowerCase() !== current.color.toLowerCase());
	const shape = shapePool[Math.floor(Math.random() * shapePool.length)] ?? current.shape;
	const color = colorPool[Math.floor(Math.random() * colorPool.length)]?.color ?? current.color;
	return { shape, color };
}

function appearanceSummary(appearance: BotAppearance, language: "zh" | "en") {
	const labels = language === "zh" ? SHAPE_LABELS_ZH : SHAPE_LABELS_EN;
	const shapeLabel = labels[appearance.shape];
	const colorPreset = SOLID_PRESETS.find((preset) => preset.color.toLowerCase() === appearance.color.toLowerCase());
	const colorLabel = colorPreset?.label[language];
	return { shapeLabel, colorLabel };
}

export function BotAppearanceStage({
	appearance,
	disabled = false,
	name,
	onRandomize,
	size = 84,
}: {
	readonly appearance: BotAppearance;
	readonly disabled?: boolean;
	readonly name?: string;
	readonly onRandomize?: () => void;
	readonly size?: number;
}) {
	const { i18n, t } = useTranslation();
	const language = i18n.resolvedLanguage?.toLowerCase().startsWith("zh") ? "zh" : "en";
	const { shapeLabel, colorLabel } = appearanceSummary(appearance, language);
	const caption = [shapeLabel, colorLabel].filter(Boolean).join(" · ");
	const displayName = name === undefined ? null : name.trim() || t("New bot");
	return (
		<div
			className="bot-appearance-preview bot-appearance-stage"
			style={{ "--bot-stage-color": appearance.color } as CSSProperties}
		>
			{onRandomize && (
				<button className="bot-appearance-randomize" disabled={disabled} onClick={onRandomize} type="button">
					<ArrowsClockwise aria-hidden="true" size={iconSize.sm} />
					<span>{t("Randomize")}</span>
				</button>
			)}
			<div className="bot-appearance-stage-pedestal">
				<BotAvatar appearance={appearance} followPointer size={size} state="idle" />
			</div>
			<div className="bot-appearance-stage-meta">
				{displayName !== null && (
					<strong className={name?.trim() ? undefined : "is-placeholder"}>{displayName}</strong>
				)}
				{caption && <span>{caption}</span>}
			</div>
		</div>
	);
}

export function BotAppearancePicker({
	appearance,
	compact = false,
	disabled = false,
	hidePreview = false,
	onShapeChange,
	onColorChange,
	onRandomize,
}: {
	readonly appearance: BotAppearance;
	readonly compact?: boolean;
	readonly disabled?: boolean;
	readonly hidePreview?: boolean;
	readonly onShapeChange: (shape: BotAppearance["shape"]) => void;
	readonly onColorChange: (color: string) => void;
	readonly onRandomize?: () => void;
}) {
	const { i18n, t } = useTranslation();
	const language = i18n.resolvedLanguage?.toLowerCase().startsWith("zh") ? "zh" : "en";
	const labels = language === "zh" ? SHAPE_LABELS_ZH : SHAPE_LABELS_EN;
	const { shapeLabel, colorLabel } = appearanceSummary(appearance, language);
	return (
		<div className={`bot-appearance-picker${compact ? " is-compact" : ""}`}>
			{!compact && !hidePreview && (
				<BotAppearanceStage appearance={appearance} disabled={disabled} onRandomize={onRandomize} />
			)}
			<div className="bot-appearance-controls">
				<fieldset disabled={disabled}>
					<legend>
						<span>{t("Shape")}</span>
						<small className="bot-appearance-current">{shapeLabel}</small>
					</legend>
					<div className="bot-shape-options">
						{shapes.map((shape) => (
							<button
								aria-label={labels[shape]}
								aria-pressed={appearance.shape === shape}
								key={shape}
								onClick={() => onShapeChange(shape)}
								title={labels[shape]}
								type="button"
							>
								<BotAvatar
									appearance={{ ...appearance, shape }}
									reducedMotion
									size={compact ? 26 : 30}
									state="idle"
								/>
							</button>
						))}
					</div>
				</fieldset>
				<fieldset disabled={disabled}>
					<legend>
						<span>{t("Color")}</span>
						{colorLabel && <small className="bot-appearance-current">{colorLabel}</small>}
					</legend>
					<div className="bot-color-options">
						{SOLID_PRESETS.map((preset) => (
							<button
								aria-label={preset.label[language]}
								aria-pressed={appearance.color.toLowerCase() === preset.color.toLowerCase()}
								key={preset.id}
								onClick={() => onColorChange(preset.color)}
								style={{ "--bot-color-swatch": preset.color } as CSSProperties}
								title={preset.label[language]}
								type="button"
							/>
						))}
					</div>
				</fieldset>
			</div>
		</div>
	);
}
