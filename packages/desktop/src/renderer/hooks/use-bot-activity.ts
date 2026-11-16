import { type BotActivityInput, BotDirector, type BotScene } from "@metis/bot";
import { useEffect, useRef, useState } from "react";

export function useBotActivity(input: BotActivityInput): BotScene {
	const directorRef = useRef<BotDirector | undefined>(undefined);
	if (!directorRef.current) directorRef.current = new BotDirector();
	const director = directorRef.current;
	const [scene, setScene] = useState(() => director.snapshot());

	useEffect(() => director.subscribe(setScene), [director]);
	useEffect(() => director.update(input, Date.now()), [director, input]);
	useEffect(() => {
		if (scene.nextTransitionAt === undefined) return;
		const timer = window.setTimeout(
			() => director.advance(Date.now()),
			Math.max(0, scene.nextTransitionAt - Date.now()),
		);
		return () => window.clearTimeout(timer);
	}, [director, scene.nextTransitionAt]);
	return scene;
}
