import { useEffect, useState } from "react";
import type { MetisDesktopApi } from "../../shared/desktop-api.ts";
import {
	applyGeneralPreferencesToDocument,
	loadGeneralPreferences,
	resolveReducedMotion,
	saveGeneralPreferences,
} from "../general-preferences.ts";
import { type AppTheme, applyThemeToDocument, loadTheme, resolveTheme, saveTheme, watchSystemTheme } from "../theme.ts";
export function useAppearancePreferences(api: Pick<MetisDesktopApi, "setThemePreference">) {
	const [theme, setTheme] = useState<AppTheme>(() => loadTheme(localStorage));

	const [generalPreferences, setGeneralPreferences] = useState(() => loadGeneralPreferences(localStorage));

	const [reducedMotion, setReducedMotion] = useState(() =>
		resolveReducedMotion(
			generalPreferences.motion,
			globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? { matches: false },
		),
	);

	const [resolvedTheme, setResolvedTheme] = useState<"dark" | "light">(() =>
		resolveTheme(
			loadTheme(localStorage),
			globalThis.matchMedia?.("(prefers-color-scheme: light)") ?? { matches: false },
		),
	);

	useEffect(() => {
		const media = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
		const apply = () => {
			const resolvedMedia = media ?? { matches: false };
			applyGeneralPreferencesToDocument(generalPreferences, resolvedMedia);
			setReducedMotion(resolveReducedMotion(generalPreferences.motion, resolvedMedia));
		};
		apply();
		saveGeneralPreferences(localStorage, generalPreferences);
		if (generalPreferences.motion !== "system" || !media) return undefined;
		media.addEventListener("change", apply);
		return () => media.removeEventListener("change", apply);
	}, [generalPreferences]);

	useEffect(() => {
		const apply = () => {
			applyThemeToDocument(theme);
			setResolvedTheme(
				resolveTheme(theme, globalThis.matchMedia?.("(prefers-color-scheme: light)") ?? { matches: false }),
			);
		};
		apply();
		saveTheme(localStorage, theme);
		void api.setThemePreference(theme).catch(() => undefined);
		if (theme === "system") {
			return watchSystemTheme(apply);
		}
		return undefined;
	}, [api, theme]);
	return { theme, setTheme, generalPreferences, setGeneralPreferences, reducedMotion, resolvedTheme };
}
