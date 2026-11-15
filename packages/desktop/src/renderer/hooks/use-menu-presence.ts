import { useEffect, useRef, useState } from "react";
import { composerPanelMotionReduced } from "../composer-panel-motion.ts";

export const MENU_EXIT_DURATION_MS = 110;

/**
 * Keeps a dismissed menu mounted only for its visual exit. Business actions and
 * focus restoration still happen immediately; reopening cancels the pending exit.
 */
export function useMenuPresence(open: boolean, exitDuration = MENU_EXIT_DURATION_MS) {
	const [present, setPresent] = useState(open);
	const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		if (exitTimer.current) {
			clearTimeout(exitTimer.current);
			exitTimer.current = null;
		}
		if (open) {
			setPresent(true);
			return;
		}
		if (!present) return;
		if (exitDuration <= 0 || composerPanelMotionReduced()) {
			setPresent(false);
			return;
		}
		exitTimer.current = setTimeout(() => {
			exitTimer.current = null;
			setPresent(false);
		}, exitDuration);
		return () => {
			if (exitTimer.current) {
				clearTimeout(exitTimer.current);
				exitTimer.current = null;
			}
		};
	}, [exitDuration, open, present]);

	useEffect(
		() => () => {
			if (exitTimer.current) clearTimeout(exitTimer.current);
		},
		[],
	);

	return { mounted: open || present, closing: !open && present };
}
