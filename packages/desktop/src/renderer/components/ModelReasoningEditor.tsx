import type { ThinkingSelectionView } from "@metis/app-protocol";
import { useTranslation } from "react-i18next";
import { Plus, Trash } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { MenuSelect } from "./MenuSelect.tsx";

export const MODEL_THINKING_LEVELS: readonly ThinkingSelectionView[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];
export interface ReasoningRow {
	readonly key: string;
	readonly level: ThinkingSelectionView;
	readonly value: string;
}
export type ReasoningMap = Partial<Record<ThinkingSelectionView, string | null>>;
export interface ReasoningDraft {
	readonly reasoningMode: "auto" | "off" | "generic" | "manual";
	readonly reasoningRows: readonly ReasoningRow[];
	readonly thinkingLevels?: readonly ThinkingSelectionView[];
}

export function reasoningRows(map: ReasoningMap | undefined): ReasoningRow[] {
	return MODEL_THINKING_LEVELS.flatMap((level) =>
		typeof map?.[level] === "string" ? [{ key: crypto.randomUUID(), level, value: map[level] as string }] : [],
	);
}

export function reasoningMutation(model: ReasoningDraft) {
	return {
		reasoningMode: model.reasoningMode,
		...(model.reasoningMode === "manual"
			? {
					thinkingLevelMap: Object.fromEntries(
						model.reasoningRows.map((row) => [row.level, row.value.trim()]),
					) as ReasoningMap,
				}
			: {}),
	};
}

export function reasoningError(model: ReasoningDraft): string | null {
	if (model.reasoningMode !== "manual") return null;
	if (model.reasoningRows.length === 0) return "Add at least one reasoning level or turn off reasoning.";
	if (new Set(model.reasoningRows.map((row) => row.level)).size !== model.reasoningRows.length)
		return "Reasoning levels must be unique.";
	if (model.reasoningRows.some((row) => !row.value.trim())) return "Enter the API value for every reasoning level.";
	return null;
}

function buildPresetRows(api: string, includeOff: boolean): ReasoningRow[] {
	const offValue = api === "anthropic-messages" ? "disabled" : "none";
	const entries: readonly [ThinkingSelectionView, string][] = includeOff
		? [
				["off", offValue],
				["low", "low"],
				["medium", "medium"],
				["high", "high"],
			]
		: [
				["low", "low"],
				["medium", "medium"],
				["high", "high"],
			];
	return entries.map(([level, value]) => ({ key: crypto.randomUUID(), level, value }));
}

export function ModelReasoningEditor({
	id,
	model,
	api,
	disabled,
	onChange,
}: {
	readonly id: string;
	readonly model: ReasoningDraft;
	readonly api: string;
	readonly disabled: boolean;
	readonly onChange: (patch: ReasoningDraft) => void;
}) {
	const { t } = useTranslation();
	const legacy = model.reasoningMode === "auto" || model.reasoningMode === "generic";
	const enabled = legacy
		? Boolean(model.thinkingLevels?.some((level) => level !== "off"))
		: model.reasoningMode === "manual";
	const available = MODEL_THINKING_LEVELS.filter((level) => !model.reasoningRows.some((row) => row.level === level));

	return (
		<section aria-label={t("Reasoning levels")} className="model-reasoning-editor">
			<label className="model-reasoning-toggle">
				<span>{t("Reasoning levels")}</span>
				<input
					aria-checked={enabled}
					aria-label={t("Enable reasoning levels")}
					checked={enabled}
					disabled={disabled}
					onChange={(event) => onChange({ ...model, reasoningMode: event.target.checked ? "manual" : "off" })}
					role="switch"
					type="checkbox"
				/>
			</label>
			{legacy ? (
				<div className="model-legacy-reasoning">
					<p>{t("Existing reasoning settings are preserved until you edit the mapping.")}</p>
					<button
						className="settings-secondary-button"
						disabled={disabled}
						onClick={() => onChange({ ...model, reasoningMode: "manual" })}
						type="button"
					>
						{t("Edit reasoning mapping")}
					</button>
				</div>
			) : null}
			{model.reasoningMode === "manual" ? (
				<>
					{model.reasoningRows.length === 0 ? (
						<div className="model-reasoning-presets">
							<button
								className="model-reasoning-preset-chip"
								disabled={disabled}
								onClick={() => onChange({ ...model, reasoningRows: buildPresetRows(api, false) })}
								type="button"
							>
								{t("Standard (low / medium / high)")}
							</button>
							<button
								className="model-reasoning-preset-chip"
								disabled={disabled}
								onClick={() => onChange({ ...model, reasoningRows: buildPresetRows(api, true) })}
								type="button"
							>
								{t("With off (off / low / medium / high)")}
							</button>
						</div>
					) : null}
					{model.reasoningRows.map((row, index) => (
						<div className="model-reasoning-row" key={row.key}>
							<label htmlFor={`${id}-${row.key}`}>
								<span>{t("Level")}</span>
								<MenuSelect
									ariaLabel={t("Reasoning level {{index}}", { index: index + 1 })}
									disabled={disabled}
									id={`${id}-${row.key}`}
									onChange={(level) =>
										onChange({
											...model,
											reasoningRows: model.reasoningRows.map((item) =>
												item.key === row.key ? { ...item, level } : item,
											),
										})
									}
									options={MODEL_THINKING_LEVELS.filter(
										(level) => level === row.level || available.includes(level),
									).map((level) => ({ value: level, label: level }))}
									value={row.level}
								/>
							</label>
							<label>
								<span>{t("API parameter value")}</span>
								<input
									aria-label={t("API value {{index}}", { index: index + 1 })}
									disabled={disabled}
									maxLength={128}
									onChange={(event) =>
										onChange({
											...model,
											reasoningRows: model.reasoningRows.map((item) =>
												item.key === row.key ? { ...item, value: event.target.value } : item,
											),
										})
									}
									placeholder={
										row.level === "off" ? (api === "anthropic-messages" ? "disabled" : "none") : row.level
									}
									value={row.value}
								/>
							</label>
							<button
								aria-label={t("Remove reasoning level {{level}}", { level: row.level })}
								className="model-mapping-remove"
								disabled={disabled}
								onClick={() =>
									onChange({
										...model,
										reasoningRows: model.reasoningRows.filter((item) => item.key !== row.key),
									})
								}
								type="button"
							>
								<Trash aria-hidden="true" size={iconSize.md} />
							</button>
						</div>
					))}
					<button
						className="settings-secondary-button"
						disabled={disabled || available.length === 0}
						onClick={() => {
							const level = ["low", "medium", "high", "minimal", "xhigh", "max", "off"].find((item) =>
								available.includes(item as ThinkingSelectionView),
							) as ThinkingSelectionView | undefined;
							if (level)
								onChange({
									...model,
									reasoningRows: [...model.reasoningRows, { key: crypto.randomUUID(), level, value: "" }],
								});
						}}
						type="button"
					>
						<Plus aria-hidden="true" size={iconSize.md} />
						{t("Add reasoning level")}
					</button>
				</>
			) : null}
		</section>
	);
}
