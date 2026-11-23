export class MetisBotEngine {
	constructor(svg: SVGSVGElement, getConfig: () => Record<string, unknown>);
	destroy(): void;
	setState(state: string, immediate?: boolean): void;
	setPlaybackRate(rate: number): void;
	setPaused(paused: boolean): void;
	setPointer(clientX: number, clientY: number, active: boolean): void;
	stepFrame(seconds?: number): void;
	syncMotionActivity(): void;
	getSnapshot(): {
		state: string;
		paused: boolean;
		elapsed: number;
		motionActive: boolean;
		transitionProgress: number;
	};
}
