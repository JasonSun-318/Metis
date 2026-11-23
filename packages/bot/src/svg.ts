import { MORPH_BY_STATE, SHAPE_IDS, STATE_IDS } from "@metis/bot/engine/catalog.js";
import { DEFAULT_MATERIAL, resolveMaterial } from "@metis/bot/engine/materials.js";
import { MetisBotEngine } from "@metis/bot/engine/metis-bot-engine.js";
import { BOT_STATE_DATA } from "@metis/bot/engine/state-data.js";
import type { BotVisualState } from "./types.ts";

const DEFAULT_CHARACTER = {
	...DEFAULT_MATERIAL,
	eyeColor: "#ffffff",
	size: 96,
} as const;

let componentCounter = 0;

function defaultState(state: string) {
	const id = STATE_IDS.includes(state) ? state : "idle";
	const blink = BOT_STATE_DATA.BLINK_CADENCE[id];
	return {
		expressionPool: [...BOT_STATE_DATA.EXPRESSION_POOLS[id]!],
		expressionWeights: {},
		expressionCadence: [...BOT_STATE_DATA.EXPRESSION_CADENCE[id]!],
		blinkEnabled: Boolean(blink),
		blinkMin: blink?.[0] ?? 3000,
		blinkMax: blink?.[1] ?? 7000,
		morph: MORPH_BY_STATE[id] || "none",
		headX: 0,
		headY: 0,
		headRotation: 0,
		scaleX: 1,
		scaleY: 1,
		eyeOpen: 1,
		eyeScale: 1,
		gazeScale: 1,
		motionScale: 1,
		tempo: 1,
	};
}

function numberAttribute(element: HTMLElement, name: string, fallback: number, min: number, max: number): number {
	const raw = element.getAttribute(name);
	if (raw === null || raw === "") return fallback;
	const value = Number(raw);
	if (!Number.isFinite(value)) return fallback;
	return Math.min(max, Math.max(min, value));
}

function svgTemplate(id: string): string {
	const clipId = `${id}-head-clip`;
	return `
		<style>
			:host {
				--metis-bot-size: 96px;
				display: inline-grid;
				width: var(--metis-bot-size);
				height: var(--metis-bot-size);
				place-items: center;
				contain: layout style;
				vertical-align: middle;
			}
			svg {
				--fg: #0b0b0b;
				--bg: #fff;
				display: block;
				width: 100%;
				height: 100%;
				overflow: visible;
			}
			.metis-bot-mark__head, .morph-part { fill: var(--fg); }
			.metis-bot-mark__eye { fill: var(--bg); }
			.eye-path { transform-origin: 0 0; }
			.morph-ring { fill: none; stroke: var(--fg); }
			.morph-glyph { fill: var(--fg); }
			[hidden] { display: none !important; }
			@media (prefers-reduced-motion: reduce) { svg { transition: none; } }
		</style>
		<svg id="${id}" class="metis-bot-mark" data-state="idle" viewBox="-15 -15 259 259" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
			<defs><clipPath id="${clipId}"><path id="head-clip-path"></path></clipPath></defs>
			<g id="particles-back" aria-hidden="true"></g>
			<path class="metis-bot-mark__head morph-head" hidden></path>
			<path class="metis-bot-mark__head morph-head" hidden></path>
			${Array.from({ length: 5 }, () => '<circle class="morph-ring" cx="114.2705" cy="114.2705" r="0" hidden></circle>').join("")}
			${Array.from({ length: 5 }, () => '<circle class="metis-bot-mark__head morph-part" cx="114.2705" cy="114.2705" r="0" hidden></circle>').join("")}
			${Array.from({ length: 3 }, () => '<path class="morph-glyph" hidden></path>').join("")}
			<g id="bot-transform">
				<path id="head-path" class="metis-bot-mark__head"></path>
				<g clip-path="url(#${clipId})">
					<path class="metis-bot-mark__eye eye-path"></path>
					<path class="metis-bot-mark__eye eye-path"></path>
				</g>
				<circle id="notify-badge" cx="114.2705" cy="114.2705" r="0" hidden></circle>
			</g>
			<g id="particles-front" aria-hidden="true"></g>
		</svg>`;
}

export class MetisBotElement extends HTMLElement {
	static get observedAttributes(): string[] {
		return [
			"state",
			"shape",
			"size",
			"color",
			"eye-color",
			"speed",
			"follow-pointer",
			"paused",
			"settling",
			"decorative",
			"label",
			"material",
			"gradient-preset",
			"gradient-start",
			"gradient-end",
			"gradient-angle",
			"glass-preset",
			"rotation",
		];
	}

