// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { StartupWarnings } from "../src/renderer/components/StartupWarnings.tsx";
import { setLocale } from "../src/renderer/i18n.ts";

it("shows local and server migration failures without blocking the app, and allows dismissal", async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	await setLocale("zh-CN");
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	try {
		await act(async () =>
			root.render(
				<StartupWarnings local={["preferences: write failed"]} server={["session.jsonl: permission denied"]} />,
			),
		);
		expect(container.querySelector('[role="alert"]')?.textContent).toContain("部分本地数据未能迁移");
		expect(container.textContent).toContain("preferences: write failed");
		expect(container.textContent).toContain("session.jsonl: permission denied");
		await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
		expect(container.querySelector('[role="alert"]')).toBeNull();
		await act(async () => root.render(<StartupWarnings server={["another.jsonl: write failed"]} />));
		expect(container.textContent).toContain("another.jsonl");
	} finally {
		await act(async () => root.unmount());
		container.remove();
		await setLocale("en");
	}
});
