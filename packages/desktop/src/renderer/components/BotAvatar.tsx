import type { BotVisualState } from "@metis/bot";
import type { MetisBotElement } from "@metis/bot/svg";
import { useEffect, useRef } from "react";
import { composerPanelMotionReduced } from "../composer-panel-motion.ts";

export default function BotAvatar({
	state,
	settling = false,
	reducedMotion,
	onMotionActiveChange,
}: {
	readonly state: BotVisualState;
	readonly settling?: boolean;
	readonly reducedMotion?: boolean;
	readonly onMotionActiveChange?: (active: boolean) => void;
}) {
	const hostRef = useRef<HTMLSpanElement>(null);
	const botRef = useRef<MetisBotElement | undefined>(undefined);
	const motionCallbackRef = useRef(onMotionActiveChange);
	motionCallbackRef.current = onMotionActiveChange;
	const motionReduced = reducedMotion ?? (typeof globalThis.matchMedia !== "function" || composerPanelMotionReduced());
	const latest = useRef({ state, settling, motionReduced });
	latest.current = { state, settling, motionReduced };

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		let disposed = false;
		void import("@metis/bot/svg")
			.then(() => {
				if (disposed) return;
				const bot = document.createElement("metis-bot") as MetisBotElement;
				botRef.current = bot;
				bot.onMotionActiveChange = (active) => motionCallbackRef.current?.(active);
				bot.size = 28;
				bot.setAttribute("decorative", "");
				bot.setAttribute("thumbnail", "");
				bot.setAttribute("color", "#ffffff");
				bot.setAttribute("eye-color", "var(--app-bg)");
				bot.setState(latest.current.state);
				bot.settling = latest.current.settling;
				bot.paused = latest.current.motionReduced;
				host.append(bot);
			})
			.catch((error: unknown) => {
				if (!disposed) console.error("Failed to load the Metis bot renderer.", error);
			});
		return () => {
			disposed = true;
			botRef.current?.remove();
			botRef.current = undefined;
		};
	}, []);

	useEffect(() => {
		botRef.current?.setState(state);
	}, [state]);
	useEffect(() => {
		if (botRef.current) botRef.current.settling = settling;
	}, [settling]);
	useEffect(() => {
		if (botRef.current) botRef.current.paused = motionReduced;
	}, [motionReduced]);

	return <span aria-hidden="true" className="turn-runtime-bot" ref={hostRef} />;
}
