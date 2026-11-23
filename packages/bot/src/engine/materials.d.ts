export const SOLID_PRESETS: readonly Readonly<{
	id: string;
	label: Readonly<{ zh: string; en: string }>;
	color: string;
}>[];
export const DEFAULT_MATERIAL: Readonly<{
	material: string;
	color: string;
	gradientPreset: string;
	gradientStart: string;
	gradientEnd: string;
	gradientAngle: number;
	glassPreset: string;
}>;

export function resolveMaterial(config?: Record<string, unknown>): {
	readonly eyeColor?: string;
};
