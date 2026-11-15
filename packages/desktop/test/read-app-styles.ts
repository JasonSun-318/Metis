import { readFileSync } from "node:fs";
import path from "node:path";

export function readAppStyles(file = path.join(process.cwd(), "src/renderer/styles/app.css")): string {
	return readFileSync(file, "utf8").replace(/@import "(\.\/[^"]+\.css)";/g, (_, relative: string) =>
		readAppStyles(path.resolve(path.dirname(file), relative)),
	);
}
