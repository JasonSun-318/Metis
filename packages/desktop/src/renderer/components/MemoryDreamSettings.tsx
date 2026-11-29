import { useId } from "react";
import { useTranslation } from "react-i18next";
import { MenuSelect } from "./MenuSelect.tsx";
import type { DreamSettingsDraft } from "./memory-dream-settings.ts";

const fields = [
	{ key: "minHours", label: "Minimum interval (hours)", max: 8760 },
	{ key: "minSessions", label: "Minimum eligible sessions", max: 100000 },
	{ key: "maxUnusedDays", label: "Unused-note age (days)", max: 3650 },
] as const;

/** Controlled Dream-parameter controls; load/save/notice stay in the parent panel. */
export function MemoryDreamSettings({
	draft,
	modelOptions,
	disabled,
	onChange,
}: {
	readonly draft: DreamSettingsDraft;
	readonly modelOptions: readonly { value: string; label: string }[];
	readonly disabled: boolean;
	readonly onChange: (draft: DreamSettingsDraft) => void;
}) {
	const { t } = useTranslation();
	const fieldId = useId();
	return (
		<div className="memory-dream-grid">
			<label className="memory-dream-model-field" htmlFor={`${fieldId}-model`}>
				<span>{t("Memory model")}</span>
				<MenuSelect
					ariaLabel={t("Memory model")}
					disabled={disabled}
					id={`${fieldId}-model`}
					onChange={(modelKey) => onChange({ ...draft, modelKey })}
					options={[{ value: "", label: t("Automatic (lowest input cost)") }, ...modelOptions]}
					value={draft.modelKey}
				/>
			</label>
			{fields.map((field) => (
				<label key={field.key}>
					<span>{t(field.label)}</span>
					<input
						aria-label={t(field.label)}
						disabled={disabled}
						max={field.max}
						min={1}
						onChange={(event) => onChange({ ...draft, [field.key]: event.target.value })}
						step={1}
						type="number"
						value={draft[field.key]}
					/>
				</label>
			))}
		</div>
	);
}
