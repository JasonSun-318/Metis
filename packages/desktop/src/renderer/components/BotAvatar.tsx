import type { BotAppearance } from "@metis/app-protocol";
import type { BotVisualState } from "@metis/bot";
import type { MetisBotElement } from "@metis/bot/svg";
import { useEffect, useRef } from "react";
import { composerPanelMotionReduced } from "../composer-panel-motion.ts";

const DEFAULT_RUNTIME_APPEARANCE: BotAppearance = { shape: "blob", color: "#ffffff" };

function eyeColor(color: string): string {
	const channels = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i
		.exec(color)
		?.slice(1)
		.map((part) => Number.parseInt(part, 16));
	if (!channels) return "#17203c";
	const luminance =
		channels.reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index]!, 0) / 255;
	return luminance > 0.62 ? "#17203c" : "#ffffff";
}

export default function BotAvatar({
	state,
	size = 28,
	settling = false,
	paused = false,
	followPointer = false,
	reducedMotion,
	appearance = DEFAULT_RUNTIME_APPEARANCE,
	onMotionActiveChange,
}: {
	readonly state: BotVisualState;
	readonly size?: number;
	readonly settling?: boolean;
	readonly paused?: boolean;
	readonly followPointer?: boolean;
	readonly reducedMotion?: boolean;
	readonly appearance?: BotAppearance;
	readonly onMotionActiveChange?: (active: boolean) => void;
}) {
	const hostRef = useRef<HTMLSpanElement>(null);
	const botRef = useRef<MetisBotElement | undefined>(undefined);
	const motionCallbackRef = useRef(onMotionActiveChange);
	motionCallbackRef.current = onMotionActiveChange;
	const motionReduced = reducedMotion ?? (typeof globalThis.matchMedia !== "function" || composerPanelMotionReduced());
	const latest = useRef({ state, size, settling, paused, followPointer, motionReduced, appearance });
	latest.current = { state, size, settling, paused, followPointer, motionReduced, appearance };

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
				bot.size = latest.current.size;
				bot.setAttribute("decorative", "");
				bot.setAttribute("thumbnail", "");
				bot.setAttribute("shape", latest.current.appearance.shape);
				bot.setAttribute("color", latest.current.appearance.color);
				bot.setAttribute("eye-color", eyeColor(latest.current.appearance.color));
				bot.setState(latest.current.state);
				bot.settling = latest.current.settling;
				bot.paused = latest.current.paused || latest.current.motionReduced;
				bot.toggleAttribute("follow-pointer", latest.current.followPointer && !latest.current.motionReduced);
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
		if (botRef.current) botRef.current.size = size;
	}, [size]);
	useEffect(() => {
		if (botRef.current) botRef.current.settling = settling;
	}, [settling]);
	useEffect(() => {
		if (botRef.current) botRef.current.paused = paused || motionReduced;
	}, [motionReduced, paused]);
	useEffect(() => {
		botRef.current?.toggleAttribute("follow-pointer", followPointer && !motionReduced);
	}, [followPointer, motionReduced]);
	useEffect(() => {
		botRef.current?.setAttribute("shape", appearance.shape);
		botRef.current?.setAttribute("color", appearance.color);
		botRef.current?.setAttribute("eye-color", eyeColor(appearance.color));
	}, [appearance.color, appearance.shape]);

	return <span aria-hidden="true" className="turn-runtime-bot" ref={hostRef} style={{ width: size, height: size }} />;
}
