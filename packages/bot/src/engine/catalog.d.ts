export interface BotCatalogEntry {
	readonly id: string;
	readonly en: string;
	readonly zh: string;
}
export const STATE_IDS: readonly string[];
export const SHAPE_IDS: readonly string[];
export const SHAPE_LABELS_EN: Readonly<Record<string, string>>;
export const SHAPE_LABELS_ZH: Readonly<Record<string, string>>;
export const SHAPE_CATALOG: readonly BotCatalogEntry[];
export const MORPH_BY_STATE: Readonly<Record<string, string | undefined>>;
