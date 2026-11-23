import { type BotAppearance, BotShapeSchema } from "@metis/app-protocol";
import { SHAPE_LABELS_EN, SHAPE_LABELS_ZH } from "@metis/bot/engine/catalog.js";
import { SOLID_PRESETS } from "@metis/bot/engine/materials.js";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import BotAvatar from "./BotAvatar.tsx";

const shapes = BotShapeSchema.anyOf.map(({ const: id }) => id);

export function BotAppearancePicker({
	appearance,
	disabled = false,
	onShapeChange,
	onColorChange,
}: {
	readonly appearance: BotAppearance;
	readonly disabled?: boolean;
	readonly onShapeChange: (shape: BotAppearance["shape"]) => void;
	readonly onColorChange: (color: string) => void;
}) {
	const { i18n, t } = useTranslation();
	const language = i18n.resolvedLanguage?.toLowerCase().startsWith("zh") ? "zh" : "en";
	const labels = language === "zh" ? SHAPE_LABELS_ZH : SHAPE_LABELS_EN;
	return (
		<div className="bot-appearance-picker">
			<div className="bot-appearance-preview">
				<BotAvatar appearance={appearance} size={88} state="idle" />
			</div>
			<fieldset disabled={disabled}>
				<legend>{t("Shape")}</legend>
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
							<BotAvatar appearance={{ ...appearance, shape }} reducedMotion size={32} state="idle" />
						</button>
					))}
				</div>
			</fieldset>
			<fieldset disabled={disabled}>
				<legend>{t("Color")}</legend>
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
	);
}
