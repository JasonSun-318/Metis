// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { TracedSvgIcon } from "../src/renderer/components/TracedSvgIcon.tsx";

it("escapes quotes in inline SVG mask URLs", async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	const container = document.createElement("div");
	const root = createRoot(container);
	try {
		const src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>';
		await act(async () => root.render(<TracedSvgIcon src={src} />));
		expect(container.querySelector("span")?.style.getPropertyValue("--traced-svg")).toBe(
			`url(${JSON.stringify(src)})`,
		);
	} finally {
		await act(async () => root.unmount());
	}
});