	onMotionActiveChange?: (active: boolean) => void;

	private engine?: MetisBotEngine;
	private visible = true;
	private visibilityFrame?: number;
	private intersectionObserver?: IntersectionObserver;
	private readonly componentId = `metis-bot-${++componentCounter}`;
	private readonly pointerMove = (event: PointerEvent) => {
		if (!this.hasAttribute("follow-pointer")) return;
		this.engine?.setPointer(event.clientX, event.clientY, true);
		if (this.paused) this.engine?.stepFrame();
	};
	private readonly pointerLeave = () => {
		if (!this.hasAttribute("follow-pointer")) return;
		this.engine?.setPointer(0, 0, false);
		if (this.paused) this.engine?.stepFrame(0.2);
	};
	private readonly queueVisibilityCheck = () => {
		if (this.visible || this.visibilityFrame !== undefined || !this.engine) return;
		this.visibilityFrame = requestAnimationFrame(() => {
			this.visibilityFrame = undefined;
			if (this.visible || !this.engine) return;
			const rect = this.getBoundingClientRect();
			const width = globalThis.innerWidth || document.documentElement.clientWidth;
			const height = globalThis.innerHeight || document.documentElement.clientHeight;
			this.visible =
				rect.width > 0 &&
				rect.height > 0 &&
				rect.bottom > 0 &&
				rect.right > 0 &&
				rect.top < height &&
				rect.left < width;
			if (this.visible) this.syncPaused();
		});
	};

	connectedCallback(): void {
		this.addEventListener("pointermove", this.pointerMove, { passive: true });
		this.addEventListener("pointerleave", this.pointerLeave);
		if (!this.shadowRoot) this.attachShadow({ mode: "open" });
		if (!this.shadowRoot!.querySelector("svg")) this.shadowRoot!.innerHTML = svgTemplate(this.componentId);
		this.syncSize();
		this.syncAccessibility();
		if (this.engine) return;
		const svg = this.shadowRoot!.querySelector("svg")!;
		this.engine = new MetisBotEngine(svg, () => this.engineConfig());
		this.engine.setPlaybackRate(this.speed);
		this.engine.setPaused(this.paused || !this.visible);
		this.engine.setState(this.state, true);
		if (this.paused) this.engine.stepFrame();
		if (globalThis.IntersectionObserver) {
			this.intersectionObserver = new IntersectionObserver(([entry]) => {
				this.visible = entry?.isIntersecting ?? true;
				this.syncPaused();
				if (!this.visible) this.queueVisibilityCheck();
			});
			this.intersectionObserver.observe(this);
			// Virtualized rows can move into view without a follow-up intersection notification.
			document.addEventListener("scroll", this.queueVisibilityCheck, true);
			this.queueVisibilityCheck();
		}
	}

	disconnectedCallback(): void {
		this.removeEventListener("pointermove", this.pointerMove);
		this.removeEventListener("pointerleave", this.pointerLeave);
		this.intersectionObserver?.disconnect();
		this.intersectionObserver = undefined;
		document.removeEventListener("scroll", this.queueVisibilityCheck, true);
		if (this.visibilityFrame !== undefined) cancelAnimationFrame(this.visibilityFrame);
		this.visibilityFrame = undefined;
		this.engine?.destroy();
		this.engine = undefined;
	}

	attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
		if (oldValue === newValue) return;
		if (name === "size") this.syncSize();
		if (name === "state" || name === "decorative" || name === "label") this.syncAccessibility();
		if (!this.engine) return;
		if (name === "state") {
			this.engine.setState(this.state, true);
			this.queueVisibilityCheck();
			if (this.paused) this.engine.stepFrame();
		} else if (name === "speed") this.engine.setPlaybackRate(this.speed);
		else if (name === "paused") this.syncPaused();
		else if (
			[
				"shape",
				"color",
				"eye-color",
				"follow-pointer",
				"material",
				"gradient-preset",
				"gradient-start",
				"gradient-end",
				"gradient-angle",
				"glass-preset",
				"rotation",
			].includes(name)
		) {
			this.queueVisibilityCheck();
			if (this.paused) this.engine.stepFrame();
		}
	}

	get state(): string {
		const value = this.getAttribute("state") || "idle";
		return STATE_IDS.includes(value) ? value : "idle";
	}

	set state(value: BotVisualState) {
		this.setAttribute("state", STATE_IDS.includes(value) ? value : "idle");
	}

	get shape(): string {
		const value = this.getAttribute("shape") || "blob";
		return SHAPE_IDS.includes(value) ? value : "blob";
	}

	set shape(value: string) {
		this.setAttribute("shape", SHAPE_IDS.includes(value) ? value : "blob");
	}

	get size(): number {
		return numberAttribute(this, "size", DEFAULT_CHARACTER.size, 12, 1024);
	}

	set size(value: number) {
		this.setAttribute("size", String(value));
	}

	get speed(): number {
		return numberAttribute(this, "speed", 1, 0.1, 4);
	}

	get paused(): boolean {
		return this.hasAttribute("paused");
	}

	set paused(value: boolean) {
		this.toggleAttribute("paused", value);
	}

	get settling(): boolean {
		return this.hasAttribute("settling");
	}

	set settling(value: boolean) {
		this.toggleAttribute("settling", value);
	}

	setState(state: BotVisualState): this {
		if (!STATE_IDS.includes(state)) throw new RangeError(`Unknown Metis bot state: ${state}`);
		this.state = state;
		return this;
	}

	pause(): this {
		this.paused = true;
		return this;
	}

	play(): this {
		this.paused = false;
		return this;
	}

	snapshot(): ReturnType<MetisBotEngine["getSnapshot"]> | undefined {
		return this.engine?.getSnapshot();
	}

	private engineConfig(): Record<string, unknown> {
		const baseState = defaultState(this.state);
		const color = this.getAttribute("color") || DEFAULT_CHARACTER.color;
		const material = this.getAttribute("material") || DEFAULT_MATERIAL.material;
		const gradientPreset = this.getAttribute("gradient-preset") || DEFAULT_MATERIAL.gradientPreset;
		const gradientStart = this.getAttribute("gradient-start") || DEFAULT_MATERIAL.gradientStart;
		const gradientEnd = this.getAttribute("gradient-end") || DEFAULT_MATERIAL.gradientEnd;
		const gradientAngle = numberAttribute(this, "gradient-angle", DEFAULT_MATERIAL.gradientAngle, 0, 360);
		const glassPreset = this.getAttribute("glass-preset") || DEFAULT_MATERIAL.glassPreset;
		const resolvedMaterial = resolveMaterial({
			material,
			color,
			gradientPreset,
			gradientStart,
			gradientEnd,
			gradientAngle,
			glassPreset,
		});
		return {
			...DEFAULT_CHARACTER,
			...baseState,
			color,
			material,
			gradientPreset,
			gradientStart,
			gradientEnd,
			gradientAngle,
			glassPreset,
			eyeColor: this.getAttribute("eye-color") || resolvedMaterial.eyeColor || DEFAULT_CHARACTER.eyeColor,
			headRotation: numberAttribute(this, "rotation", baseState.headRotation, -180, 180),
			pointer: this.hasAttribute("follow-pointer"),
			settling: this.settling,
			onMotionActiveChange: (active: boolean) => this.onMotionActiveChange?.(active),
			flipX: this.hasAttribute("flip"),
			particlesEnabled: !this.hasAttribute("thumbnail"),
			size: this.size,
			shape: this.shape,
			blinkCadence: baseState.blinkEnabled
				? [Math.min(baseState.blinkMin, baseState.blinkMax), Math.max(baseState.blinkMin, baseState.blinkMax)]
				: null,
		};
	}

	private syncSize(): void {
		this.style.setProperty("--metis-bot-size", `${this.size}px`);
	}

	private syncPaused(): void {
		this.engine?.setPaused(this.paused || !this.visible);
	}

	private syncAccessibility(): void {
		if (this.hasAttribute("decorative")) {
			this.setAttribute("aria-hidden", "true");
			this.removeAttribute("role");
			return;
		}
		this.removeAttribute("aria-hidden");
		if (!this.hasAttribute("role")) this.setAttribute("role", "img");
		this.setAttribute("aria-label", this.getAttribute("label") || `Metis bot: ${this.state}`);
	}
}

if (globalThis.customElements && !customElements.get("metis-bot")) {
	customElements.define("metis-bot", MetisBotElement);
}

declare global {
	interface HTMLElementTagNameMap {
		"metis-bot": MetisBotElement;
	}
}

export default MetisBotElement;
