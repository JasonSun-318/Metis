import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const desktopRoot = join(import.meta.dirname, "..");

function source(path: string): string {
	return readFileSync(join(desktopRoot, path), "utf8");
}

function pngDimensions(path: string): { width: number; height: number } {
	const image = readFileSync(join(desktopRoot, path));
	expect(image.subarray(1, 4).toString("ascii")).toBe("PNG");
	return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
}

describe("macOS DMG install guidance", () => {
	it("ships standard and Retina backgrounds at appdmg's expected dimensions", () => {
		expect(pngDimensions("assets/dmg-background.png")).toEqual({ width: 658, height: 350 });
		expect(pngDimensions("assets/dmg-background@2x.png")).toEqual({ width: 1316, height: 700 });
	});

	it("shows the drag-to-install action in Chinese and English", () => {
		const svg = source("assets/dmg-background.svg");
		expect(svg).toContain("将 Metis 拖到「应用程序」");
		expect(svg).toContain("Drag Metis to Applications");
		expect(svg).not.toContain("替换");
	});

	it("uses the Metis volume icon and positions the real app and Applications link", () => {
		const forgeConfig = source("forge.config.ts");
		expect(forgeConfig).toContain('const macosIcon = path.join(desktopRoot, "assets", "metis.icns")');
		expect(forgeConfig).toContain("icon: macosIcon");
		expect(forgeConfig).toContain('extraResource: process.platform === "darwin" ? [macosIcon] : []');
		expect(forgeConfig).toContain('CFBundleIconFile: "metis.icns"');
		expect(forgeConfig).toContain('background: path.join(desktopRoot, "assets", "dmg-background.png")');
		expect(forgeConfig).toContain("iconSize: 88");
		expect(forgeConfig).toContain('{ x: 178, y: 210, type: "file", path: options.appPath }');
		expect(forgeConfig).toContain('{ x: 480, y: 210, type: "link", path: "/Applications" }');
		expect(forgeConfig).toContain('additionalDMGOptions: { filesystem: "APFS" }');
	});
});
